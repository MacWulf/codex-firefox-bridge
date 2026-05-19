import { existsSync } from "node:fs";
import { cp, mkdir, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, relative, resolve } from "node:path";
import { homedir, platform } from "node:os";

import { createFirefoxExtensionManifestFragment } from "../extension/gecko-id.js";
import { createFirefoxNativeManifest, serializeFirefoxNativeManifest } from "./native-manifest.js";
import { resolveFirefoxWindowsTarget, type FirefoxHostChannel } from "./firefox-target.js";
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
  registryScope?: "current-user" | "machine";
  platformName?: NodeJS.Platform;
};

export type InstallFirefoxNativeHostResult = {
  dryRun: boolean;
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
  if (platformName !== "win32") {
    throw new Error(`This installer currently supports Windows Firefox install only, got ${platformName}`);
  }

  await assertBuiltAsset(options.hostSourceDir, "native host dist");
  await assertBuiltAsset(options.bridgeEntryPath, "bridge entry");
  const bridgeRuntimeSourceDir = resolveBridgeRuntimeSourceDir(options.bridgeEntryPath, options.bridgeRuntimeSourceDir);
  await assertBuiltAsset(bridgeRuntimeSourceDir, "bridge runtime source");

  const appSupportDir = resolve(options.appSupportDir ?? resolve(homedir(), "AppData", "Roaming", "CodexFirefox"));
  const target = resolveFirefoxWindowsTarget({
    appSupportDir,
    channel: options.channel,
    hostName: options.hostName,
    registryScope: options.registryScope,
  });
  const hostInstallDir = resolve(appSupportDir, "native-host", target.hostName);
  const hostPath = resolve(hostInstallDir, "bin.js");
  const bridgeRuntimeInstallDir = resolve(appSupportDir, "bridge", target.hostName);
  const installedBridgeEntryPath = resolveInstalledBridgeEntry({
    bridgeRuntimeSourceDir,
    bridgeRuntimeInstallDir,
    bridgeEntryPath: options.bridgeEntryPath,
  });
  const launcherPath = resolve(hostInstallDir, "run-codex-firefox.cmd");
  const nativeManifest = createFirefoxNativeManifest({
    hostName: target.hostName,
    launcherPath,
    allowedExtensions: [options.geckoId],
  });
  const nativeManifestText = serializeFirefoxNativeManifest(nativeManifest);
  const extensionFragmentText = `${JSON.stringify(createFirefoxExtensionManifestFragment(options.geckoId), null, 2)}\n`;
  const registryPlans = createFirefoxRegistryWritePlans(target.registryKey, target.manifestPath);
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
    await writeFile(launcherPath, createWindowsLauncher({ hostPath, bridgeEntryPath: installedBridgeEntryPath }));
    await mkdir(target.manifestDir, { recursive: true });
    await writeFile(target.manifestPath, nativeManifestText);
    writeFirefoxRegistryEntries(target.registryKey, target.manifestPath);
  }

  return {
    dryRun: options.dryRun === true,
    hostName: target.hostName,
    geckoId: options.geckoId,
    manifestPath: target.manifestPath,
    launcherPath,
    bridgeRuntimeInstallDir,
    installedBridgeEntryPath,
    registryKey: target.registryKey,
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

export function createWindowsLauncher(options: { hostPath: string; bridgeEntryPath: string }): string {
  return [
    "@echo off",
    `set "BRIDGE_ENTRY=${resolve(options.bridgeEntryPath)}"`,
    `node "%~dp0\\${basename(options.hostPath)}"`,
    "",
  ].join("\r\n");
}

export function assertSafeInstallDir(appSupportDir: string, hostInstallDir: string): void {
  const resolvedRoot = resolve(appSupportDir);
  const resolvedTarget = resolve(hostInstallDir);
  if (resolvedRoot === resolvedTarget || !resolvedTarget.startsWith(`${resolvedRoot}\\`)) {
    throw new Error(`Unsafe native host install directory: ${resolvedTarget}`);
  }
}

async function assertBuiltAsset(path: string, label: string): Promise<void> {
  try {
    await stat(path);
  } catch {
    throw new Error(`Missing ${label}: ${path}`);
  }
}
