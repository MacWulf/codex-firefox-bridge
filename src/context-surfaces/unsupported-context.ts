export type SurfaceCode = "unsupported" | "validation_error" | "permission_denied" | "invalid_target" | "not_found" | "browser_error";

export type SurfaceFailure = {
  ok: false;
  code: SurfaceCode;
  surface: string;
  message: string;
  hint?: string;
  details?: unknown;
};

export type SurfaceResult<T> = { ok: true; value: T } | SurfaceFailure;

export function ok<T>(value: T): { ok: true; value: T } {
  return { ok: true, value };
}

export function unsupportedSurface(surface: string, hint: string, details?: unknown): SurfaceFailure {
  return {
    ok: false,
    code: "unsupported",
    surface,
    message: `${surface} is unavailable in this Firefox port`,
    hint,
    ...(details !== undefined ? { details } : {}),
  };
}

export function permissionDenied(surface: string, hint: string, details?: unknown): SurfaceFailure {
  return {
    ok: false,
    code: "permission_denied",
    surface,
    message: `${surface} permission denied`,
    hint,
    ...(details !== undefined ? { details } : {}),
  };
}

export function invalidTarget(surface: string, target: unknown, details?: unknown): SurfaceFailure {
  return {
    ok: false,
    code: "invalid_target",
    surface,
    message: `Invalid target for ${surface}: ${String(target)}`,
    ...(details !== undefined ? { details } : {}),
  };
}

export function notFound(surface: string, target: unknown, details?: unknown): SurfaceFailure {
  return {
    ok: false,
    code: "not_found",
    surface,
    message: `${surface} target not found: ${String(target)}`,
    ...(details !== undefined ? { details } : {}),
  };
}

export function validationError(surface: string, message: string, details?: unknown): SurfaceFailure {
  return {
    ok: false,
    code: "validation_error",
    surface,
    message,
    ...(details !== undefined ? { details } : {}),
  };
}

export function browserError(surface: string, error: unknown, hint?: string, details?: unknown): SurfaceFailure {
  return {
    ok: false,
    code: "browser_error",
    surface,
    message: error instanceof Error ? error.message : String(error),
    ...(hint ? { hint } : {}),
    ...(details !== undefined ? { details } : {}),
  };
}

