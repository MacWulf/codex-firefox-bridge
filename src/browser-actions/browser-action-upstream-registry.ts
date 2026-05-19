export type BrowserActionSupportStatus = "implemented" | "alias" | "firefox-substitute" | "unsupported";

export type BrowserActionRegistryEntry = {
  command: string;
  status: BrowserActionSupportStatus;
  firefoxCommand?: string;
  upstreamBasis: string;
  note: string;
};

const CHROME_HANDLER_BASIS =
  ".analysis/artifacts/codex_extracted/background.js: Chrome browser handler methods and native JSON-RPC registration";

export const UPSTREAM_BROWSER_ACTION_REGISTRY = Object.freeze<BrowserActionRegistryEntry[]>([
  { command: "ping", status: "implemented", upstreamBasis: CHROME_HANDLER_BASIS, note: "Chrome handler returns pong." },
  {
    command: "startSession",
    status: "implemented",
    upstreamBasis: CHROME_HANDLER_BASIS,
    note: "Starts logical browser-control session.",
  },
  {
    command: "finishSession",
    status: "implemented",
    upstreamBasis: CHROME_HANDLER_BASIS,
    note: "Finishes session and releases tracked tabs.",
  },
  { command: "trackTab", status: "alias", firefoxCommand: "attachTab", upstreamBasis: CHROME_HANDLER_BASIS, note: "Tracks a tab in session ownership." },
  {
    command: "untrackTab",
    status: "alias",
    firefoxCommand: "detachTab",
    upstreamBasis: CHROME_HANDLER_BASIS,
    note: "Releases one tracked tab.",
  },
  {
    command: "getTabs",
    status: "firefox-substitute",
    firefoxCommand: "getTabsContext",
    upstreamBasis: CHROME_HANDLER_BASIS,
    note: "Returns tabs owned by one session.",
  },
  {
    command: "getUserTabs",
    status: "firefox-substitute",
    firefoxCommand: "getTabsContext",
    upstreamBasis: CHROME_HANDLER_BASIS,
    note: "Returns normalized user tabs through Firefox tabs API.",
  },
  {
    command: "getUserHistory",
    status: "alias",
    firefoxCommand: "getHistory",
    upstreamBasis: CHROME_HANDLER_BASIS,
    note: "Maps query/from/to/limit to Firefox history.search options.",
  },
  {
    command: "downloads.onCreated/onChanged",
    status: "implemented",
    firefoxCommand: "DownloadsContext.onDownloadChange",
    upstreamBasis: CHROME_HANDLER_BASIS,
    note: "Forwards Firefox download created/changed events through the upstream onDownloadChange method.",
  },
  {
    command: "showDownload",
    status: "firefox-substitute",
    firefoxCommand: "downloads.show",
    upstreamBasis: `${CHROME_HANDLER_BASIS}; original manifest requested downloads.ui`,
    note: "Closest Firefox substitute for downloads.ui: reveal a specific downloaded file in the platform file manager.",
  },
  {
    command: "showDefaultDownloadsFolder",
    status: "firefox-substitute",
    firefoxCommand: "downloads.showDefaultFolder",
    upstreamBasis: `${CHROME_HANDLER_BASIS}; original manifest requested downloads.ui`,
    note: "Closest Firefox substitute for downloads.ui: open the default downloads folder without a separate downloads.ui permission.",
  },
  {
    command: "claimUserTab",
    status: "firefox-substitute",
    firefoxCommand: "attachTab",
    upstreamBasis: CHROME_HANDLER_BASIS,
    note: "Claims an existing user tab into session ownership.",
  },
  {
    command: "createTab",
    status: "firefox-substitute",
    firefoxCommand: "tabs.create",
    upstreamBasis: CHROME_HANDLER_BASIS,
    note: "Creates an agent-owned Firefox tab, about:blank by default.",
  },
  {
    command: "finalizeTabs",
    status: "firefox-substitute",
    firefoxCommand: "session grouping finalize",
    upstreamBasis: CHROME_HANDLER_BASIS,
    note: "Keeps handoff tabs and records deliverable tabs using Firefox grouping substitute.",
  },
  {
    command: "nameSession",
    status: "firefox-substitute",
    firefoxCommand: "session grouping title",
    upstreamBasis: CHROME_HANDLER_BASIS,
    note: "Stores the session group title.",
  },
  {
    command: "moveMouse",
    status: "firefox-substitute",
    firefoxCommand: "AGENT_CURSOR_STATE",
    upstreamBasis: CHROME_HANDLER_BASIS,
    note: "Moves the content-script cursor overlay with normalized cursor state.",
  },
  {
    command: "notifyCursorArrived",
    status: "alias",
    firefoxCommand: "cursorArrived",
    upstreamBasis: CHROME_HANDLER_BASIS,
    note: "Correlates content-script cursor arrival with session tab ownership.",
  },
  {
    command: "getInfo",
    status: "firefox-substitute",
    firefoxCommand: "runtime.getManifest",
    upstreamBasis: CHROME_HANDLER_BASIS,
    note: "Returns extension info with Firefox identity.",
  },
  {
    command: "executeCdp",
    status: "firefox-substitute",
    firefoxCommand: "RemoteDebugBridge.sendCommand",
    upstreamBasis: CHROME_HANDLER_BASIS,
    note: "Routes only mapped BiDi/CDP-safe commands when a remote debug bridge is injected.",
  },
  {
    command: "click/typeText/selectOption/scrollPage/navigate/fillForm/submitPage/uploadFile",
    status: "firefox-substitute",
    firefoxCommand: "browser.scripting.executeScript page interaction adapter",
    upstreamBasis: CHROME_HANDLER_BASIS,
    note: "Hands-off page primitives run only in session-owned tabs with confirmation and user-presence gates.",
  },
  {
    command: "executeUnhandledCommand",
    status: "unsupported",
    upstreamBasis: CHROME_HANDLER_BASIS,
    note: "Fails closed instead of pretending unsupported Chrome-only command parity.",
  },
]);

export function getBrowserActionRegistry(): readonly BrowserActionRegistryEntry[] {
  return UPSTREAM_BROWSER_ACTION_REGISTRY;
}

export function normalizeUpstreamSessionId(record: Record<string, unknown>): unknown {
  return record.sessionId ?? record.session_id;
}

export function normalizeUpstreamTurnId(record: Record<string, unknown>): unknown {
  return record.turnId ?? record.turn_id;
}

export function isUnsafeClaimUrl(url: unknown): boolean {
  if (typeof url !== "string") {
    return false;
  }
  const normalized = url.toLowerCase();
  return (
    normalized.startsWith("chrome://") ||
    normalized.startsWith("edge://") ||
    normalized.startsWith("about:addons") ||
    normalized.startsWith("about:config") ||
    normalized.startsWith("about:preferences") ||
    normalized.startsWith("moz-extension://")
  );
}
