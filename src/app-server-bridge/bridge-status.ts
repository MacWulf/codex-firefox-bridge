import type { CodexCommandResolution } from "./codex-discovery.js";
import { redactStringValue } from "../bridge-diagnostics/index.js";

export type BridgeState = "missing" | "starting" | "connected" | "crashed" | "reconnecting";

export type BridgeStatus = {
  state: BridgeState;
  codexBinPath: string;
  resolvedCodexBinPath: string;
  codexBinSource: CodexCommandResolution["source"];
  configuredCodexBinPathInvalid: boolean;
  reason?: string;
};

export function createBridgeStatus(
  resolution: CodexCommandResolution,
  state: BridgeState,
  reason?: string,
): BridgeStatus {
  return {
    state,
    codexBinPath: resolution.configuredCommand,
    resolvedCodexBinPath: resolution.resolvedCommand,
    codexBinSource: resolution.source,
    configuredCodexBinPathInvalid: resolution.configuredCommandInvalid,
    ...(reason ? { reason: redactStringValue(reason) } : {}),
  };
}
