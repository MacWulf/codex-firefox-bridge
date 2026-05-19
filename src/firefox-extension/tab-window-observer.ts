type EventHook<Args extends unknown[]> = {
  addListener?: (listener: (...args: Args) => void) => void;
  removeListener?: (listener: (...args: Args) => void) => void;
};

export type FirefoxTabsObserverApi = {
  query?: (queryInfo?: Record<string, unknown>) => Promise<unknown[]>;
  onActivated?: EventHook<[unknown]>;
  onCreated?: EventHook<[unknown]>;
  onUpdated?: EventHook<[number, unknown, unknown]>;
  onRemoved?: EventHook<[number, unknown]>;
  onReplaced?: EventHook<[number, number]>;
  onAttached?: EventHook<[number, unknown]>;
  onDetached?: EventHook<[number, unknown]>;
};

export type FirefoxWindowsObserverApi = {
  WINDOW_ID_NONE?: number;
  onCreated?: EventHook<[unknown]>;
  onFocusChanged?: EventHook<[number]>;
  onRemoved?: EventHook<[number]>;
};

export type BrowserLifecycleEventType =
  | "browser.tabActivated"
  | "browser.tabCreated"
  | "browser.tabUpdated"
  | "browser.tabRemoved"
  | "browser.tabReplaced"
  | "browser.tabAttached"
  | "browser.tabDetached"
  | "browser.windowCreated"
  | "browser.windowFocusChanged"
  | "browser.windowRemoved";

export type BrowserLifecycleBlockedState =
  | { blocked: false }
  | { blocked: true; reason: "private" | "internal" | "unsupported"; urlScheme?: string };

export type BrowserLifecycleEvent = {
  type: BrowserLifecycleEventType;
  source: "chrome-port" | "firefox-substitute";
  timestamp: number;
  tabId?: number;
  windowId?: number;
  previousTabId?: number;
  openerTabId?: number;
  addedTabId?: number;
  removedTabId?: number;
  focused?: boolean;
  blocked?: BrowserLifecycleBlockedState;
};

export type ActiveTabSnapshot = {
  activeTabIds: number[];
  activeTabIdByWindowId: Record<number, number>;
};

export type TabWindowObserverDependencies = {
  tabsApi?: FirefoxTabsObserverApi;
  windowsApi?: FirefoxWindowsObserverApi;
  onActiveTabsChanged?: (tabIds: number[]) => void | Promise<void>;
  onLifecycleEvent?: (event: BrowserLifecycleEvent) => void | Promise<void>;
  now?: () => number;
};

type TabIdentity = {
  tabId: number;
  windowId: number;
  openerTabId?: number;
  active?: boolean;
  blocked: BrowserLifecycleBlockedState;
};

export class TabWindowObserver {
  readonly #tabsApi?: FirefoxTabsObserverApi;
  readonly #windowsApi?: FirefoxWindowsObserverApi;
  readonly #onActiveTabsChanged: (tabIds: number[]) => void | Promise<void>;
  readonly #onLifecycleEvent: (event: BrowserLifecycleEvent) => void | Promise<void>;
  readonly #now: () => number;
  readonly #activeTabIds = new Set<number>();
  readonly #activeTabIdByWindowId = new Map<number, number>();
  #listenersRegistered = false;

  readonly #handleTabActivated = (activeInfo: unknown): void => {
    const tabId = readPositiveInteger((activeInfo as { tabId?: unknown } | null)?.tabId);
    const windowId = readWindowId((activeInfo as { windowId?: unknown } | null)?.windowId);
    if (tabId === undefined || windowId === undefined) {
      return;
    }
    this.#setWindowActiveTab(windowId, tabId);
    this.#emit({ type: "browser.tabActivated", tabId, windowId });
  };

  readonly #handleTabCreated = (tab: unknown): void => {
    const identity = normalizeTabIdentity(tab);
    if (!identity) {
      return;
    }
    if (identity.active === true) {
      this.#setWindowActiveTab(identity.windowId, identity.tabId);
    }
    this.#emit({
      type: "browser.tabCreated",
      tabId: identity.tabId,
      windowId: identity.windowId,
      ...(identity.openerTabId !== undefined ? { openerTabId: identity.openerTabId } : {}),
      blocked: identity.blocked,
    });
  };

  readonly #handleTabUpdated = (tabId: number, _changeInfo: unknown, tab: unknown): void => {
    const identity = normalizeTabIdentity({ ...(typeof tab === "object" && tab ? tab : {}), id: tabId });
    this.#emit({
      type: "browser.tabUpdated",
      tabId,
      ...(identity?.windowId !== undefined ? { windowId: identity.windowId } : {}),
      ...(identity?.blocked ? { blocked: identity.blocked } : {}),
    });
  };

  readonly #handleTabRemoved = (tabId: number, removeInfo: unknown): void => {
    const windowId = readWindowId((removeInfo as { windowId?: unknown } | null)?.windowId);
    this.#removeActiveTab(tabId, windowId);
    this.#emit({
      type: "browser.tabRemoved",
      tabId,
      ...(windowId !== undefined ? { windowId } : {}),
    });
    void this.refreshActiveTabs();
  };

  readonly #handleTabReplaced = (addedTabId: number, removedTabId: number): void => {
    const changed = new Set<number>([removedTabId, addedTabId]);
    this.#activeTabIds.delete(removedTabId);
    for (const [windowId, tabId] of [...this.#activeTabIdByWindowId.entries()]) {
      if (tabId === removedTabId) {
        this.#activeTabIdByWindowId.delete(windowId);
      }
    }
    this.#publishChangedTabs(changed);
    this.#emit({ type: "browser.tabReplaced", addedTabId, removedTabId, previousTabId: removedTabId });
    void this.refreshActiveTabs();
  };

  readonly #handleTabAttached = (tabId: number, attachInfo: unknown): void => {
    const windowId = readWindowId((attachInfo as { newWindowId?: unknown } | null)?.newWindowId);
    this.#emit({
      type: "browser.tabAttached",
      tabId,
      ...(windowId !== undefined ? { windowId } : {}),
    });
    void this.refreshActiveTabs();
  };

  readonly #handleTabDetached = (tabId: number, detachInfo: unknown): void => {
    const windowId = readWindowId((detachInfo as { oldWindowId?: unknown } | null)?.oldWindowId);
    this.#removeActiveTab(tabId, windowId);
    this.#emit({
      type: "browser.tabDetached",
      tabId,
      ...(windowId !== undefined ? { windowId } : {}),
    });
    void this.refreshActiveTabs();
  };

  readonly #handleWindowCreated = (window: unknown): void => {
    const windowId = readWindowId((window as { id?: unknown } | null)?.id);
    this.#emit({
      type: "browser.windowCreated",
      ...(windowId !== undefined ? { windowId } : {}),
      ...(typeof (window as { focused?: unknown } | null)?.focused === "boolean" ? { focused: (window as { focused: boolean }).focused } : {}),
    });
    void this.refreshActiveTabs();
  };

  readonly #handleWindowFocusChanged = (windowId: number): void => {
    const none = this.#windowsApi?.WINDOW_ID_NONE ?? -1;
    this.#emit({ type: "browser.windowFocusChanged", windowId, focused: windowId !== none });
    if (windowId !== none) {
      void this.refreshActiveTabs();
    }
  };

  readonly #handleWindowRemoved = (windowId: number): void => {
    const previousTabId = this.#activeTabIdByWindowId.get(windowId);
    if (previousTabId !== undefined) {
      this.#removeActiveTab(previousTabId, windowId);
    }
    this.#emit({ type: "browser.windowRemoved", windowId, ...(previousTabId !== undefined ? { previousTabId } : {}) });
    void this.refreshActiveTabs();
  };

  constructor(deps: TabWindowObserverDependencies = {}) {
    this.#tabsApi = deps.tabsApi;
    this.#windowsApi = deps.windowsApi;
    this.#onActiveTabsChanged = deps.onActiveTabsChanged ?? (() => {});
    this.#onLifecycleEvent = deps.onLifecycleEvent ?? (() => {});
    this.#now = deps.now ?? (() => Date.now());
  }

  async initialize(): Promise<void> {
    this.#registerEventListeners();
    await this.refreshActiveTabs();
  }

  dispose(): void {
    if (!this.#listenersRegistered) {
      return;
    }
    this.#listenersRegistered = false;
    this.#tabsApi?.onActivated?.removeListener?.(this.#handleTabActivated);
    this.#tabsApi?.onCreated?.removeListener?.(this.#handleTabCreated);
    this.#tabsApi?.onUpdated?.removeListener?.(this.#handleTabUpdated);
    this.#tabsApi?.onRemoved?.removeListener?.(this.#handleTabRemoved);
    this.#tabsApi?.onReplaced?.removeListener?.(this.#handleTabReplaced);
    this.#tabsApi?.onAttached?.removeListener?.(this.#handleTabAttached);
    this.#tabsApi?.onDetached?.removeListener?.(this.#handleTabDetached);
    this.#windowsApi?.onCreated?.removeListener?.(this.#handleWindowCreated);
    this.#windowsApi?.onFocusChanged?.removeListener?.(this.#handleWindowFocusChanged);
    this.#windowsApi?.onRemoved?.removeListener?.(this.#handleWindowRemoved);
  }

  isObserved(tabId: number): boolean {
    return this.#activeTabIds.has(tabId);
  }

  snapshot(): ActiveTabSnapshot {
    return {
      activeTabIds: [...this.#activeTabIds].sort((left, right) => left - right),
      activeTabIdByWindowId: Object.fromEntries([...this.#activeTabIdByWindowId.entries()].sort(([left], [right]) => left - right)),
    };
  }

  async refreshActiveTabs(): Promise<void> {
    if (!this.#tabsApi?.query) {
      return;
    }
    const tabs = await this.#tabsApi.query({ active: true });
    this.#setActiveTabs(tabs.flatMap((tab) => {
      const identity = normalizeTabIdentity(tab);
      return identity ? [identity] : [];
    }));
  }

  #registerEventListeners(): void {
    if (this.#listenersRegistered) {
      return;
    }
    this.#listenersRegistered = true;
    this.#tabsApi?.onActivated?.addListener?.(this.#handleTabActivated);
    this.#tabsApi?.onCreated?.addListener?.(this.#handleTabCreated);
    this.#tabsApi?.onUpdated?.addListener?.(this.#handleTabUpdated);
    this.#tabsApi?.onRemoved?.addListener?.(this.#handleTabRemoved);
    this.#tabsApi?.onReplaced?.addListener?.(this.#handleTabReplaced);
    this.#tabsApi?.onAttached?.addListener?.(this.#handleTabAttached);
    this.#tabsApi?.onDetached?.addListener?.(this.#handleTabDetached);
    this.#windowsApi?.onCreated?.addListener?.(this.#handleWindowCreated);
    this.#windowsApi?.onFocusChanged?.addListener?.(this.#handleWindowFocusChanged);
    this.#windowsApi?.onRemoved?.addListener?.(this.#handleWindowRemoved);
  }

  #setActiveTabs(tabs: TabIdentity[]): void {
    const nextTabIds = new Set<number>();
    const nextByWindow = new Map<number, number>();
    for (const tab of tabs) {
      nextTabIds.add(tab.tabId);
      nextByWindow.set(tab.windowId, tab.tabId);
    }
    const changed = diffSets(this.#activeTabIds, nextTabIds);
    this.#activeTabIds.clear();
    for (const tabId of nextTabIds) {
      this.#activeTabIds.add(tabId);
    }
    this.#activeTabIdByWindowId.clear();
    for (const [windowId, tabId] of nextByWindow) {
      this.#activeTabIdByWindowId.set(windowId, tabId);
    }
    this.#publishChangedTabs(changed);
  }

  #setWindowActiveTab(windowId: number, tabId: number): void {
    const changed = new Set<number>();
    const previousTabId = this.#activeTabIdByWindowId.get(windowId);
    if (previousTabId !== undefined && previousTabId !== tabId) {
      this.#activeTabIds.delete(previousTabId);
      changed.add(previousTabId);
    }
    this.#activeTabIdByWindowId.set(windowId, tabId);
    if (!this.#activeTabIds.has(tabId)) {
      this.#activeTabIds.add(tabId);
      changed.add(tabId);
    }
    this.#publishChangedTabs(changed);
  }

  #removeActiveTab(tabId: number, windowId?: number): void {
    const changed = new Set<number>();
    if (this.#activeTabIds.delete(tabId)) {
      changed.add(tabId);
    }
    if (windowId !== undefined && this.#activeTabIdByWindowId.get(windowId) === tabId) {
      this.#activeTabIdByWindowId.delete(windowId);
    }
    for (const [knownWindowId, activeTabId] of [...this.#activeTabIdByWindowId.entries()]) {
      if (activeTabId === tabId) {
        this.#activeTabIdByWindowId.delete(knownWindowId);
      }
    }
    this.#publishChangedTabs(changed);
  }

  #publishChangedTabs(tabIds: ReadonlySet<number>): void {
    const changed = [...tabIds].sort((left, right) => left - right);
    if (changed.length === 0) {
      return;
    }
    void Promise.resolve(this.#onActiveTabsChanged(changed)).catch(() => {});
  }

  #emit(event: Omit<BrowserLifecycleEvent, "source" | "timestamp">): void {
    void Promise.resolve(this.#onLifecycleEvent({ ...event, source: "chrome-port", timestamp: this.#now() })).catch(() => {});
  }
}

export function normalizeTabIdentity(input: unknown): TabIdentity | null {
  if (!input || typeof input !== "object") {
    return null;
  }
  const record = input as Record<string, unknown>;
  const tabId = readPositiveInteger(record.id);
  const windowId = readWindowId(record.windowId);
  if (tabId === undefined || windowId === undefined) {
    return null;
  }
  const openerTabId = readPositiveInteger(record.openerTabId);
  return {
    tabId,
    windowId,
    ...(openerTabId !== undefined ? { openerTabId } : {}),
    ...(typeof record.active === "boolean" ? { active: record.active } : {}),
    blocked: classifyTabAccess(record),
  };
}

export function classifyTabAccess(record: Record<string, unknown>): BrowserLifecycleBlockedState {
  if (record.incognito === true) {
    return { blocked: true, reason: "private" };
  }
  const url = typeof record.url === "string" ? record.url : "";
  const scheme = readUrlScheme(url);
  if (!scheme) {
    return { blocked: false };
  }
  if (scheme === "about" || scheme === "chrome" || scheme === "edge" || scheme === "moz-extension") {
    return { blocked: true, reason: "internal", urlScheme: scheme };
  }
  if (scheme !== "http" && scheme !== "https") {
    return { blocked: true, reason: "unsupported", urlScheme: scheme };
  }
  return { blocked: false };
}

function readPositiveInteger(value: unknown): number | undefined {
  return Number.isInteger(value) && (value as number) > 0 ? (value as number) : undefined;
}

function readWindowId(value: unknown): number | undefined {
  return Number.isInteger(value) ? (value as number) : undefined;
}

function readUrlScheme(url: string): string | undefined {
  const match = /^([a-z][a-z0-9+.-]*):/i.exec(url);
  return match?.[1]?.toLowerCase();
}

function diffSets(previous: ReadonlySet<number>, next: ReadonlySet<number>): Set<number> {
  const changed = new Set<number>();
  for (const value of previous) {
    if (!next.has(value)) {
      changed.add(value);
    }
  }
  for (const value of next) {
    if (!previous.has(value)) {
      changed.add(value);
    }
  }
  return changed;
}
