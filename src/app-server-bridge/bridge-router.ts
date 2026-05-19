import type { AppServerClient } from "./app-server-client.js";
import type { JsonRpcId, JsonRpcRequest } from "./app-server-protocol.js";
import type { BridgeStatus } from "./bridge-status.js";
import { createDiagnosticsBundle, redact, redactErrorMessage, type BridgeDiagnostics } from "../bridge-diagnostics/index.js";
import {
  mapAccountReadResult,
  mapAuthError,
  mapLoginStartResult,
  mapRateLimitsResult,
  type SafeAuthStatus,
  type SafeRateLimitStatus,
} from "./auth-status.js";
import {
  NativeFileHandoff,
  NATIVE_FILE_HANDOFF_TYPE,
  type NativeBridgeFileHandoffMessage,
} from "./file-handoff.js";

export const NATIVE_BROWSER_ACTION_COMMAND_TYPE = "BROWSER_ACTION_COMMAND";
export const BROWSER_ACTION_COMMAND_REQUEST_METHOD = "browserAction/command";
const BROWSER_ACTION_RESPONSE_TIMEOUT_MS = 30_000;

export type NativeBridgeMessage =
  | { type: "request"; id: number; method: string; params?: Record<string, unknown> }
  | { type: "configure"; command?: string | null; notificationOptOut?: string[] }
  | { type: "shutdown" }
  | NativeBridgeBrowserActionMessage
  | NativeBridgeFileHandoffMessage
  | NativeBridgeAuthMessage
  | NativeBridgeDiagnosticsMessage;

export type NativeBridgeBrowserActionMessage = {
  type: typeof NATIVE_BROWSER_ACTION_COMMAND_TYPE;
  id?: JsonRpcId;
  command?: unknown;
  result?: unknown;
  error?: string;
};

export type NativeBridgeAuthMessage =
  | { type: "auth"; id: number; command: "status"; refreshToken?: boolean }
  | { type: "auth"; id: number; command: "loginApiKey"; apiKey?: string }
  | { type: "auth"; id: number; command: "loginChatGpt" }
  | { type: "auth"; id: number; command: "loginChatGptDeviceCode" }
  | { type: "auth"; id: number; command: "cancelLogin"; loginId?: string }
  | { type: "auth"; id: number; command: "logout" }
  | { type: "auth"; id: number; command: "rateLimits" };

export type NativeBridgeDiagnosticsMessage =
  | { type: "diagnostics"; id: number; command: "describeLogFolder" }
  | { type: "diagnostics"; id: number; command: "openLogFolder"; folder?: string | null }
  | { type: "diagnostics"; id: number; command: "bundle" };

export type NativeBridgeEvent =
  | { type: "response"; id: number; result: unknown }
  | { type: "error"; id?: number; error: string }
  | { type: "notification"; method: string; params?: unknown }
  | { type: "status"; status: BridgeStatus }
  | { type: typeof NATIVE_BROWSER_ACTION_COMMAND_TYPE; id: JsonRpcId; command: unknown };

type PendingBrowserAction = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
};

export class BridgeRouter {
  #client: AppServerClient;
  #emit: (event: NativeBridgeEvent) => void;
  #diagnostics: BridgeDiagnostics | null;
  #fileHandoff: NativeFileHandoff;
  #authStatus: SafeAuthStatus = { state: "unknown", mode: "unknown" };
  #rateLimitStatus: SafeRateLimitStatus = { state: "unknown" };
  #pendingBrowserActions = new Map<string, PendingBrowserAction>();

  constructor(options: {
    client: AppServerClient;
    emit: (event: NativeBridgeEvent) => void;
    diagnostics?: BridgeDiagnostics | null;
    fileHandoff?: NativeFileHandoff;
  }) {
    this.#client = options.client;
    this.#emit = options.emit;
    this.#diagnostics = options.diagnostics ?? null;
    this.#fileHandoff = options.fileHandoff ?? new NativeFileHandoff();
    const onRequest = (this.#client as Partial<Pick<AppServerClient, "onRequest">>).onRequest;
    onRequest?.call(this.#client, (message) => this.#handleAppServerRequest(message), { concurrency: "parallel" });
  }

  async handle(message: NativeBridgeMessage): Promise<void> {
    if (message.type === NATIVE_BROWSER_ACTION_COMMAND_TYPE) {
      await this.#handleBrowserActionMessage(message);
      return;
    }

    if (message.type === NATIVE_FILE_HANDOFF_TYPE) {
      await this.#handleFileHandoff(message);
      return;
    }

    if (message.type === "configure") {
      await this.#client.configure({ command: message.command, notificationOptOut: message.notificationOptOut });
      this.#emit({ type: "status", status: this.#client.getStatus() });
      return;
    }

    if (message.type === "shutdown") {
      await this.#client.shutdown();
      this.#emit({ type: "status", status: this.#client.getStatus() });
      return;
    }

    if (message.type === "auth") {
      await this.#handleAuth(message);
      return;
    }

    if (message.type === "diagnostics") {
      await this.#handleDiagnostics(message);
      return;
    }

    const result = await this.#client.request(message.method, message.params ?? {});
    this.#emit({ type: "response", id: message.id, result: redact(result) });
  }

  async #handleAppServerRequest(message: JsonRpcRequest): Promise<unknown | undefined> {
    if (message.method !== BROWSER_ACTION_COMMAND_REQUEST_METHOD) {
      return undefined;
    }

    const command = readBrowserActionCommand(message.params);
    await this.#diagnostics?.record("browserAction.command.requested", {
      id: message.id,
      command: describeBrowserActionCommand(command),
    });
    return await this.#sendBrowserActionCommand(message.id, command);
  }

  async #sendBrowserActionCommand(id: JsonRpcId, command: unknown): Promise<unknown> {
    const key = browserActionKey(id);
    if (this.#pendingBrowserActions.has(key)) {
      throw new Error(`Duplicate browser action request id ${String(id)}`);
    }

    return await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.#pendingBrowserActions.delete(key);
        reject(new Error(`Timed out waiting for browser action response ${String(id)}`));
      }, BROWSER_ACTION_RESPONSE_TIMEOUT_MS);
      this.#pendingBrowserActions.set(key, { resolve, reject, timeout });
      this.#emit({ type: NATIVE_BROWSER_ACTION_COMMAND_TYPE, id, command });
    });
  }

  async #handleBrowserActionMessage(message: NativeBridgeBrowserActionMessage): Promise<void> {
    if (message.id === undefined) {
      await this.#diagnostics?.record("browserAction.command.unmatched", { hasResult: "result" in message });
      return;
    }

    const key = browserActionKey(message.id);
    const pending = this.#pendingBrowserActions.get(key);
    if (!pending) {
      await this.#diagnostics?.record("browserAction.command.unmatched", {
        id: message.id,
        result: describeBrowserActionResult(message.result),
      });
      return;
    }

    clearTimeout(pending.timeout);
    this.#pendingBrowserActions.delete(key);
    await this.#diagnostics?.record("browserAction.command.completed", {
      id: message.id,
      result: describeBrowserActionResult(message.result),
    });

    if (message.error) {
      pending.reject(new Error(redactErrorMessage(message.error, "Browser action command failed.")));
      return;
    }

    pending.resolve(message.result);
  }

  async #handleFileHandoff(message: NativeBridgeFileHandoffMessage): Promise<void> {
    try {
      const result = await this.#fileHandoff.handle(message);
      this.#emit({ type: "response", id: message.id, result });
    } catch (error) {
      this.#emit({ type: "error", id: message.id, error: redactErrorMessage(error, "File handoff failed.") });
    }
  }

  async #handleAuth(message: NativeBridgeAuthMessage): Promise<void> {
    try {
      if (message.command === "status") {
        const result = await this.#client.request("account/read", { refreshToken: message.refreshToken === true });
        this.#authStatus = mapAccountReadResult(result);
        this.#emit({ type: "response", id: message.id, result: { auth: this.#authStatus } });
        return;
      }

      if (message.command === "rateLimits") {
        const result = await this.#client.request("account/rateLimits/read", {});
        this.#rateLimitStatus = mapRateLimitsResult(result);
        this.#emit({ type: "response", id: message.id, result: { rateLimits: this.#rateLimitStatus } });
        return;
      }

      if (message.command === "loginApiKey") {
        const apiKey = message.apiKey?.trim();
        if (!apiKey) {
          throw new Error("Missing API key.");
        }
        const result = await this.#client.request("account/login/start", { type: "apiKey", apiKey });
        this.#authStatus = mapLoginStartResult(result);
        this.#emit({ type: "response", id: message.id, result: { auth: this.#authStatus } });
        return;
      }

      if (message.command === "loginChatGpt" || message.command === "loginChatGptDeviceCode") {
        const result = await this.#client.request("account/login/start", {
          type: message.command === "loginChatGpt" ? "chatgpt" : "chatgptDeviceCode",
        });
        this.#authStatus = mapLoginStartResult(result);
        this.#emit({ type: "response", id: message.id, result: { auth: this.#authStatus } });
        return;
      }

      if (message.command === "cancelLogin") {
        await this.#client.request("account/login/cancel", { loginId: message.loginId });
        this.#emit({ type: "response", id: message.id, result: { ok: true } });
        return;
      }

      if (message.command === "logout") {
        await this.#client.request("account/logout", {});
        this.#authStatus = { state: "auth_required", mode: "none" };
        this.#emit({ type: "response", id: message.id, result: { auth: this.#authStatus } });
        return;
      }

      throw new Error("Unknown auth command.");
    } catch (error) {
      this.#authStatus = mapAuthError(error);
      this.#emit({ type: "error", id: message.id, error: this.#authStatus.error ?? "Auth request failed." });
    }
  }

  async #handleDiagnostics(message: NativeBridgeDiagnosticsMessage): Promise<void> {
    try {
      if (message.command === "describeLogFolder") {
        this.#emit({ type: "response", id: message.id, result: await this.#requireDiagnostics().describeLogFolder() });
        return;
      }

      if (message.command === "openLogFolder") {
        this.#emit({
          type: "response",
          id: message.id,
          result: await this.#requireDiagnostics().openLogFolder({ folder: message.folder }),
        });
        return;
      }

      if (message.command === "bundle") {
        this.#emit({
          type: "response",
          id: message.id,
          result: await createDiagnosticsBundle({
            bridgeStatus: this.#client.getStatus(),
            authStatus: this.#authStatus,
            diagnostics: this.#diagnostics ?? undefined,
          }),
        });
        return;
      }

      throw new Error("Unknown diagnostics command.");
    } catch (error) {
      this.#emit({ type: "error", id: message.id, error: redactErrorMessage(error, "Diagnostics request failed.") });
    }
  }

  #requireDiagnostics(): BridgeDiagnostics {
    if (!this.#diagnostics) {
      throw new Error("Diagnostics are not configured.");
    }
    return this.#diagnostics;
  }
}

function readBrowserActionCommand(params: Record<string, unknown> | undefined): unknown {
  if (!params || typeof params !== "object") {
    throw new Error(`${BROWSER_ACTION_COMMAND_REQUEST_METHOD} requires params`);
  }

  if (params.command && typeof params.command === "object") {
    return params.command;
  }

  if (typeof params.command === "string") {
    return params;
  }

  if (params.params && typeof params.params === "object") {
    return params.params;
  }

  throw new Error(`${BROWSER_ACTION_COMMAND_REQUEST_METHOD} requires a browser-action command payload`);
}

function browserActionKey(id: JsonRpcId): string {
  return `${typeof id}:${String(id)}`;
}

function describeBrowserActionCommand(command: unknown): Record<string, unknown> {
  if (!command || typeof command !== "object") {
    return { valid: false };
  }
  const record = command as Record<string, unknown>;
  return {
    command: typeof record.command === "string" ? record.command : "unknown",
    ...(Number.isInteger(record.tabId) ? { tabId: record.tabId } : {}),
    ...(typeof record.sessionId === "string" ? { sessionId: record.sessionId } : {}),
    ...(typeof record.session_id === "string" ? { sessionId: record.session_id } : {}),
  };
}

function describeBrowserActionResult(result: unknown): Record<string, unknown> {
  if (!result || typeof result !== "object") {
    return { ok: false, type: typeof result };
  }

  const record = result as Record<string, unknown>;
  const value = record.value && typeof record.value === "object" ? (record.value as Record<string, unknown>) : null;
  return {
    ok: record.ok === true,
    command: typeof record.command === "string" ? record.command : undefined,
    code: typeof record.code === "string" ? record.code : undefined,
    surface: typeof record.surface === "string" ? record.surface : undefined,
    message: typeof record.message === "string" ? redactErrorMessage(record.message) : undefined,
    tabId: Number.isInteger(record.tabId) ? record.tabId : undefined,
    snapshot: value
      ? {
          origin: typeof value.url === "string" ? safeOrigin(value.url) : undefined,
          hasTitle: typeof value.title === "string" && value.title.length > 0,
          textSampleLength: typeof value.textSample === "string" ? value.textSample.length : 0,
          formCount: Number.isInteger(value.formCount) ? value.formCount : undefined,
          inputCount: Number.isInteger(value.inputCount) ? value.inputCount : undefined,
          passwordInputCount: Number.isInteger(value.passwordInputCount) ? value.passwordInputCount : undefined,
        }
      : undefined,
  };
}

function safeOrigin(url: string): string | undefined {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}
