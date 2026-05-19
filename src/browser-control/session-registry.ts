import type { BrowserControlFailure, SessionDiagnostics } from "./types.js";

type SessionRecord = {
  sessionId: string;
  tabs: Set<number>;
  lastHeartbeatAt: number;
  degraded: boolean;
};

export class SessionRegistry {
  readonly #sessions = new Map<string, SessionRecord>();
  readonly #tabOwners = new Map<number, string>();

  attach(sessionId: string, tabId: number, now = Date.now()): { ok: true } | BrowserControlFailure {
    const existingOwner = this.#tabOwners.get(tabId);
    if (existingOwner && existingOwner !== sessionId) {
      return {
        ok: false,
        code: "ownership_conflict",
        message: `Tab ${tabId} is already owned by session ${existingOwner}`,
        sessionId,
        tabId,
      };
    }

    const session = this.#sessions.get(sessionId) ?? {
      sessionId,
      tabs: new Set<number>(),
      lastHeartbeatAt: now,
      degraded: false,
    };
    session.tabs.add(tabId);
    session.lastHeartbeatAt = now;
    this.#sessions.set(sessionId, session);
    this.#tabOwners.set(tabId, sessionId);
    return { ok: true };
  }

  detach(sessionId: string): number[] {
    const session = this.#sessions.get(sessionId);
    if (!session) {
      return [];
    }

    const tabs = [...session.tabs];
    for (const tabId of tabs) {
      this.#tabOwners.delete(tabId);
    }
    this.#sessions.delete(sessionId);
    return tabs;
  }

  detachTab(tabId: number): string | null {
    const sessionId = this.#tabOwners.get(tabId);
    if (!sessionId) {
      return null;
    }

    this.#tabOwners.delete(tabId);
    const session = this.#sessions.get(sessionId);
    session?.tabs.delete(tabId);
    if (session && session.tabs.size === 0) {
      this.#sessions.delete(sessionId);
    }
    return sessionId;
  }

  heartbeat(sessionId: string, now = Date.now()): boolean {
    const session = this.#sessions.get(sessionId);
    if (!session) {
      return false;
    }
    session.lastHeartbeatAt = now;
    session.degraded = false;
    return true;
  }

  cleanupStale(now = Date.now(), staleAfterMs = 30_000): Array<{ sessionId: string; tabs: number[] }> {
    const detached: Array<{ sessionId: string; tabs: number[] }> = [];
    for (const session of this.#sessions.values()) {
      if (now - session.lastHeartbeatAt <= staleAfterMs) {
        continue;
      }

      detached.push({ sessionId: session.sessionId, tabs: this.detach(session.sessionId) });
    }
    return detached;
  }

  markDegraded(sessionId: string): boolean {
    const session = this.#sessions.get(sessionId);
    if (!session) {
      return false;
    }
    session.degraded = true;
    return true;
  }

  ownerOf(tabId: number): string | null {
    return this.#tabOwners.get(tabId) ?? null;
  }

  tabsFor(sessionId: string): number[] {
    return [...(this.#sessions.get(sessionId)?.tabs ?? [])].sort((a, b) => a - b);
  }

  diagnostics(): SessionDiagnostics {
    return {
      sessions: [...this.#sessions.values()]
        .map((session) => ({
          sessionId: session.sessionId,
          tabs: [...session.tabs].sort((a, b) => a - b),
          lastHeartbeatAt: session.lastHeartbeatAt,
          degraded: session.degraded,
        }))
        .sort((a, b) => a.sessionId.localeCompare(b.sessionId)),
      tabOwners: [...this.#tabOwners.entries()]
        .map(([tabId, sessionId]) => ({ tabId, sessionId }))
        .sort((a, b) => a.tabId - b.tabId),
    };
  }
}
