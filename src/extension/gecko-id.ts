export function assertValidGeckoId(value: string): string {
  const geckoId = value.trim();
  if (!geckoId) {
    throw new Error("Firefox Gecko extension ID is required");
  }

  if (!isValidGeckoId(geckoId)) {
    throw new Error(`Invalid Firefox Gecko extension ID: ${value}`);
  }

  return geckoId;
}

export function isValidGeckoId(value: string): boolean {
  const trimmed = value.trim();
  return /^[^@\s]+@[^@\s]+$/u.test(trimmed) || /^\{[0-9a-fA-F-]{36}\}$/u.test(trimmed);
}

export function readGeckoIdFromExtensionManifest(manifest: unknown): string | null {
  if (!manifest || typeof manifest !== "object") {
    return null;
  }

  const settings = (manifest as { browser_specific_settings?: unknown }).browser_specific_settings;
  if (!settings || typeof settings !== "object") {
    return null;
  }

  const gecko = (settings as { gecko?: unknown }).gecko;
  if (!gecko || typeof gecko !== "object") {
    return null;
  }

  const id = (gecko as { id?: unknown }).id;
  return typeof id === "string" ? assertValidGeckoId(id) : null;
}

export function createFirefoxExtensionManifestFragment(geckoId: string): {
  browser_specific_settings: { gecko: { id: string } };
  permissions: ["nativeMessaging"];
} {
  return {
    browser_specific_settings: {
      gecko: {
        id: assertValidGeckoId(geckoId),
      },
    },
    permissions: ["nativeMessaging"],
  };
}
