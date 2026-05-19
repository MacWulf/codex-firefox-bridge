import type { PageSnapshot } from "../context-surfaces/page-snapshot.js";
import { HANDS_OFF_WARNING, createInactiveHandsOffStatus, type AuthStatus, type HandsOffStatus, type NativeHostStatus } from "./contracts.js";

export type PermissionPopupStatus = {
  activeOrigin?: string;
  state?: {
    audit?: Array<{ decision?: string; reason?: string; surface?: string }>;
  };
};

export type PopupSnapshotState =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "success"; tabId?: number; snapshot: PageSnapshot }
  | { state: "error"; code?: string; message: string };

export function statusCopy(status: NativeHostStatus): { title: string; detail: string; tone: string } {
  switch (status.state) {
    case "connected":
      return { title: "Native host connected", detail: `Host: ${status.hostName}`, tone: "good" };
    case "connecting":
      return { title: "Connecting native host", detail: `Host: ${status.hostName}`, tone: "work" };
    case "disconnected":
      return { title: "Native host disconnected", detail: "Reconnect to continue browser control.", tone: "warn" };
    case "error":
      return { title: "Native host error", detail: status.error ?? "Unknown native host error.", tone: "bad" };
    case "missing":
    default:
      return { title: "Native host missing", detail: "Install or reconnect the local Firefox native host.", tone: "bad" };
  }
}

export function permissionCopy(status: PermissionPopupStatus | null | undefined): { title: string; detail: string; tone: string } {
  const last = status?.state?.audit?.at(-1);
  if (!status?.activeOrigin) {
    return { title: "Site access gated", detail: "Open a web page to grant Codex access.", tone: "warn" };
  }
  if (last?.decision === "allow") {
    return { title: "Site access allowed", detail: `Active origin: ${status.activeOrigin}`, tone: "good" };
  }
  return { title: "Site access needs approval", detail: `Active origin: ${status.activeOrigin}`, tone: "warn" };
}

export function authCopy(status: AuthStatus | null | undefined): { title: string; detail: string; tone: string } {
  switch (status?.state) {
    case "authenticated":
      return {
        title: status.mode === "chatgpt" ? "ChatGPT auth connected" : "API key auth connected",
        detail: redactPopupString([status.email, status.planType].filter(Boolean).join(" - ") || "Auth ready."),
        tone: "good",
      };
    case "no_auth_required":
      return { title: "No OpenAI auth required", detail: "Current Codex provider can run without OpenAI auth.", tone: "good" };
    case "auth_required":
      return { title: "OpenAI auth required", detail: "Sign in through local Codex bridge.", tone: "warn" };
    case "login_pending":
      return { title: "Auth login pending", detail: "Complete the Codex login flow.", tone: "work" };
    case "login_failed":
      return { title: "Auth login failed", detail: redactPopupString(status.error ?? "Login failed."), tone: "bad" };
    case "unknown":
    default:
      return { title: "Auth status unknown", detail: "Connect the native bridge to read Codex auth state.", tone: "warn" };
  }
}

export function renderPopupHtml(
  status: NativeHostStatus,
  permissionStatus?: PermissionPopupStatus | null,
  authStatus?: AuthStatus | null,
  snapshotState: PopupSnapshotState = { state: "idle" },
  handsOffStatus: HandsOffStatus | null = createInactiveHandsOffStatus(),
): string {
  const copy = statusCopy(status);
  const permission = permissionCopy(permissionStatus);
  const auth = authCopy(authStatus);
  const snapshot = snapshotCopy(snapshotState);
  const handsOff = handsOffCopy(handsOffStatus);
  return [
    `<section class="status-card ${copy.tone}" data-native-host-state="${status.state}">`,
    `  <p class="eyebrow">Codex Browser Bridge</p>`,
    `  <h1>${escapeHtml(copy.title)}</h1>`,
    `  <p>${escapeHtml(copy.detail)}</p>`,
    `  <button id="reconnect" type="button">Reconnect</button>`,
    "</section>",
    `<section class="status-card permission ${permission.tone}" data-permission-state="${permission.tone}">`,
    `  <p class="eyebrow">Browser access</p>`,
    `  <h2>${escapeHtml(permission.title)}</h2>`,
    `  <p>${escapeHtml(permission.detail)}</p>`,
    `  <button id="allow-origin" type="button">Allow this site</button>`,
    `  <button id="deny-origin" type="button">Deny this site</button>`,
    `  <button id="revoke-origin" type="button">Revoke this site</button>`,
    "</section>",
    `<section class="status-card snapshot ${snapshot.tone}" data-snapshot-state="${snapshotState.state}">`,
    `  <p class="eyebrow">Active tab</p>`,
    `  <h2>${escapeHtml(snapshot.title)}</h2>`,
    `  <p>${escapeHtml(snapshot.detail)}</p>`,
    `  <button id="read-active-tab" type="button"${snapshotState.state === "loading" ? " disabled" : ""}>${escapeHtml(
      snapshotState.state === "loading" ? "Reading active tab" : "Read active tab",
    )}</button>`,
    renderSnapshotBody(snapshotState),
    "</section>",
    `<section class="status-card hands-off ${handsOff.tone}" data-hands-off-state="${handsOffStatus?.state ?? "inactive"}">`,
    `  <p class="eyebrow">Hands-off</p>`,
    `  <h2>${escapeHtml(handsOff.title)}</h2>`,
    `  <p class="hands-off-warning">${escapeHtml(HANDS_OFF_WARNING)}</p>`,
    `  <p>${escapeHtml(handsOff.detail)}</p>`,
    `  <button id="toggle-hands-off" type="button">${escapeHtml(handsOff.buttonText)}</button>`,
    "</section>",
    `<section class="status-card auth ${auth.tone}" data-auth-state="${authStatus?.state ?? "unknown"}">`,
    `  <p class="eyebrow">Codex auth</p>`,
    `  <h2>${escapeHtml(auth.title)}</h2>`,
    `  <p>${escapeHtml(auth.detail)}</p>`,
    "</section>",
  ].join("\n");
}

export function handsOffCopy(status: HandsOffStatus | null | undefined): {
  title: string;
  detail: string;
  tone: string;
  buttonText: string;
} {
  switch (status?.state) {
    case "active":
      return {
        title: "Hands-off active",
        detail: `${status.ownedTabIds.length} tab${status.ownedTabIds.length === 1 ? "" : "s"} in this browser-control session.`,
        tone: "work",
        buttonText: "Revoke Hands-off",
      };
    case "needs_confirmation":
      return {
        title: "Hands-off needs confirmation",
        detail: redactPopupString(status.pendingConfirmation?.message ?? "Confirm before Codex controls this page."),
        tone: "warn",
        buttonText: "Confirm Hands-off",
      };
    case "inactive":
    default:
      return {
        title: "Hands-off inactive",
        detail: "Enable only when Codex should keep working across this browser session.",
        tone: "warn",
        buttonText: "Enable Hands-off",
      };
  }
}

export function snapshotCopy(snapshotState: PopupSnapshotState): { title: string; detail: string; tone: string } {
  switch (snapshotState.state) {
    case "loading":
      return { title: "Reading active tab", detail: "Collecting visible page title, origin, text sample, and field counts.", tone: "work" };
    case "success":
      return { title: "Active tab snapshot ready", detail: "Preview redacted locally before Codex sees page context.", tone: "good" };
    case "error":
      return { title: "Active tab read blocked", detail: redactPopupString(snapshotState.message), tone: "warn" };
    case "idle":
    default:
      return { title: "Active tab reader", detail: "Approve site access, then read visible page context.", tone: "warn" };
  }
}

function renderSnapshotBody(snapshotState: PopupSnapshotState): string {
  switch (snapshotState.state) {
    case "success": {
      const snapshot = snapshotState.snapshot;
      return [
        `<div class="snapshot-preview"${snapshotState.tabId !== undefined ? ` data-tab-id="${snapshotState.tabId}"` : ""}>`,
        `  <p class="snapshot-title">${escapeHtml(redactPopupString(snapshot.title ?? "Untitled page"))}</p>`,
        `  <p class="snapshot-origin">${escapeHtml(snapshotOrigin(snapshot.url))}</p>`,
        `  <pre class="snapshot-text">${escapeHtml(redactPopupString(snapshot.textSample ?? "No visible text captured.").slice(0, 700))}</pre>`,
        `  <p class="snapshot-counts">Forms: ${safeCount(snapshot.formCount)} | Inputs: ${safeCount(snapshot.inputCount)} | Password inputs: ${safeCount(
          snapshot.passwordInputCount,
        )}</p>`,
        "</div>",
      ].join("\n");
    }
    case "error":
      return `<p class="snapshot-error">${escapeHtml(redactPopupString(snapshotState.message))}</p>`;
    case "loading":
      return `<p class="snapshot-loading">Reading active tab</p>`;
    case "idle":
    default:
      return `<p class="snapshot-empty">No page snapshot yet.</p>`;
  }
}

export function snapshotOrigin(url: string | undefined): string {
  if (!url) {
    return "Unknown origin";
  }
  try {
    return new URL(url).origin;
  } catch {
    return "Unknown origin";
  }
}

function safeCount(value: unknown): number {
  return Number.isInteger(value) && (value as number) > 0 ? (value as number) : 0;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character] ?? character;
  });
}

export function redactPopupString(value: string): string {
  return value
    .replace(/sk-[A-Za-z0-9._-]{3,}/gu, "[redacted]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{6,}/giu, "[redacted]")
    .replace(/\b(cookie|password|secret|token|authorization|api[-_]?key|session)\s*[:=]\s*[^\s,;'"<>&]+/giu, "$1=[redacted]")
    .replace(/([?&](?:api[-_]?key|authorization|code|key|secret|session|token)=)[^&#\s]+/giu, "$1[redacted]");
}
