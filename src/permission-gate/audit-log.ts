import type { PermissionAuditEntry, PermissionGateDecision, PermissionGateState, PermissionSurface } from "./permission-policy.js";

export const MAX_PERMISSION_AUDIT_ENTRIES = 50;

export function appendAuditEntry(
  state: PermissionGateState,
  entry: {
    surface: PermissionSurface;
    decision: PermissionGateDecision;
    reason: string;
    origin?: string;
    timestamp: number;
  },
): PermissionGateState {
  const sanitized: PermissionAuditEntry = {
    surface: entry.surface,
    decision: entry.decision,
    reason: entry.reason,
    timestamp: entry.timestamp,
    ...(entry.origin ? { origin: sanitizeOrigin(entry.origin) } : {}),
  };
  return {
    ...state,
    audit: [...state.audit, sanitized].slice(-MAX_PERMISSION_AUDIT_ENTRIES),
  };
}

export function sanitizeOrigin(origin: string): string {
  try {
    return new URL(origin).origin;
  } catch {
    return "invalid-origin";
  }
}
