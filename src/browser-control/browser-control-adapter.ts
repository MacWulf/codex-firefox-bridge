import { EventForwarder } from "./event-forwarder.js";
import { HeartbeatController } from "./heartbeat.js";
import { SessionRegistry } from "./session-registry.js";
import { normalizeBrowserError, unsupportedDebuggerCommand } from "./unsupported-surface.js";
import type { BrowserControlEvent, BrowserControlFailure, BrowserControlResult, SessionDiagnostics } from "./types.js";

export class BrowserControlAdapter {
  readonly registry = new SessionRegistry();
  readonly events = new EventForwarder();
  readonly heartbeat = new HeartbeatController(this.registry, this.events);

  async attach(sessionId: string, tabId: number, now = Date.now()): Promise<BrowserControlResult> {
    if (!Number.isInteger(tabId) || tabId <= 0) {
      return invalidTarget(sessionId, tabId);
    }

    const result = this.registry.attach(sessionId, tabId, now);
    if (!result.ok) {
      return result;
    }

    await this.events.forward({ sessionId, tabId, type: "browser.attached", payload: {} });
    return { ok: true, status: "attached", sessionId, tabId };
  }

  async detach(sessionId: string): Promise<BrowserControlResult> {
    const tabs = this.registry.detach(sessionId);
    await Promise.all(
      tabs.map((tabId) => this.events.forward({ sessionId, tabId, type: "browser.detached", payload: {} })),
    );
    return { ok: true, status: "detached", sessionId };
  }

  async heartbeatSession(sessionId: string, now = Date.now()): Promise<BrowserControlResult> {
    if (!this.heartbeat.heartbeat(sessionId, now)) {
      return { ok: false, code: "invalid_target", message: `Unknown session ${sessionId}`, sessionId };
    }
    return { ok: true, status: "heartbeat", sessionId };
  }

  async cleanupStale(now = Date.now(), staleAfterMs = 30_000): Promise<Array<{ sessionId: string; tabs: number[] }>> {
    return this.heartbeat.cleanup(now, staleAfterMs);
  }

  async forwardEvent(input: {
    sessionId: string;
    tabId: number;
    type?: string;
    payload?: unknown;
  }): Promise<BrowserControlEvent> {
    return this.events.forward(input);
  }

  sendCommand(command: string, sessionId?: string, tabId?: number): BrowserControlFailure {
    return unsupportedDebuggerCommand(command, sessionId, tabId);
  }

  markDroppedConnection(sessionId: string): BrowserControlFailure {
    this.registry.markDegraded(sessionId);
    return {
      ok: false,
      code: "dropped_connection",
      sessionId,
      message: `Browser-control channel dropped for session ${sessionId}`,
    };
  }

  denyDebuggingAccess(sessionId: string, tabId?: number): BrowserControlFailure {
    return {
      ok: false,
      code: "denied",
      sessionId,
      tabId,
      message: "Firefox debugging access was denied or unavailable",
      hint: "Enable the supported Firefox debug/remote-control path before requesting debugger-equivalent events.",
    };
  }

  normalizeError(error: unknown, sessionId?: string, tabId?: number): BrowserControlFailure {
    return normalizeBrowserError(error, { sessionId, tabId });
  }

  diagnostics(): SessionDiagnostics {
    return this.registry.diagnostics();
  }
}

function invalidTarget(sessionId: string, tabId: number): BrowserControlFailure {
  return {
    ok: false,
    code: "invalid_target",
    sessionId,
    tabId,
    message: `Invalid tab target ${tabId}`,
  };
}
