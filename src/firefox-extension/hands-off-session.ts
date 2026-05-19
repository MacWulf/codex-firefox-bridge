import {
  HANDS_OFF_STATUS_STORAGE_KEY,
  HANDS_OFF_WARNING,
  createInactiveHandsOffStatus,
  type HandsOffConfirmationReason,
  type HandsOffPendingConfirmation,
  type HandsOffStatus,
} from "../extension/contracts.js";
import { normalizeOrigin } from "../permission-gate/permission-policy.js";

export type HandsOffStorageArea = {
  get?: (key: string) => Promise<Record<string, unknown>> | Record<string, unknown>;
  set?: (value: Record<string, unknown>) => Promise<void> | void;
};

export type HandsOffTab = {
  id?: unknown;
  openerTabId?: unknown;
  windowId?: unknown;
  url?: unknown;
  incognito?: unknown;
};

export type HandsOffTargetDecision =
  | { ok: true; origin?: string }
  | {
      ok: false;
      code: "invalid_target" | "confirmation_required";
      message: string;
      hardBlocked?: boolean;
      confirmation?: HandsOffPendingConfirmation;
    };

export type HandsOffLifecycleEvent = {
  type: string;
  tabId?: number;
  addedTabId?: number;
  removedTabId?: number;
  openerTabId?: number;
};

export class HandsOffSessionController {
  readonly #storage?: HandsOffStorageArea;
  readonly #now: () => number;

  constructor(options: { storage?: HandsOffStorageArea; now?: () => number } = {}) {
    this.#storage = options.storage;
    this.#now = options.now ?? (() => Date.now());
  }

  async status(): Promise<HandsOffStatus> {
    return normalizeHandsOffStatus((await this.#storage?.get?.(HANDS_OFF_STATUS_STORAGE_KEY))?.[HANDS_OFF_STATUS_STORAGE_KEY], this.#now());
  }

  async activate(input: {
    sessionId: string;
    tabId: number;
    ownedTabIds?: number[];
    origin?: string;
    autoAllowedOrigin?: string;
    autoAllowedOrigins?: string[];
  }): Promise<HandsOffStatus> {
    const now = this.#now();
    const ownedTabIds = uniqueSorted([input.tabId, ...(input.ownedTabIds ?? [])]);
    const autoAllowedOrigins = uniqueSortedStrings([
      ...(input.autoAllowedOrigins ?? []),
      ...(input.autoAllowedOrigin ? [input.autoAllowedOrigin] : []),
    ]);
    const status: HandsOffStatus = {
      state: "active",
      warning: HANDS_OFF_WARNING,
      sessionId: input.sessionId,
      startedAt: now,
      updatedAt: now,
      activeTabId: input.tabId,
      ownedTabIds,
      ...(autoAllowedOrigins.length > 0 ? { autoAllowedOrigins } : {}),
    };
    await this.#write(status);
    return status;
  }

  async setPendingConfirmation(confirmation: Omit<HandsOffPendingConfirmation, "requestedAt">): Promise<HandsOffStatus> {
    const now = this.#now();
    const status: HandsOffStatus = {
      state: "needs_confirmation",
      warning: HANDS_OFF_WARNING,
      updatedAt: now,
      ownedTabIds: [],
      pendingConfirmation: { ...confirmation, requestedAt: now },
    };
    await this.#write(status);
    return status;
  }

  async recordOwnedTab(tabId: number, options: { autoAllowedOrigin?: string } = {}): Promise<HandsOffStatus> {
    const current = await this.status();
    if (current.state !== "active") {
      return current;
    }
    const ownedTabIds = uniqueSorted([...current.ownedTabIds, tabId]);
    const autoAllowedOrigins = uniqueSortedStrings([
      ...(current.autoAllowedOrigins ?? []),
      ...(options.autoAllowedOrigin ? [options.autoAllowedOrigin] : []),
    ]);
    const status: HandsOffStatus = {
      ...current,
      updatedAt: this.#now(),
      ownedTabIds,
      ...(autoAllowedOrigins.length > 0 ? { autoAllowedOrigins } : {}),
    };
    await this.#write(status);
    return status;
  }

  async forgetOwnedTab(tabId: number): Promise<HandsOffStatus> {
    const current = await this.status();
    if (current.state !== "active") {
      return current;
    }
    const status: HandsOffStatus = {
      ...current,
      updatedAt: this.#now(),
      ownedTabIds: current.ownedTabIds.filter((ownedTabId) => ownedTabId !== tabId),
    };
    await this.#write(status);
    return status;
  }

  async revoke(): Promise<HandsOffStatus> {
    const status = createInactiveHandsOffStatus(this.#now());
    await this.#write(status);
    return status;
  }

  async ownedLifecycleTab(event: HandsOffLifecycleEvent): Promise<number | null> {
    const status = await this.status();
    if (status.state !== "active") {
      return null;
    }
    if (event.type === "browser.tabCreated" && event.tabId !== undefined) {
      return event.tabId;
    }
    if (event.type === "browser.tabUpdated" && event.tabId !== undefined) {
      return event.tabId;
    }
    if (event.type === "browser.tabReplaced" && event.addedTabId !== undefined && event.removedTabId !== undefined) {
      return event.addedTabId;
    }
    return null;
  }

  async #write(status: HandsOffStatus): Promise<void> {
    await this.#storage?.set?.({ [HANDS_OFF_STATUS_STORAGE_KEY]: normalizeHandsOffStatus(status, this.#now()) });
  }
}

export function classifyHandsOffTarget(tab: HandsOffTab | null | undefined, now = Date.now()): HandsOffTargetDecision {
  const tabId = readPositiveInteger(tab?.id);
  if (tabId === undefined) {
    return { ok: false, code: "invalid_target", message: "Active tab is unavailable." };
  }

  const url = typeof tab?.url === "string" ? tab.url : "";
  if (tab?.incognito === true) {
    return confirmation("private", "Private browsing page control needs explicit confirmation.", now, { tabId, url });
  }

  const scheme = readUrlScheme(url);
  if (!scheme) {
    return { ok: true };
  }
  if (scheme !== "http" && scheme !== "https") {
    const reason = scheme === "about" || scheme === "moz-extension" || scheme === "resource" ? "internal" : "unsupported";
    return confirmation(
      reason,
      reason === "internal"
        ? "Internal browser page control needs explicit confirmation and may still be unavailable in Firefox."
        : "This page type needs explicit confirmation and may still be unavailable in Firefox.",
      now,
      { tabId, url, hardBlocked: true, urlScheme: scheme },
    );
  }

  const origin = normalizeOrigin(url) ?? undefined;
  const reason = origin ? confirmationReasonForOrigin(origin) : null;
  if (reason) {
    return confirmation(reason, `${confirmationLabel(reason)} page control needs explicit confirmation.`, now, { tabId, origin });
  }

  return { ok: true, ...(origin ? { origin } : {}) };
}

export function isHardBlockedHandsOffReason(reason: HandsOffConfirmationReason): boolean {
  return reason === "internal" || reason === "unsupported";
}

export function normalizeHandsOffStatus(value: unknown, now = Date.now()): HandsOffStatus {
  if (!value || typeof value !== "object") {
    return createInactiveHandsOffStatus(now);
  }
  const record = value as Partial<HandsOffStatus>;
  const state = record.state === "active" || record.state === "needs_confirmation" ? record.state : "inactive";
  return {
    state,
    warning: HANDS_OFF_WARNING,
    updatedAt: typeof record.updatedAt === "number" ? record.updatedAt : now,
    ownedTabIds: uniqueSorted(Array.isArray(record.ownedTabIds) ? record.ownedTabIds.filter(isPositiveInteger) : []),
    ...(typeof record.sessionId === "string" && state === "active" ? { sessionId: record.sessionId } : {}),
    ...(typeof record.startedAt === "number" && state === "active" ? { startedAt: record.startedAt } : {}),
    ...(isPositiveInteger(record.activeTabId) && state === "active" ? { activeTabId: record.activeTabId } : {}),
    ...(Array.isArray(record.autoAllowedOrigins) && state === "active"
      ? { autoAllowedOrigins: uniqueSortedStrings(record.autoAllowedOrigins.filter(isOriginString)) }
      : {}),
    ...(isPendingConfirmation(record.pendingConfirmation) && state === "needs_confirmation"
      ? { pendingConfirmation: record.pendingConfirmation }
      : {}),
  };
}

function confirmation(
  reason: HandsOffConfirmationReason,
  message: string,
  now: number,
  options: { tabId: number; origin?: string; url?: string; hardBlocked?: boolean; urlScheme?: string },
): HandsOffTargetDecision {
  const origin = options.origin ?? normalizeOrigin(options.url);
  return {
    ok: false,
    code: "confirmation_required",
    message,
    ...(options.hardBlocked ? { hardBlocked: true } : {}),
    confirmation: {
      reason,
      message,
      tabId: options.tabId,
      requestedAt: now,
      ...(origin ? { origin } : {}),
      ...(options.urlScheme ? { urlScheme: options.urlScheme } : {}),
    },
  };
}

function confirmationReasonForOrigin(origin: string): HandsOffConfirmationReason | null {
  const host = new URL(origin).hostname.toLowerCase();
  if (host.endsWith(".gov") || host.includes(".gov.") || host.endsWith(".gov.uk")) {
    return "government";
  }
  if (/(^|\.)((court|law|legal|docusign|notary|irs|tax)\b)/iu.test(host)) {
    return "legal";
  }
  if (/(^|\.)(paypal|stripe|bank|chase|wise|revolut|broker|trading|insurance)\b/iu.test(host)) {
    return "financial";
  }
  if (/(^|\.)(accounts\.google|myaccount\.google|login\.microsoftonline|account\.microsoft|appleid\.apple)\.com$/iu.test(host)) {
    return "sensitive";
  }
  return null;
}

function confirmationLabel(reason: HandsOffConfirmationReason): string {
  switch (reason) {
    case "government":
      return "Government";
    case "legal":
      return "Legal";
    case "financial":
      return "Financial";
    case "sensitive":
      return "Sensitive";
    case "private":
      return "Private";
    case "internal":
      return "Internal browser";
    case "unsupported":
    default:
      return "Unsupported";
  }
}

function readUrlScheme(url: string): string | undefined {
  const match = /^([a-z][a-z0-9+.-]*):/iu.exec(url);
  return match?.[1]?.toLowerCase();
}

function readPositiveInteger(value: unknown): number | undefined {
  return isPositiveInteger(value) ? value : undefined;
}

function isPositiveInteger(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0;
}

function isOriginString(value: unknown): value is string {
  return typeof value === "string" && normalizeOrigin(value) === value;
}

function isPendingConfirmation(value: unknown): value is HandsOffPendingConfirmation {
  if (!value || typeof value !== "object") {
    return false;
  }
  const confirmation = value as Partial<HandsOffPendingConfirmation>;
  return typeof confirmation.reason === "string" && typeof confirmation.message === "string" && typeof confirmation.requestedAt === "number";
}

function uniqueSorted(values: number[]): number[] {
  return [...new Set(values)].sort((left, right) => left - right);
}

function uniqueSortedStrings(values: string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}
