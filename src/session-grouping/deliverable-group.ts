import { cloneLogicalGroup, type LogicalSessionGroup, type SessionGroupFailure } from "./logical-session-group.js";

export const DELIVERABLE_GROUP_ID = "deliverable";
export const DELIVERABLE_GROUP_TITLE = "Codex deliverables";

export type FinalizeTabStatus = "handoff" | "deliverable";

export type FinalizeTabInput = {
  tabId: number;
  status: FinalizeTabStatus;
};

export type DeliverableBucket = {
  id: typeof DELIVERABLE_GROUP_ID;
  title: typeof DELIVERABLE_GROUP_TITLE;
  tabIds: number[];
  updatedAt: number;
};

export function parseFinalizeTabs(
  sessionId: string,
  knownTabs: ReadonlySet<number>,
  entries: FinalizeTabInput[],
): { ok: true; deliverableTabIds: number[]; handoffTabIds: number[] } | SessionGroupFailure {
  const seen = new Set<number>();
  const deliverableTabIds: number[] = [];
  const handoffTabIds: number[] = [];

  for (const entry of entries) {
    if (!Number.isInteger(entry.tabId) || entry.tabId <= 0) {
      return invalidFinalize(sessionId, entry.tabId, `Invalid tab target ${entry.tabId}`);
    }
    if (!knownTabs.has(entry.tabId)) {
      return invalidFinalize(sessionId, entry.tabId, `finalizeTabs cannot keep unknown tab ${entry.tabId}`);
    }
    if (seen.has(entry.tabId)) {
      return invalidFinalize(sessionId, entry.tabId, `finalizeTabs received duplicate tab ${entry.tabId}`);
    }
    if (entry.status !== "handoff" && entry.status !== "deliverable") {
      return invalidFinalize(sessionId, entry.tabId, `Invalid finalize status ${String(entry.status)}`);
    }

    seen.add(entry.tabId);
    if (entry.status === "deliverable") {
      deliverableTabIds.push(entry.tabId);
    } else {
      handoffTabIds.push(entry.tabId);
    }
  }

  return {
    ok: true,
    deliverableTabIds: deliverableTabIds.sort((a, b) => a - b),
    handoffTabIds: handoffTabIds.sort((a, b) => a - b),
  };
}

export function upsertDeliverableBucket(
  current: DeliverableBucket | null,
  tabIds: number[],
  now = Date.now(),
): DeliverableBucket {
  const merged = new Set([...(current?.tabIds ?? []), ...tabIds]);
  return {
    id: DELIVERABLE_GROUP_ID,
    title: DELIVERABLE_GROUP_TITLE,
    tabIds: [...merged].sort((a, b) => a - b),
    updatedAt: now,
  };
}

export function removeDeliverableTabs(group: LogicalSessionGroup, tabIds: number[], now = Date.now()): LogicalSessionGroup {
  const removed = new Set(tabIds);
  const remaining = group.tabIds.filter((tabId) => !removed.has(tabId));
  const tabOrigins = Object.fromEntries(
    Object.entries(group.tabOrigins)
      .filter(([tabId]) => !removed.has(Number(tabId)))
      .map(([tabId, origin]) => [Number(tabId), origin]),
  );
  return {
    ...cloneLogicalGroup(group),
    tabIds: remaining,
    mainTabId: remaining.includes(group.mainTabId) ? group.mainTabId : (remaining[0] ?? group.mainTabId),
    tabOrigins,
    updatedAt: now,
  };
}

function invalidFinalize(sessionId: string, tabId: number, message: string): SessionGroupFailure {
  return {
    ok: false,
    code: "invalid_target",
    sessionId,
    tabId,
    message,
  };
}
