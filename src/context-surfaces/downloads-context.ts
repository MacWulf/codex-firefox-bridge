import { invalidTarget, notFound, ok, type SurfaceResult } from "./unsupported-context.js";

export type NormalizedDownloadState = "in_progress" | "complete" | "interrupted" | "canceled";

export type NormalizedDownload = {
  id: number;
  filename?: string;
  url?: string;
  state: NormalizedDownloadState;
  startedAt?: string;
  endedAt?: string;
  bytesReceived?: number;
  totalBytes?: number;
  error?: string;
  tabId?: number;
};

export type DownloadCreatedEvent = {
  id?: unknown;
  filename?: unknown;
  url?: unknown;
  startTime?: unknown;
  totalBytes?: unknown;
  bytesReceived?: unknown;
  tabId?: unknown;
};

export type DownloadChangedEvent = {
  id?: unknown;
  filename?: unknown;
  state?: unknown;
  error?: unknown;
  endTime?: unknown;
  startTime?: unknown;
  totalBytes?: unknown;
  bytesReceived?: unknown;
  tabId?: unknown;
};

export type DownloadNotification = {
  method: "onDownloadChange";
  event: "created" | "changed";
  download: NormalizedDownload;
  previous?: NormalizedDownload;
};

export class DownloadsContext {
  readonly #downloads = new Map<number, NormalizedDownload>();

  handleCreated(event: DownloadCreatedEvent): SurfaceResult<DownloadNotification> {
    const normalized = normalizeCreatedDownload(event);
    if (!normalized) {
      return invalidTarget("downloads", event.id ?? "missing id");
    }

    this.#downloads.set(normalized.id, normalized);
    return ok({
      method: "onDownloadChange",
      event: "created",
      download: normalized,
    });
  }

  handleChanged(event: DownloadChangedEvent): SurfaceResult<DownloadNotification> {
    const id = typeof event.id === "number" && Number.isInteger(event.id) && event.id > 0 ? event.id : null;
    if (id == null) {
      return invalidTarget("downloads", event.id ?? "missing id");
    }

    const previous = this.#downloads.get(id);
    if (!previous) {
      return notFound("downloads", id);
    }

    const normalized = normalizeChangedDownload(previous, event);
    this.#downloads.set(id, normalized);
    return ok({
      method: "onDownloadChange",
      event: "changed",
      download: normalized,
      previous,
    });
  }

  lookup(id: number): NormalizedDownload | null {
    return this.#downloads.get(id) ?? null;
  }
}

function normalizeCreatedDownload(event: DownloadCreatedEvent): NormalizedDownload | null {
  const id = typeof event.id === "number" && Number.isInteger(event.id) && event.id > 0 ? event.id : null;
  if (id == null) {
    return null;
  }

  return {
    id,
    state: "in_progress",
    ...withText("filename", event.filename),
    ...withText("url", event.url),
    ...withFiniteNumber("totalBytes", event.totalBytes),
    ...withFiniteNumber("bytesReceived", event.bytesReceived),
    ...(typeof event.tabId === "number" && Number.isInteger(event.tabId) ? { tabId: event.tabId } : {}),
    ...withDate("startedAt", event.startTime),
  };
}

function normalizeChangedDownload(previous: NormalizedDownload, event: DownloadChangedEvent): NormalizedDownload {
  const filename = deltaCurrent(event.filename);
  const error = deltaCurrent(event.error);
  const nextState = normalizeState(deltaCurrent(event.state), error, previous.state);
  return {
    ...previous,
    ...withText("filename", filename),
    ...withFiniteNumber("totalBytes", deltaCurrent(event.totalBytes)),
    ...withFiniteNumber("bytesReceived", deltaCurrent(event.bytesReceived)),
    ...(typeof event.tabId === "number" && Number.isInteger(event.tabId) ? { tabId: event.tabId } : {}),
    ...withDate("startedAt", deltaCurrent(event.startTime)),
    ...withDate("endedAt", deltaCurrent(event.endTime)),
    ...withText("error", error),
    state: nextState,
  };
}

function normalizeState(state: unknown, error: unknown, fallback: NormalizedDownloadState): NormalizedDownloadState {
  const stateText = typeof state === "string" ? state.trim().toLowerCase() : "";
  const errorText = typeof error === "string" ? error.trim().toLowerCase() : "";
  if (stateText === "complete") {
    return "complete";
  }
  if (stateText === "interrupted") {
    return isUserCanceled(errorText) ? "canceled" : "interrupted";
  }
  if (stateText === "in_progress") {
    return "in_progress";
  }
  return fallback;
}

function isUserCanceled(value: string): boolean {
  return value === "user_canceled" || value === "user canceled" || value === "canceled" || value === "cancelled";
}

function deltaCurrent(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return value;
  }
  const record = value as Record<string, unknown>;
  return "current" in record ? record.current : value;
}

function withText<Key extends string>(key: Key, value: unknown): Partial<Record<Key, string>> {
  const text = typeof value === "string" ? value.trim() : "";
  return text ? { [key]: text } as Record<Key, string> : {};
}

function withFiniteNumber<Key extends string>(key: Key, value: unknown): Partial<Record<Key, number>> {
  return typeof value === "number" && Number.isFinite(value) ? { [key]: value } as Record<Key, number> : {};
}

function withDate<Key extends string>(key: Key, value: unknown): Partial<Record<Key, string>> {
  const time = normalizeTime(value);
  return time === undefined ? {} : { [key]: new Date(time).toISOString() } as Record<Key, string>;
}

function normalizeTime(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value !== "string" || !value.trim()) {
    return undefined;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}
