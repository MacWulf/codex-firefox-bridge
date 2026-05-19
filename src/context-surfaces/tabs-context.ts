import { ok } from "./unsupported-context.js";

export type TabSessionMetadata = {
  sessionId: string;
  sessionTitle?: string;
  sessionOrigin?: string;
};

export type NormalizedTabContext = {
  id?: number;
  windowId?: number;
  title?: string;
  url?: string;
  favIconUrl?: string;
  lastAccessed?: number;
  lastOpened?: number;
  active?: boolean;
  sessionId?: string;
  sessionTitle?: string;
  sessionOrigin?: string;
};

export type TabLike = {
  id?: unknown;
  windowId?: unknown;
  title?: unknown;
  url?: unknown;
  favIconUrl?: unknown;
  lastAccessed?: unknown;
  lastOpened?: unknown;
  active?: unknown;
};

export function normalizeTabRecord(input: unknown, metadata?: TabSessionMetadata): NormalizedTabContext {
  if (!input || typeof input !== "object") {
    return metadata ? { ...metadata } : {};
  }

  const record = input as TabLike;
  const tab: NormalizedTabContext = {};
  if (Number.isInteger(record.id) && (record.id as number) > 0) {
    tab.id = record.id as number;
  }
  if (Number.isInteger(record.windowId) && (record.windowId as number) >= 0) {
    tab.windowId = record.windowId as number;
  }
  const title = normalizeText(record.title);
  if (title) {
    tab.title = title;
  }
  const url = normalizeText(record.url);
  if (url) {
    tab.url = url;
  }
  const favIconUrl = normalizeText(record.favIconUrl);
  if (favIconUrl) {
    tab.favIconUrl = favIconUrl;
  }
  const lastAccessed = normalizeTime(record.lastAccessed);
  if (lastAccessed != null) {
    tab.lastAccessed = lastAccessed;
  }
  const lastOpened = normalizeTime(record.lastOpened);
  if (lastOpened != null) {
    tab.lastOpened = lastOpened;
  }
  if (typeof record.active === "boolean") {
    tab.active = record.active;
  }

  return metadata ? { ...tab, ...metadata } : tab;
}

export function normalizeTabs(input: unknown, metadataByTabId?: ReadonlyMap<number, TabSessionMetadata>): NormalizedTabContext[] {
  const records = Array.isArray(input) ? input : [];
  return records
    .map((item) => {
      const tab = normalizeTabRecord(item);
      const metadata = tab.id != null ? metadataByTabId?.get(tab.id) : undefined;
      return metadata ? { ...tab, ...metadata } : tab;
    })
    .sort((left, right) => compareTabContext(left, right));
}

export function activeTabsByWindow(tabs: readonly NormalizedTabContext[]): Map<number, NormalizedTabContext> {
  const byWindow = new Map<number, NormalizedTabContext>();
  for (const tab of tabs) {
    if (tab.windowId == null) {
      continue;
    }
    const existing = byWindow.get(tab.windowId);
    if (!existing || isBetterActiveCandidate(tab, existing)) {
      byWindow.set(tab.windowId, tab);
    }
  }
  return byWindow;
}

export class TabsContext {
  normalize(input: unknown, metadataByTabId?: ReadonlyMap<number, TabSessionMetadata>) {
    return ok(normalizeTabs(input, metadataByTabId));
  }

  activeByWindow(input: unknown, metadataByTabId?: ReadonlyMap<number, TabSessionMetadata>) {
    return ok(activeTabsByWindow(normalizeTabs(input, metadataByTabId)));
  }
}

function normalizeText(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const text = value.trim();
  return text.length > 0 ? text : undefined;
}

function normalizeTime(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function compareTabContext(left: NormalizedTabContext, right: NormalizedTabContext): number {
  const leftTime = left.lastAccessed ?? left.lastOpened ?? 0;
  const rightTime = right.lastAccessed ?? right.lastOpened ?? 0;
  if (leftTime !== rightTime) {
    return rightTime - leftTime;
  }
  if ((left.id ?? 0) !== (right.id ?? 0)) {
    return (left.id ?? 0) - (right.id ?? 0);
  }
  return (left.title ?? "").localeCompare(right.title ?? "");
}

function isBetterActiveCandidate(left: NormalizedTabContext, right: NormalizedTabContext): boolean {
  if (left.active !== right.active) {
    return left.active === true;
  }
  return compareTabContext(left, right) < 0;
}
