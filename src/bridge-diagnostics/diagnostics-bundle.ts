import { redact } from "./redact.js";
import type { BridgeDiagnostics } from "./diagnostics-log-store.js";

export type DiagnosticsBundleInput = {
  bridgeStatus?: unknown;
  authStatus?: unknown;
  permissionStatus?: unknown;
  features?: string[];
  env?: NodeJS.ProcessEnv;
  diagnostics?: BridgeDiagnostics;
};

export type DiagnosticsBundle = {
  generatedAt: string;
  bridgeStatus?: unknown;
  authStatus?: unknown;
  permissionStatus?: unknown;
  features: string[];
  platform: {
    os: NodeJS.Platform;
    arch: string;
    node: string;
  };
  envKeys: string[];
  diagnostics?: unknown;
  warnings: string[];
};

export async function createDiagnosticsBundle(input: DiagnosticsBundleInput = {}): Promise<DiagnosticsBundle> {
  const warnings: string[] = [];
  let diagnostics: unknown;

  if (input.diagnostics) {
    try {
      diagnostics = await input.diagnostics.describeLogFolder();
    } catch (error) {
      warnings.push(error instanceof Error ? error.message : String(error));
    }
  }

  return redact({
    generatedAt: new Date().toISOString(),
    bridgeStatus: input.bridgeStatus,
    authStatus: input.authStatus,
    permissionStatus: input.permissionStatus,
    features: input.features ?? [],
    platform: {
      os: process.platform,
      arch: process.arch,
      node: process.version,
    },
    envKeys: Object.keys(input.env ?? process.env).sort(),
    diagnostics,
    warnings,
  }) as DiagnosticsBundle;
}
