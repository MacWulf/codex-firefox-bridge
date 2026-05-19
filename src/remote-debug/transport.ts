import type { RemoteDebugEndpoint, RemoteDebugTarget } from "./types.js";

export type RemoteDebugTransportEvent = {
  targetId: string;
  method: string;
  payload?: unknown;
  tabId?: number;
};

export type RemoteDebugTransportSession = {
  sessionId: string;
  targetId: string;
  tabId?: number;
  send(command: string, params?: Record<string, unknown>): Promise<unknown>;
  detach(): Promise<void>;
  onEvent(listener: (event: RemoteDebugTransportEvent) => void): () => void;
};

export type RemoteDebugTransport = {
  discoverTargets(endpoint: RemoteDebugEndpoint): Promise<RemoteDebugTarget[]>;
  attachTarget(endpoint: RemoteDebugEndpoint, target: RemoteDebugTarget): Promise<RemoteDebugTransportSession>;
};

