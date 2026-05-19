import { browserError, invalidTarget, type SurfaceFailure } from "../context-surfaces/unsupported-context.js";
import { RuntimeMessageType } from "../extension/contracts.js";
import type { PermissionGate } from "../permission-gate/index.js";

export type ContentScriptInjectionSuccess = {
  ok: true;
  tabId: number;
  status: "already-present" | "injected";
};

export type ContentScriptInjectionResult = ContentScriptInjectionSuccess | SurfaceFailure;

export type ContentScriptInjectorOptions = {
  tabsApi?: any;
  scriptingApi?: any;
  permissionGate: Pick<PermissionGate, "ensureAllowed">;
  scriptFile?: string;
  timeoutMs?: number;
};

const DEFAULT_SCRIPT_FILE = "firefox-extension/content.js";
const DEFAULT_TIMEOUT_MS = 1000;

export class ContentScriptInjector {
  readonly #tabsApi: any;
  readonly #scriptingApi: any;
  readonly #permissionGate: Pick<PermissionGate, "ensureAllowed">;
  readonly #scriptFile: string;
  readonly #timeoutMs: number;
  readonly #inFlight = new Map<number, Promise<ContentScriptInjectionResult>>();

  constructor(options: ContentScriptInjectorOptions) {
    this.#tabsApi = options.tabsApi;
    this.#scriptingApi = options.scriptingApi;
    this.#permissionGate = options.permissionGate;
    this.#scriptFile = options.scriptFile ?? DEFAULT_SCRIPT_FILE;
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async ensureInjected(tabId: number): Promise<ContentScriptInjectionResult> {
    if (!Number.isInteger(tabId) || tabId < 0) {
      return invalidTarget("scripting", tabId);
    }

    const tab = await this.#getTab(tabId);
    if (!tab.ok) {
      return tab;
    }

    const allowed = await this.#permissionGate.ensureAllowed({
      surface: "scripting",
      url: tab.value?.url,
      incognito: tab.value?.incognito === true,
    });
    if (!allowed.ok) {
      return allowed;
    }

    if (await this.ping(tabId)) {
      return { ok: true, tabId, status: "already-present" };
    }

    const existing = this.#inFlight.get(tabId);
    if (existing) {
      return existing;
    }

    const pending = this.#injectAndVerify(tabId);
    this.#inFlight.set(tabId, pending);
    try {
      return await pending;
    } finally {
      if (this.#inFlight.get(tabId) === pending) {
        this.#inFlight.delete(tabId);
      }
    }
  }

  async ping(tabId: number): Promise<boolean> {
    if (!this.#tabsApi?.sendMessage) {
      return false;
    }
    try {
      const response = await withTimeout(
        Promise.resolve(this.#tabsApi.sendMessage(tabId, { type: RuntimeMessageType.contentPing })),
        this.#timeoutMs,
      );
      return (response as { ok?: unknown } | null)?.ok === true;
    } catch {
      return false;
    }
  }

  async #getTab(tabId: number): Promise<{ ok: true; value: any } | SurfaceFailure> {
    if (!this.#tabsApi?.get) {
      return browserError("scripting", "tabs.get unavailable", "Firefox tabs API is unavailable.", { tabId });
    }
    try {
      return { ok: true, value: await this.#tabsApi.get(tabId) };
    } catch (error) {
      return browserError("scripting", error, "Firefox tab lookup failed.", { tabId });
    }
  }

  async #injectAndVerify(tabId: number): Promise<ContentScriptInjectionResult> {
    if (!this.#scriptingApi?.executeScript) {
      return browserError("scripting", "scripting.executeScript unavailable", "Firefox scripting API is unavailable.", {
        tabId,
      });
    }

    try {
      await this.#scriptingApi.executeScript({
        target: { tabId, allFrames: false },
        files: [this.#scriptFile],
        injectImmediately: true,
      });
    } catch (error) {
      return browserError("scripting", error, "Content script injection failed.", { tabId });
    }

    if (!(await this.ping(tabId))) {
      return browserError(
        "scripting",
        "CONTENT_PING did not respond after injection",
        "Injected content script did not become reachable.",
        { tabId, timeoutMs: this.#timeoutMs },
      );
    }

    return { ok: true, tabId, status: "injected" };
  }
}

function withTimeout<T>(operation: Promise<T>, timeoutMs: number): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(null), timeoutMs);
    operation.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
