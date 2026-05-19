export const TAB_ORIGINS = ["agent", "user"] as const;

export type TabOrigin = (typeof TAB_ORIGINS)[number];

export function isTabOrigin(value: unknown): value is TabOrigin {
  return value === "agent" || value === "user";
}

export function parseTabOrigin(value: unknown): TabOrigin {
  if (!isTabOrigin(value)) {
    throw new Error(`Invalid tab origin ${String(value)}`);
  }
  return value;
}
