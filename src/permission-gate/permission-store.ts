import { createInitialPermissionState, type PermissionGateState } from "./permission-policy.js";

export const PERMISSION_GATE_STORAGE_KEY = "PERMISSION_GATE_STATE";

export type PermissionStorageArea = {
  get(key: string): Promise<Record<string, unknown>>;
  set(value: Record<string, unknown>): Promise<void>;
  remove?(key: string): Promise<void>;
};

export class PermissionStore {
  readonly #storage: PermissionStorageArea | undefined;
  #memory: PermissionGateState = createInitialPermissionState();

  constructor(storage?: PermissionStorageArea) {
    this.#storage = storage;
  }

  async read(): Promise<PermissionGateState> {
    if (!this.#storage) {
      return cloneState(this.#memory);
    }
    try {
      const stored = await this.#storage.get(PERMISSION_GATE_STORAGE_KEY);
      return parsePermissionState(stored?.[PERMISSION_GATE_STORAGE_KEY]);
    } catch {
      return createInitialPermissionState();
    }
  }

  async write(state: PermissionGateState): Promise<PermissionGateState> {
    const normalized = parsePermissionState(state);
    if (!this.#storage) {
      this.#memory = cloneState(normalized);
      return normalized;
    }
    await this.#storage.set({ [PERMISSION_GATE_STORAGE_KEY]: normalized });
    return normalized;
  }

  async clear(): Promise<void> {
    this.#memory = createInitialPermissionState();
    if (this.#storage?.remove) {
      await this.#storage.remove(PERMISSION_GATE_STORAGE_KEY);
      return;
    }
    if (this.#storage) {
      await this.#storage.set({ [PERMISSION_GATE_STORAGE_KEY]: createInitialPermissionState() });
    }
  }
}

export function parsePermissionState(value: unknown): PermissionGateState {
  if (!value || typeof value !== "object" || (value as { version?: unknown }).version !== 1) {
    return createInitialPermissionState();
  }
  const candidate = value as Partial<PermissionGateState>;
  return {
    version: 1,
    origins: sanitizeOriginDecisionMap(candidate.origins),
    surfaces: sanitizeDecisionMap(candidate.surfaces),
    audit: Array.isArray(candidate.audit) ? candidate.audit.slice(-50).filter((entry) => entry && typeof entry === "object") as PermissionGateState["audit"] : [],
  };
}

function sanitizeOriginDecisionMap(value: unknown): PermissionGateState["origins"] {
  return sanitizeDecisionMap(value) as PermissionGateState["origins"];
}

function sanitizeDecisionMap<T extends string>(value: unknown): Partial<Record<T, PermissionGateState["origins"][string]>> {
  if (!value || typeof value !== "object") {
    return {};
  }
  const result: Partial<Record<T, PermissionGateState["origins"][string]>> = {};
  for (const [key, decision] of Object.entries(value)) {
    if (!decision || typeof decision !== "object") {
      continue;
    }
    const typed = decision as { decision?: unknown; updatedAt?: unknown };
    if ((typed.decision === "allow" || typed.decision === "deny") && typeof typed.updatedAt === "number") {
      result[key as T] = { decision: typed.decision, updatedAt: typed.updatedAt };
    }
  }
  return result;
}

function cloneState(state: PermissionGateState): PermissionGateState {
  return JSON.parse(JSON.stringify(state)) as PermissionGateState;
}
