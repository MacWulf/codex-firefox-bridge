import { BrowserActionCommandName, type BrowserActionActivePageSnapshotResult } from "../browser-actions/index.js";
import {
  createInactiveHandsOffStatus,
  createNativeHostStatus,
  RuntimeMessageType,
  UNKNOWN_AUTH_STATUS,
  type AuthStatus,
  type HandsOffStatus,
  type NativeHostStatus,
} from "../extension/contracts.js";
import {
  authCopy,
  handsOffCopy,
  permissionCopy,
  redactPopupString,
  snapshotCopy,
  snapshotOrigin,
  statusCopy,
  type PermissionPopupStatus,
  type PopupSnapshotState,
} from "../extension/popup-view.js";

type BrowserApi = typeof globalThis & {
  browser?: any;
  chrome?: any;
};

const runtime = ((globalThis as BrowserApi).browser ?? (globalThis as BrowserApi).chrome) as any;
const root = document.getElementById("app");
let snapshotState: PopupSnapshotState = { state: "idle" };

void renderStatus();

async function renderStatus(): Promise<void> {
  const [status, permissionStatus, authStatus, handsOffStatus] = await Promise.all([
    readStatus(),
    readPermissionStatus(),
    readAuthStatus(),
    readHandsOffStatus(),
  ]);
  if (root) {
    renderStatusNode(root, status, permissionStatus, authStatus, handsOffStatus);
  }
  bindActions();
}

function bindActions(): void {
  document.getElementById("reconnect")?.addEventListener("click", () => void reconnect());
  document.getElementById("allow-origin")?.addEventListener("click", () => void setActiveOriginDecision("allow"));
  document.getElementById("deny-origin")?.addEventListener("click", () => void setActiveOriginDecision("deny"));
  document.getElementById("revoke-origin")?.addEventListener("click", () => void setActiveOriginDecision("revoke"));
  document.getElementById("read-active-tab")?.addEventListener("click", () => void readActiveTabSnapshot());
  document.getElementById("toggle-hands-off")?.addEventListener("click", () => void toggleHandsOff());
}

async function reconnect(): Promise<void> {
  if (root) {
    renderStatusNode(root, createNativeHostStatus("connecting"), null, UNKNOWN_AUTH_STATUS);
  }
  if (!runtime?.runtime?.sendMessage) {
    await renderStatus();
    return;
  }
  await runtime.runtime.sendMessage({ type: RuntimeMessageType.reconnectNativeHost });
  await renderStatus();
}

function renderStatusNode(
  container: HTMLElement,
  status: NativeHostStatus,
  permissionStatus?: PermissionPopupStatus | null,
  authStatus?: AuthStatus | null,
  handsOffStatus?: HandsOffStatus | null,
): void {
  const fragment = document.createDocumentFragment();
  fragment.append(
    renderNativeHostCard(status),
    renderPermissionCard(permissionStatus),
    renderSnapshotCard(snapshotState),
    renderHandsOffCard(handsOffStatus),
    renderAuthCard(authStatus),
  );
  container.replaceChildren(fragment);
}

function renderNativeHostCard(status: NativeHostStatus): HTMLElement {
  const copy = statusCopy(status);
  const section = card(`status-card ${copy.tone}`);
  section.dataset.nativeHostState = status.state;
  section.append(para("eyebrow", "Codex Browser Bridge"), heading("h1", copy.title), para(null, copy.detail), button("reconnect", "Reconnect"));
  return section;
}

function renderPermissionCard(permissionStatus?: PermissionPopupStatus | null): HTMLElement {
  const permission = permissionCopy(permissionStatus);
  const section = card(`status-card permission ${permission.tone}`);
  section.dataset.permissionState = permission.tone;
  section.append(
    para("eyebrow", "Browser access"),
    heading("h2", permission.title),
    para(null, permission.detail),
    button("allow-origin", "Allow this site"),
    button("deny-origin", "Deny this site"),
    button("revoke-origin", "Revoke this site"),
  );
  return section;
}

function renderSnapshotCard(nextSnapshotState: PopupSnapshotState): HTMLElement {
  const snapshot = snapshotCopy(nextSnapshotState);
  const section = card(`status-card snapshot ${snapshot.tone}`);
  section.dataset.snapshotState = nextSnapshotState.state;
  const readButton = button("read-active-tab", nextSnapshotState.state === "loading" ? "Reading active tab" : "Read active tab");
  readButton.disabled = nextSnapshotState.state === "loading";
  section.append(para("eyebrow", "Active tab"), heading("h2", snapshot.title), para(null, snapshot.detail), readButton, renderSnapshotBody(nextSnapshotState));
  return section;
}

function renderHandsOffCard(handsOffStatus?: HandsOffStatus | null): HTMLElement {
  const status = handsOffStatus ?? createInactiveHandsOffStatus();
  const handsOff = handsOffCopy(status);
  const section = card(`status-card hands-off ${handsOff.tone}`);
  section.dataset.handsOffState = status.state;
  section.append(
    para("eyebrow", "Hands-off"),
    heading("h2", handsOff.title),
    para("hands-off-warning", status.warning),
    para(null, handsOff.detail),
    button("toggle-hands-off", handsOff.buttonText),
  );
  return section;
}

function renderAuthCard(authStatus?: AuthStatus | null): HTMLElement {
  const auth = authCopy(authStatus);
  const section = card(`status-card auth ${auth.tone}`);
  section.dataset.authState = authStatus?.state ?? "unknown";
  section.append(para("eyebrow", "Codex auth"), heading("h2", auth.title), para(null, auth.detail));
  return section;
}

function renderSnapshotBody(nextSnapshotState: PopupSnapshotState): HTMLElement {
  switch (nextSnapshotState.state) {
    case "success": {
      const snapshot = nextSnapshotState.snapshot;
      const wrapper = document.createElement("div");
      wrapper.className = "snapshot-preview";
      if (nextSnapshotState.tabId !== undefined) {
        wrapper.dataset.tabId = String(nextSnapshotState.tabId);
      }
      const text = document.createElement("pre");
      text.className = "snapshot-text";
      text.textContent = redactPopupString(snapshot.textSample ?? "No visible text captured.").slice(0, 700);
      wrapper.append(
        para("snapshot-title", redactPopupString(snapshot.title ?? "Untitled page")),
        para("snapshot-origin", snapshotOrigin(snapshot.url)),
        text,
        para(
          "snapshot-counts",
          `Forms: ${safeCount(snapshot.formCount)} | Inputs: ${safeCount(snapshot.inputCount)} | Password inputs: ${safeCount(snapshot.passwordInputCount)}`,
        ),
      );
      return wrapper;
    }
    case "error":
      return para("snapshot-error", redactPopupString(nextSnapshotState.message));
    case "loading":
      return para("snapshot-loading", "Reading active tab");
    case "idle":
    default:
      return para("snapshot-empty", "No page snapshot yet.");
  }
}

function card(className: string): HTMLElement {
  const section = document.createElement("section");
  section.className = className;
  return section;
}

function heading(tagName: "h1" | "h2", text: string): HTMLHeadingElement {
  const element = document.createElement(tagName);
  element.textContent = text;
  return element;
}

function para(className: string | null, text: string): HTMLParagraphElement {
  const element = document.createElement("p");
  if (className) {
    element.className = className;
  }
  element.textContent = text;
  return element;
}

function button(id: string, text: string): HTMLButtonElement {
  const element = document.createElement("button");
  element.id = id;
  element.type = "button";
  element.textContent = text;
  return element;
}

function safeCount(value: unknown): number {
  return Number.isInteger(value) && (value as number) > 0 ? (value as number) : 0;
}

async function readStatus(): Promise<NativeHostStatus> {
  try {
    if (!runtime?.runtime?.sendMessage) {
      return createNativeHostStatus("missing", { error: "Extension runtime unavailable" });
    }
    const response = await runtime.runtime.sendMessage({ type: RuntimeMessageType.getNativeHostStatus });
    return response?.status ?? createNativeHostStatus("missing");
  } catch (error) {
    return createNativeHostStatus("error", { error: error instanceof Error ? error.message : String(error) });
  }
}

async function readPermissionStatus(): Promise<PermissionPopupStatus | null> {
  try {
    if (!runtime?.runtime?.sendMessage) {
      return null;
    }
    const response = await runtime.runtime.sendMessage({ type: RuntimeMessageType.getPermissionStatus });
    return response?.status ?? null;
  } catch {
    return null;
  }
}

async function readAuthStatus(): Promise<AuthStatus> {
  try {
    if (!runtime?.runtime?.sendMessage) {
      return UNKNOWN_AUTH_STATUS;
    }
    const response = await runtime.runtime.sendMessage({ type: RuntimeMessageType.getAuthStatus });
    return response?.status ?? UNKNOWN_AUTH_STATUS;
  } catch {
    return UNKNOWN_AUTH_STATUS;
  }
}

async function readHandsOffStatus(): Promise<HandsOffStatus> {
  try {
    if (!runtime?.runtime?.sendMessage) {
      return createInactiveHandsOffStatus();
    }
    const response = await runtime.runtime.sendMessage({ type: RuntimeMessageType.getHandsOffStatus });
    return response?.status ?? createInactiveHandsOffStatus();
  } catch {
    return createInactiveHandsOffStatus();
  }
}

async function setActiveOriginDecision(decision: "allow" | "deny" | "revoke"): Promise<void> {
  const permissionStatus = await readPermissionStatus();
  if (!permissionStatus?.activeOrigin || !runtime?.runtime?.sendMessage) {
    return;
  }
  const type =
    decision === "allow"
      ? RuntimeMessageType.grantPermissionOrigin
      : decision === "deny"
        ? RuntimeMessageType.denyPermissionOrigin
        : RuntimeMessageType.revokePermissionOrigin;
  await runtime.runtime.sendMessage({ type, url: permissionStatus.activeOrigin });
  snapshotState = { state: "idle" };
  await renderStatus();
}

async function readActiveTabSnapshot(): Promise<void> {
  if (!runtime?.runtime?.sendMessage) {
    snapshotState = { state: "error", message: "Extension runtime unavailable" };
    await renderStatus();
    return;
  }

  snapshotState = { state: "loading" };
  await renderStatus();

  try {
    const response = await runtime.runtime.sendMessage({
      type: RuntimeMessageType.browserActionCommand,
      command: { command: BrowserActionCommandName.getActivePageSnapshot },
    });
    if (isActivePageSnapshotSuccess(response)) {
      snapshotState = { state: "success", tabId: response.tabId, snapshot: response.value };
    } else {
      snapshotState = {
        state: "error",
        code: typeof response?.code === "string" ? response.code : undefined,
        message: browserActionErrorMessage(response),
      };
    }
  } catch (error) {
    snapshotState = { state: "error", message: error instanceof Error ? error.message : String(error) };
  }
  await renderStatus();
}

async function toggleHandsOff(): Promise<void> {
  if (!runtime?.runtime?.sendMessage) {
    await renderStatus();
    return;
  }
  const current = await readHandsOffStatus();
  if (current.state === "active") {
    await runtime.runtime.sendMessage({ type: RuntimeMessageType.revokeHandsOff });
    await renderStatus();
    return;
  }
  await runtime.runtime.sendMessage({
    type: RuntimeMessageType.enableHandsOff,
    confirm: current.state === "needs_confirmation",
  });
  await renderStatus();
}

function isActivePageSnapshotSuccess(response: unknown): response is BrowserActionActivePageSnapshotResult {
  const result = response as Partial<BrowserActionActivePageSnapshotResult> | null;
  return (
    result?.ok === true &&
    result.command === BrowserActionCommandName.getActivePageSnapshot &&
    typeof result.tabId === "number" &&
    typeof result.value === "object" &&
    result.value !== null
  );
}

function browserActionErrorMessage(response: any): string {
  if (typeof response?.message === "string") {
    return response.message;
  }
  if (typeof response?.error === "string") {
    return response.error;
  }
  if (typeof response?.code === "string") {
    return `Active tab read failed: ${response.code}`;
  }
  return "Active tab read failed.";
}
