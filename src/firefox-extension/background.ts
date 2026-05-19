import {
  createNativeHostStatus,
  FIREFOX_NATIVE_HOST_NAME,
  HANDS_OFF_WARNING,
  HIDDEN_CURSOR_STATE,
  NATIVE_HOST_STATUS_STORAGE_KEY,
  normalizeCursorState,
  RuntimeMessageType,
  UNKNOWN_AUTH_STATUS,
  type AuthStatus,
  type CursorState,
  type HandsOffStatus,
  type NativeHostStatus,
} from "../extension/contracts.js";
import { ContextSurfaceAdapter } from "../context-surfaces/index.js";
import { normalizePageSnapshot } from "../context-surfaces/page-snapshot.js";
import { PermissionGate, type PermissionSurface } from "../permission-gate/index.js";
import { normalizeOrigin } from "../permission-gate/permission-policy.js";
import { FirefoxBrowserControlAdapter } from "../browser-control/firefox-adapter.js";
import { BrowserActionCommandName, BrowserActionRouter, type BrowserActionResult } from "../browser-actions/index.js";
import { FirefoxGroupingSubstitute, NativeTabGroupsSessionPresenter, SessionGroupStore } from "../session-grouping/index.js";
import { ContentScriptInjector, type ContentScriptInjectionResult } from "./content-script-injector.js";
import { classifyHandsOffTarget, HandsOffSessionController } from "./hands-off-session.js";
import { executePageInteractionCommand, type PageInteractionFileReadResult } from "./page-interaction.js";
import {
  BROWSER_ACTION_RESULT_METHOD,
  createActivePageSnapshotBridgeResult,
  type SnapshotBridgeSource,
} from "./snapshot-bridge-result.js";
import { TabWindowObserver, type BrowserLifecycleEvent } from "./tab-window-observer.js";

type BrowserApi = typeof globalThis & {
  browser?: any;
  chrome?: any;
};

const runtime = ((globalThis as BrowserApi).browser ?? (globalThis as BrowserApi).chrome) as any;
const HEARTBEAT_CLEANUP_ALARM = "codex.heartbeatCleanup";
const NATIVE_RECONNECT_ALARM = "codex.nativeReconnect";
const LIFECYCLE_ALARM_PERIOD_MINUTES = 1;
const HEARTBEAT_STALE_AFTER_MS = 30_000;
const FILE_HANDOFF_NATIVE_TYPE = "FILE_HANDOFF";
const NATIVE_FILE_CHUNK_SIZE = 192 * 1024;
const MAX_NATIVE_UPLOAD_BYTES = 8 * 1024 * 1024;
const NATIVE_FILE_READ_TIMEOUT_MS = 15_000;
let nativePort: any = null;
let currentStatus: NativeHostStatus = createNativeHostStatus("missing", { now: Date.now() });
let authStatus: AuthStatus = UNKNOWN_AUTH_STATUS;
let cursorState: CursorState = HIDDEN_CURSOR_STATE;
let nativeFileReadId = 0;
const pendingNativeFileReads = new Map<number, {
  resolve: (value: NativeFileChunkResponse) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}>();
const contextSurfaces = new ContextSurfaceAdapter();
const permissionGate = new PermissionGate({ storage: runtime?.storage?.local });
const handsOff = new HandsOffSessionController({ storage: runtime?.storage?.local });
const contentScriptInjector = new ContentScriptInjector({
  tabsApi: runtime?.tabs,
  scriptingApi: runtime?.scripting,
  permissionGate,
});
const browserControl = new FirefoxBrowserControlAdapter();
const sessionGrouping = new FirefoxGroupingSubstitute(
  new SessionGroupStore({
    async getItem(key: string): Promise<unknown> {
      const stored = await runtime?.storage?.local?.get?.(key);
      return stored?.[key];
    },
    async setItem(key: string, value: unknown): Promise<void> {
      await runtime?.storage?.local?.set?.({ [key]: value });
    },
  }),
  new NativeTabGroupsSessionPresenter({ tabs: runtime?.tabs, tabGroups: runtime?.tabGroups }),
);
const browserActions = new BrowserActionRouter({
  browserControl,
  context: contextSurfaces,
  permissionGate,
  sessionGrouping,
  tabsApi: runtime?.tabs,
  windowsApi: runtime?.windows,
  runtimeApi: runtime?.runtime,
  historyApi: runtime?.history,
  bookmarksApi: runtime?.bookmarks,
  topSitesApi: runtime?.topSites,
  readingListApi: runtime?.readingList,
  downloadsApi: runtime?.downloads,
  activePageSnapshot: (tabId?: number) => getActivePageSnapshot(tabId),
  pageInteraction: (command) =>
    executePageInteractionCommand(command, {
      scriptingApi: runtime?.scripting,
      tabsApi: runtime?.tabs,
      prepareContentScript: (tabId) => prepareContentScript(tabId),
      fileReader: (filePath) => readNativeUploadFile(filePath),
    }),
});
const tabWindowObserver = new TabWindowObserver({
  tabsApi: runtime?.tabs,
  windowsApi: runtime?.windows,
  onActiveTabsChanged: (tabIds) => broadcastCursorState(cursorState, tabIds),
  onLifecycleEvent: (event) => handleBrowserLifecycleEvent(event),
});

contextSurfaces.onNotification(async (event) => {
  if (event.surface === "downloads") {
    const allowed = await permissionGate.ensureAllowed({
      surface: "downloads",
      url: extractUrl(event.payload),
    });
    if (!allowed.ok) {
      return;
    }
  }
  const method = event.surface === "downloads" ? "onDownloadChange" : event.method;
  nativePort?.postMessage?.({
    jsonrpc: "2.0",
    method,
    params: event.payload,
  });
});
browserControl.events.addListener((event) => postBrowserEvent(event));

void connectNativeHost();
registerDownloadListeners();
registerLifecycleAlarms();
void tabWindowObserver.initialize();

runtime?.runtime?.onMessage?.addListener((message: any, sender: any) =>
  handleRuntimeMessage(message, sender).catch((error) => ({ ok: false, error: errorMessage(error) })),
);

export async function handleRuntimeMessage(message: any, sender?: any): Promise<unknown> {
  switch (message?.type) {
    case RuntimeMessageType.getNativeHostStatus:
      return { ok: true, status: await getNativeHostStatus() };
    case RuntimeMessageType.reconnectNativeHost:
      return { ok: true, status: await connectNativeHost() };
    case RuntimeMessageType.getAuthStatus:
      requestAuthStatus();
      return { ok: true, status: authStatus };
    case RuntimeMessageType.getHandsOffStatus:
      return { ok: true, status: await handsOff.status() };
    case RuntimeMessageType.enableHandsOff:
      return await enableHandsOff({
        confirm: message.confirm === true,
        ...(Number.isInteger(message.tabId) ? { tabId: message.tabId } : {}),
      });
    case RuntimeMessageType.revokeHandsOff:
      return await revokeHandsOff();
    case RuntimeMessageType.getAgentCursorState:
      return { ok: true, state: cursorState };
    case RuntimeMessageType.agentCursorState:
      cursorState = normalizeCursorState(message.state);
      await broadcastCursorState(cursorState);
      return { ok: true };
    case RuntimeMessageType.agentCursorArrived:
      nativePort?.postMessage?.({
        type: RuntimeMessageType.agentCursorArrived,
        sessionId: message.sessionId,
        turnId: message.turnId,
        moveSequence: message.moveSequence,
        tabId: sender?.tab?.id,
      });
      return { ok: true };
    case RuntimeMessageType.getTabsContext:
      return await gateSurface("tabs", async () => contextSurfaces.handleTabs(await runtime.tabs.query({})));
    case RuntimeMessageType.getUserHistory:
      return await gateSurface("history", async () => contextSurfaces.handleHistory(runtime.history, message.query ?? {}));
    case RuntimeMessageType.getBookmarksContext:
      return await gateSurface("bookmarks", async () => contextSurfaces.handleBookmarks(runtime.bookmarks));
    case RuntimeMessageType.getTopSitesContext:
      return await gateSurface("topSites", async () => contextSurfaces.handleTopSites(runtime.topSites));
    case RuntimeMessageType.getReadingListContext:
      return await gateSurface("readingList", async () => contextSurfaces.handleReadingList(runtime.readingList));
    case RuntimeMessageType.getPermissionStatus:
      return { ok: true, status: await permissionGate.status((await getActiveTab())?.url) };
    case RuntimeMessageType.grantPermissionOrigin:
      return { ok: true, state: await permissionGate.setOriginDecision(message.url, "allow") };
    case RuntimeMessageType.denyPermissionOrigin:
      return { ok: true, state: await permissionGate.setOriginDecision(message.url, "deny") };
    case RuntimeMessageType.revokePermissionOrigin:
      return { ok: true, state: await permissionGate.revokeOrigin(message.url) };
    case RuntimeMessageType.grantPermissionSurface:
      return { ok: true, state: await permissionGate.setSurfaceDecision(message.surface, "allow") };
    case RuntimeMessageType.denyPermissionSurface:
      return { ok: true, state: await permissionGate.setSurfaceDecision(message.surface, "deny") };
    case RuntimeMessageType.browserActionCommand:
      return await handleBrowserActionCommand(message.command ?? message.params, undefined, "runtime");
    default:
      return { ok: false, error: "unknown_message" };
  }
}

export async function connectNativeHost(): Promise<NativeHostStatus> {
  await setNativeHostStatus(createNativeHostStatus("connecting"));
  try {
    nativePort = runtime.runtime.connectNative(FIREFOX_NATIVE_HOST_NAME);
    nativePort.onDisconnect?.addListener?.(() => {
      const error = runtime.runtime.lastError?.message;
      rejectPendingNativeFileReads(error ? `Native host disconnected: ${error}` : "Native host disconnected.");
      void setNativeHostStatus(createNativeHostStatus(error ? "missing" : "disconnected", { error }));
    });
    nativePort.onMessage?.addListener?.((message: any) => {
      if (handleNativeFileReadResponse(message)) {
        return;
      }
      updateAuthStatusFromNativeMessage(message);
      if (message?.type === RuntimeMessageType.agentCursorState) {
        cursorState = normalizeCursorState(message.state);
        void broadcastCursorState(cursorState);
      }
      if (message?.type === RuntimeMessageType.browserActionCommand) {
        void handleBrowserActionCommand(message.command ?? message.params, message.id, "native");
      }
    });
    return await setNativeHostStatus(createNativeHostStatus("connected"));
  } catch (error) {
    return await setNativeHostStatus(createNativeHostStatus("missing", { error: errorMessage(error) }));
  }
}

type NativeFileChunkResponse = {
  ok: true;
  name: string;
  type?: string;
  size: number;
  lastModified?: number;
  offset: number;
  bytesRead: number;
  chunkBase64: string;
  eof: boolean;
};

type NativeFileChunkNormalizeResult =
  | { ok: true; chunk: NativeFileChunkResponse }
  | Extract<PageInteractionFileReadResult, { ok: false }>;

async function readNativeUploadFile(filePath: string): Promise<PageInteractionFileReadResult> {
  if (!nativePort?.postMessage) {
    return unsupportedNativeFileRead("native file handoff unavailable");
  }

  const chunks: string[] = [];
  let offset = 0;
  let name = "";
  let type: string | undefined;
  let size = 0;
  let lastModified: number | undefined;
  for (;;) {
    const chunk = await requestNativeFileChunk(filePath, offset);
    const normalized = normalizeNativeFileChunk(chunk);
    if (!normalized.ok) {
      return normalized;
    }
    if (normalized.chunk.size > MAX_NATIVE_UPLOAD_BYTES) {
      return unsupportedNativeFileRead("approved file is too large for native file handoff");
    }
    name = normalized.chunk.name;
    type = normalized.chunk.type;
    size = normalized.chunk.size;
    lastModified = normalized.chunk.lastModified;
    chunks.push(normalized.chunk.chunkBase64);
    offset += normalized.chunk.bytesRead;
    if (normalized.chunk.eof) {
      break;
    }
  }

  return {
    ok: true,
    value: {
      name,
      ...(type ? { type } : {}),
      size,
      ...(lastModified !== undefined ? { lastModified } : {}),
      bytesBase64: chunks.join(""),
    },
  };
}

async function requestNativeFileChunk(filePath: string, offset: number): Promise<unknown> {
  const id = Date.now() + (++nativeFileReadId);
  return await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      pendingNativeFileReads.delete(id);
      reject(new Error("Timed out waiting for native file handoff."));
    }, NATIVE_FILE_READ_TIMEOUT_MS);
    pendingNativeFileReads.set(id, { resolve, reject, timeout });
    nativePort.postMessage({
      type: FILE_HANDOFF_NATIVE_TYPE,
      id,
      command: "readFileChunk",
      filePath,
      offset,
      chunkSize: NATIVE_FILE_CHUNK_SIZE,
    });
  });
}

function handleNativeFileReadResponse(message: any): boolean {
  const id = Number.isInteger(message?.id) ? message.id as number : null;
  if (id === null || !pendingNativeFileReads.has(id)) {
    return false;
  }

  const pending = pendingNativeFileReads.get(id)!;
  pendingNativeFileReads.delete(id);
  clearTimeout(pending.timeout);
  if (message?.type === "error") {
    pending.reject(new Error(typeof message.error === "string" ? message.error : "Native file handoff failed."));
    return true;
  }
  if (message?.type === "response") {
    pending.resolve(message.result);
    return true;
  }
  pending.reject(new Error("Native file handoff returned an invalid response."));
  return true;
}

function rejectPendingNativeFileReads(message: string): void {
  for (const [id, pending] of pendingNativeFileReads) {
    clearTimeout(pending.timeout);
    pending.reject(new Error(message));
    pendingNativeFileReads.delete(id);
  }
}

function normalizeNativeFileChunk(value: unknown): NativeFileChunkNormalizeResult {
  if (!value || typeof value !== "object") {
    return browserNativeFileRead("native file handoff returned an invalid response");
  }
  const record = value as Partial<NativeFileChunkResponse>;
  if (
    record.ok !== true ||
    typeof record.name !== "string" ||
    !Number.isInteger(record.size) ||
    !Number.isInteger(record.offset) ||
    !Number.isInteger(record.bytesRead) ||
    typeof record.chunkBase64 !== "string" ||
    typeof record.eof !== "boolean"
  ) {
    return browserNativeFileRead("native file handoff returned an invalid response");
  }
  return {
    ok: true,
    chunk: {
      ok: true,
      name: record.name,
      ...(typeof record.type === "string" ? { type: record.type } : {}),
      size: record.size as number,
      ...(Number.isInteger(record.lastModified) ? { lastModified: record.lastModified } : {}),
      offset: record.offset as number,
      bytesRead: record.bytesRead as number,
      chunkBase64: record.chunkBase64,
      eof: record.eof,
    },
  };
}

function unsupportedNativeFileRead(hint: string): Extract<PageInteractionFileReadResult, { ok: false }> {
  return {
    ok: false,
    code: "unsupported",
    surface: "page-interaction",
    message: "page-interaction is unavailable in this Firefox port",
    hint,
  };
}

function browserNativeFileRead(message: string): Extract<PageInteractionFileReadResult, { ok: false }> {
  return {
    ok: false,
    code: "browser_error",
    surface: "page-interaction",
    message,
  };
}

function requestAuthStatus(): void {
  nativePort?.postMessage?.({ type: "auth", id: Date.now(), command: "status" });
}

function updateAuthStatusFromNativeMessage(message: any): void {
  if (message?.type === "response" && message?.result?.auth) {
    authStatus = normalizeAuthStatus(message.result.auth);
    return;
  }

  if (message?.type === "notification" && message.method === "account/updated") {
    const mode = message.params?.authMode === "chatgpt" ? "chatgpt" : message.params?.authMode === "apikey" ? "apiKey" : "none";
    authStatus = {
      state: mode === "none" ? "auth_required" : "authenticated",
      mode,
      ...(typeof message.params?.planType === "string" ? { planType: message.params.planType } : {}),
    };
    return;
  }

  if (message?.type === "notification" && message.method === "account/login/completed") {
    authStatus = {
      state: message.params?.success === true ? "authenticated" : "login_failed",
      mode: "unknown",
      ...(typeof message.params?.loginId === "string" ? { loginId: message.params.loginId } : {}),
      ...(typeof message.params?.error === "string" ? { error: message.params.error } : {}),
    };
  }
}

function normalizeAuthStatus(value: unknown): AuthStatus {
  if (!value || typeof value !== "object") {
    return UNKNOWN_AUTH_STATUS;
  }
  const status = value as Partial<AuthStatus>;
  const allowedStates = new Set(["unknown", "no_auth_required", "auth_required", "authenticated", "login_pending", "login_failed"]);
  const allowedModes = new Set(["none", "apiKey", "chatgpt", "unknown"]);
  return {
    state: allowedStates.has(status.state ?? "") ? (status.state as AuthStatus["state"]) : "unknown",
    mode: allowedModes.has(status.mode ?? "") ? (status.mode as AuthStatus["mode"]) : "unknown",
    ...(typeof status.requiresOpenaiAuth === "boolean" ? { requiresOpenaiAuth: status.requiresOpenaiAuth } : {}),
    ...(typeof status.email === "string" ? { email: status.email } : {}),
    ...(typeof status.planType === "string" ? { planType: status.planType } : {}),
    ...(typeof status.loginId === "string" ? { loginId: status.loginId } : {}),
    ...(typeof status.error === "string" ? { error: status.error } : {}),
  };
}

export async function injectContentScript(tabId: number): Promise<void> {
  const result = await prepareContentScript(tabId);
  if (!result.ok) {
    throw new Error(result.message);
  }
}

export async function prepareContentScript(tabId: number): Promise<ContentScriptInjectionResult> {
  return contentScriptInjector.ensureInjected(tabId);
}

async function enableHandsOff(options: { confirm?: boolean; tabId?: number } = {}): Promise<unknown> {
  const activeTab = options.tabId !== undefined && runtime?.tabs?.get ? await runtime.tabs.get(options.tabId).catch(() => null) : await getActiveTab();
  if (!activeTab || typeof activeTab.id !== "number") {
    return { ok: false, code: "invalid_target", message: "Active tab is unavailable.", status: await handsOff.status() };
  }

  const sessionId = createHandsOffSessionId();
  const started = await browserActions.handle({
    command: BrowserActionCommandName.startSession,
    sessionId,
    turnId: "hands-off",
  });
  if (!started.ok) {
    return { ok: false, code: "session_start_failed", message: browserActionErrorMessage(started), result: started, status: await handsOff.status() };
  }

  const attached = await attachCurrentHandsOffTabs(sessionId, activeTab);
  if (attached.tabIds.length === 0) {
    await browserActions.handle({ command: BrowserActionCommandName.finishSession, sessionId }).catch(() => undefined);
    return { ok: false, code: "tab_attach_failed", message: "Hands-off could not attach any browser tabs.", status: await handsOff.status() };
  }

  const status = await handsOff.activate({
    sessionId,
    tabId: activeTab.id,
    ownedTabIds: attached.tabIds,
    autoAllowedOrigins: attached.autoAllowedOrigins,
  });
  postHandsOffEvent("handsOff.enabled", status);
  return { ok: true, status, session: started, attached, warning: HANDS_OFF_WARNING };
}

async function revokeHandsOff(): Promise<unknown> {
  const current = await handsOff.status();
  if (current.state === "active") {
    if (current.sessionId) {
      await browserActions.handle({ command: BrowserActionCommandName.finishSession, sessionId: current.sessionId }).catch(() => undefined);
    }
    cursorState = HIDDEN_CURSOR_STATE;
    await broadcastCursorState(cursorState, current.ownedTabIds);
    await revokeAutoAllowedOrigins(current);
  }
  const status = await handsOff.revoke();
  postHandsOffEvent("handsOff.revoked", status);
  return { ok: true, status };
}

async function allowHandsOffOrigin(url: unknown): Promise<string | undefined> {
  if (typeof url !== "string") {
    return undefined;
  }
  const origin = normalizeOrigin(url);
  if (!origin) {
    return undefined;
  }
  const current = await permissionGate.status(url);
  if (current.state.origins[origin]?.decision === "allow") {
    return undefined;
  }
  await permissionGate.setOriginDecision(url, "allow");
  return origin;
}

async function attachCurrentHandsOffTabs(
  sessionId: string,
  activeTab: any,
): Promise<{ tabIds: number[]; autoAllowedOrigins: string[]; failures: number }> {
  const tabMap = new Map<number, any>();
  for (const tab of await queryAllTabsForHandsOff(activeTab)) {
    if (typeof tab?.id === "number") {
      tabMap.set(tab.id, tab);
    }
  }
  if (typeof activeTab?.id === "number") {
    tabMap.set(activeTab.id, activeTab);
  }

  const tabIds: number[] = [];
  const autoAllowedOrigins: string[] = [];
  let failures = 0;
  for (const tab of tabMap.values()) {
    const attached = await attachHandsOffTab(sessionId, tab);
    if (!attached.ok) {
      failures += 1;
      continue;
    }
    tabIds.push(attached.tabId);
    if (attached.autoAllowedOrigin) {
      autoAllowedOrigins.push(attached.autoAllowedOrigin);
    }
  }
  return { tabIds: uniqueSorted(tabIds), autoAllowedOrigins: uniqueSortedStrings(autoAllowedOrigins), failures };
}

async function queryAllTabsForHandsOff(activeTab: any): Promise<any[]> {
  try {
    const tabs = runtime?.tabs?.query ? await runtime.tabs.query({}) : [];
    return Array.isArray(tabs) ? tabs : [];
  } catch {
    return typeof activeTab?.id === "number" ? [activeTab] : [];
  }
}

async function attachHandsOffTab(
  sessionId: string,
  tab: any,
): Promise<{ ok: true; tabId: number; autoAllowedOrigin?: string } | { ok: false }> {
  if (!tab || typeof tab.id !== "number") {
    return { ok: false };
  }
  const attached = await browserActions.handle({
    command: BrowserActionCommandName.attachTab,
    sessionId,
    tabId: tab.id,
  });
  if (!attached.ok) {
    return { ok: false };
  }
  const autoAllowedOrigin = await maybeAllowHandsOffOrigin(tab);
  return { ok: true, tabId: tab.id, ...(autoAllowedOrigin ? { autoAllowedOrigin } : {}) };
}

async function maybeAllowHandsOffOrigin(tab: any): Promise<string | undefined> {
  const decision = classifyHandsOffTarget(tab);
  return decision.ok ? await allowHandsOffOrigin(tab?.url) : undefined;
}

async function revokeAutoAllowedOrigins(status: HandsOffStatus): Promise<void> {
  await Promise.allSettled((status.autoAllowedOrigins ?? []).map((origin) => permissionGate.revokeOrigin(origin)));
}

function uniqueSorted(values: number[]): number[] {
  return [...new Set(values)].sort((left, right) => left - right);
}

function uniqueSortedStrings(values: string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

function createHandsOffSessionId(): string {
  return `hands-off-${Date.now().toString(36)}`;
}

function browserActionErrorMessage(result: BrowserActionResult): string {
  return typeof (result as { message?: unknown }).message === "string"
    ? (result as { message: string }).message
    : "Hands-off browser action failed.";
}

function postHandsOffEvent(method: string, status: HandsOffStatus): void {
  nativePort?.postMessage?.({
    jsonrpc: "2.0",
    method,
    params: summarizeHandsOffStatus(status),
  });
}

function summarizeHandsOffStatus(status: HandsOffStatus): Record<string, unknown> {
  return {
    state: status.state,
    sessionId: status.sessionId,
    ownedTabCount: status.ownedTabIds.length,
    pendingConfirmationReason: status.pendingConfirmation?.reason,
  };
}

async function getNativeHostStatus(): Promise<NativeHostStatus> {
  const stored = await runtime.storage.local.get(NATIVE_HOST_STATUS_STORAGE_KEY);
  return stored?.[NATIVE_HOST_STATUS_STORAGE_KEY] ?? currentStatus;
}

async function setNativeHostStatus(status: NativeHostStatus): Promise<NativeHostStatus> {
  currentStatus = status;
  await runtime.storage.local.set({ [NATIVE_HOST_STATUS_STORAGE_KEY]: status });
  return status;
}

async function broadcastCursorState(state: CursorState, tabIds?: readonly number[]): Promise<void> {
  const tabs = tabIds ? tabIds.map((id) => ({ id })) : await runtime.tabs.query({});
  await Promise.allSettled(
    tabs
      .filter((tab: any) => typeof tab.id === "number")
      .map((tab: any) =>
        runtime.tabs.sendMessage(tab.id, {
          type: RuntimeMessageType.agentCursorState,
          state,
        }),
      ),
  );
}

async function handleBrowserLifecycleEvent(event: BrowserLifecycleEvent): Promise<void> {
  await cleanupRemovedTab(event);
  await attachHandsOffLifecycleTab(event);
  postBrowserEvent(event);
}

async function cleanupRemovedTab(event: BrowserLifecycleEvent): Promise<void> {
  const tabId = event.type === "browser.tabRemoved"
    ? event.tabId
    : event.type === "browser.tabReplaced"
      ? event.removedTabId
      : undefined;
  if (typeof tabId !== "number") {
    return;
  }
  const sessionId = browserControl.registry.detachTab(tabId);
  if (sessionId) {
    browserActions.sessionStore.detachTab(sessionId, tabId);
    await handsOff.forgetOwnedTab(tabId);
    await sessionGrouping.removeTab(sessionId, tabId);
    await sessionGrouping.syncPresentation();
  }
}

async function attachHandsOffLifecycleTab(event: BrowserLifecycleEvent): Promise<void> {
  const tabId = await handsOff.ownedLifecycleTab(event);
  if (typeof tabId !== "number") {
    return;
  }
  const status = await handsOff.status();
  if (status.state !== "active" || !status.sessionId) {
    return;
  }
  const tab = runtime?.tabs?.get ? await runtime.tabs.get(tabId).catch(() => null) : null;
  const attached = await attachHandsOffTab(status.sessionId, tab ?? { id: tabId });
  if (attached.ok) {
    await handsOff.recordOwnedTab(tabId, { ...(attached.autoAllowedOrigin ? { autoAllowedOrigin: attached.autoAllowedOrigin } : {}) });
  }
}

function registerDownloadListeners(): void {
  runtime?.downloads?.onCreated?.addListener?.((download: unknown) => {
    void contextSurfaces.handleDownloadCreated(download as never);
  });
  runtime?.downloads?.onChanged?.addListener?.((delta: unknown) => {
    void contextSurfaces.handleDownloadChanged(delta as never);
  });
}

function registerLifecycleAlarms(): void {
  const alarms = runtime?.alarms;
  if (!alarms?.create || !alarms?.onAlarm?.addListener) {
    return;
  }
  safeAlarmCreate(HEARTBEAT_CLEANUP_ALARM, { periodInMinutes: LIFECYCLE_ALARM_PERIOD_MINUTES });
  safeAlarmCreate(NATIVE_RECONNECT_ALARM, { periodInMinutes: LIFECYCLE_ALARM_PERIOD_MINUTES });
  alarms.onAlarm.addListener((alarm: { name?: string }) => {
    void handleLifecycleAlarm(alarm).catch(() => undefined);
  });
}

function safeAlarmCreate(name: string, options: { periodInMinutes: number }): void {
  try {
    void Promise.resolve(runtime?.alarms?.create?.(name, options)).catch(() => undefined);
  } catch {
    // Alarm setup is best-effort; foreground commands remain usable without it.
  }
}

async function handleLifecycleAlarm(alarm: { name?: string }): Promise<void> {
  if (alarm.name === HEARTBEAT_CLEANUP_ALARM) {
    await cleanupStaleBrowserControlSessions();
    return;
  }
  if (alarm.name === NATIVE_RECONNECT_ALARM && currentStatus.state !== "connected" && currentStatus.state !== "connecting") {
    await connectNativeHost();
  }
}

async function cleanupStaleBrowserControlSessions(now = Date.now()): Promise<void> {
  await preserveActiveHandsOffSession(now);
  const detached = await browserControl.cleanupStale(now, HEARTBEAT_STALE_AFTER_MS);
  const cleanedSessionIds = new Set<string>();
  for (const item of detached) {
    cleanedSessionIds.add(item.sessionId);
    browserActions.sessionStore.finish(item.sessionId);
  }
  for (const stale of browserActions.sessionStore.cleanupStale(now, HEARTBEAT_STALE_AFTER_MS)) {
    cleanedSessionIds.add(stale.sessionId);
  }
  if (cleanedSessionIds.size === 0) {
    return;
  }
  for (const sessionId of cleanedSessionIds) {
    await sessionGrouping.finishSession(sessionId);
  }
  await sessionGrouping.syncPresentation();
  const status = await handsOff.status();
  if (status.state === "active" && status.sessionId && cleanedSessionIds.has(status.sessionId)) {
    cursorState = HIDDEN_CURSOR_STATE;
    await broadcastCursorState(cursorState, status.ownedTabIds);
    await handsOff.revoke();
  }
}

async function preserveActiveHandsOffSession(now: number): Promise<void> {
  const status = await handsOff.status();
  if (status.state !== "active" || !status.sessionId) {
    return;
  }

  browserActions.sessionStore.heartbeat(status.sessionId, now);
  if (browserControl.diagnostics().sessions.some((session) => session.sessionId === status.sessionId)) {
    await browserControl.heartbeatSession(status.sessionId, now).catch(() => undefined);
  }
}

function postBrowserEvent(event: unknown): void {
  nativePort?.postMessage?.({
    jsonrpc: "2.0",
    method: "onBrowserEvent",
    params: event,
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function handleBrowserActionCommand(command: unknown, id?: unknown, source: SnapshotBridgeSource = "runtime"): Promise<BrowserActionResult> {
  const result = await browserActions.handle(command);
  await syncHandsOffFromBrowserActionResult(result);
  if (result.ok && (result.command === BrowserActionCommandName.setCursorState || result.command === BrowserActionCommandName.moveMouse)) {
    cursorState = result.state;
    await broadcastCursorState(cursorState);
  }
  if (id !== undefined) {
    nativePort?.postMessage?.({
      type: RuntimeMessageType.browserActionCommand,
      id,
      result,
    });
  } else {
    postBrowserActionResult(result, source);
  }
  return result;
}

async function syncHandsOffFromBrowserActionResult(result: BrowserActionResult): Promise<void> {
  const status = await handsOff.status();
  if (status.state !== "active" || !status.sessionId) {
    return;
  }
  const record = result as Record<string, unknown>;
  if (record.sessionId !== status.sessionId) {
    return;
  }

  if (
    result.ok &&
    (result.command === BrowserActionCommandName.attachTab ||
      result.command === BrowserActionCommandName.trackTab ||
      result.command === BrowserActionCommandName.claimUserTab ||
      result.command === BrowserActionCommandName.createTab)
  ) {
    const tabId = Number.isInteger(record.tabId) ? (record.tabId as number) : undefined;
    if (tabId !== undefined) {
      const tab = record.tab && typeof record.tab === "object" ? (record.tab as { url?: unknown }) : null;
      const autoAllowedOrigin = await allowHandsOffOrigin(tab?.url);
      await handsOff.recordOwnedTab(tabId, { ...(autoAllowedOrigin ? { autoAllowedOrigin } : {}) });
    }
    return;
  }

  if (result.ok && (result.command === BrowserActionCommandName.detachTab || result.command === BrowserActionCommandName.untrackTab)) {
    const tabId = Number.isInteger(record.tabId) ? (record.tabId as number) : undefined;
    if (tabId !== undefined) {
      await handsOff.forgetOwnedTab(tabId);
    }
    return;
  }

  if (result.ok && result.command === BrowserActionCommandName.finishSession) {
    await handsOff.revoke();
  }
}

function postBrowserActionResult(result: BrowserActionResult, source: SnapshotBridgeSource): void {
  const params = createActivePageSnapshotBridgeResult(result, source);
  if (!params) {
    return;
  }
  nativePort?.postMessage?.({
    jsonrpc: "2.0",
    method: BROWSER_ACTION_RESULT_METHOD,
    params,
  });
}

async function gateSurface<T>(surface: PermissionSurface, action: () => Promise<T>): Promise<T | unknown> {
  const activeTab = await getActiveTab();
  const allowed = await permissionGate.ensureAllowed({
    surface,
    url: activeTab?.url,
    incognito: activeTab?.incognito === true,
  });
  if (!allowed.ok) {
    return allowed;
  }
  return action();
}

async function getActiveTab(): Promise<any | null> {
  const tabs = await runtime.tabs.query({ active: true, currentWindow: true });
  return Array.isArray(tabs) ? tabs.find((tab) => typeof tab?.id === "number") ?? null : null;
}

async function getActivePageSnapshot(tabId?: number): Promise<any> {
  const tab = tabId === undefined ? await getActiveTab() : await runtime.tabs.get(tabId);
  if (!tab || typeof tab.id !== "number") {
    return { ok: false, code: "invalid_target", surface: "page", message: "active tab is unavailable" };
  }
  const injected = await prepareContentScript(tab.id);
  if (!injected.ok) {
    return injected;
  }
  const response = await runtime.tabs.sendMessage(tab.id, { type: RuntimeMessageType.collectPageSnapshot });
  const normalized = normalizePageSnapshot(response?.snapshot);
  return normalized.ok ? { ok: true, tabId: tab.id, value: normalized.value } : normalized;
}

function extractUrl(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") {
    return null;
  }
  const download = (payload as { download?: { url?: unknown } }).download;
  return typeof download?.url === "string" ? download.url : null;
}
