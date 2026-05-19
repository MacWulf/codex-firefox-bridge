export const FIREFOX_MAX_HOST_TO_EXTENSION_MESSAGE_BYTES = 1024 * 1024;

export function encodeNativeMessage(payload: unknown, maxBytes = FIREFOX_MAX_HOST_TO_EXTENSION_MESSAGE_BYTES): Buffer {
  const json = JSON.stringify(payload);
  const body = Buffer.from(json, "utf8");
  if (body.length > maxBytes) {
    throw new Error(`Native message exceeds Firefox host-to-extension limit: ${body.length} > ${maxBytes}`);
  }

  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);
  return Buffer.concat([header, body]);
}

export function decodeNativeMessage(buffer: Buffer): unknown {
  if (buffer.length < 4) {
    throw new Error("Native message frame is missing length header");
  }

  const bodyLength = buffer.readUInt32LE(0);
  const totalLength = 4 + bodyLength;
  if (buffer.length < totalLength) {
    throw new Error(`Native message frame incomplete: ${buffer.length} < ${totalLength}`);
  }

  const body = buffer.subarray(4, totalLength).toString("utf8");
  return JSON.parse(body);
}

export class NativeMessageStreamDecoder {
  #buffer = Buffer.alloc(0);

  push(chunk: Buffer): unknown[] {
    this.#buffer = Buffer.concat([this.#buffer, chunk]);
    const messages: unknown[] = [];

    while (this.#buffer.length >= 4) {
      const bodyLength = this.#buffer.readUInt32LE(0);
      const totalLength = 4 + bodyLength;
      if (this.#buffer.length < totalLength) {
        break;
      }

      messages.push(decodeNativeMessage(this.#buffer.subarray(0, totalLength)));
      this.#buffer = this.#buffer.subarray(totalLength);
    }

    return messages;
  }
}
