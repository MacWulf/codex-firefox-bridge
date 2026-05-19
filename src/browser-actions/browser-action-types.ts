import type { CursorState } from "../extension/contracts.js";
import type { BrowserControlFailure } from "../browser-control/types.js";
import type { CorrelatedOverlayEvent } from "../context-surfaces/overlay-correlation.js";
import type {
  NormalizedBookmarkNode,
  NormalizedFlatSurfaceEntry,
} from "../context-surfaces/bookmarks-context.js";
import type { NormalizedHistoryVisit } from "../context-surfaces/history-context.js";
import type { NormalizedTabContext } from "../context-surfaces/tabs-context.js";
import type { SurfaceFailure } from "../context-surfaces/unsupported-context.js";
import type { PageSnapshot } from "../context-surfaces/page-snapshot.js";
import type { BrowserActionRegistryEntry } from "./browser-action-upstream-registry.js";

export const BrowserActionCommandName = {
  ping: "ping",
  getInfo: "getInfo",
  startSession: "startSession",
  finishSession: "finishSession",
  heartbeat: "heartbeat",
  attachTab: "attachTab",
  detachTab: "detachTab",
  trackTab: "trackTab",
  untrackTab: "untrackTab",
  getTabs: "getTabs",
  getUserTabs: "getUserTabs",
  getUserHistory: "getUserHistory",
  claimUserTab: "claimUserTab",
  createTab: "createTab",
  finalizeTabs: "finalizeTabs",
  nameSession: "nameSession",
  moveMouse: "moveMouse",
  notifyCursorArrived: "notifyCursorArrived",
  executeCdp: "executeCdp",
  executeUnhandledCommand: "executeUnhandledCommand",
  getTabsContext: "getTabsContext",
  getHistory: "getHistory",
  getBookmarks: "getBookmarks",
  getTopSites: "getTopSites",
  getReadingList: "getReadingList",
  showDownload: "showDownload",
  showDefaultDownloadsFolder: "showDefaultDownloadsFolder",
  getActivePageSnapshot: "getActivePageSnapshot",
  click: "click",
  typeText: "typeText",
  selectOption: "selectOption",
  scrollPage: "scrollPage",
  navigate: "navigate",
  fillForm: "fillForm",
  submitPage: "submitPage",
  uploadFile: "uploadFile",
  setCursorState: "setCursorState",
  cursorArrived: "cursorArrived",
  unsupported: "unsupported",
} as const;

export type BrowserActionCommandName = typeof BrowserActionCommandName[keyof typeof BrowserActionCommandName];

export type BrowserActionSessionSnapshot = {
  sessionId: string;
  isRunning: boolean;
  currentTurnId: string | null;
  lastHeartbeatAt: number;
  tabIds: number[];
  cursorState: CursorState;
};

export type BrowserActionFinalizeTabStatus = "handoff" | "deliverable";

export type BrowserActionFinalizeTabEntry = {
  tabId: number;
  status: BrowserActionFinalizeTabStatus;
};

export type BrowserActionTabResultValue = {
  id: number;
  title?: string;
  active?: boolean;
  url?: string;
  favIconUrl?: string;
};

export type BrowserActionUserTabValue = {
  id: number;
  title?: string;
  url?: string;
  favIconUrl?: string;
  lastOpened?: string;
  tabGroup?: string;
};

export type BrowserActionUserHistoryValue = {
  url: string;
  title?: string;
  dateVisited: string;
};

export type BrowserActionInfoValue = {
  name: "Firefox";
  version?: string;
  type: "extension";
  metadata: {
    extensionId?: string;
    extensionInstanceId?: string;
  };
};

export type PingCommand = {
  command: typeof BrowserActionCommandName.ping;
};

export type GetInfoCommand = {
  command: typeof BrowserActionCommandName.getInfo;
};

export type StartSessionCommand = {
  command: typeof BrowserActionCommandName.startSession;
  sessionId: string;
  turnId?: string | null;
  publishTabs?: boolean;
};

export type FinishSessionCommand = {
  command: typeof BrowserActionCommandName.finishSession;
  sessionId: string;
};

export type HeartbeatCommand = {
  command: typeof BrowserActionCommandName.heartbeat;
  sessionId: string;
  now?: number;
};

export type AttachTabCommand = {
  command: typeof BrowserActionCommandName.attachTab;
  sessionId: string;
  tabId: number;
  now?: number;
};

export type DetachTabCommand = {
  command: typeof BrowserActionCommandName.detachTab;
  sessionId?: string;
  tabId: number;
};

export type TrackTabCommand = {
  command: typeof BrowserActionCommandName.trackTab;
  sessionId: string;
  tabId: number;
  now?: number;
};

export type UntrackTabCommand = {
  command: typeof BrowserActionCommandName.untrackTab;
  sessionId?: string;
  tabId: number;
};

export type GetTabsCommand = {
  command: typeof BrowserActionCommandName.getTabs;
  sessionId: string;
};

export type GetUserTabsCommand = {
  command: typeof BrowserActionCommandName.getUserTabs;
  sessionId?: string;
  limit?: number;
};

export type GetUserHistoryCommand = {
  command: typeof BrowserActionCommandName.getUserHistory;
  sessionId?: string;
  query?: string;
  from?: string;
  to?: string;
  limit?: number;
};

export type ClaimUserTabCommand = {
  command: typeof BrowserActionCommandName.claimUserTab;
  sessionId: string;
  tabId: number;
  now?: number;
};

export type CreateTabCommand = {
  command: typeof BrowserActionCommandName.createTab;
  sessionId: string;
  url?: string;
  now?: number;
};

export type FinalizeTabsCommand = {
  command: typeof BrowserActionCommandName.finalizeTabs;
  sessionId: string;
  keep: BrowserActionFinalizeTabEntry[];
  now?: number;
};

export type NameSessionCommand = {
  command: typeof BrowserActionCommandName.nameSession;
  sessionId: string;
  name: string;
  now?: number;
};

export type MoveMouseCommand = {
  command: typeof BrowserActionCommandName.moveMouse;
  sessionId: string;
  turnId: string;
  tabId: number;
  x: number;
  y: number;
  waitForArrival?: boolean;
};

export type NotifyCursorArrivedCommand = {
  command: typeof BrowserActionCommandName.notifyCursorArrived;
  sessionId: string;
  turnId: string;
  moveSequence: number;
  tabId?: number;
};

export type ExecuteCdpCommand = {
  command: typeof BrowserActionCommandName.executeCdp;
  sessionId: string;
  method: string;
  commandParams?: Record<string, unknown>;
  timeoutMs?: number;
};

export type ExecuteUnhandledCommand = {
  command: typeof BrowserActionCommandName.executeUnhandledCommand;
  type?: string;
};

export type GetTabsContextCommand = {
  command: typeof BrowserActionCommandName.getTabsContext;
  tabIds?: number[];
};

export type GetHistoryCommand = {
  command: typeof BrowserActionCommandName.getHistory;
  query?: Record<string, unknown>;
};

export type GetBookmarksCommand = {
  command: typeof BrowserActionCommandName.getBookmarks;
};

export type GetTopSitesCommand = {
  command: typeof BrowserActionCommandName.getTopSites;
};

export type GetReadingListCommand = {
  command: typeof BrowserActionCommandName.getReadingList;
};

export type ShowDownloadCommand = {
  command: typeof BrowserActionCommandName.showDownload;
  downloadId: number;
};

export type ShowDefaultDownloadsFolderCommand = {
  command: typeof BrowserActionCommandName.showDefaultDownloadsFolder;
};

export type GetActivePageSnapshotCommand = {
  command: typeof BrowserActionCommandName.getActivePageSnapshot;
  tabId?: number;
};

export type PageInteractionTarget = {
  selector?: string;
  label?: string;
  text?: string;
  name?: string;
  placeholder?: string;
  role?: string;
  testId?: string;
};

export type PageInteractionRisk =
  | "normal"
  | "legal"
  | "government"
  | "financial"
  | "destructive"
  | "payment"
  | "high_consequence"
  | "sensitive";

export type PageInteractionField = PageInteractionTarget & {
  value: string | boolean;
  kind?: "text" | "select" | "checkbox" | "radio";
  clear?: boolean;
};

export type PageInteractionBaseCommand = {
  sessionId: string;
  tabId: number;
  confirm?: boolean;
  risk?: PageInteractionRisk;
};

export type ClickPageCommand = PageInteractionBaseCommand & {
  command: typeof BrowserActionCommandName.click;
  target: PageInteractionTarget;
};

export type TypeTextPageCommand = PageInteractionBaseCommand & {
  command: typeof BrowserActionCommandName.typeText;
  target: PageInteractionTarget;
  text: string;
  clear?: boolean;
};

export type SelectOptionPageCommand = PageInteractionBaseCommand & {
  command: typeof BrowserActionCommandName.selectOption;
  target: PageInteractionTarget;
  value?: string;
  label?: string;
};

export type ScrollPageCommand = PageInteractionBaseCommand & {
  command: typeof BrowserActionCommandName.scrollPage;
  x?: number;
  y?: number;
  to?: "top" | "bottom";
};

export type NavigatePageCommand = PageInteractionBaseCommand & {
  command: typeof BrowserActionCommandName.navigate;
  url: string;
};

export type FillFormPageCommand = PageInteractionBaseCommand & {
  command: typeof BrowserActionCommandName.fillForm;
  fields: PageInteractionField[];
};

export type SubmitPageCommand = PageInteractionBaseCommand & {
  command: typeof BrowserActionCommandName.submitPage;
  target?: PageInteractionTarget;
};

export type UploadFilePageCommand = PageInteractionBaseCommand & {
  command: typeof BrowserActionCommandName.uploadFile;
  target: PageInteractionTarget;
  filePath?: string;
};

export type PageInteractionCommand =
  | ClickPageCommand
  | TypeTextPageCommand
  | SelectOptionPageCommand
  | ScrollPageCommand
  | NavigatePageCommand
  | FillFormPageCommand
  | SubmitPageCommand
  | UploadFilePageCommand;

export type SetCursorStateCommand = {
  command: typeof BrowserActionCommandName.setCursorState;
  state: unknown;
};

export type CursorArrivedCommand = {
  command: typeof BrowserActionCommandName.cursorArrived;
  sessionId: string;
  turnId: string;
  moveSequence: number;
  tabId?: number;
};

export type UnsupportedCommand = {
  command: typeof BrowserActionCommandName.unsupported;
  requestedCommand: string;
  sessionId?: string;
  tabId?: number;
  hint?: string;
};

export type BrowserActionCommand =
  | PingCommand
  | GetInfoCommand
  | StartSessionCommand
  | FinishSessionCommand
  | HeartbeatCommand
  | AttachTabCommand
  | DetachTabCommand
  | TrackTabCommand
  | UntrackTabCommand
  | GetTabsCommand
  | GetUserTabsCommand
  | GetUserHistoryCommand
  | ClaimUserTabCommand
  | CreateTabCommand
  | FinalizeTabsCommand
  | NameSessionCommand
  | MoveMouseCommand
  | NotifyCursorArrivedCommand
  | ExecuteCdpCommand
  | ExecuteUnhandledCommand
  | GetTabsContextCommand
  | GetHistoryCommand
  | GetBookmarksCommand
  | GetTopSitesCommand
  | GetReadingListCommand
  | ShowDownloadCommand
  | ShowDefaultDownloadsFolderCommand
  | GetActivePageSnapshotCommand
  | PageInteractionCommand
  | SetCursorStateCommand
  | CursorArrivedCommand
  | UnsupportedCommand;

export type BrowserActionFailure = SurfaceFailure | BrowserControlFailure;

export type BrowserActionStartSessionResult = {
  ok: true;
  command: typeof BrowserActionCommandName.startSession;
  status: "started";
  session: BrowserActionSessionSnapshot;
};

export type BrowserActionPingResult = {
  ok: true;
  command: typeof BrowserActionCommandName.ping;
  value: "pong";
};

export type BrowserActionInfoResult = {
  ok: true;
  command: typeof BrowserActionCommandName.getInfo;
  value: BrowserActionInfoValue;
};

export type BrowserActionFinishSessionResult = {
  ok: true;
  command: typeof BrowserActionCommandName.finishSession;
  status: "finished";
  session: BrowserActionSessionSnapshot | null;
  detachedTabIds: number[];
};

export type BrowserActionHeartbeatResult = {
  ok: true;
  command: typeof BrowserActionCommandName.heartbeat;
  status: "heartbeat";
  session: BrowserActionSessionSnapshot;
};

export type BrowserActionAttachTabResult = {
  ok: true;
  command: typeof BrowserActionCommandName.attachTab;
  status: "attached";
  sessionId: string;
  tabId: number;
  session: BrowserActionSessionSnapshot;
};

export type BrowserActionDetachTabResult = {
  ok: true;
  command: typeof BrowserActionCommandName.detachTab;
  status: "detached";
  sessionId: string;
  tabId: number;
  session: BrowserActionSessionSnapshot | null;
};

export type BrowserActionTrackTabResult = {
  ok: true;
  command: typeof BrowserActionCommandName.trackTab;
  status: "attached";
  sessionId: string;
  tabId: number;
  session: BrowserActionSessionSnapshot;
};

export type BrowserActionUntrackTabResult = {
  ok: true;
  command: typeof BrowserActionCommandName.untrackTab;
  status: "detached";
  sessionId: string;
  tabId: number;
  session: BrowserActionSessionSnapshot | null;
};

export type BrowserActionGetTabsResult = {
  ok: true;
  command: typeof BrowserActionCommandName.getTabs;
  value: BrowserActionTabResultValue[];
};

export type BrowserActionGetUserTabsResult = {
  ok: true;
  command: typeof BrowserActionCommandName.getUserTabs;
  value: BrowserActionUserTabValue[];
};

export type BrowserActionGetUserHistoryResult = {
  ok: true;
  command: typeof BrowserActionCommandName.getUserHistory;
  value: BrowserActionUserHistoryValue[];
};

export type BrowserActionClaimUserTabResult = {
  ok: true;
  command: typeof BrowserActionCommandName.claimUserTab;
  status: "claimed";
  sessionId: string;
  tabId: number;
  tab: BrowserActionTabResultValue;
  session: BrowserActionSessionSnapshot;
};

export type BrowserActionCreateTabResult = {
  ok: true;
  command: typeof BrowserActionCommandName.createTab;
  status: "created";
  sessionId: string;
  tabId: number;
  tab: BrowserActionTabResultValue;
  session: BrowserActionSessionSnapshot;
};

export type BrowserActionNameSessionResult = {
  ok: true;
  command: typeof BrowserActionCommandName.nameSession;
  sessionId: string;
  title: string;
  group: unknown;
};

export type BrowserActionFinalizeTabsResult = {
  ok: true;
  command: typeof BrowserActionCommandName.finalizeTabs;
  sessionId: string;
  value: {
    deliverableTabIds: number[];
    handoffTabIds: number[];
  };
};

export type BrowserActionMoveMouseResult = {
  ok: true;
  command: typeof BrowserActionCommandName.moveMouse;
  state: CursorState;
  session: BrowserActionSessionSnapshot | null;
};

export type BrowserActionNotifyCursorArrivedResult = {
  ok: true;
  command: typeof BrowserActionCommandName.notifyCursorArrived;
  event: CorrelatedOverlayEvent;
};

export type BrowserActionExecuteCdpResult = {
  ok: true;
  command: typeof BrowserActionCommandName.executeCdp;
  value: unknown;
};

export type BrowserActionRegistryResult = {
  ok: true;
  command: "registry";
  value: readonly BrowserActionRegistryEntry[];
};

export type BrowserActionTabsContextResult = {
  ok: true;
  command: typeof BrowserActionCommandName.getTabsContext;
  value: NormalizedTabContext[];
};

export type BrowserActionHistoryResult = {
  ok: true;
  command: typeof BrowserActionCommandName.getHistory;
  value: NormalizedHistoryVisit[];
};

export type BrowserActionBookmarksResult = {
  ok: true;
  command: typeof BrowserActionCommandName.getBookmarks;
  value: NormalizedBookmarkNode[];
};

export type BrowserActionTopSitesResult = {
  ok: true;
  command: typeof BrowserActionCommandName.getTopSites;
  value: NormalizedFlatSurfaceEntry[];
};

export type BrowserActionReadingListResult = {
  ok: true;
  command: typeof BrowserActionCommandName.getReadingList;
  value: NormalizedFlatSurfaceEntry[];
};

export type BrowserActionShowDownloadResult = {
  ok: true;
  command: typeof BrowserActionCommandName.showDownload;
  status: "shown";
  downloadId: number;
};

export type BrowserActionShowDefaultDownloadsFolderResult = {
  ok: true;
  command: typeof BrowserActionCommandName.showDefaultDownloadsFolder;
  status: "shown";
};

export type BrowserActionActivePageSnapshotResult = {
  ok: true;
  command: typeof BrowserActionCommandName.getActivePageSnapshot;
  tabId: number;
  value: PageSnapshot;
};

export type PageInteractionCommandName = PageInteractionCommand["command"];

export type BrowserActionPageInteractionResult = {
  ok: true;
  command: PageInteractionCommandName;
  status:
    | "clicked"
    | "typed"
    | "selected"
    | "scrolled"
    | "navigated"
    | "filled"
    | "submitted"
    | "uploaded";
  tabId: number;
  summary?: Record<string, unknown>;
};

export type BrowserActionCursorStateResult = {
  ok: true;
  command: typeof BrowserActionCommandName.setCursorState;
  state: CursorState;
  session: BrowserActionSessionSnapshot | null;
};

export type BrowserActionCursorArrivedResult = {
  ok: true;
  command: typeof BrowserActionCommandName.cursorArrived;
  event: CorrelatedOverlayEvent;
};

export type BrowserActionUnsupportedResult = {
  ok: false;
  command: BrowserActionCommandName;
  code: "unsupported";
  surface: string;
  message: string;
  hint?: string;
  details?: unknown;
};

export type BrowserActionValidationResult = {
  ok: false;
  command?: BrowserActionCommandName;
  code: "validation_error";
  surface: string;
  message: string;
  details?: unknown;
};

export type BrowserActionInvalidTargetResult = {
  ok: false;
  command?: BrowserActionCommandName;
  code: "invalid_target";
  surface: string;
  message: string;
  details?: unknown;
};

export type BrowserActionConfirmationRequiredResult = {
  ok: false;
  command?: BrowserActionCommandName;
  code: "confirmation_required";
  surface: string;
  message: string;
  reason: string;
  details?: unknown;
};

export type BrowserActionUserPresenceRequiredResult = {
  ok: false;
  command?: BrowserActionCommandName;
  code: "user_presence_required";
  surface: string;
  message: string;
  reason: string;
  details?: unknown;
};

export type BrowserActionResult =
  | BrowserActionPingResult
  | BrowserActionInfoResult
  | BrowserActionStartSessionResult
  | BrowserActionFinishSessionResult
  | BrowserActionHeartbeatResult
  | BrowserActionAttachTabResult
  | BrowserActionDetachTabResult
  | BrowserActionTrackTabResult
  | BrowserActionUntrackTabResult
  | BrowserActionGetTabsResult
  | BrowserActionGetUserTabsResult
  | BrowserActionGetUserHistoryResult
  | BrowserActionClaimUserTabResult
  | BrowserActionCreateTabResult
  | BrowserActionNameSessionResult
  | BrowserActionFinalizeTabsResult
  | BrowserActionMoveMouseResult
  | BrowserActionNotifyCursorArrivedResult
  | BrowserActionExecuteCdpResult
  | BrowserActionRegistryResult
  | BrowserActionTabsContextResult
  | BrowserActionHistoryResult
  | BrowserActionBookmarksResult
  | BrowserActionTopSitesResult
  | BrowserActionReadingListResult
  | BrowserActionShowDownloadResult
  | BrowserActionShowDefaultDownloadsFolderResult
  | BrowserActionActivePageSnapshotResult
  | BrowserActionPageInteractionResult
  | BrowserActionCursorStateResult
  | BrowserActionCursorArrivedResult
  | BrowserActionUnsupportedResult
  | BrowserActionValidationResult
  | BrowserActionInvalidTargetResult
  | BrowserActionConfirmationRequiredResult
  | BrowserActionUserPresenceRequiredResult
  | BrowserActionFailure;
