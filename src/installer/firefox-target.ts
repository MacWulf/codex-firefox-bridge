import { resolve } from "node:path";

export const FIREFOX_NATIVE_HOST_NAMES = {
  prod: "com.openai.codexextension.firefox",
  dev: "com.openai.codexextension.firefox.dev",
  internal: "com.openai.codexextension.firefox.internal",
} as const;

export type FirefoxHostChannel = keyof typeof FIREFOX_NATIVE_HOST_NAMES;
export type WindowsRegistryScope = "current-user" | "machine";

export type FirefoxInstallTarget = {
  browser: "firefox";
  channel: FirefoxHostChannel;
  hostName: string;
  manifestPath: string;
  manifestDir: string;
  registryScope: WindowsRegistryScope;
  registryKey: string;
};

export function resolveFirefoxHostName(channel: FirefoxHostChannel = "prod", override?: string): string {
  const hostName = override?.trim() || FIREFOX_NATIVE_HOST_NAMES[channel];
  assertValidNativeHostName(hostName);
  return hostName;
}

export function assertValidNativeHostName(value: string): string {
  if (!/^[a-z0-9_]+(\.[a-z0-9_]+)+$/u.test(value)) {
    throw new Error(`Invalid native host name: ${value}`);
  }
  return value;
}

export function resolveFirefoxWindowsTarget(options: {
  appSupportDir: string;
  channel?: FirefoxHostChannel;
  hostName?: string;
  registryScope?: WindowsRegistryScope;
}): FirefoxInstallTarget {
  const channel = options.channel ?? "prod";
  const hostName = resolveFirefoxHostName(channel, options.hostName);
  const registryScope = options.registryScope ?? "current-user";
  const root = registryScope === "machine" ? "HKLM" : "HKCU";
  const manifestDir = resolve(options.appSupportDir, "NativeMessagingHosts", "Firefox");

  return {
    browser: "firefox",
    channel,
    hostName,
    manifestDir,
    manifestPath: resolve(manifestDir, `${hostName}.json`),
    registryScope,
    registryKey: `${root}\\SOFTWARE\\Mozilla\\NativeMessagingHosts\\${hostName}`,
  };
}
