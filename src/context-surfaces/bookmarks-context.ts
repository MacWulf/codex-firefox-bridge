import { browserError, ok, unsupportedSurface, type SurfaceResult } from "./unsupported-context.js";

export type NormalizedBookmarkNode = {
  id?: string;
  title?: string;
  url?: string;
  children?: NormalizedBookmarkNode[];
};

export type NormalizedFlatSurfaceEntry = {
  title?: string;
  url?: string;
  source: "bookmarks" | "topSites" | "readingList";
};

export type BookmarksApi = {
  getTree?: () => Promise<unknown>;
  get?: () => Promise<unknown>;
  query?: (options?: unknown) => Promise<unknown>;
};

export class BookmarksContext {
  async listBookmarks(api: BookmarksApi | undefined): Promise<SurfaceResult<NormalizedBookmarkNode[]>> {
    if (!api?.getTree) {
      return unsupportedSurface(
        "bookmarks",
        "Use the Firefox bookmarks API when available, otherwise fall back to a typed degraded surface.",
      );
    }

    try {
      const raw = await api.getTree();
      return ok(normalizeBookmarkTree(raw));
    } catch (error) {
      return browserError("bookmarks", error, "Bookmarks surface must never throw raw browser errors.");
    }
  }

  async listTopSites(api: BookmarksApi | undefined): Promise<SurfaceResult<NormalizedFlatSurfaceEntry[]>> {
    if (!api?.get) {
      return unsupportedSurface(
        "topSites",
        "Firefox supports topSites, but the runtime API or permission is unavailable.",
      );
    }

    try {
      const raw = await api.get();
      return ok(normalizeFlatSurfaceEntries(raw, "topSites"));
    } catch (error) {
      return browserError("topSites", error, "Top sites must fail as typed fallback, not as a thrown browser error.");
    }
  }

  async listReadingList(api: BookmarksApi | undefined): Promise<SurfaceResult<NormalizedFlatSurfaceEntry[]>> {
    if (!api?.query) {
      return unsupportedSurface(
        "readingList",
        "Firefox has no confirmed WebExtensions readingList API; use an approved bookmarks/history substitute or keep this typed fallback.",
      );
    }

    try {
      const raw = await api.query({});
      return ok(normalizeFlatSurfaceEntries(raw, "readingList"));
    } catch (error) {
      return browserError("readingList", error, "Reading list must fail as typed fallback, not as a raw exception.");
    }
  }
}

export function normalizeBookmarkTree(input: unknown): NormalizedBookmarkNode[] {
  if (!Array.isArray(input)) {
    return [];
  }
  return input.flatMap((node) => {
    const normalized = normalizeBookmarkNode(node);
    return normalized ? [normalized] : [];
  });
}

export function normalizeFlatSurfaceEntries(input: unknown, source: NormalizedFlatSurfaceEntry["source"]): NormalizedFlatSurfaceEntry[] {
  if (!Array.isArray(input)) {
    return [];
  }

  return input.flatMap((item) => {
    const normalized = normalizeFlatSurfaceEntry(item, source);
    return normalized ? [normalized] : [];
  });
}

function normalizeBookmarkNode(input: unknown): NormalizedBookmarkNode | null {
  if (!input || typeof input !== "object") {
    return null;
  }

  const record = input as Record<string, unknown>;
  const children = normalizeBookmarkTree(record.children);
  const title = normalizeText(record.title);
  const url = normalizeText(record.url);
  const id = normalizeText(record.id);

  if (!title && !url && children.length === 0 && !id) {
    return null;
  }

  return {
    ...(id ? { id } : {}),
    ...(title ? { title } : {}),
    ...(url ? { url } : {}),
    ...(children.length > 0 ? { children } : {}),
  };
}

function normalizeFlatSurfaceEntry(input: unknown, source: NormalizedFlatSurfaceEntry["source"]): NormalizedFlatSurfaceEntry | null {
  if (!input || typeof input !== "object") {
    return null;
  }

  const record = input as Record<string, unknown>;
  const title = normalizeText(record.title);
  const url = normalizeText(record.url);
  if (!title && !url) {
    return null;
  }

  return {
    source,
    ...(title ? { title } : {}),
    ...(url ? { url } : {}),
  };
}

function normalizeText(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const text = value.trim();
  return text.length > 0 ? text : undefined;
}
