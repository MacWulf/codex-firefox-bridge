export type JsonRpcId = number | string;

export type JsonRpcErrorObject = {
  code?: number;
  message?: string;
};

export type JsonRpcMessage = {
  id?: JsonRpcId;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: JsonRpcErrorObject;
};

export type JsonRpcNotification = Required<Pick<JsonRpcMessage, "method">> & JsonRpcMessage;
export type JsonRpcRequest = Required<Pick<JsonRpcMessage, "id" | "method">> & JsonRpcMessage;

export const APP_SERVER_OVERLOADED_CODE = -32001;
export const APP_SERVER_OVERLOADED_MESSAGE = "Server overloaded; retry later.";
export const JSON_RPC_METHOD_NOT_FOUND_CODE = -32601;
export const JSON_RPC_INTERNAL_ERROR_CODE = -32000;

export function parseJsonRpcLine(line: string): JsonRpcMessage | null {
  if (!line.trim()) {
    return null;
  }

  return JSON.parse(line) as JsonRpcMessage;
}

export function createInitializeRequest(options: {
  clientInfo: { name: string; title: string; version: string };
  experimentalApi: boolean;
  optOutNotificationMethods?: string[];
}): JsonRpcRequest {
  return {
    id: 1,
    method: "initialize",
    params: {
      clientInfo: options.clientInfo,
      capabilities: {
        experimentalApi: options.experimentalApi,
        ...(options.optOutNotificationMethods?.length
          ? { optOutNotificationMethods: options.optOutNotificationMethods }
          : {}),
      },
    },
  };
}

export function createInitializedNotification(): JsonRpcNotification {
  return { method: "initialized", params: {} };
}

export function isServerOverloaded(error: JsonRpcErrorObject | undefined): boolean {
  if (!error) {
    return false;
  }

  return error.code === APP_SERVER_OVERLOADED_CODE || error.message === APP_SERVER_OVERLOADED_MESSAGE;
}

