export type ChromeParitySupportStatus = "implemented" | "firefox-substitute" | "unsupported";

export type ChromeParityPermissionDecision = {
  chromePermission: string;
  firefoxPermissions: readonly string[];
  status: ChromeParitySupportStatus;
  firefoxSurface: string;
  amoRisk: "low" | "medium" | "high";
  reason: string;
};

export const CHROME_ORIGINAL_PERMISSIONS = Object.freeze([
  "alarms",
  "bookmarks",
  "debugger",
  "downloads",
  "downloads.ui",
  "favicon",
  "history",
  "nativeMessaging",
  "notifications",
  "readingList",
  "scripting",
  "sessions",
  "storage",
  "tabGroups",
  "tabs",
  "topSites",
] as const);

export const CHROME_PARITY_PERMISSION_DECISIONS = Object.freeze<ChromeParityPermissionDecision[]>([
  {
    chromePermission: "alarms",
    firefoxPermissions: ["alarms"],
    status: "implemented",
    firefoxSurface: "browser.alarms heartbeat cleanup and native reconnect timers",
    amoRisk: "low",
    reason: "Firefox alarms are the direct WebExtension substitute for service-worker-safe periodic cleanup.",
  },
  {
    chromePermission: "bookmarks",
    firefoxPermissions: ["bookmarks"],
    status: "implemented",
    firefoxSurface: "BookmarksContext.listBookmarks",
    amoRisk: "medium",
    reason: "Used for explicit user-approved bookmark context only.",
  },
  {
    chromePermission: "debugger",
    firefoxPermissions: [],
    status: "firefox-substitute",
    firefoxSurface: "RemoteDebugBridge mapped BiDi/CDP subset",
    amoRisk: "high",
    reason: "Firefox WebExtensions do not expose Chrome debugger parity; raw debugger permission is rejected.",
  },
  {
    chromePermission: "downloads",
    firefoxPermissions: ["downloads"],
    status: "implemented",
    firefoxSurface: "DownloadsContext events and downloads.show/showDefaultFolder",
    amoRisk: "medium",
    reason: "Required for download event parity and user-visible download location substitutes.",
  },
  {
    chromePermission: "downloads.ui",
    firefoxPermissions: [],
    status: "firefox-substitute",
    firefoxSurface: "downloads.show and downloads.showDefaultFolder under downloads permission",
    amoRisk: "medium",
    reason: "Firefox has no separate downloads.ui manifest key; supported UI actions are covered by downloads.",
  },
  {
    chromePermission: "favicon",
    firefoxPermissions: [],
    status: "firefox-substitute",
    firefoxSurface: "tabs.Tab.favIconUrl normalized on tab payloads",
    amoRisk: "medium",
    reason: "Firefox exposes favicon URL through privileged tab metadata; no dedicated favicon permission is needed.",
  },
  {
    chromePermission: "history",
    firefoxPermissions: ["history"],
    status: "implemented",
    firefoxSurface: "HistoryContext.search",
    amoRisk: "medium",
    reason: "Used for explicit user-approved history queries.",
  },
  {
    chromePermission: "nativeMessaging",
    firefoxPermissions: ["nativeMessaging"],
    status: "implemented",
    firefoxSurface: "Firefox native messaging host bridge",
    amoRisk: "medium",
    reason: "Required for the local Codex bridge boundary.",
  },
  {
    chromePermission: "notifications",
    firefoxPermissions: [],
    status: "firefox-substitute",
    firefoxSurface: "popup status cards and native-port auth/status events",
    amoRisk: "medium",
    reason: "No product-approved OS notification path exists; avoid prompting for notifications until user-visible policy requires it.",
  },
  {
    chromePermission: "readingList",
    firefoxPermissions: [],
    status: "unsupported",
    firefoxSurface: "typed unsupported readingList result",
    amoRisk: "medium",
    reason: "No confirmed Firefox WebExtensions readingList API is available.",
  },
  {
    chromePermission: "scripting",
    firefoxPermissions: ["scripting"],
    status: "implemented",
    firefoxSurface: "ContentScriptInjector",
    amoRisk: "medium",
    reason: "Required for explicit user-approved page snapshot and cursor overlay injection.",
  },
  {
    chromePermission: "sessions",
    firefoxPermissions: [],
    status: "firefox-substitute",
    firefoxSurface: "BrowserActionSessionStore plus session grouping",
    amoRisk: "medium",
    reason: "Codex session ownership does not need closed-tab restore/value APIs; logical session state is safer.",
  },
  {
    chromePermission: "storage",
    firefoxPermissions: ["storage"],
    status: "implemented",
    firefoxSurface: "storage.local permission/status/session-group state",
    amoRisk: "low",
    reason: "Required for extension-local status, permission, and grouping metadata.",
  },
  {
    chromePermission: "tabGroups",
    firefoxPermissions: ["tabGroups"],
    status: "implemented",
    firefoxSurface: "NativeTabGroupsSessionPresenter with logical fallback",
    amoRisk: "medium",
    reason: "Required for native Firefox tab group session/deliverable presentation.",
  },
  {
    chromePermission: "tabs",
    firefoxPermissions: ["tabs"],
    status: "implemented",
    firefoxSurface: "tabs query/create/group metadata and favicon access",
    amoRisk: "medium",
    reason: "Required for tab control, metadata, and favicon URL parity.",
  },
  {
    chromePermission: "topSites",
    firefoxPermissions: ["topSites"],
    status: "implemented",
    firefoxSurface: "BookmarksContext.listTopSites",
    amoRisk: "medium",
    reason: "Firefox exposes topSites directly and the surface is user-gated.",
  },
] as const);

const FIREFOX_MANIFEST_PERMISSION_ORDER = Object.freeze([
  "nativeMessaging",
  "storage",
  "alarms",
  "scripting",
  "tabs",
  "history",
  "downloads",
  "bookmarks",
  "topSites",
  "tabGroups",
] as const);

export function createFirefoxManifestPermissionList(): string[] {
  const allowed = new Set(CHROME_PARITY_PERMISSION_DECISIONS.flatMap((decision) => [...decision.firefoxPermissions]));
  return FIREFOX_MANIFEST_PERMISSION_ORDER.filter((permission) => allowed.has(permission));
}

export function missingChromePermissionDecisions(): string[] {
  const decisions = new Set(CHROME_PARITY_PERMISSION_DECISIONS.map((decision) => decision.chromePermission));
  return CHROME_ORIGINAL_PERMISSIONS.filter((permission) => !decisions.has(permission));
}

export function unsupportedFirefoxManifestPermissions(manifestPermissions: readonly string[]): string[] {
  const allowed = new Set(createFirefoxManifestPermissionList());
  return manifestPermissions.filter((permission) => !allowed.has(permission));
}
