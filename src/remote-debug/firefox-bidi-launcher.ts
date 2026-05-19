import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export type FirefoxBidiLaunchOptions = {
  firefoxBinary: string;
  port?: number;
  profileDir?: string;
  extraArgs?: string[];
};

export type FirefoxBidiLaunchResult = {
  process: ChildProcess;
  endpoint: string;
  profileDir: string;
  cleanup(): Promise<void>;
};

const LISTENING_PATTERN = /WebDriver BiDi listening on (ws:\/\/[^\s]+)/i;

export async function launchControlledFirefoxBidi(options: FirefoxBidiLaunchOptions): Promise<FirefoxBidiLaunchResult> {
  const port = options.port ?? 0;
  const profileDir = options.profileDir ?? (await mkdtemp(join(tmpdir(), "codex-firefox-bidi-")));
  const ownsProfileDir = !options.profileDir;
  const args = [
    "-no-remote",
    "-profile",
    profileDir,
    "--remote-debugging-port",
    String(port),
    ...(options.extraArgs ?? []),
  ];

  const child = spawn(options.firefoxBinary, args, {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  let stderr = "";
  const endpoint = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("Firefox Remote Agent did not report a WebDriver BiDi endpoint."));
    }, 10_000);

    const fail = (error: Error): void => {
      clearTimeout(timer);
      reject(error);
    };

    child.once("error", fail);
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Firefox exited before WebDriver BiDi endpoint was ready. Exit code: ${code ?? "unknown"}.`));
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
      const match = LISTENING_PATTERN.exec(stderr);
      if (match?.[1]) {
        clearTimeout(timer);
        resolve(normalizeFirefoxBidiEndpoint(match[1]));
      }
    });
  });

  return {
    process: child,
    endpoint,
    profileDir,
    async cleanup(): Promise<void> {
      await terminateControlledFirefox(child);
      await waitForExit(child, 5_000);
      if (ownsProfileDir) {
        await removeProfileDirWithRetry(profileDir);
      }
    },
  };
}

export function normalizeFirefoxBidiEndpoint(rawEndpoint: string): string {
  const parsed = new URL(rawEndpoint);
  parsed.hostname = "127.0.0.1";
  if (!parsed.pathname || parsed.pathname === "/") {
    parsed.pathname = "/session";
  }
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString();
}

function waitForExit(child: ChildProcess, timeoutMs: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function terminateControlledFirefox(child: ChildProcess): Promise<void> {
  if (child.killed || child.exitCode !== null || child.signalCode !== null) {
    return;
  }

  if (process.platform === "win32" && child.pid) {
    await new Promise<void>((resolve) => {
      const killer = spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
      killer.once("exit", () => resolve());
      killer.once("error", () => resolve());
    });
    return;
  }

  child.kill();
}

async function removeProfileDirWithRetry(profileDir: string): Promise<void> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      await rm(profileDir, { recursive: true, force: true });
      return;
    } catch (error) {
      lastError = error;
      await delay(250);
    }
  }

  throw lastError instanceof Error ? lastError : new Error(`Failed to remove Firefox profile ${profileDir}`);
}
