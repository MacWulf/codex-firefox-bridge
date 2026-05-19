import { permissionDenied, type SurfaceFailure } from "../context-surfaces/unsupported-context.js";

export type PermissionSurface =
  | "site"
  | "tabs"
  | "history"
  | "downloads"
  | "bookmarks"
  | "topSites"
  | "readingList"
  | "scripting"
  | "upload"
  | "remoteDebug";
export type PermissionDecision = "allow" | "deny";
export type PermissionGateDecision = "allow" | "deny" | "confirm";

export type PermissionRequest = {
  surface: PermissionSurface;
  url?: string | null;
  incognito?: boolean;
};

export type StoredPermissionDecision = {
  decision: PermissionDecision;
  updatedAt: number;
};

export type PermissionGateState = {
  version: 1;
  origins: Record<string, StoredPermissionDecision>;
  surfaces: Partial<Record<PermissionSurface, StoredPermissionDecision>>;
  audit: PermissionAuditEntry[];
};

export type PermissionAuditEntry = {
  surface: PermissionSurface;
  decision: PermissionGateDecision;
  reason: string;
  origin?: string;
  timestamp: number;
};

export type PermissionEvaluation = {
  decision: PermissionGateDecision;
  surface: PermissionSurface;
  reason: string;
  origin?: string;
  failure?: SurfaceFailure;
};

const INTERNAL_PROTOCOLS = new Set(["about:", "moz-extension:", "resource:", "view-source:", "javascript:", "data:"]);
const DEFAULT_CONFIRM_SURFACES = new Set<PermissionSurface>([
  "history",
  "downloads",
  "bookmarks",
  "topSites",
  "readingList",
  "upload",
  "remoteDebug",
]);

const SENSITIVE_HOST_PATTERNS = [
  /(^|\.)accounts\.google\.com$/i,
  /(^|\.)myaccount\.google\.com$/i,
  /(^|\.)login\.microsoftonline\.com$/i,
  /(^|\.)account\.microsoft\.com$/i,
  /(^|\.)appleid\.apple\.com$/i,
  /(^|\.)paypal\.com$/i,
  /(^|\.)stripe\.com$/i,
  /(^|\.)bank/i,
];

export function createInitialPermissionState(): PermissionGateState {
  return { version: 1, origins: {}, surfaces: {}, audit: [] };
}

export function evaluatePermissionRequest(state: PermissionGateState, request: PermissionRequest): PermissionEvaluation {
  if (request.incognito === true) {
    return deny(request, "private_browsing_denied");
  }

  const origin = normalizeOrigin(request.url);
  if (request.url && origin == null) {
    return deny(request, "invalid_or_internal_origin");
  }

  if (origin && isSensitiveOrigin(origin)) {
    return deny({ ...request, url: origin }, "sensitive_origin_denied");
  }

  const originDecision = origin ? state.origins[origin]?.decision : undefined;
  if (originDecision === "deny") {
    return deny({ ...request, url: origin }, "origin_denied", origin);
  }
  if (originDecision === "allow") {
    return {
      decision: "allow",
      surface: request.surface,
      reason: "origin_allowed",
      ...(origin ? { origin } : {}),
    };
  }

  const surfaceDecision = state.surfaces[request.surface]?.decision;
  if (surfaceDecision === "deny") {
    return deny(request, "surface_denied", origin ?? undefined);
  }
  if (surfaceDecision === "allow") {
    return {
      decision: "allow",
      surface: request.surface,
      reason: "surface_allowed",
      ...(origin ? { origin } : {}),
    };
  }

  const reason = DEFAULT_CONFIRM_SURFACES.has(request.surface) ? "confirmation_required" : "site_permission_required";
  return {
    decision: "confirm",
    surface: request.surface,
    reason,
    ...(origin ? { origin } : {}),
    failure: permissionDenied(request.surface, permissionHint(request.surface, reason), { reason, origin }),
  };
}

export function normalizeOrigin(url: string | null | undefined): string | null {
  if (!url) {
    return null;
  }
  try {
    const parsed = new URL(url);
    if (INTERNAL_PROTOCOLS.has(parsed.protocol) || parsed.protocol === "file:") {
      return null;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function isSensitiveOrigin(origin: string): boolean {
  const normalized = normalizeOrigin(origin);
  if (normalized == null) {
    return true;
  }
  const host = new URL(normalized).hostname;
  return SENSITIVE_HOST_PATTERNS.some((pattern) => pattern.test(host));
}

export function permissionHint(surface: PermissionSurface, reason: string): string {
  switch (reason) {
    case "private_browsing_denied":
      return "Codex browser control is disabled in private browsing.";
    case "sensitive_origin_denied":
      return "This origin is sensitive and cannot be controlled by Codex.";
    case "confirmation_required":
      return `User confirmation required before ${surface} access.`;
    default:
      return `Grant ${surface} access in the Codex Browser Bridge popup first.`;
  }
}

function deny(request: PermissionRequest, reason: string, origin = normalizeOrigin(request.url)): PermissionEvaluation {
  return {
    decision: "deny",
    surface: request.surface,
    reason,
    ...(origin ? { origin } : {}),
    failure: permissionDenied(request.surface, permissionHint(request.surface, reason), { reason, origin }),
  };
}
