import { createRequire } from "node:module";

const PROVIDER_API_KEY_ENV_KEYS = [
  "OPENAI_API_KEY",
  "OPENAI_API_KEY_FILE",
  "CODEX_API_KEY",
  "CODEX_API_KEY_FILE",
] as const;

export function createAppServerProcessEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = { ...baseEnv };
  for (const key of PROVIDER_API_KEY_ENV_KEYS) {
    deleteEnvKeyCaseInsensitive(env, key);
  }
  return env;
}

export function createAppServerSpawnArgs(command: string, enabledFeatures: string[] = []): string[] {
  const featureArgs = Array.from(new Set(enabledFeatures)).filter(Boolean).flatMap((feature) => ["--enable", feature]);
  const transportArgs = [...featureArgs, "--listen", "stdio://"];
  if (isStandaloneAppServerCommand(command)) {
    return transportArgs;
  }
  return ["app-server", ...transportArgs];
}

export function createAppServerSpawnOptions(
  command: string,
  platformName: NodeJS.Platform = process.platform,
): { shell?: boolean } {
  return platformName === "win32" && /\.(?:cmd|bat)$/iu.test(command) ? { shell: true } : {};
}

export function readBridgePackageVersion(): string {
  try {
    const require = createRequire(import.meta.url);
    const packageJson = require("../../package.json") as { version?: unknown };
    return typeof packageJson.version === "string" && packageJson.version.trim() ? packageJson.version : "0.0.0";
  } catch {
    return "0.0.0";
  }
}

function deleteEnvKeyCaseInsensitive(env: NodeJS.ProcessEnv, key: string): void {
  delete env[key];
  const normalized = key.toLowerCase();
  for (const actualKey of Object.keys(env)) {
    if (actualKey.toLowerCase() === normalized) {
      delete env[actualKey];
    }
  }
}

function isStandaloneAppServerCommand(command: string): boolean {
  const basename = command.replace(/\\/gu, "/").split("/").pop()?.toLowerCase() ?? "";
  const stem = basename.replace(/\.(?:exe|cmd|bat|com)$/iu, "");
  return stem === "codex-app-server" || /^codex-app-server-(?:aarch64|x86_64)-/u.test(stem);
}

