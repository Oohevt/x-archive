import type { ExtensionRequest } from "../shared/messages";
import type { ArchiveCategory, SyncState } from "../shared/types";

export function getCategorySyncState(
  states: readonly SyncState[],
  category: ArchiveCategory,
): SyncState | null {
  return states.find((state) => state.category === category) ?? null;
}

export function isCategorySyncRunning(state: SyncState | null): boolean {
  return state?.phase === "connecting" || state?.phase === "syncing";
}

export function formatCategorySyncProgress(storedCount: number): string {
  return storedCount > 0
    ? `同步中 · 已保存 ${storedCount.toLocaleString("zh-CN")}`
    : "同步中";
}

/**
 * 关注列表是一个集合而非信息流：取关和关注一样常见，而增量同步碰到上次
 * 边界就停，永远看不到被移除的条目。它又只有几页，因此每次都走全量，让
 * 取消关注能如实反映到本地。
 *
 * 书签与点赞是追加式的长列表，保持增量；它们的移除在用户主动发起全量
 * 同步时一并清理。
 */
export function createCategorySyncRequest(
  category: ArchiveCategory,
  storedCount: number,
): Extract<ExtensionRequest, { type: "sync:start" }> {
  return {
    type: "sync:start",
    category,
    full: category === "following" || storedCount === 0,
  };
}

/**
 * 归档数量常常少于 X 页面上显示的关注/收藏数：被 X 标记为已注销、停用或
 * 已删除的条目无法归档。不说明差额来源，用户只会认为同步漏数据。
 */
export function formatUnavailableNote(state: SyncState | null): string | null {
  const skipped = state?.unavailableCount ?? 0;
  return skipped > 0
    ? `${skipped.toLocaleString("zh-CN")} 条已注销或停用，无法归档`
    : null;
}
