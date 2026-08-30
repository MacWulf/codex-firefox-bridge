import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { createConnection, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";

import type { NativeBridgeEvent } from "../app-server-bridge/index.js";
import { encodeNativeMessage, NativeMessageStreamDecoder } from "../native-host/framing.js";
import { BrowserUseBackendServer } from "./browser-use-backend-server.js";

test("serves Waterfox to the current browser runtime over a private socket", async () => {
  const pipeDir = await mkdtemp(join(tmpdir(), "waterfox-backend-"));
  const emittedCommands: Record<string, unknown>[] = [];
  let observeHeartbeat!: () => void;
  const heartbeatObserved = new Promise<void>((resolveHeartbeat) => {
    observeHeartbeat = resolveHeartbeat;
  });
  let backend: BrowserUseBackendServer;
  backend = new BrowserUseBackendServer({
    heartbeatIntervalMs: 20,
    pipeDir,
    socketName: "waterfox-test.sock",
    emit(event) {
      const { id, command } = readCommand(event);
      emittedCommands.push(command);
      if (command.command === "heartbeat") {
        observeHeartbeat();
      }
      queueMicrotask(() => backend.handleExtensionMessage({
        type: "BROWSER_ACTION_COMMAND",
        id,
        result: fakeWaterfoxResult(command),
      }));
    },
  });

  let socket: Socket | null = null;
  try {
    await backend.start();
    assert.equal((await stat(backend.socketPath)).mode & 0o777, 0o600);
    socket = await connect(backend.socketPath);

    const info = await request(socket, {
      jsonrpc: "2.0",
      id: 1,
      method: "getInfo",
      params: { session_id: "session-1", turn_id: "turn-1" },
    });
    assert.equal(info.jsonrpc, "2.0");
    assert.equal(info.id, 1);
    assert.equal(info.result.name, "Firefox");
    assert.equal(info.result.type, "extension");
    assert.deepEqual(info.result.metadata, { extensionId: "test" });
    assert.equal(info.result.apiSupportOverrides["Tab.screenshot"], false);

    emittedCommands.length = 0;
    const tabs = await request(socket, {
      jsonrpc: "2.0",
      id: 2,
      method: "getTabs",
      params: { session_id: "session-1", turn_id: "turn-1" },
    });
    assert.deepEqual(emittedCommands.map((command) => command.command), ["startSession", "getTabs"]);

    await heartbeatObserved;
    assert.equal(emittedCommands.some((command) => command.command === "heartbeat"), true);
    const turnEnded = await request(socket, {
      jsonrpc: "2.0",
      id: 5,
      method: "turnEnded",
      params: { session_id: "session-1", turn_id: "turn-2" },
    });
    assert.deepEqual(turnEnded, { jsonrpc: "2.0", id: 5, result: {} });
    assert.equal(emittedCommands.some((command) => command.command === "finishSession"), false);
    const heartbeatCount = emittedCommands.filter((command) => command.command === "heartbeat").length;
    await delay(45);
    assert.equal(emittedCommands.filter((command) => command.command === "heartbeat").length, heartbeatCount);
    assert.deepEqual(tabs, {
      jsonrpc: "2.0",
      id: 2,
      result: [{ id: 9, active: true, url: "https://example.com" }],
    });

    emittedCommands.length = 0;
    await request(socket, {
      jsonrpc: "2.0",
      id: 4,
      method: "getTabs",
      params: { session_id: "session-1", turn_id: "turn-2" },
    });
    assert.deepEqual(emittedCommands.map((command) => command.command), ["startSession", "getTabs"]);

    const notification = nextMessage(socket);
    assert.equal(backend.handleExtensionMessage({ jsonrpc: "2.0", method: "onBrowserEvent", params: { tabId: 9 } }), true);
    assert.deepEqual(await notification, { jsonrpc: "2.0", method: "onBrowserEvent", params: { tabId: 9 } });

    assert.match(String((await request(socket, { id: 3, method: "unknown", params: {} }) as any).error.message), /No handler/);
  } finally {
    socket?.destroy();
    await backend.stop();
    await assert.rejects(stat(backend.socketPath), { code: "ENOENT" });
    await rm(pipeDir, { recursive: true, force: true });
  }
});

function readCommand(event: NativeBridgeEvent): { id: number | string; command: Record<string, unknown> } {
  if (event.type !== "BROWSER_ACTION_COMMAND" || !event.command || typeof event.command !== "object") {
    throw new Error("Expected browser action command.");
  }
  return { id: event.id, command: event.command as Record<string, unknown> };
}

function fakeWaterfoxResult(command: Record<string, unknown>): Record<string, unknown> {
  switch (command.command) {
    case "getInfo":
      return { ok: true, value: { name: "Firefox", type: "extension", metadata: { extensionId: "test" } } };
    case "getTabs":
      return { ok: true, value: [{ id: 9, active: true, url: "https://example.com" }] };
    default:
      return { ok: true };
  }
}

async function connect(path: string): Promise<Socket> {
  return await new Promise((resolveConnect, rejectConnect) => {
    const socket = createConnection(path);
    socket.once("connect", () => resolveConnect(socket));
    socket.once("error", rejectConnect);
  });
}

async function request(socket: Socket, message: unknown): Promise<any> {
  const response = nextMessage(socket);
  socket.write(encodeNativeMessage(message));
  return await response;
}

async function nextMessage(socket: Socket): Promise<any> {
  const decoder = new NativeMessageStreamDecoder();
  return await new Promise((resolveMessage, rejectMessage) => {
    const onData = (chunk: Buffer) => {
      try {
        const [message] = decoder.push(chunk);
        if (message !== undefined) {
          cleanup();
          resolveMessage(message);
        }
      } catch (error) {
        cleanup();
        rejectMessage(error);
      }
    };
    const onError = (error: Error) => {
      cleanup();
      rejectMessage(error);
    };
    const cleanup = () => {
      socket.off("data", onData);
      socket.off("error", onError);
    };
    socket.on("data", onData);
    socket.on("error", onError);
  });
}
