export type FirefoxDebuggerCapabilityStatus = "native-bidi" | "mapped-cdp" | "bridge-lifecycle" | "unsupported";

export type FirefoxDebuggerCapability = {
  chromeCommand: string;
  firefoxCommand: string | null;
  status: FirefoxDebuggerCapabilityStatus;
  reason: string;
  upstreamBasis: string;
};

export type ResolvedRemoteDebugCommand =
  | {
      ok: true;
      originalCommand: string;
      command: string;
      params: Record<string, unknown>;
      capabilityStatus: FirefoxDebuggerCapabilityStatus;
    }
  | {
      ok: false;
      code: "unsupported" | "invalid_command";
      originalCommand: string;
      mappedCommand?: string;
      capabilityStatus: FirefoxDebuggerCapabilityStatus;
      message: string;
      hint: string;
    };

type FailedRemoteDebugCommand = Extract<ResolvedRemoteDebugCommand, { ok: false }>;

const UPSTREAM_DEBUGGER_SOURCE =
  ".analysis/artifacts/codex_extracted/background.js: chrome.debugger.getTargets/onEvent/detach and onCDPEvent bridge";
const BIDI_SPEC_SOURCE = "https://w3c.github.io/webdriver-bidi/";

export const DEFAULT_BIDI_EVENT_SUBSCRIPTIONS = Object.freeze([
  "browsingContext.contextCreated",
  "browsingContext.contextDestroyed",
  "browsingContext.navigationStarted",
  "browsingContext.fragmentNavigated",
  "browsingContext.domContentLoaded",
  "browsingContext.load",
  "log.entryAdded",
]);

export const FIREFOX_DEBUGGER_CAPABILITY_MAP = Object.freeze<FirefoxDebuggerCapability[]>([
  {
    chromeCommand: "chrome.debugger.getTargets / Target.getTargets",
    firefoxCommand: "browsingContext.getTree",
    status: "mapped-cdp",
    reason: "Firefox exposes page-like remote targets as BiDi browsing contexts.",
    upstreamBasis: UPSTREAM_DEBUGGER_SOURCE,
  },
  {
    chromeCommand: "chrome.debugger.attach / Target.attachToTarget",
    firefoxCommand: "session.new + held WebSocket session",
    status: "bridge-lifecycle",
    reason: "Attach is a bridge lifecycle operation, not a pass-through command.",
    upstreamBasis: UPSTREAM_DEBUGGER_SOURCE,
  },
  {
    chromeCommand: "chrome.debugger.detach / Target.detachFromTarget",
    firefoxCommand: "session.unsubscribe + session.end",
    status: "bridge-lifecycle",
    reason: "Detach is a bridge lifecycle operation with explicit BiDi cleanup.",
    upstreamBasis: UPSTREAM_DEBUGGER_SOURCE,
  },
  {
    chromeCommand: "chrome.debugger.onEvent / onCDPEvent",
    firefoxCommand: "session.subscribe + BiDi event forwarding",
    status: "mapped-cdp",
    reason: "BiDi event subscription is Firefox's closest event-stream substitute.",
    upstreamBasis: UPSTREAM_DEBUGGER_SOURCE,
  },
  {
    chromeCommand: "Page.navigate",
    firefoxCommand: "browsingContext.navigate",
    status: "mapped-cdp",
    reason: "Both navigate the active page target.",
    upstreamBasis: BIDI_SPEC_SOURCE,
  },
  {
    chromeCommand: "Page.reload",
    firefoxCommand: "browsingContext.reload",
    status: "mapped-cdp",
    reason: "Both reload the active page target.",
    upstreamBasis: BIDI_SPEC_SOURCE,
  },
  {
    chromeCommand: "Page.captureScreenshot",
    firefoxCommand: "browsingContext.captureScreenshot",
    status: "mapped-cdp",
    reason: "Both return screenshot image data for a page target.",
    upstreamBasis: BIDI_SPEC_SOURCE,
  },
  {
    chromeCommand: "Page.printToPDF",
    firefoxCommand: "browsingContext.print",
    status: "mapped-cdp",
    reason: "BiDi print is the closest Firefox substitute for page PDF output.",
    upstreamBasis: BIDI_SPEC_SOURCE,
  },
  {
    chromeCommand: "Page.bringToFront",
    firefoxCommand: "browsingContext.activate",
    status: "mapped-cdp",
    reason: "BiDi can activate the target browsing context.",
    upstreamBasis: BIDI_SPEC_SOURCE,
  },
  {
    chromeCommand: "Page.enable",
    firefoxCommand: "session.subscribe(browsingContext.*)",
    status: "mapped-cdp",
    reason: "Chrome Page domain events map to BiDi browsingContext event subscriptions.",
    upstreamBasis: BIDI_SPEC_SOURCE,
  },
  {
    chromeCommand: "Runtime.evaluate",
    firefoxCommand: "script.evaluate",
    status: "mapped-cdp",
    reason: "Both evaluate JavaScript in the selected page context.",
    upstreamBasis: BIDI_SPEC_SOURCE,
  },
  {
    chromeCommand: "Runtime.enable / Log.enable",
    firefoxCommand: "session.subscribe(log.entryAdded)",
    status: "mapped-cdp",
    reason: "Console/runtime event flow maps to BiDi log events.",
    upstreamBasis: BIDI_SPEC_SOURCE,
  },
  {
    chromeCommand: "Network.enable",
    firefoxCommand: "session.subscribe(network.*)",
    status: "mapped-cdp",
    reason: "Firefox BiDi exposes network events through subscription, not CDP domains.",
    upstreamBasis: BIDI_SPEC_SOURCE,
  },
  {
    chromeCommand: "Input.dispatchMouseEvent",
    firefoxCommand: "input.performActions",
    status: "mapped-cdp",
    reason: "Simple pointer events map to BiDi input action sources.",
    upstreamBasis: BIDI_SPEC_SOURCE,
  },
  {
    chromeCommand: "Input.dispatchKeyEvent",
    firefoxCommand: "input.performActions",
    status: "mapped-cdp",
    reason: "Simple key events map to BiDi input action sources.",
    upstreamBasis: BIDI_SPEC_SOURCE,
  },
  {
    chromeCommand: "DOM.* / HeapProfiler.* / Performance.* / Target auto-attach",
    firefoxCommand: null,
    status: "unsupported",
    reason: "No safe Firefox WebExtension/BiDi substitute in this adapter slice.",
    upstreamBasis: UPSTREAM_DEBUGGER_SOURCE,
  },
]);

const DIRECT_BIDI_COMMANDS = new Set([
  "session.status",
  "session.subscribe",
  "session.unsubscribe",
  "browsingContext.activate",
  "browsingContext.captureScreenshot",
  "browsingContext.getTree",
  "browsingContext.navigate",
  "browsingContext.print",
  "browsingContext.reload",
  "input.performActions",
  "input.releaseActions",
  "script.evaluate",
]);

const CDP_PREFIXES = [
  "Page.",
  "Target.",
  "Runtime.",
  "Log.",
  "Network.",
  "DOM.",
  "Input.",
  "Browser.",
  "Security.",
  "HeapProfiler.",
  "Emulation.",
  "Performance.",
];

const PAGE_EVENTS = [
  "browsingContext.contextCreated",
  "browsingContext.contextDestroyed",
  "browsingContext.navigationStarted",
  "browsingContext.fragmentNavigated",
  "browsingContext.domContentLoaded",
  "browsingContext.load",
];

const RUNTIME_EVENTS = ["script.realmCreated", "script.realmDestroyed", "log.entryAdded"];
const LOG_EVENTS = ["log.entryAdded"];
const NETWORK_EVENTS = [
  "network.beforeRequestSent",
  "network.responseStarted",
  "network.responseCompleted",
  "network.fetchError",
];

export function getFirefoxDebuggerCapabilityMap(): readonly FirefoxDebuggerCapability[] {
  return FIREFOX_DEBUGGER_CAPABILITY_MAP;
}

export function resolveFirefoxDebuggerCommand(
  targetId: string,
  command: string,
  params: Record<string, unknown> = {},
): ResolvedRemoteDebugCommand {
  if (DIRECT_BIDI_COMMANDS.has(command)) {
    return ok(command, command, normalizeDirectBidiParams(targetId, command, params), "native-bidi");
  }

  switch (command) {
    case "Target.getTargets":
      return ok(command, "browsingContext.getTree", {}, "mapped-cdp");
    case "Page.bringToFront":
      return ok(command, "browsingContext.activate", { context: targetId }, "mapped-cdp");
    case "Page.navigate":
      return mapPageNavigate(targetId, command, params);
    case "Page.reload":
      return mapPageReload(targetId, command, params);
    case "Page.captureScreenshot":
      return mapPageCaptureScreenshot(targetId, command, params);
    case "Page.printToPDF":
      return mapPagePrint(targetId, command, params);
    case "Page.enable":
      return subscribe(command, targetId, PAGE_EVENTS);
    case "Runtime.evaluate":
      return mapRuntimeEvaluate(targetId, command, params);
    case "Runtime.enable":
      return subscribe(command, targetId, RUNTIME_EVENTS);
    case "Log.enable":
      return subscribe(command, targetId, LOG_EVENTS);
    case "Network.enable":
      return subscribe(command, targetId, NETWORK_EVENTS);
    case "Input.dispatchMouseEvent":
      return mapMouseEvent(targetId, command, params);
    case "Input.dispatchKeyEvent":
      return mapKeyEvent(targetId, command, params);
    default:
      return unsupported(command);
  }
}

export function isChromeDebuggerCommand(command: string): boolean {
  return CDP_PREFIXES.some((prefix) => command.startsWith(prefix));
}

function normalizeDirectBidiParams(
  targetId: string,
  command: string,
  params: Record<string, unknown>,
): Record<string, unknown> {
  if (command === "script.evaluate") {
    return {
      ...params,
      target: isRecord(params.target) ? params.target : { context: targetId },
    };
  }

  if (command === "session.subscribe") {
    return Array.isArray(params.contexts) || Array.isArray(params.userContexts) ? params : { ...params, contexts: [targetId] };
  }

  if (
    command.startsWith("browsingContext.") ||
    command === "input.performActions" ||
    command === "input.releaseActions"
  ) {
    return typeof params.context === "string" ? params : { ...params, context: targetId };
  }

  return params;
}

function mapPageNavigate(
  targetId: string,
  originalCommand: string,
  params: Record<string, unknown>,
): ResolvedRemoteDebugCommand {
  const url = readRequiredString(originalCommand, params, "url");
  if (!url.ok) {
    return url;
  }

  return ok(
    originalCommand,
    "browsingContext.navigate",
    {
      context: targetId,
      url: url.value,
      wait: readWait(params) ?? "complete",
    },
    "mapped-cdp",
  );
}

function mapPageReload(
  targetId: string,
  originalCommand: string,
  params: Record<string, unknown>,
): ResolvedRemoteDebugCommand {
  return ok(
    originalCommand,
    "browsingContext.reload",
    omitUndefined({
      context: targetId,
      ignoreCache: typeof params.ignoreCache === "boolean" ? params.ignoreCache : undefined,
      wait: readWait(params) ?? "complete",
    }),
    "mapped-cdp",
  );
}

function mapPageCaptureScreenshot(
  targetId: string,
  originalCommand: string,
  params: Record<string, unknown>,
): ResolvedRemoteDebugCommand {
  return ok(
    originalCommand,
    "browsingContext.captureScreenshot",
    omitUndefined({
      context: targetId,
      origin: readOrigin(params),
      format: readImageFormat(params),
      clip: readClip(params),
    }),
    "mapped-cdp",
  );
}

function mapPagePrint(
  targetId: string,
  originalCommand: string,
  params: Record<string, unknown>,
): ResolvedRemoteDebugCommand {
  return ok(
    originalCommand,
    "browsingContext.print",
    omitUndefined({
      context: targetId,
      background: typeof params.printBackground === "boolean" ? params.printBackground : undefined,
      orientation: params.landscape === true ? "landscape" : undefined,
    }),
    "mapped-cdp",
  );
}

function mapRuntimeEvaluate(
  targetId: string,
  originalCommand: string,
  params: Record<string, unknown>,
): ResolvedRemoteDebugCommand {
  const expression = readRequiredString(originalCommand, params, "expression");
  if (!expression.ok) {
    return expression;
  }

  return ok(
    originalCommand,
    "script.evaluate",
    omitUndefined({
      expression: expression.value,
      target: { context: targetId },
      awaitPromise: typeof params.awaitPromise === "boolean" ? params.awaitPromise : false,
      resultOwnership: params.returnByValue === false ? "root" : "none",
      serializationOptions: isRecord(params.serializationOptions) ? params.serializationOptions : undefined,
      userActivation: typeof params.userActivation === "boolean" ? params.userActivation : undefined,
    }),
    "mapped-cdp",
  );
}

function mapMouseEvent(
  targetId: string,
  originalCommand: string,
  params: Record<string, unknown>,
): ResolvedRemoteDebugCommand {
  const type = readRequiredString(originalCommand, params, "type");
  if (!type.ok) {
    return type;
  }

  const x = readRequiredNumber(originalCommand, params, "x");
  if (!x.ok) {
    return x;
  }

  const y = readRequiredNumber(originalCommand, params, "y");
  if (!y.ok) {
    return y;
  }

  if (type.value === "mouseWheel") {
    return ok(
      originalCommand,
      "input.performActions",
      {
        context: targetId,
        actions: [
          {
            type: "wheel",
            id: "wheel",
            actions: [
              {
                type: "scroll",
                x: x.value,
                y: y.value,
                deltaX: readNumber(params.deltaX) ?? 0,
                deltaY: readNumber(params.deltaY) ?? 0,
                origin: "viewport",
              },
            ],
          },
        ],
      },
      "mapped-cdp",
    );
  }

  const pointerAction =
    type.value === "mousePressed"
      ? { type: "pointerDown", button: readMouseButton(params.button) }
      : type.value === "mouseReleased"
        ? { type: "pointerUp", button: readMouseButton(params.button) }
        : type.value === "mouseMoved"
          ? null
          : undefined;

  if (pointerAction === undefined) {
    return invalid(originalCommand, `Unsupported mouse event type ${type.value}`, "input.performActions");
  }

  return ok(
    originalCommand,
    "input.performActions",
    {
      context: targetId,
      actions: [
        {
          type: "pointer",
          id: "mouse",
          parameters: { pointerType: "mouse" },
          actions: [
            { type: "pointerMove", x: x.value, y: y.value, origin: "viewport" },
            ...(pointerAction ? [pointerAction] : []),
          ],
        },
      ],
    },
    "mapped-cdp",
  );
}

function mapKeyEvent(
  targetId: string,
  originalCommand: string,
  params: Record<string, unknown>,
): ResolvedRemoteDebugCommand {
  const type = readRequiredString(originalCommand, params, "type");
  if (!type.ok) {
    return type;
  }

  const keyValue = readKeyValue(params);
  if (!keyValue) {
    return invalid(originalCommand, "Input.dispatchKeyEvent requires text, key, or unmodifiedText.", "input.performActions");
  }

  const actions =
    type.value === "keyUp"
      ? [{ type: "keyUp", value: keyValue }]
      : type.value === "char"
        ? [
            { type: "keyDown", value: keyValue },
            { type: "keyUp", value: keyValue },
          ]
        : type.value === "keyDown" || type.value === "rawKeyDown"
          ? [{ type: "keyDown", value: keyValue }]
          : null;

  if (!actions) {
    return invalid(originalCommand, `Unsupported key event type ${type.value}`, "input.performActions");
  }

  return ok(
    originalCommand,
    "input.performActions",
    {
      context: targetId,
      actions: [{ type: "key", id: "keyboard", actions }],
    },
    "mapped-cdp",
  );
}

function subscribe(originalCommand: string, targetId: string, events: string[]): ResolvedRemoteDebugCommand {
  return ok(originalCommand, "session.subscribe", { events, contexts: [targetId] }, "mapped-cdp");
}

function ok(
  originalCommand: string,
  command: string,
  params: Record<string, unknown>,
  capabilityStatus: FirefoxDebuggerCapabilityStatus,
): ResolvedRemoteDebugCommand {
  return {
    ok: true,
    originalCommand,
    command,
    params,
    capabilityStatus,
  };
}

function unsupported(originalCommand: string): FailedRemoteDebugCommand {
  const isCdp = isChromeDebuggerCommand(originalCommand);
  return {
    ok: false,
    code: "unsupported",
    originalCommand,
    capabilityStatus: "unsupported",
    message: isCdp
      ? `Firefox Remote Agent has no safe BiDi substitute for Chrome CDP command ${originalCommand}`
      : `Firefox Remote Agent command ${originalCommand} is not in the supported BiDi allowlist`,
    hint: isCdp
      ? "Use a mapped command from the Firefox debugger capability map, or keep this CDP surface explicitly unsupported."
      : "Use explicit BiDi commands from the remote-debug allowlist.",
  };
}

function invalid(originalCommand: string, message: string, mappedCommand?: string): FailedRemoteDebugCommand {
  return {
    ok: false,
    code: "invalid_command",
    originalCommand,
    mappedCommand,
    capabilityStatus: mappedCommand ? "mapped-cdp" : "unsupported",
    message,
    hint: "Fix command parameters before dispatch; invalid commands are not sent to Firefox.",
  };
}

function readRequiredString(
  originalCommand: string,
  params: Record<string, unknown>,
  key: string,
): { ok: true; value: string } | FailedRemoteDebugCommand {
  const value = params[key];
  if (typeof value === "string" && value.length > 0) {
    return { ok: true, value };
  }

  return invalid(originalCommand, `${originalCommand} requires string parameter ${key}.`);
}

function readRequiredNumber(
  originalCommand: string,
  params: Record<string, unknown>,
  key: string,
): { ok: true; value: number } | FailedRemoteDebugCommand {
  const value = readNumber(params[key]);
  if (value !== undefined) {
    return { ok: true, value };
  }

  return invalid(originalCommand, `${originalCommand} requires numeric parameter ${key}.`);
}

function readNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function readWait(params: Record<string, unknown>): "none" | "interactive" | "complete" | undefined {
  return params.wait === "none" || params.wait === "interactive" || params.wait === "complete" ? params.wait : undefined;
}

function readOrigin(params: Record<string, unknown>): "viewport" | "document" | undefined {
  if (params.origin === "viewport" || params.origin === "document") {
    return params.origin;
  }

  return params.captureBeyondViewport === true ? "document" : undefined;
}

function readImageFormat(params: Record<string, unknown>): Record<string, unknown> | undefined {
  if (isRecord(params.format) && typeof params.format.type === "string") {
    return params.format;
  }

  if (typeof params.format !== "string") {
    return undefined;
  }

  const typeByCdpFormat: Record<string, string> = {
    jpeg: "image/jpeg",
    jpg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
  };
  const type = typeByCdpFormat[params.format.toLowerCase()];
  if (!type) {
    return undefined;
  }

  return omitUndefined({
    type,
    quality: readNumber(params.quality),
  });
}

function readClip(params: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!isRecord(params.clip)) {
    return undefined;
  }

  const x = readNumber(params.clip.x);
  const y = readNumber(params.clip.y);
  const width = readNumber(params.clip.width);
  const height = readNumber(params.clip.height);
  if (x === undefined || y === undefined || width === undefined || height === undefined) {
    return undefined;
  }

  return { type: "box", x, y, width, height };
}

function readMouseButton(value: unknown): number {
  switch (value) {
    case "middle":
      return 1;
    case "right":
      return 2;
    case "back":
      return 3;
    case "forward":
      return 4;
    case "left":
    default:
      return 0;
  }
}

function readKeyValue(params: Record<string, unknown>): string | null {
  for (const key of ["text", "key", "unmodifiedText"]) {
    const value = params[key];
    if (typeof value === "string" && value.length > 0) {
      return value;
    }
  }

  return null;
}

function omitUndefined(input: Record<string, unknown>): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined) {
      output[key] = value;
    }
  }
  return output;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
