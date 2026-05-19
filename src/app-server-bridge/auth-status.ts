import { redact, redactErrorMessage } from "../bridge-diagnostics/index.js";

export type AuthMode = "none" | "apiKey" | "chatgpt" | "unknown";
export type AuthState = "unknown" | "no_auth_required" | "auth_required" | "authenticated" | "login_pending" | "login_failed";

export type SafeAuthStatus = {
  state: AuthState;
  mode: AuthMode;
  requiresOpenaiAuth?: boolean;
  email?: string;
  planType?: string;
  loginId?: string;
  error?: string;
};

export type SafeRateLimitStatus = {
  state: "unknown" | "available" | "reached";
  primary?: SafeRateLimitWindow;
  secondary?: SafeRateLimitWindow | null;
  rateLimitReachedType?: string | null;
};

export type SafeRateLimitWindow = {
  usedPercent?: number;
  windowDurationMins?: number;
  resetsAt?: number;
};

export function mapAccountReadResult(result: unknown): SafeAuthStatus {
  const payload = asRecord(result) ?? {};
  const account = asRecord(payload.account);
  const requiresOpenaiAuth = typeof payload.requiresOpenaiAuth === "boolean" ? payload.requiresOpenaiAuth : undefined;

  if (!account) {
    return {
      state: requiresOpenaiAuth ? "auth_required" : "no_auth_required",
      mode: "none",
      ...(requiresOpenaiAuth !== undefined ? { requiresOpenaiAuth } : {}),
    };
  }

  return redact({
    state: "authenticated",
    mode: normalizeAccountType(account.type),
    requiresOpenaiAuth,
    email: typeof account.email === "string" ? account.email : undefined,
    planType: typeof account.planType === "string" ? account.planType : undefined,
  }) as SafeAuthStatus;
}

export function mapAccountUpdatedNotification(params: unknown): SafeAuthStatus {
  const payload = asRecord(params) ?? {};
  const mode = normalizeAuthMode(payload.authMode);
  return redact({
    state: mode === "none" ? "auth_required" : "authenticated",
    mode,
    planType: typeof payload.planType === "string" ? payload.planType : undefined,
  }) as SafeAuthStatus;
}

export function mapLoginStartResult(result: unknown): SafeAuthStatus {
  const payload = asRecord(result) ?? {};
  return redact({
    state: "login_pending",
    mode: normalizeAccountType(payload.type),
    loginId: typeof payload.loginId === "string" ? payload.loginId : undefined,
    authUrl: typeof payload.authUrl === "string" ? payload.authUrl : undefined,
    verificationUrl: typeof payload.verificationUrl === "string" ? payload.verificationUrl : undefined,
    userCode: typeof payload.userCode === "string" ? payload.userCode : undefined,
  }) as SafeAuthStatus;
}

export function mapLoginCompletedNotification(params: unknown): SafeAuthStatus {
  const payload = asRecord(params) ?? {};
  const success = payload.success === true;
  return redact({
    state: success ? "authenticated" : "login_failed",
    mode: "unknown",
    loginId: typeof payload.loginId === "string" ? payload.loginId : undefined,
    error: success ? undefined : redactErrorMessage(payload.error, "Login failed."),
  }) as SafeAuthStatus;
}

export function mapAuthError(error: unknown): SafeAuthStatus {
  return {
    state: "login_failed",
    mode: "unknown",
    error: redactErrorMessage(error, "Auth request failed."),
  };
}

export function mapRateLimitsResult(result: unknown): SafeRateLimitStatus {
  const payload = asRecord(result) ?? {};
  const rateLimits = asRecord(payload.rateLimits) ?? payload;
  const reachedType =
    typeof rateLimits.rateLimitReachedType === "string" || rateLimits.rateLimitReachedType === null
      ? rateLimits.rateLimitReachedType
      : undefined;
  const primary = mapRateLimitWindow(rateLimits.primary);
  const secondary = rateLimits.secondary === null ? null : mapRateLimitWindow(rateLimits.secondary);

  return redact({
    state: reachedType ? "reached" : primary || secondary ? "available" : "unknown",
    primary,
    secondary,
    rateLimitReachedType: reachedType,
  }) as SafeRateLimitStatus;
}

function mapRateLimitWindow(value: unknown): SafeRateLimitWindow | undefined {
  const payload = asRecord(value);
  if (!payload) {
    return undefined;
  }

  return {
    ...(typeof payload.usedPercent === "number" ? { usedPercent: payload.usedPercent } : {}),
    ...(typeof payload.windowDurationMins === "number" ? { windowDurationMins: payload.windowDurationMins } : {}),
    ...(typeof payload.resetsAt === "number" ? { resetsAt: payload.resetsAt } : {}),
  };
}

function normalizeAccountType(value: unknown): AuthMode {
  if (value === "apiKey" || value === "apikey") {
    return "apiKey";
  }
  if (value === "chatgpt" || value === "chatgptDeviceCode") {
    return "chatgpt";
  }
  return "unknown";
}

function normalizeAuthMode(value: unknown): AuthMode {
  if (value === null) {
    return "none";
  }
  return normalizeAccountType(value);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}
