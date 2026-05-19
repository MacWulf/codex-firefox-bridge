import { homedir } from "node:os";
import { posix, win32 } from "node:path";

export type RuntimePlatform = NodeJS.Platform;

export interface BridgeSecretPathOptions {
  platformName?: RuntimePlatform;
  env?: NodeJS.ProcessEnv;
  homeDirectory?: string;
}

export function resolveCodexFirefoxBridgeConfigDir(options: BridgeSecretPathOptions = {}): string {
  const platformName = options.platformName ?? process.platform;
  const env = options.env ?? process.env;
  const homeDirectory = options.homeDirectory ?? homedir();
  const path = getPathApi(platformName);
  const localAppData = readEnvValue(env, "LOCALAPPDATA");
  const appData = readEnvValue(env, "APPDATA");

  if (platformName === "darwin") {
    return path.resolve(homeDirectory, "Library", "Application Support", "CodexFirefox");
  }

  if (platformName === "win32") {
    return path.resolve(localAppData || appData || path.resolve(homeDirectory, "AppData", "Local"), "CodexFirefox");
  }

  return path.resolve(readEnvValue(env, "XDG_CONFIG_HOME") || path.resolve(homeDirectory, ".config"), "codex-firefox");
}

export function resolveCodexFirefoxConfigDir(options: BridgeSecretPathOptions = {}): string {
  return resolveCodexFirefoxBridgeConfigDir(options);
}

export function resolveDefaultBridgeSecretStorePath(options: BridgeSecretPathOptions = {}): string {
  return getPathApi(options.platformName ?? process.platform).join(resolveCodexFirefoxBridgeConfigDir(options), "secrets.json");
}

export function resolveCodexFirefoxSecretStorePath(options: BridgeSecretPathOptions = {}): string {
  return resolveDefaultBridgeSecretStorePath(options);
}

export function resolveDefaultSecretStorePath(options: BridgeSecretPathOptions = {}): string {
  return resolveDefaultBridgeSecretStorePath(options);
}

function getPathApi(platformName: RuntimePlatform): typeof posix | typeof win32 {
  return platformName === "win32" ? win32 : posix;
}

function readEnvValue(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const exactValue = env[key];
  if (typeof exactValue === "string") {
    return exactValue;
  }

  const normalizedKey = key.toLowerCase();
  const actualKey = Object.keys(env).find((candidate) => candidate.toLowerCase() === normalizedKey);
  const value = actualKey ? env[actualKey] : undefined;
  return typeof value === "string" ? value : undefined;
}
