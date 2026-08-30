import readline from "node:readline";

import { AppServerClient, BridgeRouter, type NativeBridgeEvent, type NativeBridgeMessage } from "../app-server-bridge/index.js";
import { BrowserUseBackendServer } from "../browser-backend/browser-use-backend-server.js";
import { BridgeDiagnosticLogStore, redact } from "../bridge-diagnostics/index.js";

const client = new AppServerClient({
  experimentalApi: true,
  enabledFeatures: ["remote_control"],
});
const diagnostics = new BridgeDiagnosticLogStore();
const router = new BridgeRouter({ client, emit, diagnostics });
const browserBackend = process.platform === "darwin" ? new BrowserUseBackendServer({ emit }) : null;
const lineReader = readline.createInterface({ input: process.stdin });
let shuttingDown = false;
let browserBackendStarted = false;

if (browserBackend) {
  try {
    await browserBackend.start();
    browserBackendStarted = true;
    await diagnostics.record("browserBackend.started", { socketPath: browserBackend.socketPath });
  } catch (error) {
    await diagnostics.record("browserBackend.error", { error: error instanceof Error ? error.message : String(error) });
  }
}

client.onNotification((message) => {
  emit({ type: "notification", method: message.method, params: redact(message.params) });
});

process.stdout.on("error", (error) => {
  if (handleOutputError(error)) {
    return;
  }
  throw error;
});
process.stdin.on("end", () => {
  void shutdown();
});
process.on("SIGTERM", () => {
  void shutdown();
});
process.on("SIGINT", () => {
  void shutdown();
});

lineReader.on("line", (line) => {
  if (!line.trim()) {
    return;
  }

  void handleLine(line);
});

async function handleLine(line: string): Promise<void> {
  let message: NativeBridgeMessage;
  try {
    message = JSON.parse(line) as NativeBridgeMessage;
  } catch (error) {
    emit({ type: "error", error: error instanceof Error ? error.message : String(error) });
    return;
  }

  try {
    if (browserBackendStarted && browserBackend?.handleExtensionMessage(message)) {
      return;
    }
    await diagnostics.record("bridge.message", { type: message.type });
    await router.handle(message);
  } catch (error) {
    await diagnostics.record("bridge.error", { type: message.type, error: error instanceof Error ? error.message : String(error) });
    emit({
      type: "error",
      id: "id" in message && typeof message.id === "number" ? message.id : undefined,
      error: String(redact(error instanceof Error ? error.message : String(error))),
    });
  }
}

function emit(event: NativeBridgeEvent): void {
  writeJsonLine(event);
}

function writeJsonLine(payload: unknown): boolean {
  try {
    process.stdout.write(`${JSON.stringify(payload)}\n`);
    return true;
  } catch (error) {
    if (handleOutputError(error)) {
      return false;
    }
    throw error;
  }
}

function handleOutputError(error: unknown): boolean {
  if (!isBrokenPipeError(error)) {
    return false;
  }

  void shutdown();
  return true;
}

async function shutdown(): Promise<void> {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;
  lineReader.close();
  await browserBackend?.stop().catch(() => undefined);
  await client.shutdown().catch(() => undefined);
  process.exit(0);
}

function isBrokenPipeError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    ((error as { code?: string }).code === "EPIPE" || (error as { code?: string }).code === "ERR_STREAM_DESTROYED")
  );
}
