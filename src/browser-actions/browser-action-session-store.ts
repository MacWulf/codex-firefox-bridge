import { HIDDEN_CURSOR_STATE, type CursorState } from "../extension/contracts.js";
import type { BrowserActionSessionSnapshot } from "./browser-action-types.js";

type BrowserActionSessionRecord = {
  sessionId: string;
  isRunning: boolean;
  currentTurnId: string | null;
  lastHeartbeatAt: number;
  tabIds: Set<number>;
  cursorState: CursorState;
};

export class BrowserActionSessionStore {
  readonly #sessions = new Map<string, BrowserActionSessionRecord>();

  has(sessionId: string): boolean {
    return this.#sessions.has(sessionId);
  }

  start(sessionId: string, now = Date.now(), turnId: string | null = null): BrowserActionSessionSnapshot {
    const record = this.#sessions.get(sessionId) ?? this.#create(sessionId, now);
    if (turnId !== null && turnId !== record.currentTurnId) {
      record.cursorState = { ...HIDDEN_CURSOR_STATE, sessionId, turnId, isVisible: false };
    }
    record.isRunning = true;
    record.currentTurnId = turnId ?? record.currentTurnId;
    record.lastHeartbeatAt = now;
    this.#sessions.set(sessionId, record);
    return this.#snapshot(record);
  }

  finish(sessionId: string): BrowserActionSessionSnapshot | null {
    const record = this.#sessions.get(sessionId);
    if (!record) {
      return null;
    }
    this.#sessions.delete(sessionId);
    return this.#snapshot(record, false);
  }

  heartbeat(sessionId: string, now = Date.now()): BrowserActionSessionSnapshot | null {
    const record = this.#sessions.get(sessionId);
    if (!record) {
      return null;
    }
    record.lastHeartbeatAt = now;
    record.isRunning = true;
    return this.#snapshot(record);
  }

  attachTab(sessionId: string, tabId: number, now = Date.now()): BrowserActionSessionSnapshot | null {
    const record = this.#sessions.get(sessionId);
    if (!record) {
      return null;
    }
    record.tabIds.add(tabId);
    record.lastHeartbeatAt = now;
    return this.#snapshot(record);
  }

  detachTab(sessionId: string, tabId: number): BrowserActionSessionSnapshot | null {
    const record = this.#sessions.get(sessionId);
    if (!record) {
      return null;
    }
    record.tabIds.delete(tabId);
    return this.#snapshot(record);
  }

  setCursorState(sessionId: string, state: CursorState): BrowserActionSessionSnapshot | null {
    const record = this.#sessions.get(sessionId);
    if (!record) {
      return null;
    }
    record.cursorState = state;
    return this.#snapshot(record);
  }

  snapshot(sessionId: string): BrowserActionSessionSnapshot | null {
    const record = this.#sessions.get(sessionId);
    return record ? this.#snapshot(record) : null;
  }

  cleanupStale(now = Date.now(), staleAfterMs = 30_000): BrowserActionSessionSnapshot[] {
    const stale = [...this.#sessions.values()].filter((record) => now - record.lastHeartbeatAt > staleAfterMs);
    for (const record of stale) {
      this.#sessions.delete(record.sessionId);
    }
    return stale.map((record) => this.#snapshot(record, false)).sort((left, right) => left.sessionId.localeCompare(right.sessionId));
  }

  #create(sessionId: string, now: number): BrowserActionSessionRecord {
    return {
      sessionId,
      isRunning: false,
      currentTurnId: null,
      lastHeartbeatAt: now,
      tabIds: new Set<number>(),
      cursorState: HIDDEN_CURSOR_STATE,
    };
  }

  #snapshot(record: BrowserActionSessionRecord, isRunning = record.isRunning): BrowserActionSessionSnapshot {
    return {
      sessionId: record.sessionId,
      isRunning,
      currentTurnId: record.currentTurnId,
      lastHeartbeatAt: record.lastHeartbeatAt,
      tabIds: [...record.tabIds].sort((left, right) => left - right),
      cursorState: record.cursorState,
    };
  }
}
