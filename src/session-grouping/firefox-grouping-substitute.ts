import {
  DELIVERABLE_GROUP_ID,
  parseFinalizeTabs,
  removeDeliverableTabs,
  upsertDeliverableBucket,
  type DeliverableBucket,
  type FinalizeTabInput,
} from "./deliverable-group.js";
import { emptySessionGroupingSnapshot, SessionGroupStore, type SessionGroupingSnapshot } from "./group-store.js";
import {
  addTabToLogicalGroup,
  cloneLogicalGroup,
  createLogicalSessionGroup,
  invalidOrigin,
  notFound,
  removeTabFromLogicalGroup,
  renameLogicalGroup,
  transitionTabOrigin,
  type LogicalSessionGroup,
  type SessionGroupFailure,
  type SessionGroupResult,
} from "./logical-session-group.js";
import { LogicalOnlySessionGroupPresenter, type SessionGroupPresentation, type SessionGroupPresenter } from "./session-group-presenter.js";
import { isTabOrigin, type TabOrigin } from "./tab-origin.js";

export type SessionGroupingDiagnostics = {
  groups: LogicalSessionGroup[];
  deliverableBucket: DeliverableBucket | null;
  degraded: boolean;
  degradationReason?: string;
};

export class FirefoxGroupingSubstitute {
  readonly #groups = new Map<string, LogicalSessionGroup>();
  #sessionGroups = new Map<string, string>();
  #sessionGroupTitles = new Map<string, string>();
  #deliverableBucket: DeliverableBucket | null = null;
  #loaded = false;
  #degraded = false;
  #degradationReason: string | undefined;

  constructor(
    readonly store: SessionGroupStore,
    readonly presenter: SessionGroupPresenter = new LogicalOnlySessionGroupPresenter(),
  ) {}

  async ensureSessionGroup(input: {
    sessionId: string;
    tabId: number;
    origin: TabOrigin;
    title?: string;
    now?: number;
  }): Promise<SessionGroupResult<LogicalSessionGroup>> {
    await this.load();
    if (!isTabOrigin(input.origin)) {
      return invalidOrigin(input.sessionId, input.tabId, input.origin);
    }

    const existing = this.findGroup(input.sessionId);
    if (existing) {
      const added = addTabToLogicalGroup(existing, input.tabId, input.origin, input.now);
      if (!added.ok) {
        return added;
      }
      const titled = input.title ? renameLogicalGroup(added.value, input.title, input.now) : added.value;
      this.upsertGroup(titled);
      await this.persist();
      return { ok: true, value: cloneLogicalGroup(titled) };
    }

    const group = createLogicalSessionGroup({
      sessionId: input.sessionId,
      mainTabId: input.tabId,
      origin: input.origin,
      title: input.title ?? this.#sessionGroupTitles.get(input.sessionId),
      now: input.now,
    });
    this.upsertGroup(group);
    await this.persist();
    return { ok: true, value: cloneLogicalGroup(group) };
  }

  async addTab(sessionId: string, tabId: number, origin: TabOrigin, now = Date.now()): Promise<SessionGroupResult<LogicalSessionGroup>> {
    await this.load();
    const group = this.findGroup(sessionId);
    if (!group) {
      return notFound(sessionId, tabId);
    }
    const added = addTabToLogicalGroup(group, tabId, origin, now);
    if (!added.ok) {
      return added;
    }
    this.upsertGroup(added.value);
    await this.persist();
    return { ok: true, value: cloneLogicalGroup(added.value) };
  }

  async transitionOrigin(sessionId: string, tabId: number, origin: TabOrigin, now = Date.now()): Promise<SessionGroupResult<LogicalSessionGroup>> {
    await this.load();
    const group = this.findGroup(sessionId);
    if (!group) {
      return notFound(sessionId, tabId);
    }
    const transitioned = transitionTabOrigin(group, tabId, origin, now);
    if (!transitioned.ok) {
      return transitioned;
    }
    this.upsertGroup(transitioned.value);
    await this.persist();
    return { ok: true, value: cloneLogicalGroup(transitioned.value) };
  }

  async removeTab(sessionId: string, tabId: number, now = Date.now()): Promise<SessionGroupResult<LogicalSessionGroup | null>> {
    await this.load();
    const group = this.findGroup(sessionId);
    if (!group) {
      return { ok: true, value: null };
    }

    const removed = removeTabFromLogicalGroup(group, tabId, now);
    if (!removed.ok) {
      return removed;
    }
    if (removed.value) {
      this.upsertGroup(removed.value);
    } else {
      this.deleteGroup(sessionId);
    }
    await this.persist();
    return { ok: true, value: removed.value ? cloneLogicalGroup(removed.value) : null };
  }

  async finishSession(sessionId: string): Promise<SessionGroupResult<{ removedTabIds: number[] }>> {
    await this.load();
    const group = this.findGroup(sessionId);
    if (!group) {
      this.#sessionGroupTitles.delete(sessionId);
      await this.persist();
      return { ok: true, value: { removedTabIds: [] } };
    }

    const removedTabIds = [...group.tabIds];
    this.deleteGroup(sessionId);
    this.#sessionGroupTitles.delete(sessionId);
    await this.persist();
    return { ok: true, value: { removedTabIds } };
  }

  async setSessionGroupTitle(sessionId: string, title: string | undefined, now = Date.now()): Promise<SessionGroupResult<LogicalSessionGroup | null>> {
    await this.load();
    const normalized = title?.trim();
    if (normalized) {
      this.#sessionGroupTitles.set(sessionId, normalized);
    } else {
      this.#sessionGroupTitles.delete(sessionId);
    }

    const group = this.findGroup(sessionId);
    if (!group) {
      await this.persist();
      return { ok: true, value: null };
    }

    const renamed = renameLogicalGroup(group, normalized, now);
    this.upsertGroup(renamed);
    await this.persist();
    return { ok: true, value: cloneLogicalGroup(renamed) };
  }

  async finalizeTabs(
    sessionId: string,
    entries: FinalizeTabInput[],
    now = Date.now(),
  ): Promise<SessionGroupResult<{ deliverableTabIds: number[]; handoffTabIds: number[] }>> {
    await this.load();
    const group = this.findGroup(sessionId);
    if (!group) {
      return notFound(sessionId);
    }

    const parsed = parseFinalizeTabs(sessionId, new Set(group.tabIds), entries);
    if (!parsed.ok) {
      return parsed;
    }

    if (parsed.deliverableTabIds.length > 0) {
      this.#deliverableBucket = upsertDeliverableBucket(this.#deliverableBucket, parsed.deliverableTabIds, now);
      const remaining = removeDeliverableTabs(group, parsed.deliverableTabIds, now);
      if (remaining.tabIds.length === 0) {
        this.deleteGroup(sessionId);
      } else {
        this.upsertGroup(remaining);
      }
    }

    await this.persist();
    return {
      ok: true,
      value: {
        deliverableTabIds: parsed.deliverableTabIds,
        handoffTabIds: parsed.handoffTabIds,
      },
    };
  }

  async present(): Promise<SessionGroupResult<SessionGroupPresentation>> {
    await this.load();
    try {
      return {
        ok: true,
        value: await this.presenter.present({
          groups: [...this.#groups.values()].map(cloneLogicalGroup),
          deliverableBucket: this.#deliverableBucket,
        }),
      };
    } catch (error) {
      this.markDegraded(error);
      return {
        ok: false,
        code: "presenter_degraded",
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async syncPresentation(): Promise<SessionGroupResult<SessionGroupPresentation>> {
    return this.present();
  }

  async getSessionGroup(sessionId: string): Promise<LogicalSessionGroup | null> {
    await this.load();
    const group = this.findGroup(sessionId);
    return group ? cloneLogicalGroup(group) : null;
  }

  async cleanupMissingTabs(existingTabs: ReadonlySet<number>, now = Date.now()): Promise<void> {
    await this.load();
    for (const group of [...this.#groups.values()]) {
      const kept = group.tabIds.filter((tabId) => existingTabs.has(tabId));
      if (kept.length === 0) {
        this.deleteGroup(group.sessionId);
        continue;
      }
      const tabOrigins = Object.fromEntries(
        Object.entries(group.tabOrigins)
          .filter(([tabId]) => existingTabs.has(Number(tabId)))
          .map(([tabId, origin]) => [Number(tabId), origin]),
      );
      this.upsertGroup({
        ...group,
        tabIds: kept,
        mainTabId: kept.includes(group.mainTabId) ? group.mainTabId : kept[0],
        tabOrigins,
        updatedAt: now,
      });
    }
    if (this.#deliverableBucket) {
      this.#deliverableBucket = {
        ...this.#deliverableBucket,
        tabIds: this.#deliverableBucket.tabIds.filter((tabId) => existingTabs.has(tabId)),
        updatedAt: now,
      };
      if (this.#deliverableBucket.tabIds.length === 0) {
        this.#deliverableBucket = null;
      }
    }
    await this.persist();
  }

  diagnostics(): SessionGroupingDiagnostics {
    return {
      groups: [...this.#groups.values()].map(cloneLogicalGroup).sort((a, b) => a.sessionId.localeCompare(b.sessionId)),
      deliverableBucket: this.#deliverableBucket ? { ...this.#deliverableBucket, tabIds: [...this.#deliverableBucket.tabIds] } : null,
      degraded: this.#degraded,
      ...(this.#degradationReason ? { degradationReason: this.#degradationReason } : {}),
    };
  }

  async load(): Promise<void> {
    if (this.#loaded) {
      return;
    }
    try {
      this.applySnapshot(await this.store.load());
      this.#loaded = true;
    } catch (error) {
      this.applySnapshot(emptySessionGroupingSnapshot());
      this.#loaded = true;
      this.markDegraded(error);
    }
  }

  findGroup(sessionId: string): LogicalSessionGroup | null {
    const groupId = this.#sessionGroups.get(sessionId);
    return groupId ? (this.#groups.get(groupId) ?? null) : null;
  }

  private upsertGroup(group: LogicalSessionGroup): void {
    this.#groups.set(group.sessionId, cloneLogicalGroup(group));
    this.#sessionGroups.set(group.sessionId, group.sessionId);
    this.#sessionGroupTitles.set(group.sessionId, group.title);
  }

  private deleteGroup(sessionId: string): void {
    this.#groups.delete(sessionId);
    this.#sessionGroups.delete(sessionId);
  }

  private applySnapshot(snapshot: SessionGroupingSnapshot): void {
    this.#groups.clear();
    for (const group of snapshot.groups) {
      this.#groups.set(group.sessionId, cloneLogicalGroup(group));
    }
    this.#sessionGroups = new Map(snapshot.sessionGroups);
    this.#sessionGroupTitles = new Map(snapshot.sessionGroupTitles);
    this.#deliverableBucket = snapshot.deliverableBucket;
  }

  private async persist(): Promise<void> {
    try {
      await this.store.save({
        groups: [...this.#groups.values()].map(cloneLogicalGroup),
        sessionGroups: new Map(this.#sessionGroups),
        sessionGroupTitles: new Map(this.#sessionGroupTitles),
        deliverableGroupId: this.#deliverableBucket ? DELIVERABLE_GROUP_ID : null,
        deliverableBucket: this.#deliverableBucket,
      });
    } catch (error) {
      this.markDegraded(error);
    }
  }

  private markDegraded(error: unknown): void {
    this.#degraded = true;
    this.#degradationReason = error instanceof Error ? error.message : String(error);
  }
}
