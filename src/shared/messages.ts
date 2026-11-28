import type {
  AccountProfile,
  ArchiveCategory,
  SyncState,
} from "./types";

export type ExtensionRequest =
  | { type: "auth:get-status" }
  | { type: "auth:begin" }
  /** 后台静默连接：标签页不抢焦点且用完即关，失败时安静退回手动连接。 */
  | { type: "auth:auto-connect" }
  | { type: "auth:clear" }
  | { type: "sync:start"; category?: ArchiveCategory; full?: boolean }
  | { type: "sync:get-state"; category: ArchiveCategory }
  | { type: "app:open" }
  /**
   * 倒计时结束后，在 X 上取消收藏、点赞或关注。
   * entityId：书签与点赞传 tweetId，关注传 userId。
   */
  | { type: "item:remove"; category: ArchiveCategory; entityId: string; ownerId: string };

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
