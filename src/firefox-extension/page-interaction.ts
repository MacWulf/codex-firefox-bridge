import { browserError, invalidTarget, unsupportedSurface, type SurfaceFailure } from "../context-surfaces/unsupported-context.js";
import {
  BrowserActionCommandName,
  type BrowserActionResult,
  type PageInteractionCommand,
} from "../browser-actions/index.js";

export type PageInteractionInjectionResult = {
  ok: true;
} | SurfaceFailure;

export type PageInteractionScriptingApi = {
  executeScript?: (options: unknown) => Promise<Array<{ result?: unknown }>>;
};

export type PageInteractionTabsApi = {
  update?: (tabId: number, options?: unknown) => Promise<unknown>;
};

export type PageInteractionFilePayload = {
  name: string;
  type?: string;
  size: number;
  lastModified?: number;
  bytesBase64: string;
};

export type PageInteractionFileReadResult = { ok: true; value: PageInteractionFilePayload } | SurfaceFailure;

export type PageInteractionAdapterDependencies = {
  scriptingApi?: PageInteractionScriptingApi;
  tabsApi?: PageInteractionTabsApi;
  prepareContentScript?: (tabId: number) => Promise<PageInteractionInjectionResult>;
  fileReader?: (filePath: string) => Promise<PageInteractionFileReadResult>;
};

type PageInteractionScriptResult =
  | {
      ok: true;
      status: "clicked" | "typed" | "selected" | "scrolled" | "filled" | "submitted" | "uploaded";
      summary?: Record<string, unknown>;
    }
  | {
      ok: false;
      code: "invalid_target" | "browser_error" | "user_presence_required";
      message: string;
      reason?: string;
      details?: Record<string, unknown>;
    };

export async function executePageInteractionCommand(
  command: PageInteractionCommand,
  deps: PageInteractionAdapterDependencies,
): Promise<BrowserActionResult> {
  if (command.command === BrowserActionCommandName.navigate) {
    if (!deps.tabsApi?.update) {
      return { ...unsupportedSurface("page-interaction", "tabs.update API unavailable for navigate"), command: command.command };
    }
    try {
      await deps.tabsApi.update(command.tabId, { url: command.url });
      return {
        ok: true,
        command: command.command,
        status: "navigated",
        tabId: command.tabId,
        summary: { navigated: true },
      };
    } catch (error) {
      return { ...browserError("page-interaction", error), command: command.command };
    }
  }

  if (!deps.scriptingApi?.executeScript) {
    return { ...unsupportedSurface("page-interaction", "scripting.executeScript API unavailable for page interaction"), command: command.command };
  }
  if (deps.prepareContentScript) {
    const prepared = await deps.prepareContentScript(command.tabId);
    if (!prepared.ok) {
      return { ...prepared, command: command.command };
    }
  }

  try {
    const filePayload = await readUploadPayload(command, deps);
    if (filePayload && !filePayload.ok) {
      return { ...filePayload, command: command.command };
    }
    const injected = await deps.scriptingApi.executeScript({
      target: { tabId: command.tabId, allFrames: false },
      func: runPageInteractionInPage,
      args: [command, filePayload?.value],
    });
    const result = normalizeScriptResult(injected?.[0]?.result);
    if (result.ok) {
      return {
        ok: true,
        command: command.command,
        status: result.status,
        tabId: command.tabId,
        ...(result.summary ? { summary: result.summary } : {}),
      };
    }
    if (result.code === "user_presence_required") {
      return {
        ok: false,
        command: command.command,
        code: "user_presence_required",
        surface: "page-interaction",
        reason: result.reason ?? "user_presence_required",
        message: result.message,
        ...(result.details ? { details: result.details } : {}),
      };
    }
    if (result.code === "invalid_target") {
      return { ...invalidTarget("page-interaction", result.details?.target ?? command.command, result.details), command: command.command };
    }
    return { ...browserError("page-interaction", result.message, undefined, result.details), command: command.command };
  } catch (error) {
    return { ...browserError("page-interaction", error), command: command.command };
  }
}

async function readUploadPayload(
  command: PageInteractionCommand,
  deps: PageInteractionAdapterDependencies,
): Promise<PageInteractionFileReadResult | undefined> {
  if (command.command !== BrowserActionCommandName.uploadFile || !command.filePath) {
    return undefined;
  }
  if (!deps.fileReader) {
    return unsupportedSurface("page-interaction", "native file handoff unavailable for uploadFile");
  }
  return await deps.fileReader(command.filePath);
}

function normalizeScriptResult(value: unknown): PageInteractionScriptResult {
  if (!value || typeof value !== "object") {
    return { ok: false, code: "browser_error", message: "Page interaction script returned no result" };
  }
  const record = value as PageInteractionScriptResult;
  return record;
}

function runPageInteractionInPage(command: PageInteractionCommand, filePayload?: PageInteractionFilePayload): PageInteractionScriptResult {
  function visible(element: Element): boolean {
    const style = window.getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0" && element.getClientRects().length > 0;
  }

  function cleanText(value: unknown): string {
    return typeof value === "string" ? value.trim().replace(/\s+/gu, " ") : "";
  }

  function normalized(value: unknown): string {
    return cleanText(value).toLowerCase();
  }

  function includesNeedle(haystack: unknown, needle: unknown): boolean {
    const source = normalized(haystack);
    const target = normalized(needle);
    return Boolean(source && target && source.includes(target));
  }

  function userPresenceMarker(): PageInteractionScriptResult | null {
    const marker = document.querySelector("[data-codex-user-presence]");
    if (marker) {
      const reason = marker.getAttribute("data-codex-user-presence") || "user_presence_required";
      return {
        ok: false,
        code: "user_presence_required",
        reason,
        message: "User presence is required before page interaction can continue.",
        details: { reason },
      };
    }
    const bodyText = normalized(document.body?.innerText ?? "");
    if (/\b(captcha|two[-\s]?factor|2fa|verification code|one[-\s]?time code|otp)\b/u.test(bodyText)) {
      return {
        ok: false,
        code: "user_presence_required",
        reason: "captcha_or_2fa",
        message: "CAPTCHA or two-factor verification requires user presence.",
        details: { reason: "captcha_or_2fa" },
      };
    }
    return null;
  }

  function labelText(element: Element): string {
    const parts: string[] = [];
    const id = element.getAttribute("id");
    if (id) {
      const label = document.querySelector(`label[for="${CSS.escape(id)}"]`);
      if (label) {
        parts.push(cleanText(label.textContent));
      }
    }
    if ("labels" in element && element.labels) {
      for (const label of Array.from(element.labels as NodeListOf<HTMLLabelElement>)) {
        parts.push(cleanText(label.textContent));
      }
    }
    const parentLabel = element.closest("label");
    if (parentLabel) {
      parts.push(cleanText(parentLabel.textContent));
    }
    const labelledBy = element.getAttribute("aria-labelledby");
    if (labelledBy) {
      for (const labelId of labelledBy.split(/\s+/u)) {
        const node = document.getElementById(labelId);
        if (node) {
          parts.push(cleanText(node.textContent));
        }
      }
    }
    return parts.filter(Boolean).join(" ");
  }

  function elementDescriptor(element: Element): Record<string, unknown> {
    const tag = element.tagName.toLowerCase();
    const input = element instanceof HTMLInputElement ? { type: element.type } : {};
    return {
      tag,
      ...input,
      matchedTextLength: cleanText(element.textContent).length,
    };
  }

  function scoreElement(element: Element, target: Record<string, unknown>): number {
    let score = 0;
    if (target.testId) {
      const testId = element.getAttribute("data-testid") ?? element.getAttribute("data-test") ?? element.getAttribute("data-codex-id");
      if (testId === target.testId) {
        score += 100;
      }
    }
    if (target.role && element.getAttribute("role") === target.role) {
      score += 40;
    }
    if (target.name && (element.getAttribute("name") === target.name || element.getAttribute("id") === target.name)) {
      score += 45;
    }
    if (target.placeholder && includesNeedle(element.getAttribute("placeholder"), target.placeholder)) {
      score += 45;
    }
    if (target.label && includesNeedle(`${labelText(element)} ${element.getAttribute("aria-label") ?? ""}`, target.label)) {
      score += 60;
    }
    if (target.text) {
      const textBag = [
        element.textContent,
        element.getAttribute("aria-label"),
        element.getAttribute("title"),
        element.getAttribute("value"),
        element.closest("button,a,label")?.textContent,
      ].join(" ");
      if (includesNeedle(textBag, target.text)) {
        score += 50;
      }
    }
    return score;
  }

  function candidateSelector(kind: string): string {
    if (kind === "type") {
      return 'input:not([type="hidden"]),textarea,[contenteditable="true"],[contenteditable=""]';
    }
    if (kind === "select") {
      return "select";
    }
    if (kind === "submit") {
      return 'form,button,input[type="submit"],input[type="button"],input[type="image"]';
    }
    return 'button,a,input,textarea,select,label,[role],[tabindex],[contenteditable="true"],[contenteditable=""]';
  }

  function findElement(target: Record<string, unknown> | undefined, kind: string): Element | null {
    if (!target) {
      return null;
    }
    if (typeof target.selector === "string") {
      return document.querySelector(target.selector);
    }
    const candidates = Array.from(document.querySelectorAll(candidateSelector(kind))).filter(visible);
    let best: { element: Element; score: number } | null = null;
    for (const element of candidates) {
      const score = scoreElement(element, target);
      if (score > 0 && (!best || score > best.score)) {
        best = { element, score };
      }
    }
    return best?.element ?? null;
  }

  function dispatchInputEvents(element: Element): void {
    const inputEvent = typeof InputEvent === "function"
      ? new InputEvent("input", { bubbles: true, inputType: "insertText" })
      : new Event("input", { bubbles: true });
    element.dispatchEvent(inputEvent);
    element.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function bytesFromBase64(base64: string): Uint8Array {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  }

  function setTextValue(element: Element, text: string, clear = true): PageInteractionScriptResult {
    if (element instanceof HTMLInputElement && element.type === "file") {
      return {
        ok: false,
        code: "user_presence_required",
        reason: "file_picker",
        message: "Firefox requires user presence for native file picker selection.",
        details: { inputFound: true },
      };
    }
    if (element instanceof HTMLInputElement && (element.type === "checkbox" || element.type === "radio")) {
      element.checked = /^(true|1|yes|on)$/iu.test(text);
      dispatchInputEvents(element);
      return { ok: true, status: "typed", summary: { changed: true, element: elementDescriptor(element) } };
    }
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      element.focus();
      element.value = clear ? text : `${element.value}${text}`;
      dispatchInputEvents(element);
      return { ok: true, status: "typed", summary: { changed: true, element: elementDescriptor(element) } };
    }
    if ((element as HTMLElement).isContentEditable) {
      (element as HTMLElement).focus();
      element.textContent = clear ? text : `${element.textContent ?? ""}${text}`;
      dispatchInputEvents(element);
      return { ok: true, status: "typed", summary: { changed: true, element: elementDescriptor(element) } };
    }
    return { ok: false, code: "invalid_target", message: "Target is not text editable", details: { target: elementDescriptor(element) } };
  }

  function selectOption(element: Element, value?: string, label?: string): PageInteractionScriptResult {
    if (!(element instanceof HTMLSelectElement)) {
      return { ok: false, code: "invalid_target", message: "Target is not a select element", details: { target: elementDescriptor(element) } };
    }
    const options = Array.from(element.options);
    const option = options.find((item) => value !== undefined && item.value === value)
      ?? options.find((item) => label !== undefined && includesNeedle(item.textContent, label));
    if (!option) {
      return { ok: false, code: "invalid_target", message: "Select option was not found", details: { optionCount: options.length } };
    }
    element.value = option.value;
    dispatchInputEvents(element);
    return { ok: true, status: "selected", summary: { selected: true, optionCount: options.length } };
  }

  function fillField(field: Record<string, unknown>): PageInteractionScriptResult {
    const target = findElement(field, field.kind === "select" ? "select" : "type");
    if (!target) {
      return { ok: false, code: "invalid_target", message: "Form field target was not found", details: { target: "field" } };
    }
    if (target instanceof HTMLSelectElement || field.kind === "select") {
      return selectOption(target, typeof field.value === "string" ? field.value : undefined, typeof field.value === "string" ? field.value : undefined);
    }
    if ((target instanceof HTMLInputElement) && (target.type === "checkbox" || target.type === "radio" || field.kind === "checkbox" || field.kind === "radio")) {
      target.checked = field.value === true || /^(true|1|yes|on)$/iu.test(String(field.value));
      dispatchInputEvents(target);
      return { ok: true, status: "typed", summary: { changed: true, element: elementDescriptor(target) } };
    }
    return setTextValue(target, String(field.value), field.clear !== false);
  }

  const presence = userPresenceMarker();
  if (presence && command.command !== "scrollPage") {
    return presence;
  }

  if (command.command === "click") {
    const element = findElement(command.target, "click");
    if (!element) {
      return { ok: false, code: "invalid_target", message: "Clickable target was not found", details: { target: "click" } };
    }
    (element as HTMLElement).scrollIntoView({ block: "center", inline: "center" });
    (element as HTMLElement).focus?.();
    (element as HTMLElement).click();
    return { ok: true, status: "clicked", summary: { clicked: true, element: elementDescriptor(element) } };
  }

  if (command.command === "typeText") {
    const element = findElement(command.target, "type");
    return element
      ? setTextValue(element, command.text, command.clear !== false)
      : { ok: false, code: "invalid_target", message: "Text target was not found", details: { target: "typeText" } };
  }

  if (command.command === "selectOption") {
    const element = findElement(command.target, "select");
    return element
      ? selectOption(element, command.value, command.label)
      : { ok: false, code: "invalid_target", message: "Select target was not found", details: { target: "selectOption" } };
  }

  if (command.command === "scrollPage") {
    if (command.to === "top") {
      window.scrollTo(0, 0);
    } else if (command.to === "bottom") {
      window.scrollTo(0, document.documentElement.scrollHeight);
    } else {
      window.scrollBy(command.x ?? 0, command.y ?? 0);
    }
    return { ok: true, status: "scrolled", summary: { scrollX: window.scrollX, scrollY: window.scrollY } };
  }

  if (command.command === "fillForm") {
    let filled = 0;
    for (const field of command.fields) {
      const result = fillField(field);
      if (!result.ok) {
        return result;
      }
      filled += 1;
    }
    return { ok: true, status: "filled", summary: { fieldsFilled: filled } };
  }

  if (command.command === "submitPage") {
    const target = command.target ? findElement(command.target, "submit") : document.querySelector("form");
    const form = target instanceof HTMLFormElement ? target : target?.closest("form") ?? document.querySelector("form");
    if (!form) {
      return { ok: false, code: "invalid_target", message: "Submit form was not found", details: { target: "submitPage" } };
    }
    if (typeof form.requestSubmit === "function") {
      const submitter = target instanceof HTMLButtonElement || target instanceof HTMLInputElement ? target : undefined;
      form.requestSubmit(submitter);
    } else {
      const event = new Event("submit", { bubbles: true, cancelable: true });
      const allowed = form.dispatchEvent(event);
      if (allowed) {
        form.submit();
      }
    }
    return { ok: true, status: "submitted", summary: { submitted: true } };
  }

  if (command.command === "uploadFile") {
    const element = findElement(command.target, "type");
    if (!(element instanceof HTMLInputElement) || element.type !== "file") {
      return { ok: false, code: "invalid_target", message: "File input target was not found", details: { target: "uploadFile" } };
    }
    element.focus();
    if (filePayload?.bytesBase64 && typeof filePayload.name === "string") {
      try {
        const bytes = bytesFromBase64(filePayload.bytesBase64);
        if (Number.isFinite(filePayload.size) && bytes.byteLength !== filePayload.size) {
          return {
            ok: false,
            code: "browser_error",
            message: "Native file handoff returned inconsistent file bytes.",
            details: { expectedSize: filePayload.size, actualSize: bytes.byteLength },
          };
        }
        const data = new ArrayBuffer(bytes.byteLength);
        new Uint8Array(data).set(bytes);
        const file = new File([data], filePayload.name, {
          type: filePayload.type ?? "application/octet-stream",
          ...(Number.isFinite(filePayload.lastModified) ? { lastModified: filePayload.lastModified } : {}),
        });
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(file);
        element.files = dataTransfer.files;
        dispatchInputEvents(element);
        return {
          ok: true,
          status: "uploaded",
          summary: {
            files: element.files?.length ?? 0,
            fileName: file.name,
            size: file.size,
            type: file.type,
          },
        };
      } catch (error) {
        return {
          ok: false,
          code: "user_presence_required",
          reason: "file_assignment_blocked",
          message: "Firefox blocked synthetic file assignment; user presence is required.",
          details: { inputFound: true },
        };
      }
    }
    return {
      ok: false,
      code: "user_presence_required",
      reason: "file_picker",
      message: "Firefox requires user presence for native file picker selection.",
      details: { inputFound: true, fileSupplied: Boolean(command.filePath) },
    };
  }

  return { ok: false, code: "browser_error", message: "Unknown page interaction command" };
}
