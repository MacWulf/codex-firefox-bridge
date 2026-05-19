import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { resolveDefaultBridgeSecretStorePath } from "./platform.js";

export type BridgeSecretFilePayload = {
  openAiApiKey?: string;
};

export interface BridgeSecretStoreOptions {
  secretPath?: string;
  initialOpenAiApiKey?: string | null;
}

type SecretModeApplier = (path: string, mode: number) => void;

let applySecretMode: SecretModeApplier = chmodSync;

function readPersistedSecrets(secretPath: string): BridgeSecretFilePayload {
  if (!existsSync(secretPath)) {
    return {};
  }

  try {
    const parsed = JSON.parse(readFileSync(secretPath, "utf8")) as unknown;
    return isBridgeSecretFilePayload(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function setBridgeSecretModeApplierForTests(nextApplySecretMode?: SecretModeApplier): void {
  applySecretMode = nextApplySecretMode ?? chmodSync;
}

function isBridgeSecretFilePayload(payload: unknown): payload is BridgeSecretFilePayload {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return false;
  }

  const keys = Object.keys(payload);
  return keys.length === 1 && keys[0] === "openAiApiKey" && typeof (payload as BridgeSecretFilePayload).openAiApiKey === "string";
}

export class InMemoryBridgeSecrets {
  readonly #secretPath: string;
  #openAiApiKey: string | null = null;

  constructor(options?: BridgeSecretStoreOptions) {
    this.#secretPath = options?.secretPath ?? resolveDefaultBridgeSecretStorePath();
    const persisted = readPersistedSecrets(this.#secretPath).openAiApiKey;
    const hasExplicitInitialKey = Boolean(options && "initialOpenAiApiKey" in options);
    this.#openAiApiKey = hasExplicitInitialKey ? options?.initialOpenAiApiKey ?? null : persisted ?? null;
  }

  setOpenAiApiKey(apiKey: string): void {
    this.#openAiApiKey = apiKey;
    this.#persist();
  }

  getOpenAiApiKey(): string | undefined {
    return this.#openAiApiKey ?? undefined;
  }

  clearOpenAiApiKey(): void {
    this.#openAiApiKey = null;
    this.#clearPersisted();
  }

  hasOpenAiApiKey(): boolean {
    return Boolean(this.#openAiApiKey);
  }

  getSecretPath(): string {
    return this.#secretPath;
  }

  #persist(): void {
    if (!this.#openAiApiKey) {
      this.#clearPersisted();
      return;
    }

    mkdirSync(dirname(this.#secretPath), { recursive: true });
    writeFileSync(this.#secretPath, JSON.stringify({ openAiApiKey: this.#openAiApiKey }), {
      encoding: "utf8",
      mode: 0o600,
    });

    try {
      applySecretMode(this.#secretPath, 0o600);
    } catch {
      // Windows and managed filesystems may not support POSIX modes.
    }
  }

  #clearPersisted(): void {
    if (!existsSync(this.#secretPath)) {
      return;
    }

    rmSync(this.#secretPath, { force: true });
  }
}
