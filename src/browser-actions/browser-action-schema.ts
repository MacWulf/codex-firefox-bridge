import { invalidTarget, unsupportedSurface, validationError, type SurfaceFailure } from "../context-surfaces/unsupported-context.js";
import {
  BrowserActionCommandName,
  type BrowserActionCommand,
  type BrowserActionCommandName as BrowserActionCommandNameType,
  type BrowserActionFinalizeTabEntry,
  type PageInteractionField,
  type PageInteractionRisk,
  type PageInteractionTarget,
} from "./browser-action-types.js";
import { normalizeUpstreamSessionId, normalizeUpstreamTurnId } from "./browser-action-upstream-registry.js";

const KNOWN_COMMANDS = new Set<string>(Object.values(BrowserActionCommandName));

export type BrowserActionParseResult = BrowserActionCommand | SurfaceFailure;

export function parseBrowserActionCommand(input: unknown): BrowserActionParseResult {
  if (!input || typeof input !== "object") {
    return validationError("browser-action", "command payload is invalid");
  }

  const record = input as Record<string, unknown>;
  const command = record.command;
  if (typeof command !== "string") {
    return validationError("browser-action", "command name is required");
  }

  if (!KNOWN_COMMANDS.has(command)) {
    return unsupportedSurface("browser-action", `Unsupported browser-action command ${command}`, { command });
  }

  switch (command as BrowserActionCommandNameType) {
    case BrowserActionCommandName.ping:
      return { command: BrowserActionCommandName.ping };
    case BrowserActionCommandName.getInfo:
      return { command: BrowserActionCommandName.getInfo };
    case BrowserActionCommandName.startSession:
      return parseStartSession(record);
    case BrowserActionCommandName.finishSession:
      return parseFinishSession(record);
    case BrowserActionCommandName.heartbeat:
      return parseHeartbeat(record);
    case BrowserActionCommandName.attachTab:
      return parseAttachTab(record);
    case BrowserActionCommandName.detachTab:
      return parseDetachTab(record);
    case BrowserActionCommandName.trackTab:
      return parseTrackTab(record);
    case BrowserActionCommandName.untrackTab:
      return parseUntrackTab(record);
    case BrowserActionCommandName.getTabs:
      return parseGetTabs(record);
    case BrowserActionCommandName.getUserTabs:
      return parseGetUserTabs(record);
    case BrowserActionCommandName.getUserHistory:
      return parseGetUserHistory(record);
    case BrowserActionCommandName.claimUserTab:
      return parseClaimUserTab(record);
    case BrowserActionCommandName.createTab:
      return parseCreateTab(record);
    case BrowserActionCommandName.finalizeTabs:
      return parseFinalizeTabsCommand(record);
    case BrowserActionCommandName.nameSession:
      return parseNameSession(record);
    case BrowserActionCommandName.moveMouse:
      return parseMoveMouse(record);
    case BrowserActionCommandName.notifyCursorArrived:
      return parseNotifyCursorArrived(record);
    case BrowserActionCommandName.executeCdp:
      return parseExecuteCdp(record);
    case BrowserActionCommandName.executeUnhandledCommand:
      return { command: BrowserActionCommandName.executeUnhandledCommand, ...(typeof record.type === "string" ? { type: record.type } : {}) };
    case BrowserActionCommandName.getTabsContext:
      return parseGetTabsContext(record);
    case BrowserActionCommandName.getHistory:
      return parseGetHistory(record);
    case BrowserActionCommandName.getBookmarks:
      return { command: BrowserActionCommandName.getBookmarks };
    case BrowserActionCommandName.getTopSites:
      return { command: BrowserActionCommandName.getTopSites };
    case BrowserActionCommandName.getReadingList:
      return { command: BrowserActionCommandName.getReadingList };
    case BrowserActionCommandName.showDownload:
      return parseShowDownload(record);
    case BrowserActionCommandName.showDefaultDownloadsFolder:
      return { command: BrowserActionCommandName.showDefaultDownloadsFolder };
    case BrowserActionCommandName.getActivePageSnapshot:
      return parseGetActivePageSnapshot(record);
    case BrowserActionCommandName.click:
      return parseClickPage(record);
    case BrowserActionCommandName.typeText:
      return parseTypeTextPage(record);
    case BrowserActionCommandName.selectOption:
      return parseSelectOptionPage(record);
    case BrowserActionCommandName.scrollPage:
      return parseScrollPage(record);
    case BrowserActionCommandName.navigate:
      return parseNavigatePage(record);
    case BrowserActionCommandName.fillForm:
      return parseFillFormPage(record);
    case BrowserActionCommandName.submitPage:
      return parseSubmitPage(record);
    case BrowserActionCommandName.uploadFile:
      return parseUploadFilePage(record);
    case BrowserActionCommandName.setCursorState:
      return parseSetCursorState(record);
    case BrowserActionCommandName.cursorArrived:
      return parseCursorArrived(record);
    case BrowserActionCommandName.unsupported:
      return parseUnsupported(record);
  }

  return unsupportedSurface("browser-action", `Unsupported browser-action command ${command}`, { command });
}

function parseStartSession(record: Record<string, unknown>): BrowserActionParseResult {
  const sessionId = readSessionId(normalizeUpstreamSessionId(record));
  if (!sessionId.ok) {
    return sessionId;
  }
  const turnId = readNullableString(normalizeUpstreamTurnId(record), "turnId");
  if (!turnId.ok) {
    return turnId;
  }
  if ("publishTabs" in record && typeof record.publishTabs !== "boolean") {
    return validationError("browser-action", "publishTabs must be a boolean");
  }
  return {
    command: BrowserActionCommandName.startSession,
    sessionId: sessionId.value,
    ...(turnId.value !== undefined ? { turnId: turnId.value } : {}),
    ...(typeof record.publishTabs === "boolean" ? { publishTabs: record.publishTabs } : {}),
  };
}

function parseFinishSession(record: Record<string, unknown>): BrowserActionParseResult {
  const sessionId = readSessionId(normalizeUpstreamSessionId(record));
  return sessionId.ok ? { command: BrowserActionCommandName.finishSession, sessionId: sessionId.value } : sessionId;
}

function parseHeartbeat(record: Record<string, unknown>): BrowserActionParseResult {
  const sessionId = readSessionId(normalizeUpstreamSessionId(record));
  if (!sessionId.ok) {
    return sessionId;
  }
  if ("now" in record && typeof record.now !== "number") {
    return validationError("browser-action", "now must be a number");
  }
  return {
    command: BrowserActionCommandName.heartbeat,
    sessionId: sessionId.value,
    ...(typeof record.now === "number" ? { now: record.now } : {}),
  };
}

function parseAttachTab(record: Record<string, unknown>): BrowserActionParseResult {
  const sessionId = readSessionId(normalizeUpstreamSessionId(record));
  if (!sessionId.ok) {
    return sessionId;
  }
  const tabId = readTabId(record.tabId);
  if (!tabId.ok) {
    return tabId;
  }
  if ("now" in record && typeof record.now !== "number") {
    return validationError("browser-action", "now must be a number");
  }
  return {
    command: BrowserActionCommandName.attachTab,
    sessionId: sessionId.value,
    tabId: tabId.value,
    ...(typeof record.now === "number" ? { now: record.now } : {}),
  };
}

function parseDetachTab(record: Record<string, unknown>): BrowserActionParseResult {
  const tabId = readTabId(record.tabId);
  if (!tabId.ok) {
    return tabId;
  }
  const rawSessionId = normalizeUpstreamSessionId(record);
  const sessionId = rawSessionId === undefined ? undefined : readSessionId(rawSessionId);
  if (sessionId && !sessionId.ok) {
    return sessionId;
  }
  return {
    command: BrowserActionCommandName.detachTab,
    tabId: tabId.value,
    ...(sessionId?.ok && sessionId.value !== undefined ? { sessionId: sessionId.value } : {}),
  };
}

function parseTrackTab(record: Record<string, unknown>): BrowserActionParseResult {
  const parsed = parseAttachTab({ ...record, command: BrowserActionCommandName.attachTab });
  return "command" in parsed && parsed.command === BrowserActionCommandName.attachTab
    ? { ...parsed, command: BrowserActionCommandName.trackTab }
    : parsed;
}

function parseUntrackTab(record: Record<string, unknown>): BrowserActionParseResult {
  const parsed = parseDetachTab({ ...record, command: BrowserActionCommandName.detachTab });
  return "command" in parsed && parsed.command === BrowserActionCommandName.detachTab
    ? { ...parsed, command: BrowserActionCommandName.untrackTab }
    : parsed;
}

function parseGetTabs(record: Record<string, unknown>): BrowserActionParseResult {
  const sessionId = readSessionId(normalizeUpstreamSessionId(record));
  return sessionId.ok ? { command: BrowserActionCommandName.getTabs, sessionId: sessionId.value } : sessionId;
}

function parseGetUserTabs(record: Record<string, unknown>): BrowserActionParseResult {
  const sessionId = normalizeUpstreamSessionId(record);
  const parsedSessionId = sessionId === undefined ? undefined : readSessionId(sessionId);
  if (parsedSessionId && !parsedSessionId.ok) {
    return parsedSessionId;
  }
  const limit = readOptionalPositiveInteger(record.limit, "limit");
  if (!limit.ok) {
    return limit;
  }
  return {
    command: BrowserActionCommandName.getUserTabs,
    ...(parsedSessionId?.ok ? { sessionId: parsedSessionId.value } : {}),
    ...(limit.value !== undefined ? { limit: limit.value } : {}),
  };
}

function parseGetUserHistory(record: Record<string, unknown>): BrowserActionParseResult {
  const sessionId = normalizeUpstreamSessionId(record);
  const parsedSessionId = sessionId === undefined ? undefined : readSessionId(sessionId);
  if (parsedSessionId && !parsedSessionId.ok) {
    return parsedSessionId;
  }
  const query = readOptionalText(record.query, "query");
  if (!query.ok) {
    return query;
  }
  const from = readOptionalText(record.from, "from");
  if (!from.ok) {
    return from;
  }
  const to = readOptionalText(record.to, "to");
  if (!to.ok) {
    return to;
  }
  const limit = readOptionalPositiveInteger(record.limit, "limit");
  if (!limit.ok) {
    return limit;
  }
  return {
    command: BrowserActionCommandName.getUserHistory,
    ...(parsedSessionId?.ok ? { sessionId: parsedSessionId.value } : {}),
    ...(query.value !== undefined ? { query: query.value } : {}),
    ...(from.value !== undefined ? { from: from.value } : {}),
    ...(to.value !== undefined ? { to: to.value } : {}),
    ...(limit.value !== undefined ? { limit: limit.value } : {}),
  };
}

function parseClaimUserTab(record: Record<string, unknown>): BrowserActionParseResult {
  const sessionId = readSessionId(normalizeUpstreamSessionId(record));
  if (!sessionId.ok) {
    return sessionId;
  }
  const tabId = readTabId(record.tabId);
  if (!tabId.ok) {
    return tabId;
  }
  return {
    command: BrowserActionCommandName.claimUserTab,
    sessionId: sessionId.value,
    tabId: tabId.value,
    ...(typeof record.now === "number" ? { now: record.now } : {}),
  };
}

function parseCreateTab(record: Record<string, unknown>): BrowserActionParseResult {
  const sessionId = readSessionId(normalizeUpstreamSessionId(record));
  if (!sessionId.ok) {
    return sessionId;
  }
  const url = readOptionalText(record.url, "url");
  if (!url.ok) {
    return url;
  }
  return {
    command: BrowserActionCommandName.createTab,
    sessionId: sessionId.value,
    ...(url.value !== undefined ? { url: url.value } : {}),
    ...(typeof record.now === "number" ? { now: record.now } : {}),
  };
}

function parseFinalizeTabsCommand(record: Record<string, unknown>): BrowserActionParseResult {
  const sessionId = readSessionId(normalizeUpstreamSessionId(record));
  if (!sessionId.ok) {
    return sessionId;
  }
  const keep = record.keep ?? record.entries;
  if (!Array.isArray(keep)) {
    return validationError("browser-action", "finalizeTabs requires a keep array");
  }
  const entries: BrowserActionFinalizeTabEntry[] = [];
  for (const entry of keep) {
    if (!entry || typeof entry !== "object") {
      return validationError("browser-action", "finalizeTabs received invalid tab entry");
    }
    const item = entry as Record<string, unknown>;
    const tabId = readTabId(item.tabId);
    if (!tabId.ok) {
      return tabId;
    }
    if (item.status !== "handoff" && item.status !== "deliverable") {
      return validationError("browser-action", `finalizeTabs received invalid status ${String(item.status)}`);
    }
    entries.push({ tabId: tabId.value, status: item.status });
  }
  return {
    command: BrowserActionCommandName.finalizeTabs,
    sessionId: sessionId.value,
    keep: entries,
    ...(typeof record.now === "number" ? { now: record.now } : {}),
  };
}

function parseNameSession(record: Record<string, unknown>): BrowserActionParseResult {
  const sessionId = readSessionId(normalizeUpstreamSessionId(record));
  if (!sessionId.ok) {
    return sessionId;
  }
  const name = readText(record.name ?? record.title, "name");
  return name.ok
    ? {
        command: BrowserActionCommandName.nameSession,
        sessionId: sessionId.value,
        name: name.value,
        ...(typeof record.now === "number" ? { now: record.now } : {}),
      }
    : name;
}

function parseMoveMouse(record: Record<string, unknown>): BrowserActionParseResult {
  const sessionId = readSessionId(normalizeUpstreamSessionId(record));
  if (!sessionId.ok) {
    return sessionId;
  }
  const turnId = readText(normalizeUpstreamTurnId(record), "turnId");
  if (!turnId.ok) {
    return turnId;
  }
  const tabId = readTabId(record.tabId);
  if (!tabId.ok) {
    return tabId;
  }
  if (!Number.isFinite(record.x) || !Number.isFinite(record.y)) {
    return validationError("browser-action", "moveMouse requires finite x and y coordinates");
  }
  if (record.waitForArrival !== undefined && typeof record.waitForArrival !== "boolean") {
    return validationError("browser-action", "waitForArrival must be a boolean");
  }
  return {
    command: BrowserActionCommandName.moveMouse,
    sessionId: sessionId.value,
    turnId: turnId.value,
    tabId: tabId.value,
    x: record.x as number,
    y: record.y as number,
    ...(typeof record.waitForArrival === "boolean" ? { waitForArrival: record.waitForArrival } : {}),
  };
}

function parseNotifyCursorArrived(record: Record<string, unknown>): BrowserActionParseResult {
  const sessionId = readSessionId(normalizeUpstreamSessionId(record));
  if (!sessionId.ok) {
    return sessionId;
  }
  const turnId = readText(normalizeUpstreamTurnId(record), "turnId");
  if (!turnId.ok) {
    return turnId;
  }
  const moveSequence = record.moveSequence ?? record.moveSeq;
  if (!Number.isInteger(moveSequence)) {
    return validationError("browser-action", "moveSequence must be an integer");
  }
  const tabId = record.tabId === undefined ? undefined : readTabId(record.tabId);
  if (tabId && !tabId.ok) {
    return tabId;
  }
  return {
    command: BrowserActionCommandName.notifyCursorArrived,
    sessionId: sessionId.value,
    turnId: turnId.value,
    moveSequence: moveSequence as number,
    ...(tabId?.ok ? { tabId: tabId.value } : {}),
  };
}

function parseExecuteCdp(record: Record<string, unknown>): BrowserActionParseResult {
  const sessionId = readSessionId(normalizeUpstreamSessionId(record));
  if (!sessionId.ok) {
    return sessionId;
  }
  const method = readText(record.method, "method");
  if (!method.ok) {
    return method;
  }
  if (record.commandParams !== undefined && (!record.commandParams || typeof record.commandParams !== "object" || Array.isArray(record.commandParams))) {
    return validationError("browser-action", "commandParams must be an object");
  }
  return {
    command: BrowserActionCommandName.executeCdp,
    sessionId: sessionId.value,
    method: method.value,
    ...(record.commandParams ? { commandParams: record.commandParams as Record<string, unknown> } : {}),
    ...(typeof record.timeoutMs === "number" ? { timeoutMs: record.timeoutMs } : {}),
  };
}

function parseGetTabsContext(record: Record<string, unknown>): BrowserActionParseResult {
  if (record.tabIds === undefined) {
    return { command: BrowserActionCommandName.getTabsContext };
  }
  if (!Array.isArray(record.tabIds)) {
    return validationError("browser-action", "tabIds must be an array of integers");
  }
  const tabIds: number[] = [];
  for (const value of record.tabIds) {
    const tabId = readTabId(value);
    if (!tabId.ok) {
      return tabId;
    }
    tabIds.push(tabId.value);
  }
  return { command: BrowserActionCommandName.getTabsContext, tabIds };
}

function parseGetHistory(record: Record<string, unknown>): BrowserActionParseResult {
  if (record.query !== undefined && (record.query == null || typeof record.query !== "object" || Array.isArray(record.query))) {
    return validationError("browser-action", "query must be an object");
  }
  return {
    command: BrowserActionCommandName.getHistory,
    ...(record.query ? { query: record.query as Record<string, unknown> } : {}),
  };
}

function parseShowDownload(record: Record<string, unknown>): BrowserActionParseResult {
  const downloadId = readPositiveInteger(record.downloadId ?? record.id, "downloadId");
  return downloadId.ok ? { command: BrowserActionCommandName.showDownload, downloadId: downloadId.value } : downloadId;
}

function parseGetActivePageSnapshot(record: Record<string, unknown>): BrowserActionParseResult {
  const tabId = record.tabId === undefined ? undefined : readTabId(record.tabId);
  if (tabId && !tabId.ok) {
    return tabId;
  }
  return {
    command: BrowserActionCommandName.getActivePageSnapshot,
    ...(tabId?.ok ? { tabId: tabId.value } : {}),
  };
}

function parseClickPage(record: Record<string, unknown>): BrowserActionParseResult {
  const base = readPageInteractionBase(record);
  if (!base.ok) {
    return base;
  }
  const target = readPageTarget(record, true);
  if (!target.ok) {
    return target;
  }
  if (!target.value) {
    return validationError("browser-action", "page interaction target is required");
  }
  return { command: BrowserActionCommandName.click, ...base.value, target: target.value };
}

function parseTypeTextPage(record: Record<string, unknown>): BrowserActionParseResult {
  const base = readPageInteractionBase(record);
  if (!base.ok) {
    return base;
  }
  const target = readPageTarget(record, true);
  if (!target.ok) {
    return target;
  }
  if (!target.value) {
    return validationError("browser-action", "page interaction target is required");
  }
  const text = readText(record.text ?? record.value, "text");
  if (!text.ok) {
    return text;
  }
  const clear = readOptionalBoolean(record.clear, "clear");
  return clear.ok
    ? { command: BrowserActionCommandName.typeText, ...base.value, target: target.value, text: text.value, ...(clear.value !== undefined ? { clear: clear.value } : {}) }
    : clear;
}

function parseSelectOptionPage(record: Record<string, unknown>): BrowserActionParseResult {
  const base = readPageInteractionBase(record);
  if (!base.ok) {
    return base;
  }
  const target = readPageTarget(record, true);
  if (!target.ok) {
    return target;
  }
  if (!target.value) {
    return validationError("browser-action", "page interaction target is required");
  }
  const value = readOptionalText(record.value, "value");
  if (!value.ok) {
    return value;
  }
  const label = readOptionalText(record.optionLabel ?? record.option ?? record.valueLabel, "optionLabel");
  if (!label.ok) {
    return label;
  }
  if (value.value === undefined && label.value === undefined) {
    return validationError("browser-action", "selectOption requires value or optionLabel");
  }
  return {
    command: BrowserActionCommandName.selectOption,
    ...base.value,
    target: target.value,
    ...(value.value !== undefined ? { value: value.value } : {}),
    ...(label.value !== undefined ? { label: label.value } : {}),
  };
}

function parseScrollPage(record: Record<string, unknown>): BrowserActionParseResult {
  const base = readPageInteractionBase(record);
  if (!base.ok) {
    return base;
  }
  const x = readOptionalFiniteNumber(record.x ?? record.deltaX, "x");
  if (!x.ok) {
    return x;
  }
  const y = readOptionalFiniteNumber(record.y ?? record.deltaY, "y");
  if (!y.ok) {
    return y;
  }
  if (record.to !== undefined && record.to !== "top" && record.to !== "bottom") {
    return validationError("browser-action", "scrollPage to must be top or bottom");
  }
  return {
    command: BrowserActionCommandName.scrollPage,
    ...base.value,
    ...(x.value !== undefined ? { x: x.value } : {}),
    ...(y.value !== undefined ? { y: y.value } : {}),
    ...(record.to === "top" || record.to === "bottom" ? { to: record.to } : {}),
  };
}

function parseNavigatePage(record: Record<string, unknown>): BrowserActionParseResult {
  const base = readPageInteractionBase(record);
  if (!base.ok) {
    return base;
  }
  const url = readText(record.url, "url");
  return url.ok ? { command: BrowserActionCommandName.navigate, ...base.value, url: url.value } : url;
}

function parseFillFormPage(record: Record<string, unknown>): BrowserActionParseResult {
  const base = readPageInteractionBase(record);
  if (!base.ok) {
    return base;
  }
  const rawFields = record.fields;
  if (!Array.isArray(rawFields) || rawFields.length === 0) {
    return validationError("browser-action", "fillForm requires at least one field");
  }
  const fields: PageInteractionField[] = [];
  for (const rawField of rawFields) {
    if (!rawField || typeof rawField !== "object" || Array.isArray(rawField)) {
      return validationError("browser-action", "fillForm received invalid field");
    }
    const fieldRecord = rawField as Record<string, unknown>;
    const target = readPageTarget(fieldRecord, true);
    if (!target.ok) {
      return target;
    }
    const value = readFieldValue(fieldRecord.value);
    if (!value.ok) {
      return value;
    }
    const clear = readOptionalBoolean(fieldRecord.clear, "clear");
    if (!clear.ok) {
      return clear;
    }
    if (
      fieldRecord.kind !== undefined &&
      fieldRecord.kind !== "text" &&
      fieldRecord.kind !== "select" &&
      fieldRecord.kind !== "checkbox" &&
      fieldRecord.kind !== "radio"
    ) {
      return validationError("browser-action", "field kind must be text, select, checkbox, or radio");
    }
    fields.push({
      ...target.value,
      value: value.value,
      ...(fieldRecord.kind ? { kind: fieldRecord.kind } : {}),
      ...(clear.value !== undefined ? { clear: clear.value } : {}),
    });
  }
  return { command: BrowserActionCommandName.fillForm, ...base.value, fields };
}

function parseSubmitPage(record: Record<string, unknown>): BrowserActionParseResult {
  const base = readPageInteractionBase(record);
  if (!base.ok) {
    return base;
  }
  const target = readPageTarget(record, false);
  return target.ok
    ? { command: BrowserActionCommandName.submitPage, ...base.value, ...(target.value ? { target: target.value } : {}) }
    : target;
}

function parseUploadFilePage(record: Record<string, unknown>): BrowserActionParseResult {
  const base = readPageInteractionBase(record);
  if (!base.ok) {
    return base;
  }
  const target = readPageTarget(record, true);
  if (!target.ok) {
    return target;
  }
  if (!target.value) {
    return validationError("browser-action", "page interaction target is required");
  }
  const filePath = readOptionalText(record.filePath ?? record.path, "filePath");
  return filePath.ok
    ? { command: BrowserActionCommandName.uploadFile, ...base.value, target: target.value, ...(filePath.value ? { filePath: filePath.value } : {}) }
    : filePath;
}

function parseSetCursorState(record: Record<string, unknown>): BrowserActionParseResult {
  return {
    command: BrowserActionCommandName.setCursorState,
    state: record.state,
  };
}

function parseCursorArrived(record: Record<string, unknown>): BrowserActionParseResult {
  const sessionId = readSessionId(normalizeUpstreamSessionId(record));
  if (!sessionId.ok) {
    return sessionId;
  }
  const turnId = readText(normalizeUpstreamTurnId(record), "turnId");
  if (!turnId.ok) {
    return turnId;
  }
  const moveSequence = record.moveSequence;
  if (!Number.isInteger(moveSequence)) {
    return validationError("browser-action", "moveSequence must be an integer");
  }
  const tabId = record.tabId === undefined ? undefined : readTabId(record.tabId);
  if (tabId && !tabId.ok) {
    return tabId;
  }
  return {
    command: BrowserActionCommandName.cursorArrived,
    sessionId: sessionId.value,
    turnId: turnId.value,
    moveSequence: moveSequence as number,
    ...(tabId?.ok ? { tabId: tabId.value } : {}),
  };
}

function parseUnsupported(record: Record<string, unknown>): BrowserActionParseResult {
  const requestedCommand = readText(record.requestedCommand, "requestedCommand");
  if (!requestedCommand.ok) {
    return requestedCommand;
  }
  const rawSessionId = normalizeUpstreamSessionId(record);
  const sessionId = rawSessionId === undefined ? undefined : readSessionId(rawSessionId);
  if (sessionId && !sessionId.ok) {
    return sessionId;
  }
  const tabId = record.tabId === undefined ? undefined : readTabId(record.tabId);
  if (tabId && !tabId.ok) {
    return tabId;
  }
  if (record.hint !== undefined && typeof record.hint !== "string") {
    return validationError("browser-action", "hint must be a string");
  }
  return {
    command: BrowserActionCommandName.unsupported,
    requestedCommand: requestedCommand.value,
    ...(sessionId?.ok ? { sessionId: sessionId.value } : {}),
    ...(tabId?.ok ? { tabId: tabId.value } : {}),
    ...(typeof record.hint === "string" ? { hint: record.hint } : {}),
  };
}

function readSessionId(value: unknown): { ok: true; value: string } | SurfaceFailure {
  return readText(value, "sessionId");
}

function readPageInteractionBase(
  record: Record<string, unknown>,
): { ok: true; value: { sessionId: string; tabId: number; confirm?: boolean; risk?: PageInteractionRisk } } | SurfaceFailure {
  const sessionId = readSessionId(normalizeUpstreamSessionId(record));
  if (!sessionId.ok) {
    return sessionId;
  }
  const tabId = readTabId(record.tabId);
  if (!tabId.ok) {
    return tabId;
  }
  const confirm = readOptionalBoolean(record.confirm ?? record.confirmed, "confirm");
  if (!confirm.ok) {
    return confirm;
  }
  const risk = readPageInteractionRisk(record.risk);
  if (!risk.ok) {
    return risk;
  }
  return {
    ok: true,
    value: {
      sessionId: sessionId.value,
      tabId: tabId.value,
      ...(confirm.value !== undefined ? { confirm: confirm.value } : {}),
      ...(risk.value !== undefined ? { risk: risk.value } : {}),
    },
  };
}

function readPageTarget(
  record: Record<string, unknown>,
  required: boolean,
): { ok: true; value?: PageInteractionTarget } | SurfaceFailure {
  const source = record.target && typeof record.target === "object" && !Array.isArray(record.target)
    ? (record.target as Record<string, unknown>)
    : record;
  const target: PageInteractionTarget = {};
  for (const key of ["selector", "label", "text", "name", "placeholder", "role", "testId"] as const) {
    if (source[key] !== undefined) {
      const parsed = readText(source[key], key);
      if (!parsed.ok) {
        return parsed;
      }
      target[key] = parsed.value;
    }
  }
  if (Object.keys(target).length === 0) {
    return required ? validationError("browser-action", "page interaction target is required") : { ok: true };
  }
  return { ok: true, value: target };
}

function readText(value: unknown, label: string): { ok: true; value: string } | SurfaceFailure {
  if (typeof value !== "string") {
    return invalidTarget("browser-action", value, { label });
  }
  const text = value.trim();
  if (!text) {
    return invalidTarget("browser-action", value, { label });
  }
  return { ok: true, value: text };
}

function readOptionalText(value: unknown, label: string): { ok: true; value: string | undefined } | SurfaceFailure {
  if (value === undefined || value === null) {
    return { ok: true, value: undefined };
  }
  return readText(value, label);
}

function readOptionalBoolean(value: unknown, label: string): { ok: true; value: boolean | undefined } | SurfaceFailure {
  if (value === undefined || value === null) {
    return { ok: true, value: undefined };
  }
  if (typeof value !== "boolean") {
    return validationError("browser-action", `${label} must be a boolean`);
  }
  return { ok: true, value };
}

function readOptionalFiniteNumber(value: unknown, label: string): { ok: true; value: number | undefined } | SurfaceFailure {
  if (value === undefined || value === null) {
    return { ok: true, value: undefined };
  }
  if (!Number.isFinite(value)) {
    return validationError("browser-action", `${label} must be a finite number`);
  }
  return { ok: true, value: value as number };
}

function readOptionalPositiveInteger(value: unknown, label: string): { ok: true; value: number | undefined } | SurfaceFailure {
  if (value === undefined || value === null) {
    return { ok: true, value: undefined };
  }
  const parsed = readPositiveInteger(value, label);
  return parsed.ok ? { ok: true, value: parsed.value } : parsed;
}

function readPageInteractionRisk(value: unknown): { ok: true; value: PageInteractionRisk | undefined } | SurfaceFailure {
  if (value === undefined || value === null) {
    return { ok: true, value: undefined };
  }
  const allowed = new Set<PageInteractionRisk>([
    "normal",
    "legal",
    "government",
    "financial",
    "destructive",
    "payment",
    "high_consequence",
    "sensitive",
  ]);
  if (typeof value !== "string" || !allowed.has(value as PageInteractionRisk)) {
    return validationError("browser-action", "risk must be a known page interaction risk");
  }
  return { ok: true, value: value as PageInteractionRisk };
}

function readFieldValue(value: unknown): { ok: true; value: string | boolean } | SurfaceFailure {
  if (typeof value === "string" || typeof value === "boolean") {
    return { ok: true, value };
  }
  return validationError("browser-action", "field value must be a string or boolean");
}

function readPositiveInteger(value: unknown, label: string): { ok: true; value: number } | SurfaceFailure {
  if (!Number.isInteger(value) || (value as number) <= 0) {
    return validationError("browser-action", `${label} must be a positive integer`);
  }
  return { ok: true, value: value as number };
}

function readNullableString(value: unknown, label: string): { ok: true; value: string | null | undefined } | SurfaceFailure {
  if (value === undefined) {
    return { ok: true, value: undefined };
  }
  if (value === null) {
    return { ok: true, value: null };
  }
  return readText(value, label);
}

function readTabId(value: unknown): { ok: true; value: number } | SurfaceFailure {
  if (!Number.isInteger(value) || (value as number) <= 0) {
    return invalidTarget("browser-action", value, { label: "tabId" });
  }
  return { ok: true, value: value as number };
}
