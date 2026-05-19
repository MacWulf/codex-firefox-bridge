import { DEFAULT_BIDI_EVENT_SUBSCRIPTIONS } from "./cdp-bidi-command-map.js";
import type { RemoteDebugEndpoint, RemoteDebugTarget } from "./types.js";
import type { RemoteDebugTransport, RemoteDebugTransportEvent, RemoteDebugTransportSession } from "./transport.js";

type BidiMessage = {
  id?: number;
  type?: string;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: string;
  message?: string;
};

export type WebSocketLike = {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: "open" | "message" | "error" | "close", listener: (event: unknown) => void): void;
  removeEventListener(type: "open" | "message" | "error" | "close", listener: (event: unknown) => void): void;
};

export type FirefoxBidiTransportOptions = {
  webSocketFactory?: (url: string) => WebSocketLike;
  connectTimeoutMs?: number;
  requestTimeoutMs?: number;
};

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

const OPEN_STATE = 1;

export class FirefoxBidiTransport implements RemoteDebugTransport {
  readonly #webSocketFactory: (url: string) => WebSocketLike;
  readonly #connectTimeoutMs: number;
  readonly #requestTimeoutMs: number;

  constructor(options: FirefoxBidiTransportOptions = {}) {
    this.#webSocketFactory = options.webSocketFactory ?? defaultWebSocketFactory;
    this.#connectTimeoutMs = options.connectTimeoutMs ?? 5_000;
    this.#requestTimeoutMs = options.requestTimeoutMs ?? 5_000;
  }

  async discoverTargets(endpoint: RemoteDebugEndpoint): Promise<RemoteDebugTarget[]> {
    const connection = await FirefoxBidiConnection.open(endpoint, {
      webSocketFactory: this.#webSocketFactory,
      connectTimeoutMs: this.#connectTimeoutMs,
      requestTimeoutMs: this.#requestTimeoutMs,
    });

    try {
      await connection.startSession();
      const result = await connection.send("browsingContext.getTree", {});
      return mapBrowsingContextsToTargets(result);
    } finally {
      await connection.endSession();
    }
  }

  async attachTarget(endpoint: RemoteDebugEndpoint, target: RemoteDebugTarget): Promise<RemoteDebugTransportSession> {
    const connection = await FirefoxBidiConnection.open(endpoint, {
      webSocketFactory: this.#webSocketFactory,
      connectTimeoutMs: this.#connectTimeoutMs,
      requestTimeoutMs: this.#requestTimeoutMs,
    });
    await connection.startSession();
    const freshTargets = mapBrowsingContextsToTargets(await connection.send("browsingContext.getTree", {}));
    const attachTarget = selectAttachTarget(target, freshTargets);
    let eventSubscriptionId: string | null = null;
    try {
      eventSubscriptionId = await connection.subscribe(DEFAULT_BIDI_EVENT_SUBSCRIPTIONS, [attachTarget.targetId]);
    } catch (error) {
      await connection.endSession();
      throw error;
    }

    return new FirefoxBidiTransportSession(connection, attachTarget, eventSubscriptionId);
  }
}

export function toFirefoxBidiWebSocketUrl(endpoint: RemoteDebugEndpoint): string {
  const parsed = new URL(endpoint.url);

  if (parsed.protocol === "http:") {
    parsed.protocol = "ws:";
  } else if (parsed.protocol === "https:") {
    parsed.protocol = "wss:";
  }

  if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
    throw new Error(`Unsupported Firefox BiDi endpoint protocol ${parsed.protocol}`);
  }

  if (!parsed.pathname || parsed.pathname === "/") {
    parsed.pathname = "/session";
  }

  parsed.search = "";
  parsed.hash = "";
  return parsed.toString();
}

export function mapBrowsingContextsToTargets(result: unknown): RemoteDebugTarget[] {
  const contexts = readContextArray(result);
  const targets: RemoteDebugTarget[] = [];

  const visit = (context: Record<string, unknown>): void => {
    const contextId = typeof context.context === "string" ? context.context : null;
    if (contextId) {
      targets.push({
        targetId: contextId,
        type: typeof context.type === "string" ? context.type : "page",
        title: typeof context.title === "string" ? context.title : undefined,
        url: typeof context.url === "string" ? context.url : undefined,
        attached: false,
      });
    }

    const children = context.children;
    if (Array.isArray(children)) {
      for (const child of children) {
        if (isRecord(child)) {
          visit(child);
        }
      }
    }
  };

  for (const context of contexts) {
    if (isRecord(context)) {
      visit(context);
    }
  }

  return targets;
}

class FirefoxBidiTransportSession implements RemoteDebugTransportSession {
  readonly sessionId: string;
  readonly targetId: string;
  readonly tabId?: number;
  readonly #connection: FirefoxBidiConnection;
  readonly #eventSubscriptionId: string | null;
  readonly #listeners = new Set<(event: RemoteDebugTransportEvent) => void>();

  constructor(connection: FirefoxBidiConnection, target: RemoteDebugTarget, eventSubscriptionId: string | null) {
    this.#connection = connection;
    this.#eventSubscriptionId = eventSubscriptionId;
    this.sessionId = `bidi:${target.targetId}`;
    this.targetId = target.targetId;
    this.tabId = target.tabId;
    this.#connection.onEvent((event) => this.#emit(event));
  }

  send(command: string, params: Record<string, unknown> = {}): Promise<unknown> {
    return this.#connection.send(command, params);
  }

  async detach(): Promise<void> {
    try {
      await this.#connection.unsubscribe(this.#eventSubscriptionId);
    } catch {
      // Session cleanup must continue even if event unsubscribe races socket close.
    }
    await this.#connection.endSession();
    this.#listeners.clear();
  }

  onEvent(listener: (event: RemoteDebugTransportEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #emit(message: BidiMessage): void {
    if (!message.method) {
      return;
    }

    const targetId = readEventContext(message.params) ?? this.targetId;
    for (const listener of this.#listeners) {
      listener({
        targetId,
        method: message.method,
        payload: message.params ?? null,
        tabId: this.tabId,
      });
    }
  }
}

class FirefoxBidiConnection {
  readonly #socket: WebSocketLike;
  readonly #requestTimeoutMs: number;
  readonly #pending = new Map<number, PendingRequest>();
  readonly #eventListeners = new Set<(event: BidiMessage) => void>();
  #nextId = 1;
  #sessionStarted = false;

  private constructor(socket: WebSocketLike, requestTimeoutMs: number) {
    this.#socket = socket;
    this.#requestTimeoutMs = requestTimeoutMs;
    this.#socket.addEventListener("message", (event) => this.#handleMessage(event));
    this.#socket.addEventListener("close", () => this.#rejectPending("Firefox BiDi WebSocket closed."));
    this.#socket.addEventListener("error", () => this.#rejectPending("Firefox BiDi WebSocket error."));
  }

  static async open(
    endpoint: RemoteDebugEndpoint,
    options: Required<Pick<FirefoxBidiTransportOptions, "webSocketFactory" | "connectTimeoutMs" | "requestTimeoutMs">>,
  ): Promise<FirefoxBidiConnection> {
    const url = toFirefoxBidiWebSocketUrl(endpoint);
    const socket = options.webSocketFactory(url);

    await waitForOpen(socket, options.connectTimeoutMs);
    return new FirefoxBidiConnection(socket, options.requestTimeoutMs);
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    if (this.#socket.readyState !== OPEN_STATE) {
      return Promise.reject(new Error("Firefox BiDi WebSocket is not open."));
    }

    const id = this.#nextId++;
    const payload = JSON.stringify({ id, method, params });

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`Firefox BiDi command ${method} timed out.`));
      }, this.#requestTimeoutMs);

      this.#pending.set(id, { resolve, reject, timer });
      try {
        this.#socket.send(payload);
      } catch (error) {
        clearTimeout(timer);
        this.#pending.delete(id);
        reject(error instanceof Error ? error : new Error(`Firefox BiDi command ${method} failed.`));
      }
    });
  }

  async startSession(): Promise<unknown> {
    const result = await this.send("session.new", { capabilities: {} });
    this.#sessionStarted = true;
    return result;
  }

  async subscribe(events: readonly string[], contexts: readonly string[]): Promise<string | null> {
    const result = await this.send("session.subscribe", { events: [...events], contexts: [...contexts] });
    return isRecord(result) && typeof result.subscription === "string" ? result.subscription : null;
  }

  async unsubscribe(subscriptionId: string | null): Promise<void> {
    if (!subscriptionId) {
      return;
    }

    await this.send("session.unsubscribe", { subscriptions: [subscriptionId] });
  }

  async endSession(): Promise<void> {
    if (!this.#sessionStarted) {
      this.close();
      return;
    }

    try {
      await this.send("session.end", {});
    } catch {
      // Closing a controlled transport must be best-effort; the socket may already be gone.
    } finally {
      this.#sessionStarted = false;
      this.close();
    }
  }

  onEvent(listener: (event: BidiMessage) => void): () => void {
    this.#eventListeners.add(listener);
    return () => this.#eventListeners.delete(listener);
  }

  close(): void {
    this.#rejectPending("Firefox BiDi WebSocket closed.");
    if (this.#socket.readyState === OPEN_STATE) {
      this.#socket.close();
    }
  }

  #handleMessage(event: unknown): void {
    const data = readMessageData(event);
    if (typeof data !== "string") {
      this.#rejectPending("Firefox BiDi WebSocket sent a non-text message.");
      return;
    }

    let message: BidiMessage;
    try {
      message = JSON.parse(data) as BidiMessage;
    } catch {
      this.#rejectPending("Firefox BiDi WebSocket sent malformed JSON.");
      return;
    }

    if (typeof message.id === "number") {
      const pending = this.#pending.get(message.id);
      if (!pending) {
        return;
      }

      clearTimeout(pending.timer);
      this.#pending.delete(message.id);
      if (message.type === "error" || message.error) {
        pending.reject(new Error(message.message || message.error || "Firefox BiDi command failed."));
      } else {
        pending.resolve(message.result);
      }
      return;
    }

    if (message.method) {
      for (const listener of this.#eventListeners) {
        listener(message);
      }
    }
  }

  #rejectPending(message: string): void {
    for (const [id, pending] of this.#pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error(message));
      this.#pending.delete(id);
    }
  }
}

function defaultWebSocketFactory(url: string): WebSocketLike {
  if (typeof globalThis.WebSocket !== "function") {
    throw new Error("Global WebSocket is unavailable; use Node 22+ or inject a WebSocket factory.");
  }

  return new globalThis.WebSocket(url) as WebSocketLike;
}

function waitForOpen(socket: WebSocketLike, timeoutMs: number): Promise<void> {
  if (socket.readyState === OPEN_STATE) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const cleanup = (): void => {
      clearTimeout(timer);
      socket.removeEventListener("open", onOpen);
      socket.removeEventListener("error", onError);
      socket.removeEventListener("close", onClose);
    };
    const onOpen = (): void => {
      cleanup();
      resolve();
    };
    const onError = (): void => {
      cleanup();
      reject(new Error("Firefox BiDi WebSocket failed to open."));
    };
    const onClose = (): void => {
      cleanup();
      reject(new Error("Firefox BiDi WebSocket closed before opening."));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Firefox BiDi WebSocket open timed out."));
    }, timeoutMs);

    socket.addEventListener("open", onOpen);
    socket.addEventListener("error", onError);
    socket.addEventListener("close", onClose);
  });
}

function readMessageData(event: unknown): unknown {
  return isRecord(event) ? event.data : undefined;
}

function readContextArray(result: unknown): unknown[] {
  if (Array.isArray(result)) {
    return result;
  }
  if (!isRecord(result)) {
    return [];
  }
  const contexts = result.contexts;
  return Array.isArray(contexts) ? contexts : [];
}

function selectAttachTarget(requested: RemoteDebugTarget, freshTargets: RemoteDebugTarget[]): RemoteDebugTarget {
  const selected =
    freshTargets.find((target) => target.targetId === requested.targetId) ??
    freshTargets.find((target) => target.url === requested.url && target.type === requested.type) ??
    freshTargets.find((target) => target.url === requested.url) ??
    freshTargets[0] ??
    requested;

  return {
    ...selected,
    tabId: selected.tabId ?? requested.tabId,
  };
}

function readEventContext(params: unknown): string | null {
  if (!isRecord(params)) {
    return null;
  }
  if (typeof params.context === "string") {
    return params.context;
  }
  const source = params.source;
  return isRecord(source) && typeof source.context === "string" ? source.context : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
