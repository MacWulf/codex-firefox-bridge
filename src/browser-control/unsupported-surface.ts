import type { BrowserControlFailure } from "./types.js";

export function unsupportedDebuggerCommand(command: string, sessionId?: string, tabId?: number): BrowserControlFailure {
  return {
    ok: false,
    code: "unsupported",
    command,
    sessionId,
    tabId,
    message: `Firefox WebExtensions do not expose Chrome debugger command ${command}`,
    hint: "Use Firefox adapter capabilities or remote-debug/browser-tooling path instead of assuming chrome.debugger parity.",
  };
}

export function normalizeBrowserError(
  error: unknown,
  options: { sessionId?: string; tabId?: number; fallbackCode?: BrowserControlFailure["code"] } = {},
): BrowserControlFailure {
  return {
    ok: false,
    code: options.fallbackCode ?? "browser_error",
    sessionId: options.sessionId,
    tabId: options.tabId,
    message: error instanceof Error ? error.message : String(error),
  };
}
