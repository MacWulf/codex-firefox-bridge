export type BrowserUseRequest = {
  jsonrpc?: "2.0";
  id: number | string;
  method: string;
  params: Record<string, unknown>;
};

export type BrowserActionPlan = {
  command: Record<string, unknown>;
  requiresSession: boolean;
};

const METHOD_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  attach: "attachTab",
  detach: "detachTab",
  executeCdpWithCachedExpression: "executeCdp",
});

const SUPPORTED_METHODS = new Set([
  "ping",
  "getInfo",
  "attach",
  "detach",
  "getTabs",
  "getUserTabs",
  "getUserHistory",
  "claimUserTab",
  "createTab",
  "finalizeTabs",
  "nameSession",
  "moveMouse",
  "executeCdp",
  "executeCdpWithCachedExpression",
  "executeUnhandledCommand",
]);

const WATERFOX_API_SUPPORT_OVERRIDES = Object.freeze({
  "Tab.back": false,
  "Tab.clipboard": false,
  "Tab.close": false,
  "Tab.content": false,
  "Tab.cua": false,
  "Tab.dev": false,
  "Tab.dom_cua": false,
  "Tab.forward": false,
  "Tab.getJsDialog": false,
  "Tab.goto": false,
  "Tab.playwright": false,
  "Tab.reload": false,
  "Tab.screenshot": false,
  "Tabs.content": false,
});

export function parseBrowserUseRequest(input: unknown): BrowserUseRequest {
  if (!isRecord(input)) {
    throw new Error("Browser request must be an object.");
  }
  if (typeof input.id !== "number" && typeof input.id !== "string") {
    throw new Error("Browser request id must be a number or string.");
  }
  if (typeof input.method !== "string" || !input.method) {
    throw new Error("Browser request method is required.");
  }
  if (input.params !== undefined && !isRecord(input.params)) {
    throw new Error("Browser request params must be an object.");
  }
  return {
    jsonrpc: "2.0",
    id: input.id,
    method: input.method,
    params: input.params ?? {},
  };
}

export function planBrowserAction(request: BrowserUseRequest): BrowserActionPlan {
  if (!SUPPORTED_METHODS.has(request.method)) {
    throw new Error(`No handler registered for method: ${request.method}`);
  }
  const command = METHOD_ALIASES[request.method] ?? request.method;
  return {
    command: { ...request.params, command },
    requiresSession: command !== "ping" && command !== "getInfo",
  };
}

export function normalizeBrowserActionResult(method: string, input: unknown): unknown {
  if (!isRecord(input)) {
    throw new Error("Waterfox returned an invalid browser action result.");
  }
  if (input.ok !== true) {
    throw new Error(readFailureMessage(input));
  }

  if (method === "executeCdpWithCachedExpression") {
    return { kind: "executed", result: input.value };
  }
  if (method === "getInfo") {
    if (!isRecord(input.value)) {
      throw new Error("Waterfox returned invalid browser information.");
    }
    const advertisedOverrides = isRecord(input.value.apiSupportOverrides) ? input.value.apiSupportOverrides : {};
    return {
      ...input.value,
      apiSupportOverrides: { ...advertisedOverrides, ...WATERFOX_API_SUPPORT_OVERRIDES },
    };
  }
  if (["ping", "getTabs", "getUserTabs", "getUserHistory", "executeCdp"].includes(method)) {
    return input.value;
  }
  if (method === "claimUserTab" || method === "createTab") {
    return input.tab;
  }
  return {};
}

export function isJsonRpcNotification(input: unknown): input is { jsonrpc?: string; method: string; params?: unknown } {
  return isRecord(input) && typeof input.method === "string" && input.id === undefined;
}

function readFailureMessage(input: Record<string, unknown>): string {
  const message = typeof input.message === "string" ? input.message : "Waterfox browser action failed.";
  const hint = typeof input.hint === "string" ? input.hint : null;
  return hint ? `${message} ${hint}` : message;
}

function isRecord(input: unknown): input is Record<string, unknown> {
  return typeof input === "object" && input !== null && !Array.isArray(input);
}
