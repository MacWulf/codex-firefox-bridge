import type { DeliverableBucket } from "./deliverable-group.js";
import type { LogicalSessionGroup } from "./logical-session-group.js";
import { LogicalOnlySessionGroupPresenter, type SessionGroupPresentation, type SessionGroupPresenter } from "./session-group-presenter.js";

export type FirefoxTabGroupColor = "grey" | "red" | "yellow" | "green" | "pink" | "purple" | "cyan" | "orange" | "blue";

export const CHROME_SESSION_GROUP_COLORS: FirefoxTabGroupColor[] = ["grey", "red", "yellow", "green", "pink", "purple", "cyan", "orange"];
export const CHROME_DELIVERABLE_GROUP_COLOR: FirefoxTabGroupColor = "blue";
export const CHROME_TAB_GROUP_COLLAPSED = false;

export type FirefoxTabGroup = {
  id?: number;
  title?: string;
  color?: FirefoxTabGroupColor | string;
  collapsed?: boolean;
};

export type FirefoxTabGroupsApi = {
  get?: (groupId: number) => Promise<unknown>;
  query?: (queryInfo?: Record<string, unknown>) => Promise<unknown[]>;
  update?: (groupId: number, updateProperties: Record<string, unknown>) => Promise<unknown>;
  onCreated?: { addListener?: (listener: (group: unknown) => void) => void };
  onMoved?: { addListener?: (listener: (group: unknown) => void) => void };
  onRemoved?: { addListener?: (listener: (group: unknown) => void) => void };
  onUpdated?: { addListener?: (listener: (group: unknown) => void) => void };
};

export type FirefoxTabRecord = {
  id?: number;
  groupId?: number;
};

export type FirefoxTabsGroupingApi = {
  group?: (options: { tabIds: number | number[]; groupId?: number; createProperties?: Record<string, unknown>; windowId?: number }) => Promise<number>;
  ungroup?: (tabIds: number | number[]) => Promise<void>;
  query?: (queryInfo?: Record<string, unknown>) => Promise<FirefoxTabRecord[]>;
};

export type NativeTabGroupsPresenterDeps = {
  tabGroups?: FirefoxTabGroupsApi;
  tabs?: FirefoxTabsGroupingApi;
  fallback?: SessionGroupPresenter;
};

type NativeGroupRecord = {
  key: string;
  groupId: number;
  tabIds: number[];
};

export function hasNativeTabGroupsCapability(deps: NativeTabGroupsPresenterDeps): boolean {
  return (
    typeof deps.tabGroups?.get === "function" &&
    typeof deps.tabGroups.query === "function" &&
    typeof deps.tabGroups.update === "function" &&
    typeof deps.tabs?.group === "function" &&
    typeof deps.tabs.ungroup === "function" &&
    typeof deps.tabs.query === "function"
  );
}

export function sessionGroupColor(sessionId: string): FirefoxTabGroupColor {
  let hash = 0;
  for (let index = 0; index < sessionId.length; index += 1) {
    hash = (hash * 31 + sessionId.charCodeAt(index)) >>> 0;
  }
  return CHROME_SESSION_GROUP_COLORS[hash % CHROME_SESSION_GROUP_COLORS.length] ?? CHROME_SESSION_GROUP_COLORS[0];
}

export class NativeTabGroupsSessionPresenter implements SessionGroupPresenter {
  readonly #fallback: SessionGroupPresenter;
  readonly #records = new Map<string, NativeGroupRecord>();
  #syncChain: Promise<void> = Promise.resolve();

  constructor(private readonly deps: NativeTabGroupsPresenterDeps) {
    this.#fallback = deps.fallback ?? new LogicalOnlySessionGroupPresenter();
  }

  async present(input: {
    groups: LogicalSessionGroup[];
    deliverableBucket: DeliverableBucket | null;
  }): Promise<SessionGroupPresentation> {
    const run = this.#syncChain.catch(() => undefined).then(() => this.#presentNow(input));
    this.#syncChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async #presentNow(input: {
    groups: LogicalSessionGroup[];
    deliverableBucket: DeliverableBucket | null;
  }): Promise<SessionGroupPresentation> {
    if (!hasNativeTabGroupsCapability(this.deps)) {
      return this.#fallbackWithReason(input, "Firefox tabGroups capability is unavailable.");
    }

    try {
      const desiredKeys = new Set(input.groups.map((group) => sessionKey(group.sessionId)));
      if (input.deliverableBucket) {
        desiredKeys.add(deliverableKey());
      }
      await this.#cleanupMissingGroups(desiredKeys);

      const sessions = [];
      for (const group of input.groups) {
        const color = sessionGroupColor(group.sessionId);
        const nativeGroupId = await this.#ensureNativeGroup({
          key: sessionKey(group.sessionId),
          tabIds: group.tabIds,
          title: group.title,
          color,
          collapsed: CHROME_TAB_GROUP_COLLAPSED,
        });
        sessions.push({
          sessionId: group.sessionId,
          title: group.title,
          tabIds: [...group.tabIds],
          origins: { ...group.tabOrigins },
          color,
          collapsed: CHROME_TAB_GROUP_COLLAPSED,
          nativeGroupId,
        });
      }

      const deliverables = input.deliverableBucket
        ? await this.#presentDeliverables(input.deliverableBucket)
        : null;

      await this.#trimNativeGroups();

      return {
        capability: "native-tab-groups",
        degraded: false,
        sessions: sessions.sort((a, b) => a.sessionId.localeCompare(b.sessionId)),
        deliverables,
      };
    } catch (error) {
      return this.#fallbackWithReason(input, error instanceof Error ? error.message : String(error));
    }
  }

  async #presentDeliverables(bucket: DeliverableBucket): Promise<NonNullable<SessionGroupPresentation["deliverables"]>> {
    const nativeGroupId = await this.#ensureNativeGroup({
      key: deliverableKey(),
      tabIds: bucket.tabIds,
      title: bucket.title,
      color: CHROME_DELIVERABLE_GROUP_COLOR,
      collapsed: CHROME_TAB_GROUP_COLLAPSED,
    });
    return {
      title: bucket.title,
      tabIds: [...bucket.tabIds],
      color: CHROME_DELIVERABLE_GROUP_COLOR,
      collapsed: CHROME_TAB_GROUP_COLLAPSED,
      nativeGroupId,
    };
  }

  async #ensureNativeGroup(input: {
    key: string;
    tabIds: number[];
    title: string;
    color: FirefoxTabGroupColor;
    collapsed: boolean;
  }): Promise<number> {
    const tabIds = normalizeTabIds(input.tabIds);
    if (tabIds.length === 0) {
      await this.#cleanupRecord(input.key);
      throw new Error(`Cannot create a Firefox tab group without tabs for ${input.key}.`);
    }

    const existing = await this.#resolveExistingRecord(input.key, tabIds);
    const groupOptions = existing ? { tabIds, groupId: existing.groupId } : { tabIds };
    const groupId = await this.deps.tabs!.group!(groupOptions);
    if (!Number.isInteger(groupId)) {
      throw new Error("Firefox tabs.group did not return a groupId.");
    }

    await this.deps.tabGroups!.update!(groupId, {
      title: input.title,
      color: input.color,
      collapsed: input.collapsed,
    });

    this.#records.set(input.key, { key: input.key, groupId, tabIds });
    return groupId;
  }

  async #resolveExistingRecord(key: string, tabIds: number[]): Promise<NativeGroupRecord | null> {
    const stored = this.#records.get(key);
    if (stored && (await this.#groupExists(stored.groupId))) {
      return stored;
    }

    const restoredGroupId = await this.#findCurrentGroupId(key, tabIds);
    if (restoredGroupId == null) {
      this.#records.delete(key);
      return null;
    }

    const record = { key, groupId: restoredGroupId, tabIds };
    this.#records.set(key, record);
    return record;
  }

  async #findCurrentGroupId(key: string, tabIds: number[]): Promise<number | null> {
    const desired = new Set(tabIds);
    const reservedGroupIds = new Set(
      [...this.#records.values()]
        .filter((record) => record.key !== key)
        .map((record) => record.groupId),
    );
    const counts = new Map<number, number>();
    for (const tab of await this.#queryTabs({})) {
      const tabId = tab.id;
      if (!isValidTabId(tabId) || !desired.has(tabId)) {
        continue;
      }
      if (!isNativeGroupId(tab.groupId)) {
        continue;
      }
      if (reservedGroupIds.has(tab.groupId)) {
        continue;
      }
      counts.set(tab.groupId, (counts.get(tab.groupId) ?? 0) + 1);
    }

    let bestGroupId: number | null = null;
    let bestCount = 0;
    for (const [groupId, count] of counts.entries()) {
      if (count > bestCount) {
        bestGroupId = groupId;
        bestCount = count;
      }
    }
    return bestGroupId;
  }

  async #groupExists(groupId: number): Promise<boolean> {
    try {
      await this.deps.tabGroups!.get!(groupId);
      return true;
    } catch {
      return false;
    }
  }

  async #cleanupMissingGroups(desiredKeys: ReadonlySet<string>): Promise<void> {
    for (const key of [...this.#records.keys()]) {
      if (!desiredKeys.has(key)) {
        await this.#cleanupRecord(key);
      }
    }
  }

  async #cleanupRecord(key: string): Promise<void> {
    const record = this.#records.get(key);
    if (!record) {
      return;
    }
    const currentTabIds = await this.#tabIdsInGroup(record);
    if (currentTabIds.length > 0) {
      await this.deps.tabs!.ungroup!(currentTabIds.length === 1 ? currentTabIds[0] : currentTabIds);
    }
    this.#records.delete(key);
  }

  async #trimNativeGroups(): Promise<void> {
    for (const record of this.#records.values()) {
      const desired = new Set(record.tabIds);
      const stale = (await this.#tabIdsInGroup(record)).filter((tabId) => !desired.has(tabId));
      if (stale.length > 0) {
        await this.deps.tabs!.ungroup!(stale.length === 1 ? stale[0] : stale);
      }
    }
  }

  async #tabIdsInGroup(record: NativeGroupRecord): Promise<number[]> {
    return (await this.#queryTabs({ groupId: record.groupId }))
      .map((tab) => tab.id)
      .filter(isValidTabId)
      .sort((a, b) => a - b);
  }

  async #queryTabs(queryInfo: Record<string, unknown>): Promise<FirefoxTabRecord[]> {
    const tabs = await this.deps.tabs!.query!(queryInfo);
    return Array.isArray(tabs) ? tabs : [];
  }

  async #fallbackWithReason(
    input: { groups: LogicalSessionGroup[]; deliverableBucket: DeliverableBucket | null },
    reason: string,
  ): Promise<SessionGroupPresentation> {
    const fallback = await this.#fallback.present(input);
    return {
      ...fallback,
      degraded: true,
      reason,
    };
  }
}

function sessionKey(sessionId: string): string {
  return `session:${sessionId}`;
}

function deliverableKey(): string {
  return "deliverable";
}

function normalizeTabIds(tabIds: number[]): number[] {
  return [...new Set(tabIds.filter((tabId) => Number.isInteger(tabId) && tabId > 0))].sort((a, b) => a - b);
}

function isValidTabId(tabId: unknown): tabId is number {
  return typeof tabId === "number" && Number.isInteger(tabId) && tabId > 0;
}

function isNativeGroupId(groupId: unknown): groupId is number {
  return typeof groupId === "number" && Number.isInteger(groupId) && groupId >= 0;
}
