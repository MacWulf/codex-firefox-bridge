const CURSOR_ASSET_PATH = "images/cursor-chat.png";
const OVERLAY_ROOT_ID = "codex-agent-overlay-root";
const CONTENT_SCRIPT_NAME = "codex-firefox-content";
const SCRIPT_STARTED_MESSAGE_TYPE = "wxt:content-script-started";
const SCRIPT_INSTANCE_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const ARRIVAL_ANIMATION_MS = 170;
const RuntimeMessageType = {
  agentCursorState: "AGENT_CURSOR_STATE",
  getAgentCursorState: "GET_AGENT_CURSOR_STATE",
  agentCursorArrived: "AGENT_CURSOR_ARRIVED",
  contentPing: "CONTENT_PING",
  collectPageSnapshot: "COLLECT_PAGE_SNAPSHOT",
} as const;

type CursorState = {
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

type PageSnapshot = {
  title?: string;
  url?: string;
  textSample?: string;
  formCount: number;
  passwordInputCount: number;
  inputCount: number;
};

type BrowserApi = typeof globalThis & {
  browser?: any;
  chrome?: any;
};

const runtime = ((globalThis as BrowserApi).browser ?? (globalThis as BrowserApi).chrome) as any;
const IS_TOP_FRAME = isTopFrame();
const HIDDEN_CURSOR_STATE: CursorState = {
  sessionId: null,
  turnId: null,
  isVisible: false,
  cursor: null,
};
let state: CursorState = HIDDEN_CURSOR_STATE;
let cursorElement: HTMLElement | null = null;
let overlayRoot: HTMLElement | null = null;
let bootstrapObserver: MutationObserver | null = null;
let invalidated = false;
let arrivalTimer: ReturnType<typeof setTimeout> | null = null;
let pendingArrivedKey: string | null = null;
let lastArrivedKey: string | null = null;

registerContentScriptInvalidation();
announceContentScriptStarted();
bootstrapOverlay();

runtime?.runtime?.onMessage?.addListener(handleRuntimeMessage);

window.addEventListener("resize", renderCursor);
window.visualViewport?.addEventListener("resize", renderCursor);

function handleRuntimeMessage(message: any, _sender: any, sendResponse: (response: unknown) => void): boolean {
  if (invalidated) {
    return false;
  }

  if (message?.type === RuntimeMessageType.contentPing) {
    sendResponse({ ok: true });
    return true;
  }

  if (message?.type === RuntimeMessageType.agentCursorState) {
    if (!IS_TOP_FRAME) {
      sendResponse({ ok: false, reason: "not_top_frame" });
      return true;
    }
    state = normalizeCursorState(message.state);
    bootstrapOverlay();
    renderCursor();
    sendResponse({ ok: true });
    return true;
  }

  if (message?.type === RuntimeMessageType.collectPageSnapshot) {
    if (!IS_TOP_FRAME) {
      sendResponse({ ok: false, code: "unsupported", surface: "page", message: "Page snapshot is top-frame only." });
      return true;
    }
    sendResponse({ ok: true, snapshot: collectVisiblePageSnapshot() });
    return true;
  }

  return false;
}

function bootstrapOverlay(): boolean {
  if (!IS_TOP_FRAME || invalidated) {
    return false;
  }

  if (overlayRoot && document.getElementById(OVERLAY_ROOT_ID) === overlayRoot) {
    return true;
  }

  const parent = document.documentElement ?? document.body;
  if (!parent) {
    bootstrapObserver = new MutationObserver(() => {
      if (bootstrapOverlay()) {
        bootstrapObserver?.disconnect();
        bootstrapObserver = null;
      }
    });
    bootstrapObserver.observe(document, { childList: true, subtree: true });
    return false;
  }

  document.getElementById(OVERLAY_ROOT_ID)?.remove();
  const root = document.createElement("div");
  root.id = OVERLAY_ROOT_ID;
  parent.appendChild(root);
  overlayRoot = root;
  const shadow = root.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = [
    ".codex-agent-overlay{all:initial;z-index:2147483646;pointer-events:none;position:fixed;inset:0}",
    ".codex-agent-cursor{position:absolute;width:24px;height:24px;transform:translate3d(-9999px,-9999px,0);will-change:transform;transition:transform 140ms ease,opacity 120ms ease;opacity:0}",
    ".codex-agent-cursor img{display:block;width:24px;height:24px;transform:rotate(44deg);transform-origin:0 0}",
    "@media print{.codex-agent-overlay{display:none}}",
  ].join("");
  const overlay = document.createElement("div");
  overlay.className = "codex-agent-overlay";
  cursorElement = document.createElement("div");
  cursorElement.className = "codex-agent-cursor";
  const img = document.createElement("img");
  img.alt = "";
  img.draggable = false;
  img.src = runtime.runtime.getURL(CURSOR_ASSET_PATH);
  cursorElement.appendChild(img);
  overlay.appendChild(cursorElement);
  shadow.append(style, overlay);

  runtime.runtime
    .sendMessage({ type: RuntimeMessageType.getAgentCursorState })
    .then((response: any) => {
      state = normalizeCursorState(response?.state);
      renderCursor();
    })
    .catch(() => undefined);

  return true;
}

function renderCursor(): void {
  if (!IS_TOP_FRAME || invalidated || !cursorElement) {
    return;
  }

  const cursor = state.cursor;
  const visible = state.isVisible && cursor?.visible === true;
  const x = cursor?.x ?? Math.round((window.visualViewport?.width ?? window.innerWidth) * 0.58);
  const y = cursor?.y ?? Math.round((window.visualViewport?.height ?? window.innerHeight) * 0.55);
  const animateMovement = cursor?.animateMovement !== false;
  cursorElement.style.transition = animateMovement ? "transform 140ms ease,opacity 120ms ease" : "opacity 120ms ease";
  cursorElement.style.opacity = visible ? "1" : "0";
  cursorElement.style.transform = `translate3d(${Math.max(0, x - 12)}px, ${Math.max(0, y - 12)}px, 0)`;

  if (visible) {
    scheduleCursorArrived(cursor, animateMovement ? ARRIVAL_ANIMATION_MS : 0);
    return;
  }

  clearPendingArrival();
}

function collectVisiblePageSnapshot(documentRef: Document = document, locationRef: Location = location): PageSnapshot {
  const bodyText = normalizeText(documentRef.body?.innerText ?? documentRef.documentElement?.textContent ?? "");
  const inputs = Array.from(documentRef.querySelectorAll("input"));
  return {
    ...withText("title", documentRef.title),
    ...withText("url", locationRef.href),
    ...(bodyText ? { textSample: bodyText.slice(0, 1200) } : {}),
    formCount: documentRef.forms.length,
    inputCount: inputs.length,
    passwordInputCount: inputs.filter((input) => input.type === "password").length,
  };
}

function normalizeCursorState(value: unknown): CursorState {
  if (!value || typeof value !== "object") {
    return HIDDEN_CURSOR_STATE;
  }

  const nextState = value as Partial<CursorState>;
  const sessionId = typeof nextState.sessionId === "string" ? nextState.sessionId : null;
  const turnId = typeof nextState.turnId === "string" ? nextState.turnId : null;
  const cursor = normalizeCursor(nextState.cursor);
  return {
    sessionId,
    turnId,
    cursor,
    isVisible: nextState.isVisible === true && sessionId !== null && cursor !== null,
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

function normalizeText(value: unknown, limit = 1200): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > 0 ? text.slice(0, limit) : undefined;
}

function withText(key: "title" | "url" | "textSample", value: unknown, limit?: number): Partial<PageSnapshot> {
  const text = normalizeText(value, limit);
  return text ? { [key]: text } : {};
}

function scheduleCursorArrived(cursor: CursorState["cursor"], delayMs: number): void {
  if (!cursor || !Number.isInteger(cursor.moveSequence) || state.sessionId == null || state.turnId == null) {
    clearPendingArrival();
    return;
  }

  const arrivedKey = `${state.sessionId}:${state.turnId}:${cursor.moveSequence}`;
  if (arrivedKey === lastArrivedKey || arrivedKey === pendingArrivedKey) {
    return;
  }

  clearPendingArrival();
  pendingArrivedKey = arrivedKey;
  arrivalTimer = setTimeout(() => notifyCursorArrived(arrivedKey, cursor.moveSequence ?? 0), delayMs);
}

function notifyCursorArrived(arrivedKey: string, moveSequence: number): void {
  arrivalTimer = null;
  pendingArrivedKey = null;
  if (invalidated || arrivedKey === lastArrivedKey) {
    return;
  }
  lastArrivedKey = arrivedKey;
  runtime.runtime
    .sendMessage({
      type: RuntimeMessageType.agentCursorArrived,
      sessionId: state.sessionId,
      turnId: state.turnId,
      moveSequence,
    })
    .catch(() => undefined);
}

function clearPendingArrival(): void {
  if (arrivalTimer) {
    clearTimeout(arrivalTimer);
    arrivalTimer = null;
  }
  pendingArrivedKey = null;
}

function registerContentScriptInvalidation(): void {
  document.addEventListener(SCRIPT_STARTED_MESSAGE_TYPE, handleScriptStartedEvent as EventListener);
  window.addEventListener("message", handleScriptStartedWindowMessage);
}

function announceContentScriptStarted(): void {
  const message = {
    type: SCRIPT_STARTED_MESSAGE_TYPE,
    contentScriptName: CONTENT_SCRIPT_NAME,
    messageId: SCRIPT_INSTANCE_ID,
  };
  document.dispatchEvent(new CustomEvent(SCRIPT_STARTED_MESSAGE_TYPE, { detail: message }));
  window.postMessage(message, "*");
}

function handleScriptStartedEvent(event: CustomEvent): void {
  if (shouldInvalidateFor(event.detail)) {
    invalidateContentScript();
  }
}

function handleScriptStartedWindowMessage(event: MessageEvent): void {
  if (event.source !== window || !shouldInvalidateFor(event.data)) {
    return;
  }
  invalidateContentScript();
}

function shouldInvalidateFor(value: unknown): boolean {
  if (!value || typeof value !== "object") {
    return false;
  }
  const message = value as { type?: unknown; contentScriptName?: unknown; messageId?: unknown };
  return (
    message.type === SCRIPT_STARTED_MESSAGE_TYPE &&
    message.contentScriptName === CONTENT_SCRIPT_NAME &&
    typeof message.messageId === "string" &&
    message.messageId !== SCRIPT_INSTANCE_ID
  );
}

function invalidateContentScript(): void {
  if (invalidated) {
    return;
  }
  invalidated = true;
  clearPendingArrival();
  bootstrapObserver?.disconnect();
  bootstrapObserver = null;
  runtime?.runtime?.onMessage?.removeListener?.(handleRuntimeMessage);
  window.removeEventListener("resize", renderCursor);
  window.visualViewport?.removeEventListener("resize", renderCursor);
  document.removeEventListener(SCRIPT_STARTED_MESSAGE_TYPE, handleScriptStartedEvent as EventListener);
  window.removeEventListener("message", handleScriptStartedWindowMessage);
  overlayRoot?.remove();
  overlayRoot = null;
  cursorElement = null;
  state = HIDDEN_CURSOR_STATE;
}

function isTopFrame(): boolean {
  try {
    return window.top === window.self;
  } catch {
    return false;
  }
}
