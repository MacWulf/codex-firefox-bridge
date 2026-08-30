import { chmod, mkdir, rm, stat } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { resolve } from "node:path";

import type { NativeBridgeEvent } from "../app-server-bridge/index.js";
import { encodeNativeMessage, NativeMessageStreamDecoder } from "../native-host/framing.js";
import {
  isJsonRpcNotification,
  normalizeBrowserActionResult,
  parseBrowserUseRequest,
  planBrowserAction,
  type BrowserUseRequest,
} from "./browser-use-protocol.js";

const DEFAULT_PIPE_DIR = "/tmp/codex-browser-use";
const LOCAL_MESSAGE_LIMIT_BYTES = 16 * 1024 * 1024;

type PendingAction = {
  method: string;
  reject: (error: Error) => void;
  resolve: (value: unknown) => void;
  timeout: ReturnType<typeof setTimeout>;
};

type SessionLease = {
  heartbeatInFlight: boolean;
  timer: ReturnType<typeof setInterval>;
};

export type BrowserUseBackendServerOptions = {
  emit: (event: NativeBridgeEvent) => void;
  pipeDir?: string;
  heartbeatIntervalMs?: number;
  requestTimeoutMs?: number;
  socketName?: string;
};

export class BrowserUseBackendServer {
  readonly #emit: (event: NativeBridgeEvent) => void;
  readonly #pipeDir: string;
  readonly #heartbeatIntervalMs: number;
  readonly #requestTimeoutMs: number;
  readonly #socketName: string;
  readonly #clients = new Set<Socket>();
  readonly #pending = new Map<string, PendingAction>();
  readonly #sessionLeases = new Map<string, SessionLease>();
  #nextActionId = 1;
  #server: Server | null = null;

  constructor(options: BrowserUseBackendServerOptions) {
    this.#emit = options.emit;
    this.#pipeDir = resolve(options.pipeDir ?? DEFAULT_PIPE_DIR);
    this.#heartbeatIntervalMs = options.heartbeatIntervalMs ?? 10_000;
    this.#requestTimeoutMs = options.requestTimeoutMs ?? 30_000;
    this.#socketName = options.socketName ?? `waterfox-${process.pid}.sock`;
  }

  get socketPath(): string {
    return resolve(this.#pipeDir, this.#socketName);
  }

  async start(): Promise<void> {
    if (this.#server) {
      return;
    }
    await mkdir(this.#pipeDir, { recursive: true, mode: 0o700 });
    await this.#securePipeDirectory();
    await rm(this.socketPath, { force: true });

    const server = createServer((socket) => this.#accept(socket));
    this.#server = server;
    try {
      await new Promise<void>((resolveListen, rejectListen) => {
        server.once("error", rejectListen);
        server.listen(this.socketPath, () => {
          server.off("error", rejectListen);
          resolveListen();
        });
      });
      await chmod(this.socketPath, 0o600);
    } catch (error) {
      this.#server = null;
      server.close();
      throw error;
    }
  }

  async stop(): Promise<void> {
    const server = this.#server;
    this.#server = null;
    for (const socket of this.#clients) {
      socket.destroy();
    }
    this.#clients.clear();
    for (const pending of this.#pending.values()) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("Waterfox browser backend stopped."));
    }
    this.#pending.clear();
    for (const lease of this.#sessionLeases.values()) {
      clearInterval(lease.timer);
    }
    this.#sessionLeases.clear();
    if (server) {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    }
    await rm(this.socketPath, { force: true });
  }

  handleExtensionMessage(message: unknown): boolean {
    if (isJsonRpcNotification(message)) {
      this.#broadcast(message);
      return true;
    }
    if (!isRecord(message) || message.type !== "BROWSER_ACTION_COMMAND" || typeof message.id !== "string") {
      return false;
    }
    const pending = this.#pending.get(message.id);
    if (!pending) {
      return false;
    }
    clearTimeout(pending.timeout);
    this.#pending.delete(message.id);
    if (typeof message.error === "string") {
      pending.reject(new Error(message.error));
    } else {
      try {
        pending.resolve(normalizeBrowserActionResult(pending.method, message.result));
      } catch (error) {
        pending.reject(toError(error));
      }
    }
    return true;
  }

  #accept(socket: Socket): void {
    const decoder = new NativeMessageStreamDecoder();
    this.#clients.add(socket);
    socket.on("data", (chunk: Buffer) => {
      try {
        for (const message of decoder.push(chunk)) {
          void this.#handleSocketMessage(socket, message);
        }
      } catch (error) {
        this.#writeError(socket, null, toError(error));
      }
    });
    socket.on("error", () => this.#clients.delete(socket));
    socket.on("close", () => this.#clients.delete(socket));
  }

  async #handleSocketMessage(socket: Socket, input: unknown): Promise<void> {
    let request: BrowserUseRequest;
    try {
      request = parseBrowserUseRequest(input);
      if (request.method === "turnEnded") {
        await this.#finishSession(request.params);
        this.#write(socket, { jsonrpc: "2.0", id: request.id, result: {} });
        return;
      }
      const plan = planBrowserAction(request);
      if (plan.requiresSession) {
        await this.#ensureSession(request.params);
      }
      const result = await this.#requestAction(request.method, plan.command);
      this.#write(socket, { jsonrpc: "2.0", id: request.id, result });
    } catch (error) {
      const id = isRecord(input) && (typeof input.id === "string" || typeof input.id === "number") ? input.id : null;
      this.#writeError(socket, id, toError(error));
    }
  }

  async #ensureSession(params: Record<string, unknown>): Promise<void> {
    const sessionId = params.session_id;
    if (typeof sessionId !== "string" || !sessionId) {
      throw new Error("Missing required browser session_id");
    }
    await this.#requestAction("startSession", {
      command: "startSession",
      sessionId,
      turnId: typeof params.turn_id === "string" ? params.turn_id : undefined,
    });
    this.#keepSessionAlive(sessionId);
  }

  async #finishSession(params: Record<string, unknown>): Promise<void> {
    const sessionId = params.session_id;
    if (typeof sessionId !== "string" || !sessionId) {
      return;
    }
    const lease = this.#sessionLeases.get(sessionId);
    if (lease) {
      clearInterval(lease.timer);
      this.#sessionLeases.delete(sessionId);
    }
    await this.#requestAction("finishSession", { command: "finishSession", sessionId }).catch(() => undefined);
  }

  #keepSessionAlive(sessionId: string): void {
    if (this.#sessionLeases.has(sessionId)) {
      return;
    }
    const lease: SessionLease = {
      heartbeatInFlight: false,
      timer: setInterval(() => this.#sendHeartbeat(sessionId, lease), this.#heartbeatIntervalMs),
    };
    lease.timer.unref?.();
    this.#sessionLeases.set(sessionId, lease);
  }

  #sendHeartbeat(sessionId: string, lease: SessionLease): void {
    if (lease.heartbeatInFlight || this.#sessionLeases.get(sessionId) !== lease) {
      return;
    }
    lease.heartbeatInFlight = true;
    void this.#requestAction("heartbeat", { command: "heartbeat", sessionId })
      .catch(() => {
        clearInterval(lease.timer);
        this.#sessionLeases.delete(sessionId);
      })
      .finally(() => {
        lease.heartbeatInFlight = false;
      });
  }

  #requestAction(method: string, command: Record<string, unknown>): Promise<unknown> {
    const id = `waterfox:${process.pid}:${this.#nextActionId++}`;
    return new Promise((resolveAction, rejectAction) => {
      const timeout = setTimeout(() => {
        this.#pending.delete(id);
        rejectAction(new Error(`Timed out waiting for Waterfox ${method}.`));
      }, this.#requestTimeoutMs);
      this.#pending.set(id, { method, resolve: resolveAction, reject: rejectAction, timeout });
      this.#emit({ type: "BROWSER_ACTION_COMMAND", id, command });
    });
  }

  async #securePipeDirectory(): Promise<void> {
    const info = await stat(this.#pipeDir);
    const uid = process.getuid?.();
    if (uid !== undefined && info.uid !== uid) {
      throw new Error(`Browser socket directory is owned by a different user: ${this.#pipeDir}`);
    }
    await chmod(this.#pipeDir, 0o700);
  }

  #broadcast(message: unknown): void {
    for (const socket of this.#clients) {
      this.#write(socket, message);
    }
  }

  #writeError(socket: Socket, id: number | string | null, error: Error): void {
    this.#write(socket, { jsonrpc: "2.0", id, error: { code: 1, message: error.message } });
  }

  #write(socket: Socket, message: unknown): void {
    if (!socket.destroyed) {
      socket.write(encodeNativeMessage(message, LOCAL_MESSAGE_LIMIT_BYTES));
    }
  }
}

function isRecord(input: unknown): input is Record<string, unknown> {
  return typeof input === "object" && input !== null && !Array.isArray(input);
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
