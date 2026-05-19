import { browserError, ok, validationError, type SurfaceResult } from "./unsupported-context.js";

export type HistoryQuery = {
  text?: string;
  startTime?: string | number | Date;
  endTime?: string | number | Date;
  maxResults?: number;
};

export type NormalizedHistoryVisit = {
  url: string;
  title?: string;
  visitedAt: string;
  visitCount?: number;
};

export type HistorySearchApi = {
  search(options: { text: string; startTime?: number; endTime?: number; maxResults?: number }): Promise<unknown>;
};

export function parseHistoryDate(input: unknown, label: string): SurfaceResult<number> {
  if (input == null) {
    return validationError("history", `${label} date is required`);
  }

  if (typeof input === "number") {
    return Number.isFinite(input) ? ok(input) : validationError("history", `${label} date is invalid`);
  }

  if (input instanceof Date) {
    const time = input.getTime();
    return Number.isFinite(time) ? ok(time) : validationError("history", `${label} date is invalid`);
  }

  if (typeof input === "string") {
    const time = Date.parse(input);
    return Number.isFinite(time) ? ok(time) : validationError("history", `${label} date is invalid`);
  }

  return validationError("history", `${label} date is invalid`);
}

export function normalizeHistoryVisit(input: unknown): NormalizedHistoryVisit | null {
  if (!input || typeof input !== "object") {
    return null;
  }

  const record = input as Record<string, unknown>;
  const url = typeof record.url === "string" ? record.url.trim() : "";
  if (!url) {
    return null;
  }

  const visitedAt = normalizeVisitTime(record.lastVisitTime ?? record.visitTime ?? record.visitedAt);
  if (!visitedAt) {
    return null;
  }

  const title = typeof record.title === "string" ? record.title.trim() : "";
  const visitCount = typeof record.visitCount === "number" && Number.isFinite(record.visitCount) ? record.visitCount : undefined;

  return {
    url,
    ...(title ? { title } : {}),
    visitedAt,
    ...(visitCount != null ? { visitCount } : {}),
  };
}

export class HistoryContext {
  async search(api: HistorySearchApi | undefined, query: HistoryQuery): Promise<SurfaceResult<NormalizedHistoryVisit[]>> {
    if (!api?.search) {
      return browserError(
        "history",
        new Error("history API unavailable"),
        "Enable the Firefox history surface or inject a compatible browser history adapter.",
      );
    }

    const text = typeof query.text === "string" ? query.text : "";
    const startTime = query.startTime == null ? undefined : parseHistoryDate(query.startTime, "startTime");
    if (startTime && !startTime.ok) {
      return startTime;
    }
    const endTime = query.endTime == null ? undefined : parseHistoryDate(query.endTime, "endTime");
    if (endTime && !endTime.ok) {
      return endTime;
    }
    if (startTime?.ok && endTime?.ok && startTime.value > endTime.value) {
      return validationError("history", "startTime must be before endTime");
    }

    try {
      const raw = await api.search({
        text,
        ...(startTime?.ok ? { startTime: startTime.value } : {}),
        ...(endTime?.ok ? { endTime: endTime.value } : {}),
        ...(typeof query.maxResults === "number" && Number.isFinite(query.maxResults) ? { maxResults: query.maxResults } : {}),
      });
      const visits = Array.isArray(raw) ? raw.flatMap((item) => {
        const normalized = normalizeHistoryVisit(item);
        return normalized ? [normalized] : [];
      }) : [];
      return ok(visits);
    } catch (error) {
      return browserError(
        "history",
        error,
        "Firefox history calls must be normalized at the adapter boundary before reaching the native host.",
      );
    }
  }
}

function normalizeVisitTime(value: unknown): string | null {
  const time = typeof value === "number" ? value : value instanceof Date ? value.getTime() : typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

