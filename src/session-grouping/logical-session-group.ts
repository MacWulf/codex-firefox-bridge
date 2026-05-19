import { isTabOrigin, parseTabOrigin, type TabOrigin } from "./tab-origin.js";

export const DEFAULT_SESSION_GROUP_TITLE = "Codex";

export type LogicalSessionGroup = {
  sessionId: string;
  title: string;
  mainTabId: number;
  tabIds: number[];
  tabOrigins: Record<number, TabOrigin>;
  createdAt: number;
  updatedAt: number;
};

export type SessionGroupFailureCode =
  | "ownership_conflict"
  | "invalid_target"
  | "invalid_origin"
  | "not_found"
  | "storage_degraded"
  | "presenter_degraded";

export type SessionGroupFailure = {
  ok: false;
  code: SessionGroupFailureCode;
  message: string;
  sessionId?: string;
  tabId?: number;
};

export type SessionGroupResult<T> = { ok: true; value: T } | SessionGroupFailure;

export function createLogicalSessionGroup(input: {
  sessionId: string;
  mainTabId: number;
  origin: TabOrigin;
  title?: string;
  now?: number;
}): LogicalSessionGroup {
  assertValidTabId(input.mainTabId);
  const now = input.now ?? Date.now();
  return {
    sessionId: input.sessionId,
    title: normalizeTitle(input.title) ?? DEFAULT_SESSION_GROUP_TITLE,
    mainTabId: input.mainTabId,
    tabIds: [input.mainTabId],
    tabOrigins: { [input.mainTabId]: input.origin },
    createdAt: now,
    updatedAt: now,
  };
}

export function addTabToLogicalGroup(
  group: LogicalSessionGroup,
  tabId: number,
  origin: unknown,
  now = Date.now(),
): SessionGroupResult<LogicalSessionGroup> {
  if (!Number.isInteger(tabId) || tabId <= 0) {
    return invalidTarget(group.sessionId, tabId);
  }
  if (!isTabOrigin(origin)) {
    return invalidOrigin(group.sessionId, tabId, origin);
  }

  const existing = group.tabOrigins[tabId];
  if (existing && existing !== origin) {
    return {
      ok: false,
      code: "ownership_conflict",
      sessionId: group.sessionId,
      tabId,
      message: `Tab ${tabId} already has origin ${existing}; explicit transition required`,
    };
  }

  const tabIds = group.tabIds.includes(tabId) ? group.tabIds : [...group.tabIds, tabId].sort((a, b) => a - b);
  return {
    ok: true,
    value: {
      ...group,
      tabIds,
      tabOrigins: { ...group.tabOrigins, [tabId]: origin },
      updatedAt: now,
    },
  };
}

export function transitionTabOrigin(
  group: LogicalSessionGroup,
  tabId: number,
  origin: unknown,
  now = Date.now(),
): SessionGroupResult<LogicalSessionGroup> {
  if (!group.tabIds.includes(tabId)) {
    return notFound(group.sessionId, tabId);
  }
  if (!isTabOrigin(origin)) {
    return invalidOrigin(group.sessionId, tabId, origin);
  }
  return {
    ok: true,
    value: {
      ...group,
      tabOrigins: { ...group.tabOrigins, [tabId]: origin },
      updatedAt: now,
    },
  };
}

export function removeTabFromLogicalGroup(
  group: LogicalSessionGroup,
  tabId: number,
  now = Date.now(),
): SessionGroupResult<LogicalSessionGroup | null> {
  if (!group.tabIds.includes(tabId)) {
    return { ok: true, value: group };
  }

  const tabIds = group.tabIds.filter((id) => id !== tabId);
  if (tabIds.length === 0) {
    return { ok: true, value: null };
  }

  const { [tabId]: _removed, ...tabOrigins } = group.tabOrigins;
  return {
    ok: true,
    value: {
      ...group,
      mainTabId: group.mainTabId === tabId ? tabIds[0] : group.mainTabId,
      tabIds,
      tabOrigins,
      updatedAt: now,
    },
  };
}

export function renameLogicalGroup(
  group: LogicalSessionGroup,
  title: string | undefined,
  now = Date.now(),
): LogicalSessionGroup {
  return {
    ...group,
    title: normalizeTitle(title) ?? DEFAULT_SESSION_GROUP_TITLE,
    updatedAt: now,
  };
}

export function cloneLogicalGroup(group: LogicalSessionGroup): LogicalSessionGroup {
  return {
    ...group,
    tabIds: [...group.tabIds],
    tabOrigins: { ...group.tabOrigins },
  };
}

export function reviveLogicalGroup(value: unknown): LogicalSessionGroup | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const record = value as Partial<LogicalSessionGroup>;
  if (typeof record.sessionId !== "string" || !Number.isInteger(record.mainTabId)) {
    return null;
  }
  const tabIds = Array.isArray(record.tabIds)
    ? record.tabIds.filter((tabId): tabId is number => Number.isInteger(tabId) && tabId > 0)
    : [];
  if (tabIds.length === 0) {
    return null;
  }

  const tabOrigins: Record<number, TabOrigin> = {};
  for (const tabId of tabIds) {
    const origin = (record.tabOrigins as Record<number, unknown> | undefined)?.[tabId];
    tabOrigins[tabId] = isTabOrigin(origin) ? origin : "agent";
  }

  const uniqueTabIds = [...new Set(tabIds)].sort((a, b) => a - b);
  const fallbackMainTabId = uniqueTabIds[0];
  if (fallbackMainTabId == null) {
    return null;
  }
  const storedMainTabId = typeof record.mainTabId === "number" ? record.mainTabId : fallbackMainTabId;

  return {
    sessionId: record.sessionId,
    title: normalizeTitle(record.title) ?? DEFAULT_SESSION_GROUP_TITLE,
    mainTabId: uniqueTabIds.includes(storedMainTabId) ? storedMainTabId : fallbackMainTabId,
    tabIds: uniqueTabIds,
    tabOrigins,
    createdAt: typeof record.createdAt === "number" ? record.createdAt : Date.now(),
    updatedAt: typeof record.updatedAt === "number" ? record.updatedAt : Date.now(),
  };
}

export function assertValidTabId(tabId: number): void {
  if (!Number.isInteger(tabId) || tabId <= 0) {
    throw new Error(`Invalid tab target ${tabId}`);
  }
}

export function invalidTarget(sessionId: string, tabId: number): SessionGroupFailure {
  return {
    ok: false,
    code: "invalid_target",
    sessionId,
    tabId,
    message: `Invalid tab target ${tabId}`,
  };
}

export function invalidOrigin(sessionId: string, tabId: number, origin: unknown): SessionGroupFailure {
  return {
    ok: false,
    code: "invalid_origin",
    sessionId,
    tabId,
    message: `Invalid tab origin ${String(origin)}`,
  };
}

export function notFound(sessionId: string, tabId?: number): SessionGroupFailure {
  return {
    ok: false,
    code: "not_found",
    sessionId,
    tabId,
    message: tabId == null ? `Unknown session ${sessionId}` : `Unknown tab ${tabId} in session ${sessionId}`,
  };
}

function normalizeTitle(title: string | undefined): string | undefined {
  const normalized = title?.trim();
  return normalized ? normalized : undefined;
}

export { parseTabOrigin };
