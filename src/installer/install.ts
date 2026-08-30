import { existsSync } from "node:fs";
import { chmod, cp, mkdir, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, relative, resolve } from "node:path";
import { homedir, platform } from "node:os";

import { createFirefoxExtensionManifestFragment } from "../extension/gecko-id.js";
import { createFirefoxNativeManifest, serializeFirefoxNativeManifest } from "./native-manifest.js";
import {
  resolveFirefoxMacTarget,
  resolveFirefoxWindowsTarget,
  type FirefoxHostChannel,
} from "./firefox-target.js";
import { createFirefoxRegistryWritePlans, writeFirefoxRegistryEntries } from "./windows-registry.js";

export type InstallFirefoxNativeHostOptions = {
  geckoId: string;
  appSupportDir?: string;
  hostSourceDir: string;
  bridgeEntryPath: string;
  bridgeRuntimeSourceDir?: string;
  dryRun?: boolean;
  channel?: FirefoxHostChannel;
  hostName?: string;
  manifestDir?: string;
  nodeExecutablePath?: string;
  registryScope?: "current-user" | "machine";
  platformName?: NodeJS.Platform;
};

export type InstallFirefoxNativeHostResult = {
  dryRun: boolean;
  platform: "darwin" | "win32";
  hostName: string;
  geckoId: string;
  manifestPath: string;
  launcherPath: string;
  bridgeRuntimeInstallDir: string;
  installedBridgeEntryPath: string;
  registryKey?: string;
  registryViews: string[];
  nativeManifest: string;
  extensionManifestFragment: string;
  plannedWrites: string[];
};

export async function installFirefoxNativeHost(
  options: InstallFirefoxNativeHostOptions,
): Promise<InstallFirefoxNativeHostResult> {
  const platformName = options.platformName ?? platform();
  if (platformName !== "win32" && platformName !== "darwin") {
    throw new Error(`This installer supports macOS and Windows Firefox installs, got ${platformName}`);
  }

  await assertBuiltAsset(options.hostSourceDir, "native host dist");
  await assertBuiltAsset(options.bridgeEntryPath, "bridge entry");
  const bridgeRuntimeSourceDir = resolveBridgeRuntimeSourceDir(options.bridgeEntryPath, options.bridgeRuntimeSourceDir);
  await assertBuiltAsset(bridgeRuntimeSourceDir, "bridge runtime source");

  const homeDirectory = homedir();
  const defaultAppSupportDir = platformName === "win32"
    ? resolve(homeDirectory, "AppData", "Roaming", "CodexFirefox")
    : resolve(homeDirectory, "Library", "Application Support", "CodexFirefox");
  const appSupportDir = resolve(options.appSupportDir ?? defaultAppSupportDir);
  const windowsTarget = platformName === "win32"
    ? resolveFirefoxWindowsTarget({
        appSupportDir,
        channel: options.channel,
        hostName: options.hostName,
        registryScope: options.registryScope,
      })
    : undefined;
  const target = windowsTarget ?? resolveFirefoxMacTarget({
        homeDirectory,
        channel: options.channel,
        hostName: options.hostName,
        manifestDir: options.manifestDir,
      });
  const hostInstallDir = resolve(appSupportDir, "native-host", target.hostName);
  const hostPath = resolve(hostInstallDir, "bin.js");
  const diagnosticsDir = resolve(appSupportDir, "diagnostics");
  const bridgeRuntimeInstallDir = resolve(appSupportDir, "bridge", target.hostName);
  const installedBridgeEntryPath = resolveInstalledBridgeEntry({
    bridgeRuntimeSourceDir,
    bridgeRuntimeInstallDir,
    bridgeEntryPath: options.bridgeEntryPath,
  });
  const launcherPath = resolve(
    hostInstallDir,
    platformName === "win32" ? "run-codex-firefox.cmd" : "run-codex-firefox.sh",
  );
  const nativeManifest = createFirefoxNativeManifest({
    hostName: target.hostName,
    launcherPath,
    allowedExtensions: [options.geckoId],
  });
  const nativeManifestText = serializeFirefoxNativeManifest(nativeManifest);
  const extensionFragmentText = `${JSON.stringify(createFirefoxExtensionManifestFragment(options.geckoId), null, 2)}\n`;
  const registryKey = windowsTarget?.registryKey;
  const registryPlans = registryKey
    ? createFirefoxRegistryWritePlans(registryKey, target.manifestPath)
    : [];
  const plannedWrites = [
    hostInstallDir,
    hostPath,
    launcherPath,
    bridgeRuntimeInstallDir,
    installedBridgeEntryPath,
    target.manifestPath,
    ...registryPlans.flatMap((plan) => [plan.registryKey, plan.view]),
  ];

  if (!options.dryRun) {
    assertSafeInstallDir(appSupportDir, hostInstallDir);
    assertSafeInstallDir(appSupportDir, bridgeRuntimeInstallDir);
    await rm(hostInstallDir, { recursive: true, force: true });
    await rm(bridgeRuntimeInstallDir, { recursive: true, force: true });
    await mkdir(hostInstallDir, { recursive: true });
    await mkdir(bridgeRuntimeInstallDir, { recursive: true });
    await cp(options.hostSourceDir, hostInstallDir, { recursive: true });
    await cp(bridgeRuntimeSourceDir, bridgeRuntimeInstallDir, { recursive: true });
    await writeFile(resolve(hostInstallDir, "package.json"), `${JSON.stringify({ type: "module" }, null, 2)}\n`);
    const launcher = platformName === "win32"
      ? createWindowsLauncher({
          hostPath,
          bridgeEntryPath: installedBridgeEntryPath,
          diagnosticsDir,
        })
      : createMacLauncher({
          hostPath,
          bridgeEntryPath: installedBridgeEntryPath,
          diagnosticsDir,
          nodeExecutablePath: options.nodeExecutablePath ?? process.execPath,
        });
    await writeFile(launcherPath, launcher);
    if (platformName === "darwin") {
      await chmod(launcherPath, 0o755);
    }
    await mkdir(target.manifestDir, { recursive: true });
    await writeFile(target.manifestPath, nativeManifestText);
    if (registryKey) {
      writeFirefoxRegistryEntries(registryKey, target.manifestPath);
    }
  }

  return {
    dryRun: options.dryRun === true,
    platform: platformName,
    hostName: target.hostName,
    geckoId: options.geckoId,
    manifestPath: target.manifestPath,
    launcherPath,
    bridgeRuntimeInstallDir,
    installedBridgeEntryPath,
    registryKey,
    registryViews: registryPlans.map((plan) => plan.view),
    nativeManifest: nativeManifestText,
    extensionManifestFragment: extensionFragmentText,
    plannedWrites,
  };
}

function resolveBridgeRuntimeSourceDir(bridgeEntryPath: string, configuredRuntimeSourceDir?: string): string {
  if (configuredRuntimeSourceDir?.trim()) {
    return resolve(configuredRuntimeSourceDir);
  }

  const bridgeDir = dirname(resolve(bridgeEntryPath));
  const candidateRoot = resolve(bridgeDir, "..");
  if (existsSync(resolve(candidateRoot, "bridge")) && existsSync(resolve(candidateRoot, "app-server-bridge"))) {
    return candidateRoot;
  }
  return bridgeDir;
}

function resolveInstalledBridgeEntry(options: {
  bridgeRuntimeSourceDir: string;
  bridgeRuntimeInstallDir: string;
  bridgeEntryPath: string;
}): string {
  const relativeBridgeEntry = relative(resolve(options.bridgeRuntimeSourceDir), resolve(options.bridgeEntryPath));
  if (relativeBridgeEntry.startsWith("..")) {
    throw new Error(`Bridge entry must be inside bridge runtime source: ${options.bridgeEntryPath}`);
  }
  return resolve(options.bridgeRuntimeInstallDir, relativeBridgeEntry);
}

export function createWindowsLauncher(options: {
  hostPath: string;
  bridgeEntryPath: string;
  diagnosticsDir: string;
}): string {
  return [
    "@echo off",
    `set "BRIDGE_ENTRY=${resolve(options.bridgeEntryPath)}"`,
    `set "CODEX_FIREFOX_DIAGNOSTICS_DIR=${resolve(options.diagnosticsDir)}"`,
    `node "%~dp0\\${basename(options.hostPath)}"`,
    "",
  ].join("\r\n");
}

export function createMacLauncher(options: {
  hostPath: string;
  bridgeEntryPath: string;
  diagnosticsDir: string;
  nodeExecutablePath: string;
}): string {
  return [
    "#!/bin/sh",
    `export BRIDGE_ENTRY=${shellQuote(resolve(options.bridgeEntryPath))}`,
    `export CODEX_FIREFOX_DIAGNOSTICS_DIR=${shellQuote(resolve(options.diagnosticsDir))}`,
    `exec ${shellQuote(resolve(options.nodeExecutablePath))} ${shellQuote(resolve(options.hostPath))}`,
    "",
  ].join("\n");
}

export function assertSafeInstallDir(appSupportDir: string, hostInstallDir: string): void {
  const resolvedRoot = resolve(appSupportDir);
  const resolvedTarget = resolve(hostInstallDir);
  const childPath = relative(resolvedRoot, resolvedTarget);
  if (!childPath || childPath.startsWith("..") || isAbsolute(childPath)) {
    throw new Error(`Unsafe native host install directory: ${resolvedTarget}`);
  }
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

async function assertBuiltAsset(path: string, label: string): Promise<void> {
  try {
    await stat(path);
  } catch {
    throw new Error(`Missing ${label}: ${path}`);
  }
}
