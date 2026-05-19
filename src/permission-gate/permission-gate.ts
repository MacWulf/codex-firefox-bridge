import { permissionDenied, type SurfaceFailure } from "../context-surfaces/unsupported-context.js";
import { appendAuditEntry } from "./audit-log.js";
import {
  evaluatePermissionRequest,
  normalizeOrigin,
  type PermissionDecision,
  type PermissionGateState,
  type PermissionRequest,
  type PermissionSurface,
} from "./permission-policy.js";
import { PermissionStore, type PermissionStorageArea } from "./permission-store.js";

export type PermissionGateOptions = {
  storage?: PermissionStorageArea;
  now?: () => number;
};

export type PermissionStatus = {
  state: PermissionGateState;
  activeOrigin?: string;
};

export class PermissionGate {
  readonly #store: PermissionStore;
  readonly #now: () => number;

  constructor(options: PermissionGateOptions = {}) {
    this.#store = new PermissionStore(options.storage);
    this.#now = options.now ?? (() => Date.now());
  }

  async ensureAllowed(request: PermissionRequest): Promise<{ ok: true } | SurfaceFailure> {
    const state = await this.#store.read();
    const evaluation = evaluatePermissionRequest(state, request);
    await this.#store.write(
      appendAuditEntry(state, {
        surface: request.surface,
        decision: evaluation.decision,
        reason: evaluation.reason,
        ...(evaluation.origin ? { origin: evaluation.origin } : {}),
        timestamp: this.#now(),
      }),
    );
    if (evaluation.decision !== "allow") {
      return evaluation.failure ?? permissionDenied(request.surface, "Permission denied.", { reason: evaluation.reason });
    }
    return { ok: true };
  }

  async setOriginDecision(url: string, decision: PermissionDecision): Promise<PermissionGateState> {
    const origin = normalizeOrigin(url);
    if (origin == null) {
      const state = await this.#store.read();
      return this.#store.write(
        appendAuditEntry(state, {
          surface: "site",
          decision: "deny",
          reason: "invalid_or_internal_origin",
          timestamp: this.#now(),
        }),
      );
    }
    const state = await this.#store.read();
    return this.#store.write({
      ...appendAuditEntry(state, {
        surface: "site",
        decision,
        reason: `origin_${decision}`,
        origin,
        timestamp: this.#now(),
      }),
      origins: {
        ...state.origins,
        [origin]: { decision, updatedAt: this.#now() },
      },
    });
  }

  async setSurfaceDecision(surface: PermissionSurface, decision: PermissionDecision): Promise<PermissionGateState> {
    const state = await this.#store.read();
    return this.#store.write({
      ...appendAuditEntry(state, {
        surface,
        decision,
        reason: `surface_${decision}`,
        timestamp: this.#now(),
      }),
      surfaces: {
        ...state.surfaces,
        [surface]: { decision, updatedAt: this.#now() },
      },
    });
  }

  async revokeOrigin(url: string): Promise<PermissionGateState> {
    const origin = normalizeOrigin(url);
    const state = await this.#store.read();
    if (origin == null) {
      return state;
    }
    const origins = { ...state.origins };
    delete origins[origin];
    return this.#store.write({
      ...appendAuditEntry(state, {
        surface: "site",
        decision: "deny",
        reason: "origin_revoked",
        origin,
        timestamp: this.#now(),
      }),
      origins,
    });
  }

  async status(activeUrl?: string | null): Promise<PermissionStatus> {
    return {
      state: await this.#store.read(),
      ...(normalizeOrigin(activeUrl) ? { activeOrigin: normalizeOrigin(activeUrl) ?? undefined } : {}),
    };
  }

  async clear(): Promise<void> {
    await this.#store.clear();
  }
}
