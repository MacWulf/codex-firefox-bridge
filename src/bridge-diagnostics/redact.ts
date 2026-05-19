export const REDACTED = "[redacted]";

const SENSITIVE_KEY_PATTERN =
  /(?:api[-_]?key|authorization|cookie|credential|session|token|secret|password|base64|bytes|dataurl|data_url)/iu;
const SENSITIVE_VALUE_PATTERNS = [
  /sk-[A-Za-z0-9._-]{3,}/gu,
  /Bearer\s+[A-Za-z0-9._~+/=-]{6,}/giu,
  /data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=_-]+/giu,
] as const;
const SENSITIVE_QUERY_VALUE_PATTERN = /([?&](?:api[-_]?key|authorization|code|key|secret|session|token)=)[^&#\s]+/giu;

export function redact(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(redact);
  }
  if (typeof value === "string") {
    return redactStringValue(value);
  }
  if (!value || typeof value !== "object") {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, nestedValue]) => [
      key,
      SENSITIVE_KEY_PATTERN.test(key) ? REDACTED : redact(nestedValue),
    ]),
  );
}

export function redactStringValue(value: string): string {
  let redacted = value;
  for (const pattern of SENSITIVE_VALUE_PATTERNS) {
    redacted = redacted.replace(pattern, REDACTED);
  }
  redacted = redacted.replace(SENSITIVE_QUERY_VALUE_PATTERN, (_match, prefix: string) => `${prefix}${REDACTED}`);
  return redacted;
}

export function redactErrorMessage(error: unknown, fallback = "Operation failed."): string {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : fallback;
  return redactStringValue(message);
}
