import {
  BrowserActionCommandName,
  type BrowserActionActivePageSnapshotResult,
  type BrowserActionResult,
} from "../browser-actions/index.js";
import { redactPopupString, snapshotOrigin } from "../extension/popup-view.js";

export const BROWSER_ACTION_RESULT_METHOD = "browserAction/result";

export type SnapshotBridgeSource = "runtime" | "native";

export type ActivePageSnapshotBridgeResult = {
  source: SnapshotBridgeSource;
  command: typeof BrowserActionCommandName.getActivePageSnapshot;
  ok: boolean;
  urlPolicy: "origin-plus-redacted-url";
  tabId?: number;
  title?: string;
  origin?: string;
  url?: string;
  textSample?: string;
  formCount?: number;
  inputCount?: number;
  passwordInputCount?: number;
  code?: string;
  surface?: string;
  message?: string;
};

const TITLE_LIMIT = 200;
const TEXT_SAMPLE_LIMIT = 700;

export function createActivePageSnapshotBridgeResult(
  result: BrowserActionResult,
  source: SnapshotBridgeSource,
): ActivePageSnapshotBridgeResult | null {
  if (browserActionCommand(result) !== BrowserActionCommandName.getActivePageSnapshot) {
    return null;
  }

  if (isActivePageSnapshotSuccess(result)) {
    const snapshot = result.value;
    return {
      source,
      command: BrowserActionCommandName.getActivePageSnapshot,
      ok: true,
      urlPolicy: "origin-plus-redacted-url",
      tabId: result.tabId,
      title: redactPopupString(snapshot.title ?? "Untitled page").slice(0, TITLE_LIMIT),
      origin: snapshotOrigin(snapshot.url),
      url: redactPopupString(snapshot.url ?? "").slice(0, TEXT_SAMPLE_LIMIT),
      textSample: redactPopupString(snapshot.textSample ?? "").slice(0, TEXT_SAMPLE_LIMIT),
      formCount: safeCount(snapshot.formCount),
      inputCount: safeCount(snapshot.inputCount),
      passwordInputCount: safeCount(snapshot.passwordInputCount),
    };
  }

  const failure = result as Record<string, unknown>;
  return {
    source,
    command: BrowserActionCommandName.getActivePageSnapshot,
    ok: false,
    urlPolicy: "origin-plus-redacted-url",
    code: typeof failure.code === "string" ? failure.code : undefined,
    surface: typeof failure.surface === "string" ? failure.surface : undefined,
    message: redactPopupString(typeof failure.message === "string" ? failure.message : "Active tab read failed."),
  };
}

function browserActionCommand(result: BrowserActionResult): string | undefined {
  return result && typeof result === "object" && typeof (result as { command?: unknown }).command === "string"
    ? (result as { command: string }).command
    : undefined;
}

function isActivePageSnapshotSuccess(result: BrowserActionResult): result is BrowserActionActivePageSnapshotResult {
  const candidate = result as Partial<BrowserActionActivePageSnapshotResult>;
  return (
    candidate.ok === true &&
    candidate.command === BrowserActionCommandName.getActivePageSnapshot &&
    Number.isInteger(candidate.tabId) &&
    typeof candidate.value === "object" &&
    candidate.value !== null
  );
}

function safeCount(value: unknown): number {
  return Number.isInteger(value) && (value as number) > 0 ? (value as number) : 0;
}
