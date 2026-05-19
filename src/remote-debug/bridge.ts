import { EventForwarder } from "../browser-control/event-forwarder.js";
import {
  getFirefoxDebuggerCapabilityMap,
  resolveFirefoxDebuggerCommand,
  type FirefoxDebuggerCapability,
} from "./cdp-bidi-command-map.js";
import { parseRemoteDebugEndpoint, redactRemoteDebugEndpoint } from "./endpoint.js";
import type {
  RemoteDebugBridgeState,
  RemoteDebugBridgeStatus,
  RemoteDebugEndpoint,
  RemoteDebugFailure,
  RemoteDebugResult,
  RemoteDebugTarget,
} from "./types.js";
import type { RemoteDebugTransport, RemoteDebugTransportEvent, RemoteDebugTransportSession } from "./transport.js";

type ActiveSession = {
  sessionId: string;
  target: RemoteDebugTarget;
  ownerTargetIds: string[];
  transport: RemoteDebugTransportSession;
  unsubscribe: () => void;
};

export class RemoteDebugBridge {
  readonly events = new EventForwarder();

  #endpoint: RemoteDebugEndpoint | null = null;
  #state: RemoteDebugBridgeState = "missing";
  #sessions = new Map<string, ActiveSession>();
  #targetOwners = new Map<string, string>();
  #knownTargets = new Map<string, RemoteDebugTarget>();

  constructor(private readonly transport: RemoteDebugTransport) {}

  configureEndpoint(rawEndpoint: string): RemoteDebugResult {
    const parsed = parseRemoteDebugEndpoint(rawEndpoint);
    if (!isEndpoint(parsed)) {
      this.#state = "permission-denied";
      return parsed;
    }

    this.#endpoint = parsed;
    this.#state = "starting";
    return { ok: true, status: "configured", endpoint: parsed };
  }

  getStatus(): RemoteDebugBridgeStatus {
    return {
      state: this.#state,
      endpoint: this.#endpoint?.redacted,
      redactedEndpoint: this.#endpoint?.redacted,
      sessionCount: this.#sessions.size,
      targetCount: new Set(Array.from(this.#sessions.values(), (session) => session.target.targetId)).size,
    };
  }

  getCapabilityMap(): readonly FirefoxDebuggerCapability[] {
    return getFirefoxDebuggerCapabilityMap();
  }

  async discoverTargets(): Promise<RemoteDebugResult> {
    const endpointResult = this.#requireEndpoint();
    if (!endpointResult.ok) {
      return endpointResult;
    }

    this.#state = "starting";
    try {
      const targets = await this.transport.discoverTargets(endpointResult.endpoint);
      this.#rememberTargets(targets);
      this.#state = "connected";
      return { ok: true, status: "targets", endpoint: endpointResult.endpoint, targets };
    } catch (error) {
      return this.#failConnection(error, endpointResult.endpoint, "discover targets");
    }
  }

  async attach(sessionId: string, targetId: string): Promise<RemoteDebugResult> {
    const endpointResult = this.#requireEndpoint();
    if (!endpointResult.ok) {
      return endpointResult;
    }

    const targetResult = await this.#resolveTarget(endpointResult.endpoint, targetId);
    if (!targetResult.ok) {
      return targetResult;
    }

    const target = targetResult.target;
    const owner = this.#targetOwners.get(targetId);
    if (owner && owner !== sessionId) {
      return {
        ok: false,
        code: "ownership_conflict",
        sessionId,
        targetId,
        message: `Target ${targetId} is already owned by session ${owner}`,
      };
    }

    const existing = this.#sessions.get(sessionId);
    if (owner === sessionId && existing) {
      return {
        ok: true,
        status: "attached",
        endpoint: endpointResult.endpoint,
        sessionId,
        targetId: existing.target.targetId,
        tabId: existing.target.tabId,
      };
    }

    if (existing?.target.targetId === targetId) {
      return { ok: true, status: "attached", endpoint: endpointResult.endpoint, sessionId, targetId, tabId: existing.target.tabId };
    }

    if (existing) {
      await this.detach(sessionId);
    }

    try {
      const transportSession = await this.transport.attachTarget(endpointResult.endpoint, target);
      const activeTarget = {
        ...target,
        targetId: transportSession.targetId,
        tabId: transportSession.tabId ?? target.tabId,
      };
      const ownerTargetIds = Array.from(new Set([targetId, activeTarget.targetId]));
      const unsubscribe = transportSession.onEvent((event) => void this.#forwardEvent(sessionId, activeTarget, event));
      this.#sessions.set(sessionId, {
        sessionId,
        target: activeTarget,
        ownerTargetIds,
        transport: transportSession,
        unsubscribe,
      });
      for (const ownerTargetId of ownerTargetIds) {
        this.#targetOwners.set(ownerTargetId, sessionId);
        this.#knownTargets.set(ownerTargetId, activeTarget);
      }
      this.#state = "connected";
      return {
        ok: true,
        status: "attached",
        endpoint: endpointResult.endpoint,
        sessionId,
        targetId: activeTarget.targetId,
        tabId: activeTarget.tabId,
      };
    } catch (error) {
      return this.#failConnection(error, endpointResult.endpoint, `attach target ${targetId}`, sessionId, targetId);
    }
  }

  async detach(sessionId: string): Promise<RemoteDebugResult> {
    const active = this.#sessions.get(sessionId);
    if (!active) {
      return { ok: true, status: "detached", sessionId, targetIds: [] };
    }

    this.#sessions.delete(sessionId);
    for (const ownerTargetId of active.ownerTargetIds) {
      this.#targetOwners.delete(ownerTargetId);
    }
    active.unsubscribe();

    try {
      await active.transport.detach();
    } catch (error) {
      return this.#failBrowser(error, "detach target", sessionId, active.target.targetId);
    }

    if (this.#sessions.size === 0) {
      this.#state = this.#endpoint ? "disconnected" : "missing";
    }

    return { ok: true, status: "detached", endpoint: this.#endpoint ?? undefined, sessionId, targetIds: [active.target.targetId] };
  }

  async sendCommand(sessionId: string, command: string, params?: Record<string, unknown>): Promise<RemoteDebugResult> {
    const endpoint = this.#endpoint;
    if (!endpoint) {
      this.#state = "no-endpoint";
      return {
        ok: false,
        code: "no_endpoint",
        message: "Remote debug endpoint is not configured.",
        sessionId,
        command,
        hint: "Configure a loopback endpoint before sending commands.",
      };
    }

    const active = this.#sessions.get(sessionId);
    if (!active) {
      return {
        ok: false,
        code: "invalid_target",
        sessionId,
        command,
        message: `Unknown remote debug session ${sessionId}`,
      };
    }

    const resolved = resolveFirefoxDebuggerCommand(active.target.targetId, command, params);
    if (!resolved.ok) {
      return {
        ok: false,
        code: resolved.code,
        sessionId,
        targetId: active.target.targetId,
        command,
        mappedCommand: resolved.mappedCommand,
        capabilityStatus: resolved.capabilityStatus,
        message: resolved.message,
        hint: resolved.hint,
      };
    }

    try {
      const result = await active.transport.send(resolved.command, resolved.params);
      return {
        ok: true,
        status: "command-sent",
        endpoint,
        sessionId,
        targetId: active.target.targetId,
        command,
        mappedCommand: resolved.command !== command ? resolved.command : undefined,
        capabilityStatus: resolved.capabilityStatus,
        result,
      };
    } catch (error) {
      return this.#failBrowser(error, `send command ${command}`, sessionId, active.target.targetId, command);
    }
  }

  async #forwardEvent(sessionId: string, target: RemoteDebugTarget, event: RemoteDebugTransportEvent): Promise<void> {
    const tabId = event.tabId ?? target.tabId ?? 0;
    await this.events.forward({
      sessionId,
      tabId,
      type: event.method,
      payload: {
        targetId: event.targetId,
        method: event.method,
        payload: event.payload ?? null,
      },
    });
  }

  #requireEndpoint(): { ok: true; endpoint: RemoteDebugEndpoint } | RemoteDebugFailure {
    if (!this.#endpoint) {
      this.#state = "no-endpoint";
      return {
        ok: false,
        code: "no_endpoint",
        message: "Remote debug endpoint is not configured.",
        hint: "Configure a loopback endpoint before discovery or attach.",
      };
    }

    return { ok: true, endpoint: this.#endpoint };
  }

  async #resolveTarget(endpoint: RemoteDebugEndpoint, targetId: string): Promise<{ ok: true; target: RemoteDebugTarget } | RemoteDebugFailure> {
    const known = this.#knownTargets.get(targetId);
    if (known) {
      return { ok: true, target: known };
    }

    try {
      const targets = await this.transport.discoverTargets(endpoint);
      this.#rememberTargets(targets);
      const target = targets.find((item) => item.targetId === targetId);
      if (!target) {
        return {
          ok: false,
          code: "invalid_target",
          targetId,
          message: `Unknown remote debug target ${targetId}`,
        };
      }

      return { ok: true, target };
    } catch (error) {
      return this.#failConnection(error, endpoint, `resolve target ${targetId}`, undefined, targetId);
    }
  }

  #rememberTargets(targets: RemoteDebugTarget[]): void {
    for (const target of targets) {
      this.#knownTargets.set(target.targetId, target);
    }
  }

  #failConnection(
    error: unknown,
    endpoint: RemoteDebugEndpoint,
    action: string,
    sessionId?: string,
    targetId?: string,
  ): RemoteDebugFailure {
    const permissionDenied = this.#isPermissionDenied(error);
    this.#state = permissionDenied ? "permission-denied" : "connection-failed";
    return {
      ok: false,
      code: permissionDenied ? "denied" : "connection_failed",
      message: permissionDenied ? "Remote debug access was denied." : `Remote debug bridge failed to ${action}.`,
      endpoint: redactRemoteDebugEndpoint(endpoint),
      sessionId,
      targetId,
      hint: "Use the Firefox Remote Agent loopback endpoint and avoid Chrome debugger assumptions.",
    };
  }

  #failBrowser(
    error: unknown,
    action: string,
    sessionId?: string,
    targetId?: string,
    command?: string,
  ): RemoteDebugFailure {
    return {
      ok: false,
      code: "browser_error",
      message: error instanceof Error ? error.message : `Remote debug bridge failed to ${action}.`,
      sessionId,
      targetId,
      command,
    };
  }

  #isPermissionDenied(error: unknown): boolean {
    if (!(error instanceof Error)) {
      return false;
    }

    return /permission|denied|eacces/i.test(error.message) || /eacces|eperm/i.test((error as { code?: string }).code ?? "");
  }
}

function isEndpoint(result: RemoteDebugEndpoint | RemoteDebugFailure): result is RemoteDebugEndpoint {
  return "url" in result;
}
