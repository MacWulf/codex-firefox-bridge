export type BrowserControlResult =
  | { ok: true; status: "attached" | "detached" | "heartbeat" | "event-forwarded"; sessionId: string; tabId?: number }
  | BrowserControlFailure;

export type BrowserControlFailure = {
  ok: false;
  code: "ownership_conflict" | "unsupported" | "denied" | "invalid_target" | "dropped_connection" | "browser_error";
  message: string;
  sessionId?: string;
  tabId?: number;
  command?: string;
  hint?: string;
};

export type BrowserControlEvent = {
  sessionId: string;
  tabId: number;
  type: string;
  payload: unknown;
  timestamp: number;
};

export type SessionDiagnostics = {
  sessions: Array<{
    sessionId: string;
    tabs: number[];
    lastHeartbeatAt: number;
    degraded: boolean;
  }>;
  tabOwners: Array<{
    tabId: number;
    sessionId: string;
  }>;
};
