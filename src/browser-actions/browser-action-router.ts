import { BrowserControlAdapter } from "../browser-control/browser-control-adapter.js";
import { normalizeCursorState } from "../extension/contracts.js";
import { ContextSurfaceAdapter } from "../context-surfaces/context-surface-adapter.js";
import { browserError, invalidTarget, permissionDenied, unsupportedSurface, validationError, type SurfaceFailure } from "../context-surfaces/unsupported-context.js";
import type { BookmarksApi, NormalizedBookmarkNode, NormalizedFlatSurfaceEntry } from "../context-surfaces/bookmarks-context.js";
import type { CorrelatedOverlayEvent } from "../context-surfaces/overlay-correlation.js";
import type { HistorySearchApi, NormalizedHistoryVisit } from "../context-surfaces/history-context.js";
import type { PageSnapshot } from "../context-surfaces/page-snapshot.js";
import type { NormalizedTabContext, TabSessionMetadata } from "../context-surfaces/tabs-context.js";
import { PermissionGate } from "../permission-gate/permission-gate.js";
import type { PermissionSurface } from "../permission-gate/permission-policy.js";
import type { RemoteDebugBridge } from "../remote-debug/bridge.js";
import type { FirefoxGroupingSubstitute } from "../session-grouping/firefox-grouping-substitute.js";
import type { SessionGroupFailure } from "../session-grouping/logical-session-group.js";
import {
  BrowserActionCommandName,
  type BrowserActionCommand,
  type BrowserActionResult,
  type BrowserActionSessionSnapshot,
  type BrowserActionTabResultValue,
  type BrowserActionUserHistoryValue,
  type BrowserActionUserTabValue,
  type PageInteractionCommand,
} from "./browser-action-types.js";
import { BrowserActionSessionStore } from "./browser-action-session-store.js";
import { parseBrowserActionCommand } from "./browser-action-schema.js";
import { getBrowserActionRegistry, isUnsafeClaimUrl, type BrowserActionRegistryEntry } from "./browser-action-upstream-registry.js";

export type BrowserActionTabsApi = {
  query?: (options?: unknown) => Promise<unknown>;
  get?: (tabId: number) => Promise<unknown>;
  create?: (options?: unknown) => Promise<unknown>;
  update?: (tabId: number, options?: unknown) => Promise<unknown>;
};

export type BrowserActionWindowsApi = {
  getAll?: (options?: unknown) => Promise<unknown>;
};

export type BrowserActionDownloadsApi = {
  show?: (downloadId: number) => Promise<void> | void;
  showDefaultFolder?: () => Promise<void> | void;
};

export type BrowserActionRuntimeApi = {
  id?: string;
  getManifest?: () => { name?: string; version?: string };
};

type BrowserActionFailureResult = Extract<BrowserActionResult, { ok: false }>;

type AttachSessionTabResult =
  | {
      ok: true;
      sessionId: string;
      tabId: number;
      session: BrowserActionSessionSnapshot;
    }
  | BrowserActionFailureResult;

export type BrowserActionRouterDependencies = {
  browserControl?: BrowserControlAdapter;
  context?: ContextSurfaceAdapter;
  permissionGate?: PermissionGate;
  sessionStore?: BrowserActionSessionStore;
  sessionGrouping?: FirefoxGroupingSubstitute;
  remoteDebugBridge?: RemoteDebugBridge;
  tabsApi?: BrowserActionTabsApi;
  windowsApi?: BrowserActionWindowsApi;
  runtimeApi?: BrowserActionRuntimeApi;
  historyApi?: HistorySearchApi;
  bookmarksApi?: BookmarksApi;
  topSitesApi?: BookmarksApi;
  readingListApi?: BookmarksApi;
  downloadsApi?: BrowserActionDownloadsApi;
  activePageSnapshot?: (tabId?: number) => Promise<{ ok: true; tabId: number; value: PageSnapshot } | SurfaceFailure>;
  pageInteraction?: (command: PageInteractionCommand) => Promise<BrowserActionResult>;
  now?: () => number;
};

export class BrowserActionRouter {
  readonly #browserControl?: BrowserControlAdapter;
  readonly #context: ContextSurfaceAdapter;
  readonly #permissionGate?: PermissionGate;
  readonly #sessions: BrowserActionSessionStore;
  readonly #sessionGrouping?: FirefoxGroupingSubstitute;
  readonly #remoteDebugBridge?: RemoteDebugBridge;
  readonly #tabsApi?: BrowserActionTabsApi;
  readonly #windowsApi?: BrowserActionWindowsApi;
  readonly #runtimeApi?: BrowserActionRuntimeApi;
  readonly #historyApi?: HistorySearchApi;
  readonly #bookmarksApi?: BookmarksApi;
  readonly #topSitesApi?: BookmarksApi;
  readonly #readingListApi?: BookmarksApi;
  readonly #downloadsApi?: BrowserActionDownloadsApi;
  readonly #activePageSnapshot?: (tabId?: number) => Promise<{ ok: true; tabId: number; value: PageSnapshot } | SurfaceFailure>;
  readonly #pageInteraction?: (command: PageInteractionCommand) => Promise<BrowserActionResult>;
  readonly #now: () => number;
  #moveSequence = 0;

  constructor(deps: BrowserActionRouterDependencies = {}) {
    this.#browserControl = deps.browserControl;
    this.#context = deps.context ?? new ContextSurfaceAdapter();
    this.#permissionGate = deps.permissionGate;
    this.#sessions = deps.sessionStore ?? new BrowserActionSessionStore();
    this.#sessionGrouping = deps.sessionGrouping;
    this.#remoteDebugBridge = deps.remoteDebugBridge;
    this.#tabsApi = deps.tabsApi;
    this.#windowsApi = deps.windowsApi;
    this.#runtimeApi = deps.runtimeApi;
    this.#historyApi = deps.historyApi;
    this.#bookmarksApi = deps.bookmarksApi;
    this.#topSitesApi = deps.topSitesApi;
    this.#readingListApi = deps.readingListApi;
    this.#downloadsApi = deps.downloadsApi;
    this.#activePageSnapshot = deps.activePageSnapshot;
    this.#pageInteraction = deps.pageInteraction;
    this.#now = deps.now ?? (() => Date.now());
  }

  get sessionStore(): BrowserActionSessionStore {
    return this.#sessions;
  }

  getCommandRegistry(): readonly BrowserActionRegistryEntry[] {
    return getBrowserActionRegistry();
  }

  async handle(input: unknown): Promise<BrowserActionResult> {
    const parsed = parseBrowserActionCommand(input);
    if (!("command" in parsed)) {
      return parsed;
    }

    switch (parsed.command) {
      case BrowserActionCommandName.ping:
        return { ok: true, command: parsed.command, value: "pong" };
      case BrowserActionCommandName.getInfo:
        return this.#getInfo(parsed);
      case BrowserActionCommandName.startSession:
        return this.#startSession(parsed);
      case BrowserActionCommandName.finishSession:
        return this.#finishSession(parsed);
      case BrowserActionCommandName.heartbeat:
        return this.#heartbeat(parsed);
      case BrowserActionCommandName.attachTab:
        return this.#attachTab(parsed);
      case BrowserActionCommandName.detachTab:
        return this.#detachTab(parsed);
      case BrowserActionCommandName.trackTab:
        return this.#trackTab(parsed);
      case BrowserActionCommandName.untrackTab:
        return this.#untrackTab(parsed);
      case BrowserActionCommandName.getTabs:
        return this.#getTabs(parsed);
      case BrowserActionCommandName.getUserTabs:
        return this.#getUserTabs(parsed);
      case BrowserActionCommandName.getUserHistory:
        return this.#getUserHistory(parsed);
      case BrowserActionCommandName.claimUserTab:
        return this.#claimUserTab(parsed);
      case BrowserActionCommandName.createTab:
        return this.#createTab(parsed);
      case BrowserActionCommandName.finalizeTabs:
        return this.#finalizeTabs(parsed);
      case BrowserActionCommandName.nameSession:
        return this.#nameSession(parsed);
      case BrowserActionCommandName.moveMouse:
        return this.#moveMouse(parsed);
      case BrowserActionCommandName.notifyCursorArrived:
        return this.#notifyCursorArrived(parsed);
      case BrowserActionCommandName.executeCdp:
        return this.#executeCdp(parsed);
      case BrowserActionCommandName.executeUnhandledCommand:
        return unsupportedBrowserAction(parsed.type ?? parsed.command, "Original Chrome handler reached executeUnhandledCommand.");
      case BrowserActionCommandName.getTabsContext:
        return this.#getTabsContext(parsed);
      case BrowserActionCommandName.getHistory:
        return this.#getHistory(parsed);
      case BrowserActionCommandName.getBookmarks:
        return this.#getBookmarks(parsed);
      case BrowserActionCommandName.getTopSites:
        return this.#getTopSites(parsed);
      case BrowserActionCommandName.getReadingList:
        return this.#getReadingList(parsed);
      case BrowserActionCommandName.showDownload:
        return this.#showDownload(parsed);
      case BrowserActionCommandName.showDefaultDownloadsFolder:
        return this.#showDefaultDownloadsFolder(parsed);
      case BrowserActionCommandName.getActivePageSnapshot:
        return this.#getActivePageSnapshot(parsed);
      case BrowserActionCommandName.click:
      case BrowserActionCommandName.typeText:
      case BrowserActionCommandName.selectOption:
      case BrowserActionCommandName.scrollPage:
      case BrowserActionCommandName.navigate:
      case BrowserActionCommandName.fillForm:
      case BrowserActionCommandName.submitPage:
      case BrowserActionCommandName.uploadFile:
        return this.#executePageInteractionCommand(parsed);
      case BrowserActionCommandName.setCursorState:
        return this.#setCursorState(parsed);
      case BrowserActionCommandName.cursorArrived:
        return this.#cursorArrived(parsed);
      case BrowserActionCommandName.unsupported:
        return this.#unsupported(parsed);
    }
  }

  async #getInfo(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.getInfo }>): Promise<BrowserActionResult> {
    const manifest = this.#runtimeApi?.getManifest?.();
    return {
      ok: true,
      command: command.command,
      value: {
        name: "Firefox",
        type: "extension",
        ...(manifest?.version ? { version: manifest.version } : {}),
        metadata: {
          ...(this.#runtimeApi?.id ? { extensionId: this.#runtimeApi.id, extensionInstanceId: this.#runtimeApi.id } : {}),
        },
      },
    };
  }

  async #startSession(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.startSession }>): Promise<BrowserActionResult> {
    const session = this.#sessions.start(command.sessionId, this.#now(), command.turnId ?? null);
    return { ok: true, command: command.command, status: "started", session };
  }

  async #finishSession(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.finishSession }>): Promise<BrowserActionResult> {
    const known = this.#sessions.snapshot(command.sessionId);
    if (!known) {
      return invalidBrowserActionTarget(command.command, command.sessionId);
    }

    const detachedTabIds = this.#browserControl ? this.#browserControl.registry.detach(command.sessionId) : [...known.tabIds];
    if (this.#browserControl) {
      await Promise.all(
        detachedTabIds.map((tabId) =>
          this.#browserControl!.events.forward({
            sessionId: command.sessionId,
            tabId,
            type: "browser.detached",
            payload: {},
          }),
        ),
      );
    }

    const session = this.#sessions.finish(command.sessionId);
    await this.#sessionGrouping?.finishSession(command.sessionId);
    await this.#syncSessionGroupingPresentation();
    return { ok: true, command: command.command, status: "finished", session, detachedTabIds };
  }

  async #heartbeat(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.heartbeat }>): Promise<BrowserActionResult> {
    const session = this.#sessions.heartbeat(command.sessionId, command.now ?? this.#now());
    if (!session) {
      return invalidBrowserActionTarget(command.command, command.sessionId);
    }
    if (this.#browserControl?.diagnostics().sessions.some((item) => item.sessionId === command.sessionId)) {
      await this.#browserControl.heartbeatSession(command.sessionId, command.now ?? this.#now());
    }
    return { ok: true, command: command.command, status: "heartbeat", session };
  }

  async #attachTab(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.attachTab }>): Promise<BrowserActionResult> {
    const session = this.#sessions.snapshot(command.sessionId);
    if (!session) {
      return invalidBrowserActionTarget(command.command, command.sessionId);
    }
    if (!this.#browserControl) {
      return unsupportedBrowserAction(command.command, "browser-control adapter unavailable for attachTab");
    }

    const attached = await this.#browserControl.attach(command.sessionId, command.tabId, command.now ?? this.#now());
    if (!attached.ok) {
      return attached;
    }

    if (this.#sessionGrouping) {
      const grouped = await this.#sessionGrouping.ensureSessionGroup({
        sessionId: command.sessionId,
        tabId: command.tabId,
        origin: "agent",
        now: command.now ?? this.#now(),
      });
      if (!grouped.ok) {
        return sessionGroupFailureToBrowserAction(command.command, grouped);
      }
      await this.#syncSessionGroupingPresentation();
    }

    return {
      ok: true,
      command: command.command,
      status: "attached",
      sessionId: command.sessionId,
      tabId: command.tabId,
      session: this.#sessions.attachTab(command.sessionId, command.tabId, command.now ?? this.#now()) ?? session,
    };
  }

  async #detachTab(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.detachTab }>): Promise<BrowserActionResult> {
    if (!this.#browserControl) {
      return unsupportedBrowserAction(command.command, "browser-control adapter unavailable for detachTab");
    }

    const ownerSessionId = this.#browserControl.registry.ownerOf(command.tabId);
    if (!ownerSessionId) {
      return invalidBrowserActionTarget(command.command, command.tabId);
    }
    if (command.sessionId && command.sessionId !== ownerSessionId) {
      return invalidBrowserActionTarget(command.command, { tabId: command.tabId, sessionId: command.sessionId });
    }

    const detachedSessionId = this.#browserControl.registry.detachTab(command.tabId);
    if (!detachedSessionId) {
      return invalidBrowserActionTarget(command.command, command.tabId);
    }

    await this.#browserControl.events.forward({
      sessionId: detachedSessionId,
      tabId: command.tabId,
      type: "browser.detached",
      payload: {},
    });

    const session = this.#sessions.detachTab(detachedSessionId, command.tabId);
    await this.#sessionGrouping?.removeTab(detachedSessionId, command.tabId, this.#now());
    await this.#syncSessionGroupingPresentation();
    return {
      ok: true,
      command: command.command,
      status: "detached",
      sessionId: detachedSessionId,
      tabId: command.tabId,
      session,
    };
  }

  async #trackTab(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.trackTab }>): Promise<BrowserActionResult> {
    const result = await this.#attachSessionTab(command.command, command.sessionId, command.tabId, "agent", command.now);
    return result.ok
      ? {
          ok: true,
          command: command.command,
          status: "attached",
          sessionId: result.sessionId,
          tabId: result.tabId,
          session: result.session,
        }
      : result;
  }

  async #untrackTab(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.untrackTab }>): Promise<BrowserActionResult> {
    const detached = await this.#detachTab({ ...command, command: BrowserActionCommandName.detachTab });
    if (!detached.ok) {
      return { ...detached, command: command.command } as BrowserActionResult;
    }
    const detachedTab = detached as Extract<BrowserActionResult, { ok: true; command: typeof BrowserActionCommandName.detachTab }>;
    return {
      ok: true,
      command: command.command,
      status: "detached",
      sessionId: detachedTab.sessionId,
      tabId: detachedTab.tabId,
      session: detachedTab.session,
    };
  }

  async #getTabs(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.getTabs }>): Promise<BrowserActionResult> {
    const session = this.#sessions.snapshot(command.sessionId);
    if (!session) {
      return invalidBrowserActionTarget(command.command, command.sessionId);
    }

    const tabIds = this.#browserControl?.registry.tabsFor(command.sessionId) ?? session.tabIds;
    const tabs = await this.#readKnownTabs(tabIds);
    return {
      ok: true,
      command: command.command,
      value: tabIds
        .map((tabId) => normalizeBrowserActionTab(tabs.get(tabId) ?? { id: tabId }))
        .filter((tab): tab is BrowserActionTabResultValue => tab !== null),
    };
  }

  async #getUserTabs(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.getUserTabs }>): Promise<BrowserActionResult> {
    if (!this.#tabsApi?.query) {
      return unsupportedBrowserAction(command.command, "tabs API unavailable");
    }
    const allowed = await this.#gate("tabs");
    if (!allowed.ok) {
      return this.#withCommand(allowed, command.command);
    }

    const rawTabs = await this.#tabsApi.query({});
    const metadataByTabId = this.#buildTabSessionMetadata();
    const normalized = await this.#context.handleTabs(rawTabs, metadataByTabId);
    if (!normalized.ok) {
      return this.#withCommand(normalized, command.command);
    }

    const limit = command.limit ?? 1000;
    return {
      ok: true,
      command: command.command,
      value: (normalized.value as NormalizedTabContext[])
        .filter((tab) => tab.id !== undefined)
        .slice(0, limit)
        .map((tab) => normalizeUserTab(tab))
        .filter((tab): tab is BrowserActionUserTabValue => tab !== null),
    };
  }

  async #getUserHistory(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.getUserHistory }>): Promise<BrowserActionResult> {
    const allowed = await this.#gate("history");
    if (!allowed.ok) {
      return this.#withCommand(allowed, command.command);
    }

    const result = await this.#context.handleHistory(this.#historyApi, {
      text: command.query ?? "",
      ...(command.from ? { startTime: command.from } : {}),
      ...(command.to ? { endTime: command.to } : {}),
      maxResults: command.limit ?? 1000,
    });
    if (!result.ok) {
      return this.#withCommand(result, command.command);
    }

    return {
      ok: true,
      command: command.command,
      value: (result.value as NormalizedHistoryVisit[]).map((visit): BrowserActionUserHistoryValue => ({
        url: visit.url,
        ...(visit.title ? { title: visit.title } : {}),
        dateVisited: visit.visitedAt,
      })),
    };
  }

  async #claimUserTab(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.claimUserTab }>): Promise<BrowserActionResult> {
    if (!this.#tabsApi?.get) {
      return unsupportedBrowserAction(command.command, "tabs.get API unavailable for claimUserTab");
    }

    const tab = normalizeBrowserActionTab(await this.#tabsApi.get(command.tabId));
    if (!tab) {
      return invalidBrowserActionTarget(command.command, command.tabId);
    }
    if (isUnsafeClaimUrl(tab.url)) {
      return invalidBrowserActionTarget(command.command, { tabId: command.tabId, url: tab.url });
    }

    const result = await this.#attachSessionTab(command.command, command.sessionId, command.tabId, "user", command.now);
    return result.ok
      ? {
          ok: true,
          command: command.command,
          status: "claimed",
          sessionId: command.sessionId,
          tabId: command.tabId,
          tab,
          session: result.session,
        }
      : result;
  }

  async #createTab(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.createTab }>): Promise<BrowserActionResult> {
    if (!this.#tabsApi?.create) {
      return unsupportedBrowserAction(command.command, "tabs.create API unavailable for createTab");
    }
    const url = command.url ?? "about:blank";
    if (isUnsafeClaimUrl(url)) {
      return invalidBrowserActionTarget(command.command, { url });
    }

    const windowId = await this.#findNormalWindowId();
    const rawTab = await this.#tabsApi.create({
      url,
      active: false,
      ...(windowId !== undefined ? { windowId } : {}),
    });
    const tab = normalizeBrowserActionTab(rawTab);
    if (!tab) {
      return invalidBrowserActionTarget(command.command, rawTab);
    }

    const result = await this.#attachSessionTab(command.command, command.sessionId, tab.id, "agent", command.now);
    return result.ok
      ? {
          ok: true,
          command: command.command,
          status: "created",
          sessionId: command.sessionId,
          tabId: tab.id,
          tab: { ...tab, active: true },
          session: result.session,
        }
      : result;
  }

  async #finalizeTabs(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.finalizeTabs }>): Promise<BrowserActionResult> {
    if (!this.#sessionGrouping) {
      return unsupportedBrowserAction(command.command, "Firefox session grouping substitute unavailable for finalizeTabs");
    }

    const result = await this.#sessionGrouping.finalizeTabs(command.sessionId, command.keep, command.now ?? this.#now());
    if (!result.ok) {
      return sessionGroupFailureToBrowserAction(command.command, result);
    }

    const keep = new Set(command.keep.map((entry) => entry.tabId));
    for (const tabId of this.#sessions.snapshot(command.sessionId)?.tabIds ?? []) {
      if (keep.has(tabId)) {
        continue;
      }
      this.#browserControl?.registry.detachTab(tabId);
      this.#sessions.detachTab(command.sessionId, tabId);
    }

    await this.#syncSessionGroupingPresentation();
    return { ok: true, command: command.command, sessionId: command.sessionId, value: result.value };
  }

  async #nameSession(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.nameSession }>): Promise<BrowserActionResult> {
    if (!this.#sessionGrouping) {
      return unsupportedBrowserAction(command.command, "Firefox session grouping substitute unavailable for nameSession");
    }

    const result = await this.#sessionGrouping.setSessionGroupTitle(command.sessionId, command.name, command.now ?? this.#now());
    if (!result.ok) {
      return sessionGroupFailureToBrowserAction(command.command, result);
    }
    await this.#syncSessionGroupingPresentation();
    return { ok: true, command: command.command, sessionId: command.sessionId, title: command.name, group: result.value };
  }

  async #moveMouse(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.moveMouse }>): Promise<BrowserActionResult> {
    const session = this.#sessions.snapshot(command.sessionId);
    if (!session) {
      return invalidBrowserActionTarget(command.command, command.sessionId);
    }
    const ownerSessionId = this.#browserControl?.registry.ownerOf(command.tabId);
    if (ownerSessionId !== command.sessionId) {
      return invalidBrowserActionTarget(command.command, { tabId: command.tabId, sessionId: command.sessionId });
    }

    const state = normalizeCursorState({
      sessionId: command.sessionId,
      turnId: command.turnId,
      isVisible: true,
      cursor: {
        visible: true,
        x: command.x,
        y: command.y,
        animateMovement: command.waitForArrival !== false,
        moveSequence: this.#nextMoveSequence(),
      },
    });
    return {
      ok: true,
      command: command.command,
      state,
      session: this.#sessions.setCursorState(command.sessionId, state) ?? session,
    };
  }

  async #notifyCursorArrived(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.notifyCursorArrived }>): Promise<BrowserActionResult> {
    const result = await this.#cursorArrived({ ...command, command: BrowserActionCommandName.cursorArrived });
    if (!result.ok) {
      return { ...result, command: command.command } as BrowserActionResult;
    }
    const arrived = result as Extract<BrowserActionResult, { ok: true; command: typeof BrowserActionCommandName.cursorArrived }>;
    return { ok: true, command: command.command, event: arrived.event };
  }

  async #executeCdp(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.executeCdp }>): Promise<BrowserActionResult> {
    if (!this.#remoteDebugBridge) {
      return unsupportedBrowserAction(command.command, "Remote debug bridge unavailable; raw Chrome CDP passthrough is not exposed.");
    }

    const result = await this.#remoteDebugBridge.sendCommand(command.sessionId, command.method, command.commandParams);
    if (!result.ok) {
      return remoteDebugFailureToBrowserAction(command.command, result);
    }
    return { ok: true, command: command.command, value: result.status === "command-sent" ? result.result : result };
  }

  async #getTabsContext(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.getTabsContext }>): Promise<BrowserActionResult> {
    if (!this.#tabsApi?.query) {
      return unsupportedBrowserAction(command.command, "tabs API unavailable");
    }
    const allowed = await this.#gate("tabs");
    if (!allowed.ok) {
      return this.#withCommand(allowed, command.command);
    }

    const rawTabs = await this.#tabsApi.query({});
    const metadataByTabId = this.#buildTabSessionMetadata();
    const normalized = await this.#context.handleTabs(rawTabs, metadataByTabId);
    if (!normalized.ok) {
      return this.#withCommand(normalized, command.command);
    }

    const tabs = normalized.value as NormalizedTabContext[];
    const tabIds = command.tabIds;
    const value = tabIds ? tabs.filter((tab) => tab.id != null && tabIds.includes(tab.id)) : tabs;
    return { ok: true, command: command.command, value };
  }

  async #getHistory(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.getHistory }>): Promise<BrowserActionResult> {
    const allowed = await this.#gate("history");
    if (!allowed.ok) {
      return this.#withCommand(allowed, command.command);
    }

    const result = await this.#context.handleHistory(this.#historyApi, command.query ?? {});
    return result.ok
      ? { ok: true, command: command.command, value: result.value as NormalizedHistoryVisit[] }
      : this.#withCommand(result, command.command);
  }

  async #getBookmarks(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.getBookmarks }>): Promise<BrowserActionResult> {
    const allowed = await this.#gate("bookmarks");
    if (!allowed.ok) {
      return this.#withCommand(allowed, command.command);
    }

    const result = await this.#context.handleBookmarks(this.#bookmarksApi);
    return result.ok
      ? { ok: true, command: command.command, value: result.value as NormalizedBookmarkNode[] }
      : this.#withCommand(result, command.command);
  }

  async #getTopSites(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.getTopSites }>): Promise<BrowserActionResult> {
    const allowed = await this.#gate("topSites");
    if (!allowed.ok) {
      return this.#withCommand(allowed, command.command);
    }

    const result = await this.#context.handleTopSites(this.#topSitesApi);
    return result.ok
      ? { ok: true, command: command.command, value: result.value as NormalizedFlatSurfaceEntry[] }
      : this.#withCommand(result, command.command);
  }

  async #getReadingList(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.getReadingList }>): Promise<BrowserActionResult> {
    const allowed = await this.#gate("readingList");
    if (!allowed.ok) {
      return this.#withCommand(allowed, command.command);
    }

    const result = await this.#context.handleReadingList(this.#readingListApi);
    return result.ok
      ? { ok: true, command: command.command, value: result.value as NormalizedFlatSurfaceEntry[] }
      : this.#withCommand(result, command.command);
  }

  async #showDownload(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.showDownload }>): Promise<BrowserActionResult> {
    const allowed = await this.#gate("downloads");
    if (!allowed.ok) {
      return this.#withCommand(allowed, command.command);
    }
    if (!this.#downloadsApi?.show) {
      return unsupportedBrowserAction(command.command, "downloads.show API unavailable; no exact downloads.ui manifest parity exists in Firefox.");
    }
    try {
      await this.#downloadsApi.show(command.downloadId);
      return { ok: true, command: command.command, status: "shown", downloadId: command.downloadId };
    } catch (error) {
      return { ...browserError("downloads", error, "downloads.show must fail as a typed browser error."), command: command.command };
    }
  }

  async #showDefaultDownloadsFolder(
    command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.showDefaultDownloadsFolder }>,
  ): Promise<BrowserActionResult> {
    const allowed = await this.#gate("downloads");
    if (!allowed.ok) {
      return this.#withCommand(allowed, command.command);
    }
    if (!this.#downloadsApi?.showDefaultFolder) {
      return unsupportedBrowserAction(
        command.command,
        "downloads.showDefaultFolder API unavailable; no exact downloads.ui manifest parity exists in Firefox.",
      );
    }
    try {
      await this.#downloadsApi.showDefaultFolder();
      return { ok: true, command: command.command, status: "shown" };
    } catch (error) {
      return { ...browserError("downloads", error, "downloads.showDefaultFolder must fail as a typed browser error."), command: command.command };
    }
  }

  async #getActivePageSnapshot(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.getActivePageSnapshot }>): Promise<BrowserActionResult> {
    if (!this.#activePageSnapshot) {
      return unsupportedBrowserAction(command.command, "active page snapshot adapter unavailable");
    }
    const result = await this.#activePageSnapshot(command.tabId);
    return result.ok ? { ok: true, command: command.command, tabId: result.tabId, value: result.value } : this.#withCommand(result, command.command);
  }

  async #executePageInteractionCommand(command: PageInteractionCommand): Promise<BrowserActionResult> {
    const session = this.#sessions.snapshot(command.sessionId);
    if (!session) {
      return invalidBrowserActionTarget(command.command, command.sessionId);
    }
    if (!this.#browserControl) {
      return unsupportedBrowserAction(command.command, "browser-control adapter unavailable for page interaction");
    }
    const ownerSessionId = this.#browserControl.registry.ownerOf(command.tabId);
    if (ownerSessionId !== command.sessionId) {
      return invalidBrowserActionTarget(command.command, { tabId: command.tabId, sessionId: command.sessionId });
    }
    if (!this.#pageInteraction) {
      return unsupportedBrowserAction(command.command, "page interaction adapter unavailable");
    }

    const tab = this.#tabsApi?.get ? normalizeBrowserActionTab(await this.#tabsApi.get(command.tabId).catch(() => null)) : null;
    const currentUrl = tab?.url;
    if (isUnsafeClaimUrl(currentUrl)) {
      return invalidBrowserActionTarget(command.command, { tabId: command.tabId, origin: originFromUrl(currentUrl) });
    }
    if (command.command === BrowserActionCommandName.navigate && isUnsafeClaimUrl(command.url)) {
      return invalidBrowserActionTarget(command.command, { tabId: command.tabId, origin: originFromUrl(command.url) });
    }

    const confirmation = pageInteractionConfirmation(command, currentUrl);
    if (confirmation && command.confirm !== true) {
      return confirmationRequiredBrowserAction(command.command, confirmation.reason, confirmation.message, {
        tabId: command.tabId,
        ...(confirmation.origin ? { origin: confirmation.origin } : {}),
      });
    }

    try {
      return await this.#pageInteraction(command);
    } catch (error) {
      return { ...browserError("page-interaction", error), command: command.command };
    }
  }

  async #setCursorState(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.setCursorState }>): Promise<BrowserActionResult> {
    const state = normalizeCursorState(command.state);
    const session = state.sessionId ? this.#sessions.setCursorState(state.sessionId, state) : null;
    return { ok: true, command: command.command, state, session };
  }

  async #cursorArrived(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.cursorArrived }>): Promise<BrowserActionResult> {
    if (command.tabId !== undefined) {
      if (!this.#browserControl) {
        return unsupportedBrowserAction(command.command, "browser-control adapter unavailable for cursorArrived tab correlation");
      }
      const ownerSessionId = this.#browserControl.registry.ownerOf(command.tabId);
      if (!ownerSessionId || ownerSessionId !== command.sessionId) {
        return invalidBrowserActionTarget(command.command, { tabId: command.tabId, sessionId: command.sessionId });
      }
    }

    const result = await this.#context.handleOverlayArrived(
      {
        sessionId: command.sessionId,
        turnId: command.turnId,
        moveSequence: command.moveSequence,
        ...(command.tabId !== undefined ? { tabId: command.tabId } : {}),
      },
      (tabId) => this.#browserControl?.registry.ownerOf(tabId) ?? null,
    );

    return result.ok ? { ok: true, command: command.command, event: result.value as CorrelatedOverlayEvent } : this.#withCommand(result, command.command);
  }

  async #unsupported(command: Extract<BrowserActionCommand, { command: typeof BrowserActionCommandName.unsupported }>): Promise<BrowserActionResult> {
    return unsupportedBrowserAction(command.requestedCommand, command.hint, command.sessionId, command.tabId);
  }

  async #attachSessionTab(
    command: BrowserActionCommandName,
    sessionId: string,
    tabId: number,
    origin: "agent" | "user",
    now = this.#now(),
  ): Promise<AttachSessionTabResult> {
    const session = this.#sessions.snapshot(sessionId);
    if (!session) {
      return invalidBrowserActionTarget(command, sessionId);
    }
    if (!this.#browserControl) {
      return unsupportedBrowserAction(command, "browser-control adapter unavailable for tab tracking");
    }

    const attached = await this.#browserControl.attach(sessionId, tabId, now);
    if (!attached.ok) {
      return attached;
    }

    if (this.#sessionGrouping) {
      const grouped = await this.#sessionGrouping.ensureSessionGroup({ sessionId, tabId, origin, now });
      if (!grouped.ok) {
        return sessionGroupFailureToBrowserAction(command, grouped);
      }
      await this.#syncSessionGroupingPresentation();
    }

    return {
      ok: true,
      sessionId,
      tabId,
      session: this.#sessions.attachTab(sessionId, tabId, now) ?? session,
    };
  }

  async #readKnownTabs(tabIds: readonly number[]): Promise<ReadonlyMap<number, unknown>> {
    const tabs = new Map<number, unknown>();
    if (tabIds.length === 0) {
      return tabs;
    }

    if (this.#tabsApi?.get) {
      await Promise.all(
        tabIds.map(async (tabId) => {
          try {
            tabs.set(tabId, await this.#tabsApi!.get!(tabId));
          } catch {
            tabs.set(tabId, { id: tabId });
          }
        }),
      );
      return tabs;
    }

    if (this.#tabsApi?.query) {
      const rawTabs = await this.#tabsApi.query({});
      for (const tab of Array.isArray(rawTabs) ? rawTabs : []) {
        const normalized = normalizeBrowserActionTab(tab);
        if (normalized && tabIds.includes(normalized.id)) {
          tabs.set(normalized.id, tab);
        }
      }
    }

    return tabs;
  }

  async #findNormalWindowId(): Promise<number | undefined> {
    if (!this.#windowsApi?.getAll) {
      return undefined;
    }
    const rawWindows = await this.#windowsApi.getAll({ windowTypes: ["normal"] });
    const windows = Array.isArray(rawWindows) ? rawWindows : [];
    const focused = windows.find((item) => isWindowRecord(item) && item.focused === true);
    const fallback = focused ?? windows.find(isWindowRecord);
    return isWindowRecord(fallback) ? fallback.id : undefined;
  }

  #nextMoveSequence(): number {
    this.#moveSequence += 1;
    return this.#moveSequence;
  }

  async #syncSessionGroupingPresentation(): Promise<void> {
    await this.#sessionGrouping?.syncPresentation();
  }

  async #gate(surface: PermissionSurface): Promise<{ ok: true } | SurfaceFailure> {
    if (!this.#permissionGate) {
      return { ok: true };
    }
    return this.#permissionGate.ensureAllowed({ surface });
  }

  #buildTabSessionMetadata(): ReadonlyMap<number, TabSessionMetadata> | undefined {
    if (!this.#browserControl) {
      return undefined;
    }
    const metadata = new Map<number, TabSessionMetadata>();
    for (const { tabId, sessionId } of this.#browserControl.diagnostics().tabOwners) {
      metadata.set(tabId, { sessionId });
    }
    return metadata;
  }

  #withCommand(result: SurfaceFailure, command?: BrowserActionCommandName): BrowserActionResult {
    return command ? { ...result, command } : result;
  }
}

function invalidBrowserActionTarget(command: BrowserActionCommandName, target: unknown): BrowserActionFailureResult {
  return { ...invalidTarget("browser-action", target), command };
}

function sessionGroupFailureToBrowserAction(command: BrowserActionCommandName, failure: SessionGroupFailure): BrowserActionFailureResult {
  if (failure.code === "invalid_origin") {
    return { ...validationError("browser-action", failure.message, failure), command };
  }
  if (failure.code === "storage_degraded" || failure.code === "presenter_degraded") {
    return { ...browserError("browser-action", failure.message, undefined, failure), command };
  }
  return { ...invalidTarget("browser-action", failure.tabId ?? failure.sessionId ?? failure.code, failure), command };
}

function remoteDebugFailureToBrowserAction(
  command: BrowserActionCommandName,
  failure: { code: string; message: string; hint?: string; sessionId?: string; tabId?: number; command?: string },
): BrowserActionFailureResult {
  if (failure.code === "denied") {
    return { ...permissionDenied("browser-action", failure.hint ?? failure.message, failure), command };
  }
  if (failure.code === "invalid_target" || failure.code === "ownership_conflict") {
    return { ...invalidTarget("browser-action", failure.tabId ?? failure.sessionId ?? failure.command ?? failure.code, failure), command };
  }
  if (failure.code === "browser_error" || failure.code === "connection_failed") {
    return { ...browserError("browser-action", failure.message, failure.hint, failure), command };
  }
  return { ...unsupportedSurface("browser-action", failure.hint ?? failure.message, failure), command };
}

function normalizeBrowserActionTab(input: unknown): BrowserActionTabResultValue | null {
  if (!input || typeof input !== "object") {
    return null;
  }
  const record = input as Record<string, unknown>;
  if (!Number.isInteger(record.id) || (record.id as number) <= 0) {
    return null;
  }
  const title = normalizeText(record.title);
  const url = normalizeText(record.url);
  const favIconUrl = normalizeText(record.favIconUrl);
  return {
    id: record.id as number,
    ...(title ? { title } : {}),
    ...(typeof record.active === "boolean" ? { active: record.active } : {}),
    ...(url ? { url } : {}),
    ...(favIconUrl ? { favIconUrl } : {}),
  };
}

function normalizeUserTab(tab: NormalizedTabContext): BrowserActionUserTabValue | null {
  if (tab.id === undefined) {
    return null;
  }
  return {
    id: tab.id,
    ...(tab.title ? { title: tab.title } : {}),
    ...(tab.url ? { url: tab.url } : {}),
    ...(tab.favIconUrl ? { favIconUrl: tab.favIconUrl } : {}),
    ...(tab.lastAccessed !== undefined || tab.lastOpened !== undefined
      ? { lastOpened: toIsoDate(tab.lastAccessed ?? tab.lastOpened) }
      : {}),
    ...(tab.sessionTitle ? { tabGroup: tab.sessionTitle } : {}),
  };
}

function normalizeText(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const text = value.trim();
  return text ? text : undefined;
}

function toIsoDate(value: unknown): string {
  const time = typeof value === "number" ? value : Number.NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : new Date(0).toISOString();
}

function isWindowRecord(value: unknown): value is { id: number; focused?: boolean } {
  return Boolean(value && typeof value === "object" && Number.isInteger((value as { id?: unknown }).id));
}

function unsupportedBrowserAction(
  requestedCommand: string,
  hint?: string,
  sessionId?: string,
  tabId?: number,
): BrowserActionFailureResult {
  const failure = unsupportedSurface("browser-action", hint ?? `Unsupported browser-action command ${requestedCommand}`, {
    requestedCommand,
    ...(sessionId ? { sessionId } : {}),
    ...(tabId !== undefined ? { tabId } : {}),
  });
  return { ...failure, command: requestedCommand as BrowserActionCommandName };
}

function confirmationRequiredBrowserAction(
  command: BrowserActionCommandName,
  reason: string,
  message: string,
  details?: unknown,
): BrowserActionFailureResult {
  return {
    ok: false,
    command,
    code: "confirmation_required",
    surface: "page-interaction",
    reason,
    message,
    ...(details !== undefined ? { details } : {}),
  };
}

function pageInteractionConfirmation(
  command: PageInteractionCommand,
  currentUrl: string | undefined,
): { reason: string; message: string; origin?: string } | null {
  if (command.risk && command.risk !== "normal") {
    return {
      reason: command.risk,
      message: "Page interaction requires explicit user confirmation before high-consequence control.",
      origin: originFromUrl(currentUrl),
    };
  }

  if (command.command === BrowserActionCommandName.navigate) {
    const targetSensitive = classifySensitiveUrl(command.url);
    if (targetSensitive) {
      return targetSensitive;
    }
  }

  const currentSensitive = classifySensitiveUrl(currentUrl);
  if (currentSensitive) {
    return currentSensitive;
  }

  return null;
}

function classifySensitiveUrl(url: unknown): { reason: string; message: string; origin?: string } | null {
  if (typeof url !== "string") {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol === "file:") {
    return {
      reason: "sensitive_file_url",
      message: "Local file pages require explicit user confirmation before page control.",
      origin: "file://",
    };
  }
  const hostname = parsed.hostname.toLowerCase();
  const href = parsed.href.toLowerCase();
  if (hostname.endsWith(".internal") || hostname.endsWith(".corp") || isPrivateNetworkHost(hostname)) {
    return {
      reason: "internal_page",
      message: "Private or internal pages require explicit user confirmation before page control.",
      origin: parsed.origin,
    };
  }
  if (hostname.endsWith(".gov") || hostname.includes("government") || href.includes("/gov/")) {
    return {
      reason: "government",
      message: "Government pages require explicit user confirmation before page control.",
      origin: parsed.origin,
    };
  }
  if (/\b(bank|brokerage|paypal|stripe|payment|billing|checkout|tax|irs|treasury|wallet|crypto)\b/u.test(href)) {
    return {
      reason: "financial",
      message: "Financial, payment, or tax pages require explicit user confirmation before page control.",
      origin: parsed.origin,
    };
  }
  return null;
}

function isPrivateNetworkHost(hostname: string): boolean {
  if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1") {
    return false;
  }
  if (/^10\./u.test(hostname) || /^192\.168\./u.test(hostname)) {
    return true;
  }
  const match = /^172\.(\d+)\./u.exec(hostname);
  return match ? Number(match[1]) >= 16 && Number(match[1]) <= 31 : false;
}

function originFromUrl(url: unknown): string | undefined {
  if (typeof url !== "string") {
    return undefined;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === "file:" ? "file://" : parsed.origin;
  } catch {
    return undefined;
  }
}
