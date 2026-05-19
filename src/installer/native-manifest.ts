import { resolve } from "node:path";

import { assertValidGeckoId } from "../extension/gecko-id.js";
import { assertValidNativeHostName } from "./firefox-target.js";

export type FirefoxNativeManifest = {
  name: string;
  description: string;
  path: string;
  type: "stdio";
  allowed_extensions: string[];
};

export function createFirefoxNativeManifest(options: {
  hostName: string;
  description?: string;
  launcherPath: string;
  allowedExtensions: string[];
}): FirefoxNativeManifest {
  const allowedExtensions = [...new Set(options.allowedExtensions.map((value) => assertValidGeckoId(value)))];
  if (!allowedExtensions.length) {
    throw new Error("At least one Firefox allowed extension ID is required");
  }

  return {
    name: assertValidNativeHostName(options.hostName),
    description: options.description ?? "Codex Firefox native host",
    path: resolve(options.launcherPath),
    type: "stdio",
    allowed_extensions: allowedExtensions,
  };
}

export function serializeFirefoxNativeManifest(manifest: FirefoxNativeManifest): string {
  if ("allowed_origins" in manifest) {
    throw new Error("Firefox native manifest must not include Chrome allowed_origins");
  }
  return `${JSON.stringify(manifest, null, 2)}\n`;
}
