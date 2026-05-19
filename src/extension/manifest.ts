import { CURSOR_ASSET_PATH, FIREFOX_EXTENSION_GECKO_ID } from "./contracts.js";
import { assertValidGeckoId } from "./gecko-id.js";
import { createFirefoxManifestPermissionList } from "./chrome-parity-permissions.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export type FirefoxExtensionManifest = {
  manifest_version: 3;
  name: string;
  description: string;
  version: string;
  action: {
    default_popup: string;
    default_title: string;
  };
  background: {
    service_worker: string;
    type: "module";
    scripts?: string[];
  };
  permissions: string[];
  host_permissions: string[];
  browser_specific_settings: {
    gecko: {
      id: string;
      strict_min_version: string;
      data_collection_permissions: {
        required: ["none"];
      };
    };
  };
  web_accessible_resources: Array<{
    matches: string[];
    resources: string[];
  }>;
};

export function createFirefoxExtensionManifest(geckoId = FIREFOX_EXTENSION_GECKO_ID): FirefoxExtensionManifest {
  return {
    manifest_version: 3,
    name: "Codex Browser Bridge",
    description: "Use Codex with a local browser automation bridge.",
    version: readExtensionPackageVersion(),
    action: {
      default_popup: "popup.html",
      default_title: "Codex",
    },
    background: {
      service_worker: "background.js",
      type: "module",
    },
    permissions: createFirefoxManifestPermissionList(),
    host_permissions: ["<all_urls>"],
    browser_specific_settings: {
      gecko: {
        id: assertValidGeckoId(geckoId),
        strict_min_version: "142.0",
        data_collection_permissions: {
          required: ["none"],
        },
      },
    },
    web_accessible_resources: [
      {
        matches: ["<all_urls>"],
        resources: [CURSOR_ASSET_PATH],
      },
    ],
  };
}

function readExtensionPackageVersion(): string {
  const packageJsonPath = resolve(import.meta.dirname, "..", "..", "package.json");
  const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf8")) as { version?: unknown };
  return typeof packageJson.version === "string" && packageJson.version.trim() ? packageJson.version : "0.0.0";
}

export function serializeFirefoxExtensionManifest(manifest: FirefoxExtensionManifest): string {
  const text = JSON.stringify(manifest, null, 2);
  if (text.includes("update_url")) {
    throw new Error("Firefox extension manifest must not include Chrome update_url");
  }
  if (text.includes("\"debugger\"")) {
    throw new Error("Firefox extension manifest must not request Chrome debugger permission");
  }
  return `${text}\n`;
}
