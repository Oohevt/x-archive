import type {
  AccountProfile,
  ArchiveCategory,
  SyncState,
} from "./types";

export type ExtensionRequest =
  | { type: "auth:get-status" }
  | { type: "auth:begin" }
  | { type: "auth:clear" }
  | { type: "sync:start"; category?: ArchiveCategory; full?: boolean }
  | { type: "sync:get-state"; category: ArchiveCategory }
  | { type: "app:open" };

export interface AuthStatusResponse {
  connected: boolean;
  profile: AccountProfile | null;
}

export interface SyncStartResponse {
  accepted: boolean;
  states: SyncState[];
}

export type ExtensionResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string };

export const APP_PORT_NAME = "x-archive-app";

export function isExtensionRuntimeAvailable(): boolean {
  return typeof chrome !== "undefined" && Boolean(chrome.runtime?.id);
}

export async function sendExtensionMessage<T>(
  request: ExtensionRequest,
): Promise<ExtensionResponse<T>> {
  if (!isExtensionRuntimeAvailable()) {
    return { ok: false, error: "当前页面不在扩展环境中。" };
  }
  return chrome.runtime.sendMessage(request) as Promise<ExtensionResponse<T>>;
}
