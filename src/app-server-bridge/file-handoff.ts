import { open, stat } from "node:fs/promises";
import { basename, extname, isAbsolute } from "node:path";

export const NATIVE_FILE_HANDOFF_TYPE = "FILE_HANDOFF";
export const MAX_FILE_HANDOFF_CHUNK_BYTES = 192 * 1024;

export type NativeBridgeFileHandoffMessage = {
  type: typeof NATIVE_FILE_HANDOFF_TYPE;
  id: number;
  command: "readFileChunk";
  filePath?: string;
  offset?: number;
  chunkSize?: number;
};

export type NativeFileChunkResult = {
  ok: true;
  name: string;
  type: string;
  size: number;
  lastModified: number;
  offset: number;
  bytesRead: number;
  chunkBase64: string;
  eof: boolean;
};

type SafeFileStat = {
  isFile: () => boolean;
  size: number;
  mtimeMs: number;
};

export class NativeFileHandoff {
  async handle(message: NativeBridgeFileHandoffMessage): Promise<NativeFileChunkResult> {
    if (message.command !== "readFileChunk") {
      throw new Error("Unknown file handoff command.");
    }
    return await this.#readFileChunk(message);
  }

  async #readFileChunk(message: NativeBridgeFileHandoffMessage): Promise<NativeFileChunkResult> {
    const filePath = typeof message.filePath === "string" ? message.filePath.trim() : "";
    if (!filePath || !isAbsolute(filePath)) {
      throw new Error("Approved file path is invalid.");
    }

    const offset = Number.isInteger(message.offset) && (message.offset as number) >= 0 ? message.offset as number : 0;
    const chunkSize = boundedChunkSize(message.chunkSize);
    const info = await readSafeStat(filePath);
    if (!info.isFile()) {
      throw new Error("Approved file is not readable.");
    }
    if (offset > info.size) {
      throw new Error("Approved file offset is invalid.");
    }

    const handle = await openSafe(filePath);
    try {
      const buffer = Buffer.alloc(Math.min(chunkSize, Math.max(0, info.size - offset)));
      const { bytesRead } = buffer.length === 0 ? { bytesRead: 0 } : await handle.read(buffer, 0, buffer.length, offset);
      return {
        ok: true,
        name: basename(filePath),
        type: mimeTypeFromName(filePath),
        size: info.size,
        lastModified: Math.trunc(info.mtimeMs),
        offset,
        bytesRead,
        chunkBase64: buffer.subarray(0, bytesRead).toString("base64"),
        eof: offset + bytesRead >= info.size,
      };
    } finally {
      await handle.close().catch(() => undefined);
    }
  }
}

function boundedChunkSize(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) <= 0) {
    return MAX_FILE_HANDOFF_CHUNK_BYTES;
  }
  const bounded = Math.max(3, Math.min(value as number, MAX_FILE_HANDOFF_CHUNK_BYTES));
  return bounded - (bounded % 3);
}

async function readSafeStat(filePath: string): Promise<SafeFileStat> {
  try {
    const info = await stat(filePath);
    if (typeof info.size !== "number" || typeof info.mtimeMs !== "number") {
      throw new Error("Approved file is not readable.");
    }
    return info;
  } catch {
    throw new Error("Approved file is not readable.");
  }
}

async function openSafe(filePath: string): Promise<Awaited<ReturnType<typeof open>>> {
  try {
    return await open(filePath, "r");
  } catch {
    throw new Error("Approved file is not readable.");
  }
}

function mimeTypeFromName(filePath: string): string {
  switch (extname(filePath).toLowerCase()) {
    case ".txt":
      return "text/plain";
    case ".pdf":
      return "application/pdf";
    case ".doc":
      return "application/msword";
    case ".docx":
      return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    default:
      return "application/octet-stream";
  }
}
