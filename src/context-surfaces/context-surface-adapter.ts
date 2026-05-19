import { BookmarksContext, type BookmarksApi } from "./bookmarks-context.js";
import { DownloadsContext, type DownloadChangedEvent, type DownloadCreatedEvent } from "./downloads-context.js";
import { HistoryContext, type HistoryQuery, type HistorySearchApi } from "./history-context.js";
import {
  correlateOverlayEvent,
  normalizeAgentCursorArrived,
  normalizeAgentCursorState,
  normalizeOverlayPing,
  OverlayRootTracker,
  type OverlayOwnerLookup,
} from "./overlay-correlation.js";
import { TabsContext, type TabSessionMetadata } from "./tabs-context.js";
import { ok, type SurfaceResult } from "./unsupported-context.js";

export type ContextSurfaceNotification = {
  surface: "tabs" | "history" | "downloads" | "bookmarks" | "overlay";
  method: string;
  payload: unknown;
  tabId?: number;
  sessionId?: string;
  timestamp: number;
};

export type ContextSurfaceListener = (event: ContextSurfaceNotification) => void | Promise<void>;

export type ContextSurfaceDependencies = {
  now?: () => number;
  tabs?: TabsContext;
  history?: HistoryContext;
  downloads?: DownloadsContext;
  bookmarks?: BookmarksContext;
  overlays?: OverlayRootTracker;
};

export class ContextSurfaceAdapter {
  readonly tabs: TabsContext;
  readonly history: HistoryContext;
  readonly downloads: DownloadsContext;
  readonly bookmarks: BookmarksContext;
  readonly overlays: OverlayRootTracker;
  readonly #listeners = new Set<ContextSurfaceListener>();
  readonly #now: () => number;

  constructor(deps: ContextSurfaceDependencies = {}) {
    this.tabs = deps.tabs ?? new TabsContext();
    this.history = deps.history ?? new HistoryContext();
    this.downloads = deps.downloads ?? new DownloadsContext();
    this.bookmarks = deps.bookmarks ?? new BookmarksContext();
    this.overlays = deps.overlays ?? new OverlayRootTracker();
    this.#now = deps.now ?? (() => Date.now());
  }

  onNotification(listener: ContextSurfaceListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async handleTabs(input: unknown, metadataByTabId?: ReadonlyMap<number, TabSessionMetadata>): Promise<SurfaceResult<unknown>> {
    const normalized = this.tabs.normalize(input, metadataByTabId);
    await this.publish({ surface: "tabs", method: "query", payload: normalized.value });
    return normalized;
  }

  async handleHistory(api: HistorySearchApi | undefined, query: HistoryQuery): Promise<SurfaceResult<unknown>> {
    const result = await this.history.search(api, query);
    if (result.ok) {
      await this.publish({ surface: "history", method: "search", payload: result.value });
    }
    return result;
  }

  async handleBookmarks(api: BookmarksApi | undefined): Promise<SurfaceResult<unknown>> {
    const result = await this.bookmarks.listBookmarks(api);
    if (result.ok) {
      await this.publish({ surface: "bookmarks", method: "tree", payload: result.value });
    }
    return result;
  }

  async handleTopSites(api: BookmarksApi | undefined): Promise<SurfaceResult<unknown>> {
    return this.bookmarks.listTopSites(api);
  }

  async handleReadingList(api: BookmarksApi | undefined): Promise<SurfaceResult<unknown>> {
    return this.bookmarks.listReadingList(api);
  }

  async handleDownloadCreated(event: DownloadCreatedEvent): Promise<SurfaceResult<unknown>> {
    const result = this.downloads.handleCreated(event);
    if (result.ok) {
      await this.publish({ surface: "downloads", method: result.value.method, payload: result.value, tabId: result.value.download.tabId, timestamp: this.#now() });
    }
    return result;
  }

  async handleDownloadChanged(event: DownloadChangedEvent): Promise<SurfaceResult<unknown>> {
    const result = this.downloads.handleChanged(event);
    if (result.ok) {
      await this.publish({ surface: "downloads", method: result.value.method, payload: result.value, tabId: result.value.download.tabId, timestamp: this.#now() });
    }
    return result;
  }

  handleOverlayPing(message: unknown): SurfaceResult<{ ok: true }> {
    return normalizeOverlayPing(message);
  }

  handleOverlayState(message: unknown): SurfaceResult<unknown> {
    return normalizeAgentCursorState(message);
  }

  handleOverlayArrived(message: unknown, ownerLookup: OverlayOwnerLookup): SurfaceResult<unknown> {
    const arrived = normalizeAgentCursorArrived(message);
    if (!arrived.ok) {
      return arrived;
    }
    return correlateOverlayEvent(arrived.value, ownerLookup);
  }

  async publish(message: Omit<ContextSurfaceNotification, "timestamp"> & { timestamp?: number }): Promise<ContextSurfaceNotification> {
    const event: ContextSurfaceNotification = {
      ...message,
      timestamp: message.timestamp ?? this.#now(),
    };
    await Promise.allSettled([...this.#listeners].map((listener) => safeNotify(listener, event)));
    return event;
  }
}

async function safeNotify(listener: ContextSurfaceListener, event: ContextSurfaceNotification): Promise<void> {
  await listener(event);
}

export function createOverlayOwnerLookup(ownerByTabId: ReadonlyMap<number, string>): OverlayOwnerLookup {
  return (tabId: number) => ownerByTabId.get(tabId) ?? null;
}

export function contextSurfaceOk(value: unknown): { ok: true; value: unknown } {
  return ok(value);
}

