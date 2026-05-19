import { validationError, type SurfaceFailure } from "./unsupported-context.js";

export type PageSnapshot = {
  title?: string;
  url?: string;
  textSample?: string;
  formCount: number;
  passwordInputCount: number;
  inputCount: number;
};

export function collectVisiblePageSnapshot(documentRef: Document = document, locationRef: Location = location): PageSnapshot {
  const bodyText = normalizeText(documentRef.body?.innerText ?? documentRef.documentElement?.textContent ?? "");
  const inputs = Array.from(documentRef.querySelectorAll("input"));
  return {
    ...withText("title", documentRef.title),
    ...withText("url", locationRef.href),
    ...(bodyText ? { textSample: bodyText.slice(0, 1200) } : {}),
    formCount: documentRef.forms.length,
    inputCount: inputs.length,
    passwordInputCount: inputs.filter((input) => input.type === "password").length,
  };
}

export function normalizePageSnapshot(input: unknown): { ok: true; value: PageSnapshot } | SurfaceFailure {
  if (!input || typeof input !== "object") {
    return validationError("page", "page snapshot payload is invalid");
  }
  const record = input as Partial<PageSnapshot>;
  return {
    ok: true,
    value: {
      ...withText("title", record.title),
      ...withText("url", record.url),
      ...withText("textSample", record.textSample, 1200),
      formCount: safeCount(record.formCount),
      inputCount: safeCount(record.inputCount),
      passwordInputCount: safeCount(record.passwordInputCount),
    },
  };
}

function normalizeText(value: unknown, limit = 1200): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > 0 ? text.slice(0, limit) : undefined;
}

function withText(key: "title" | "url" | "textSample", value: unknown, limit?: number): Partial<PageSnapshot> {
  const text = normalizeText(value, limit);
  return text ? { [key]: text } : {};
}

function safeCount(value: unknown): number {
  return Number.isInteger(value) && (value as number) > 0 ? (value as number) : 0;
}
