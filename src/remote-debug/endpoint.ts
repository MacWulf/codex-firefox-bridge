import type { RemoteDebugEndpoint, RemoteDebugFailure } from "./types.js";

export function parseRemoteDebugEndpoint(rawEndpoint: string): RemoteDebugEndpoint | RemoteDebugFailure {
  try {
    const parsed = new URL(rawEndpoint);
    if (!isLoopbackHostname(parsed.hostname)) {
      return deniedEndpoint(rawEndpoint);
    }

    return {
      url: parsed.toString(),
      redacted: redactRemoteDebugEndpoint(parsed),
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      port: parsed.port ? Number(parsed.port) : null,
    };
  } catch {
    return deniedEndpoint(rawEndpoint);
  }
}

export function redactRemoteDebugEndpoint(endpoint: URL | RemoteDebugEndpoint): string {
  const parsed = endpoint instanceof URL ? endpoint : new URL(endpoint.url);
  const path = parsed.pathname && parsed.pathname !== "/" ? "/..." : "";
  return `${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ""}${path}`;
}

export function isLoopbackHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === "localhost" || lower === "::1" || lower === "[::1]") {
    return true;
  }

  const ipv4 = lower.split(".");
  return ipv4.length === 4 && ipv4[0] === "127" && ipv4.every((part) => /^\d+$/.test(part) && Number(part) >= 0 && Number(part) <= 255);
}

function deniedEndpoint(rawEndpoint: string): RemoteDebugFailure {
  return {
    ok: false,
    code: "denied",
    message: "Remote debug endpoint must be a loopback URL.",
    hint: "Use 127.0.0.1, localhost, or ::1.",
    endpoint: redactRawEndpoint(rawEndpoint),
  };
}

function redactRawEndpoint(rawEndpoint: string): string {
  try {
    return redactRemoteDebugEndpoint(new URL(rawEndpoint));
  } catch {
    return "<redacted>";
  }
}

