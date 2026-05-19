import { cloneLogicalGroup, reviveLogicalGroup, type LogicalSessionGroup } from "./logical-session-group.js";
import type { DeliverableBucket } from "./deliverable-group.js";

export const TAB_GROUPS_STORAGE_KEY = "TAB_GROUPS";

export type SessionGroupStorageDriver = {
  getItem(key: string): Promise<unknown>;
  setItem(key: string, value: unknown): Promise<void>;
};

export type StoredSessionGroupingState = {
  version: 1;
  groups: LogicalSessionGroup[];
  sessionGroups: Record<string, string>;
  sessionGroupTitles: Record<string, string>;
  deliverableGroupId?: string;
  deliverableBucket?: DeliverableBucket;
};

export type SessionGroupingSnapshot = {
  groups: LogicalSessionGroup[];
  sessionGroups: Map<string, string>;
  sessionGroupTitles: Map<string, string>;
  deliverableGroupId: string | null;
  deliverableBucket: DeliverableBucket | null;
};

export class InMemorySessionGroupStorage implements SessionGroupStorageDriver {
  readonly values = new Map<string, unknown>();

  async getItem(key: string): Promise<unknown> {
    return this.values.get(key);
  }

  async setItem(key: string, value: unknown): Promise<void> {
    this.values.set(key, value);
  }
}

export class SessionGroupStore {
  constructor(
    readonly storage: SessionGroupStorageDriver,
    readonly key = TAB_GROUPS_STORAGE_KEY,
  ) {}

  async load(): Promise<SessionGroupingSnapshot> {
    const stored = await this.storage.getItem(this.key);
    return reviveStoredState(stored);
  }

  async save(snapshot: SessionGroupingSnapshot): Promise<void> {
    await this.storage.setItem(this.key, serializeSnapshot(snapshot));
  }
}

export function emptySessionGroupingSnapshot(): SessionGroupingSnapshot {
  return {
    groups: [],
    sessionGroups: new Map(),
    sessionGroupTitles: new Map(),
    deliverableGroupId: null,
    deliverableBucket: null,
  };
}

export function serializeSnapshot(snapshot: SessionGroupingSnapshot): StoredSessionGroupingState {
  return {
    version: 1,
    groups: snapshot.groups.map(cloneLogicalGroup),
    sessionGroups: Object.fromEntries(snapshot.sessionGroups.entries()),
    sessionGroupTitles: Object.fromEntries(snapshot.sessionGroupTitles.entries()),
    ...(snapshot.deliverableGroupId ? { deliverableGroupId: snapshot.deliverableGroupId } : {}),
    ...(snapshot.deliverableBucket ? { deliverableBucket: cloneDeliverableBucket(snapshot.deliverableBucket) } : {}),
  };
}

export function reviveStoredState(stored: unknown): SessionGroupingSnapshot {
  if (!stored || typeof stored !== "object") {
    return emptySessionGroupingSnapshot();
  }

  const record = stored as {
    groups?: unknown[];
    sessionGroups?: Record<string, unknown>;
    sessionGroupTitles?: Record<string, unknown>;
    deliverableGroupId?: unknown;
    deliverableBucket?: unknown;
  };
  const groups = (Array.isArray(record.groups) ? record.groups : []).flatMap((group) => {
    const revived = reviveLogicalGroup(group);
    return revived ? [revived] : [];
  });
  const groupBySession = new Map(groups.map((group) => [group.sessionId, group.sessionId]));

  for (const [sessionId, groupId] of Object.entries(record.sessionGroups ?? {})) {
    if (typeof groupId === "string" && groups.some((group) => group.sessionId === groupId)) {
      groupBySession.set(sessionId, groupId);
    }
  }

  const titles = new Map<string, string>();
  for (const [sessionId, title] of Object.entries(record.sessionGroupTitles ?? {})) {
    const normalized = typeof title === "string" ? title.trim() : "";
    if (normalized) {
      titles.set(sessionId, normalized);
    }
  }

  return {
    groups,
    sessionGroups: groupBySession,
    sessionGroupTitles: titles,
    deliverableGroupId: typeof record.deliverableGroupId === "string" ? record.deliverableGroupId : null,
    deliverableBucket: reviveDeliverableBucket(record.deliverableBucket),
  };
}

function cloneDeliverableBucket(bucket: DeliverableBucket): DeliverableBucket {
  return {
    ...bucket,
    tabIds: [...bucket.tabIds],
  };
}

function reviveDeliverableBucket(value: unknown): DeliverableBucket | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const record = value as Partial<DeliverableBucket>;
  if (record.id !== "deliverable" || record.title !== "Codex deliverables" || !Array.isArray(record.tabIds)) {
    return null;
  }
  return {
    id: "deliverable",
    title: "Codex deliverables",
    tabIds: record.tabIds.filter((tabId): tabId is number => Number.isInteger(tabId) && tabId > 0).sort((a, b) => a - b),
    updatedAt: typeof record.updatedAt === "number" ? record.updatedAt : Date.now(),
  };
}
