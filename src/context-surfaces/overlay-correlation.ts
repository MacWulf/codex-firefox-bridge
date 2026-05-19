import { normalizeCursorState, type CursorState } from "../extension/contracts.js";
import { invalidTarget, ok, validationError, type SurfaceResult } from "./unsupported-context.js";

export type AgentCursorStateMessage = {
  sessionId: string | null;
  turnId: string | null;
  isVisible: boolean;
  cursor: CursorState["cursor"];
};

export type AgentCursorArrivedMessage = {
  sessionId: string;
  turnId: string;
  moveSequence: number;
  tabId?: number;
};

export type CorrelatedOverlayEvent = AgentCursorArrivedMessage & {
  ownerSessionId: string | null;
  overlayVisible: boolean;
};

export type OverlayOwnerLookup = (tabId: number) => string | null;

export function normalizeOverlayPing(message: unknown): SurfaceResult<{ ok: true }> {
  if (!message || typeof message !== "object" || (message as { type?: unknown }).type !== "CONTENT_PING") {
    return validationError("overlay", "content ping payload is invalid");
  }
  return ok({ ok: true });
}

export function normalizeAgentCursorState(message: unknown): SurfaceResult<AgentCursorStateMessage> {
  if (!message || typeof message !== "object") {
    return validationError("overlay", "cursor state payload is invalid");
  }

  const record = message as Record<string, unknown>;
  const state = normalizeCursorState(record.state);
  if (!state.sessionId || !state.turnId) {
    return validationError("overlay", "cursor state needs sessionId and turnId");
  }
  return ok(state);
}

export function normalizeAgentCursorArrived(message: unknown): SurfaceResult<AgentCursorArrivedMessage> {
  if (!message || typeof message !== "object") {
    return validationError("overlay", "cursor arrived payload is invalid");
  }

  const record = message as Record<string, unknown>;
  if (typeof record.sessionId !== "string" || typeof record.turnId !== "string" || !Number.isInteger(record.moveSequence)) {
    return validationError("overlay", "cursor arrived needs sessionId, turnId, and moveSequence");
  }

  return ok({
    sessionId: record.sessionId,
    turnId: record.turnId,
    moveSequence: record.moveSequence as number,
    ...(typeof record.tabId === "number" && Number.isInteger(record.tabId) ? { tabId: record.tabId } : {}),
  });
}

export function correlateOverlayEvent(input: AgentCursorArrivedMessage, ownerLookup: OverlayOwnerLookup): SurfaceResult<CorrelatedOverlayEvent> {
  if (!Number.isInteger(input.moveSequence)) {
    return invalidTarget("overlay", input.moveSequence);
  }

  return ok({
    ...input,
    ownerSessionId: typeof input.tabId === "number" ? ownerLookup(input.tabId) : null,
    overlayVisible: true,
  });
}

export type OverlayRootState = {
  created: boolean;
  duplicateBlocked: boolean;
  reachable: boolean;
  locationKey: string | null;
};

export class OverlayRootTracker {
  #seenLocationKey: string | null = null;
  #created = false;

  ensure(locationKey: string): OverlayRootState {
    if (!this.#created) {
      this.#created = true;
      this.#seenLocationKey = locationKey;
      return { created: true, duplicateBlocked: false, reachable: true, locationKey };
    }

    const duplicateBlocked = this.#seenLocationKey === locationKey;
    this.#seenLocationKey = locationKey;
    return { created: false, duplicateBlocked, reachable: true, locationKey };
  }

  recordNavigation(locationKey: string): OverlayRootState {
    this.#seenLocationKey = locationKey;
    return { created: false, duplicateBlocked: false, reachable: true, locationKey };
  }
}
