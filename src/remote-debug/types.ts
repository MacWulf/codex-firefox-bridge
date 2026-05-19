export type RemoteDebugBridgeState =
  | "missing"
  | "starting"
  | "connected"
  | "disconnected"
  | "permission-denied"
  | "no-endpoint"
  | "connection-failed";

export type RemoteDebugEndpoint = {
  url: string;
  redacted: string;
  protocol: string;
  hostname: string;
  port: number | null;
};

export type RemoteDebugTarget = {
  targetId: string;
  tabId?: number;
  type: string;
  title?: string;
  url?: string;
  attached: boolean;
};

export type RemoteDebugEvent = {
  sessionId: string;
  targetId: string;
  tabId: number;
  method: string;
  payload: unknown;
  timestamp: number;
};

export type RemoteDebugFailure = {
  ok: false;
  code:
    | "unsupported"
    | "denied"
    | "no_endpoint"
    | "connection_failed"
    | "ownership_conflict"
    | "invalid_target"
    | "invalid_command"
    | "browser_error";
  message: string;
  endpoint?: string;
  sessionId?: string;
  targetId?: string;
  tabId?: number;
  command?: string;
  mappedCommand?: string;
  capabilityStatus?: "native-bidi" | "mapped-cdp" | "bridge-lifecycle" | "unsupported";
  hint?: string;
};

export type RemoteDebugSuccess =
  | { ok: true; status: "configured"; endpoint: RemoteDebugEndpoint }
  | { ok: true; status: "targets"; endpoint: RemoteDebugEndpoint; targets: RemoteDebugTarget[] }
  | { ok: true; status: "attached"; endpoint: RemoteDebugEndpoint; sessionId: string; targetId: string; tabId?: number }
  | { ok: true; status: "detached"; endpoint?: RemoteDebugEndpoint; sessionId: string; targetIds: string[] }
  | {
      ok: true;
      status: "command-sent";
      endpoint: RemoteDebugEndpoint;
      sessionId: string;
      targetId: string;
      command: string;
      mappedCommand?: string;
      capabilityStatus?: "native-bidi" | "mapped-cdp" | "bridge-lifecycle" | "unsupported";
      result: unknown;
    }
  | { ok: true; status: "event-forwarded"; endpoint: RemoteDebugEndpoint; sessionId: string; targetId: string; tabId: number };

export type RemoteDebugResult = RemoteDebugSuccess | RemoteDebugFailure;

export type RemoteDebugBridgeStatus = {
  state: RemoteDebugBridgeState;
  endpoint?: string;
  redactedEndpoint?: string;
  sessionCount: number;
  targetCount: number;
};
