export const FIREFOX_EXTENSION_GECKO_ID = "codex-firefox@example.local";
export const NATIVE_HOST_STATUS_STORAGE_KEY = "NATIVE_HOST_STATUS";
export const HANDS_OFF_STATUS_STORAGE_KEY = "HANDS_OFF_STATUS";
export const FIREFOX_NATIVE_HOST_NAME = "com.openai.codexextension.firefox";
export const HANDS_OFF_WARNING =
  "Hands-off mode lets Codex read, navigate, click, type, open pages, and use saved browser credentials in this browser session until you revoke it.";

export const RuntimeMessageType = {
  getNativeHostStatus: "GET_NATIVE_HOST_STATUS",
  reconnectNativeHost: "RECONNECT_NATIVE_HOST",
  getAuthStatus: "GET_AUTH_STATUS",
  getHandsOffStatus: "GET_HANDS_OFF_STATUS",
  enableHandsOff: "ENABLE_HANDS_OFF",
  revokeHandsOff: "REVOKE_HANDS_OFF",
  agentCursorState: "AGENT_CURSOR_STATE",
  getAgentCursorState: "GET_AGENT_CURSOR_STATE",
  agentCursorArrived: "AGENT_CURSOR_ARRIVED",
  contentPing: "CONTENT_PING",
  getTabsContext: "GET_TABS_CONTEXT",
  getUserHistory: "GET_USER_HISTORY",
  getBookmarksContext: "GET_BOOKMARKS_CONTEXT",
  getTopSitesContext: "GET_TOP_SITES_CONTEXT",
  getReadingListContext: "GET_READING_LIST_CONTEXT",
  getPermissionStatus: "GET_PERMISSION_STATUS",
  grantPermissionOrigin: "GRANT_PERMISSION_ORIGIN",
  denyPermissionOrigin: "DENY_PERMISSION_ORIGIN",
  revokePermissionOrigin: "REVOKE_PERMISSION_ORIGIN",
  grantPermissionSurface: "GRANT_PERMISSION_SURFACE",
  denyPermissionSurface: "DENY_PERMISSION_SURFACE",
  browserActionCommand: "BROWSER_ACTION_COMMAND",
  collectPageSnapshot: "COLLECT_PAGE_SNAPSHOT",
} as const;

export const OVERLAY_ROOT_ID = "codex-agent-overlay-root";
export const CURSOR_ASSET_PATH = "images/cursor-chat.png";

export type NativeHostConnectionState = "missing" | "connecting" | "connected" | "disconnected" | "error";

export type NativeHostStatus = {
  state: NativeHostConnectionState;
  hostName: string;
  updatedAt: number;
  error?: string;
};

export type CursorState = {
  sessionId: string | null;
  turnId: string | null;
  isVisible: boolean;
  cursor: {
    visible: boolean;
    x: number;
    y: number;
    animateMovement?: boolean;
    moveSequence?: number;
  } | null;
};

export type AuthStatus = {
  state: "unknown" | "no_auth_required" | "auth_required" | "authenticated" | "login_pending" | "login_failed";
  mode: "none" | "apiKey" | "chatgpt" | "unknown";
  requiresOpenaiAuth?: boolean;
  email?: string;
  planType?: string;
  loginId?: string;
  error?: string;
};

export type HandsOffConfirmationReason =
  | "private"
  | "internal"
  | "unsupported"
  | "sensitive"
  | "government"
  | "legal"
  | "financial";

export type HandsOffPendingConfirmation = {
  reason: HandsOffConfirmationReason;
  message: string;
  tabId?: number;
  origin?: string;
  urlScheme?: string;
  requestedAt: number;
};

export type HandsOffStatus = {
  state: "inactive" | "active" | "needs_confirmation";
  warning: typeof HANDS_OFF_WARNING;
  updatedAt: number;
  sessionId?: string;
  startedAt?: number;
  ownedTabIds: number[];
  activeTabId?: number;
  autoAllowedOrigins?: string[];
  pendingConfirmation?: HandsOffPendingConfirmation;
};

export const UNKNOWN_AUTH_STATUS: AuthStatus = {
  state: "unknown",
  mode: "unknown",
};

export function createInactiveHandsOffStatus(now = Date.now()): HandsOffStatus {
  return {
    state: "inactive",
    warning: HANDS_OFF_WARNING,
    updatedAt: now,
    ownedTabIds: [],
  };
}

export const HIDDEN_CURSOR_STATE: CursorState = {
  sessionId: null,
  turnId: null,
  isVisible: false,
  cursor: null,
};

export function createNativeHostStatus(
  state: NativeHostConnectionState,
  options: { error?: string; hostName?: string; now?: number } = {},
): NativeHostStatus {
  return {
    state,
    hostName: options.hostName ?? FIREFOX_NATIVE_HOST_NAME,
    updatedAt: options.now ?? Date.now(),
    ...(options.error ? { error: options.error } : {}),
  };
}

export function normalizeCursorState(value: unknown): CursorState {
  if (!value || typeof value !== "object") {
    return HIDDEN_CURSOR_STATE;
  }

  const state = value as Partial<CursorState>;
  const sessionId = typeof state.sessionId === "string" ? state.sessionId : null;
  const turnId = typeof state.turnId === "string" ? state.turnId : null;
  const cursor = normalizeCursor(state.cursor);
  return {
    sessionId,
    turnId,
    cursor,
    isVisible: state.isVisible === true && sessionId !== null && cursor !== null,
  };
}

function normalizeCursor(value: unknown): CursorState["cursor"] {
  if (!value || typeof value !== "object") {
    return null;
  }

  const cursor = value as CursorState["cursor"];
  if (
    cursor == null ||
    typeof cursor.visible !== "boolean" ||
    typeof cursor.x !== "number" ||
    typeof cursor.y !== "number" ||
    !Number.isFinite(cursor.x) ||
    !Number.isFinite(cursor.y)
  ) {
    return null;
  }

  return {
    visible: cursor.visible,
    x: cursor.x,
    y: cursor.y,
    ...(typeof cursor.animateMovement === "boolean" ? { animateMovement: cursor.animateMovement } : {}),
    ...(Number.isInteger(cursor.moveSequence) ? { moveSequence: cursor.moveSequence } : {}),
  };
}
