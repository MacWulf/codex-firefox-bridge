import { spawn } from "node:child_process";
import { appendFile, mkdir, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";

import { redact } from "./redact.js";

export interface DiagnosticLogFolderSnapshot {
  rootDir: string;
  latestLogPath: string;
  files: string[];
}

export interface BridgeDiagnostics {
  record(event: string, details?: Record<string, unknown>): Promise<void>;
  describeLogFolder(): Promise<DiagnosticLogFolderSnapshot>;
  openLogFolder(params?: { folder?: string | null }): Promise<{ opened: true; folder: string }>;
}

type BridgeDiagnosticLogStoreOptions = {
  rootDir?: string;
  openLocalFolderImpl?: (folder: string) => Promise<void>;
};

const DEFAULT_LOG_FILENAME = "bridge.log";

export class BridgeDiagnosticLogStore implements BridgeDiagnostics {
  readonly #rootDir: string;
  readonly #openLocalFolderImpl: (folder: string) => Promise<void>;
  #queue: Promise<void> = Promise.resolve();

  constructor(options: BridgeDiagnosticLogStoreOptions = {}) {
    this.#rootDir = resolve(options.rootDir?.trim() || resolveDefaultDiagnosticLogDir());
    this.#openLocalFolderImpl = options.openLocalFolderImpl ?? openLocalFolder;
  }

  async record(event: string, details: Record<string, unknown> = {}): Promise<void> {
    const entry = {
      timestamp: new Date().toISOString(),
      event,
      details: redact(details),
    };
    const line = `${JSON.stringify(entry)}\n`;
    this.#queue = this.#queue.then(async () => {
      await mkdir(this.#rootDir, { recursive: true });
      await appendFile(this.#logPath(), line, "utf8");
    });
    return this.#queue;
  }

  async describeLogFolder(): Promise<DiagnosticLogFolderSnapshot> {
    await mkdir(this.#rootDir, { recursive: true });
    const files = (await readdir(this.#rootDir))
      .filter((file) => file.endsWith(".log"))
      .sort()
      .map((file) => join(this.#rootDir, file));
    const latestLogPath = this.#logPath();
    return {
      rootDir: this.#rootDir,
      latestLogPath,
      files: files.includes(latestLogPath) ? files : [...files, latestLogPath],
    };
  }

  async openLogFolder(params: { folder?: string | null } = {}): Promise<{ opened: true; folder: string }> {
    const snapshot = await this.describeLogFolder();
    const targetFolder = params.folder?.trim() || snapshot.rootDir;
    if (resolve(targetFolder) !== resolve(snapshot.rootDir)) {
      throw new Error("Refusing to open an unknown diagnostics folder.");
    }
    await this.#openLocalFolderImpl(snapshot.rootDir);
    return { opened: true, folder: snapshot.rootDir };
  }

  #logPath(): string {
    return join(this.#rootDir, DEFAULT_LOG_FILENAME);
  }
}

export function resolveDefaultDiagnosticLogDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.CODEX_FIREFOX_DIAGNOSTICS_DIR?.trim()) {
    return resolve(env.CODEX_FIREFOX_DIAGNOSTICS_DIR);
  }

  const appData = env.LOCALAPPDATA || env.APPDATA;
  if (process.platform === "win32" && appData) {
    return join(appData, "CodexFirefox", "diagnostics");
  }

  const home = env.HOME || env.USERPROFILE || process.cwd();
  return join(home, ".codex-firefox", "diagnostics");
}

function openLocalFolder(folder: string): Promise<void> {
  const { command, args } = resolveOpenFolderCommand(folder);
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      stdio: "ignore",
      detached: true,
      shell: false,
    });
    child.on("error", reject);
    child.on("spawn", () => {
      child.unref();
      resolvePromise();
    });
  });
}

function resolveOpenFolderCommand(folder: string): { command: string; args: string[] } {
  if (process.platform === "win32") {
    return { command: "cmd", args: ["/c", "start", "", folder] };
  }
  if (process.platform === "darwin") {
    return { command: "open", args: [folder] };
  }
  return { command: "xdg-open", args: [folder] };
}
