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
/** 关注列表全量同步的新鲜窗口：窗口内的手动同步只做增量检查。 */
export const FOLLOWING_FULL_SYNC_INTERVAL_MS = 24 * 60 * 60 * 1_000;

/**
 * 关注是集合而非信息流：取消关注只有全量比对才能发现。但全量有成本，
 * 给一个新鲜窗口——窗口内点同步只做增量，错过窗口的那次才做全量。
 */
function followingFullSyncDue(
  lastFullSyncedAt: number | null | undefined,
  now: number,
): boolean {
  if (lastFullSyncedAt == null) return true;
  return now - lastFullSyncedAt >= FOLLOWING_FULL_SYNC_INTERVAL_MS;
}

export function createCategorySyncRequest(
  category: ArchiveCategory,
  storedCount: number,
  options?: {
    forceFull?: boolean;
    /** 该分类上次全量完成的时刻；关注列表据此判断新鲜度。 */
    lastFullSyncedAt?: number | null;
    now?: number;
  },
): Extract<ExtensionRequest, { type: "sync:start" }> {
  const full =
    options?.forceFull === true ||
    storedCount === 0 ||
    (category === "following" &&
      followingFullSyncDue(
        options?.lastFullSyncedAt,
        options?.now ?? Date.now(),
      ));
  return { type: "sync:start", category, full };
}

/**
 * 归档数量常常少于 X 页面上显示的关注/收藏数：被 X 标记为已注销、停用或
 * 已删除的条目无法归档。不说明差额来源，用户只会认为同步漏数据。
 */
export function formatUnavailableNote(state: SyncState | null): string | null {
  const skipped = state?.unavailableCount ?? 0;
  return skipped > 0
    ? `另有 ${skipped.toLocaleString("zh-CN")} 条已注销或停用，无法归档`
    : null;
}

/**
 * 最近一次全量同步清理掉的本地记录数。放在状态说明里，让"整理失效推文"
 * 之后数量下降有据可查，而不是看起来像误删。
 */
export function formatCleanupNote(state: SyncState | null): string | null {
  const removed = state?.lastCleanupRemoved ?? 0;
  return removed > 0
    ? `上次整理移除 ${removed.toLocaleString("zh-CN")} 条`
    : null;
}

/** 状态栏"已同步 · N"后面括号里的全部说明，没有则返回空串。 */
export function formatSyncNotes(state: SyncState | null): string {
  return [
    formatUnavailableNote(state),
    formatCleanupNote(state),
  ]
    .filter((note): note is string => note !== null)
    .join("；");
}

export type SyncStatusTone = "success" | "working" | "error" | "idle";

export interface SyncStatusInput {
  isLoadingLocalArchive: boolean;
  isConnecting: boolean;
  isSyncing: boolean;
  /** 当前分类的同步处于错误态。 */
  hasCategoryError: boolean;
  /** 当前分类因频率受限暂停。 */
  isRateLimited: boolean;
  connected: boolean;
  canBrowseLocally: boolean;
  currentCount: number;
  lastSyncedAt: number | null;
  /** 当前分类的同步状态，"已同步"说明（不可归档数、清理结果）从这里读。 */
  categoryState: SyncState | null;
  /** "现在"的基准，测试传入；默认取当前时间。 */
  now?: number;
  /** 整理失效推文进行中：同步状态显示"整理中 · 已核对 N 条"。 */
  isTidying?: boolean;
  /** 本轮已核对的条数（整理进行中展示用）。 */
  checkedCount?: number;
}

/**
 * 顶栏状态文案。分支按优先级排列：本地读取与连接中的瞬时态最先，其次
 * 是失败态，然后才轮到各种"已同步/已连接"的常态。
 */
export function deriveSyncStatus(
  input: SyncStatusInput,
): { label: string; tone: SyncStatusTone } {
  const formattedCount = input.currentCount.toLocaleString("zh-CN");
  if (input.isLoadingLocalArchive) {
    return { label: "正在读取本地归档", tone: "working" };
  }
  if (input.isConnecting) {
    return { label: "正在连接", tone: "working" };
  }
  if (input.isSyncing) {
    if (input.isTidying) {
      const checked = Math.max(0, input.checkedCount ?? 0);
      return {
        label: `整理中 · 已核对 ${checked.toLocaleString("zh-CN")} 条`,
        tone: "working",
      };
    }
    return {
      label: formatCategorySyncProgress(input.currentCount),
      tone: "working",
    };
  }
  if (input.hasCategoryError) {
    return { label: "同步失败", tone: "error" };
  }
  if (input.isRateLimited) {
    return { label: "稍后重试", tone: "error" };
  }
  if (input.connected && (input.lastSyncedAt || input.currentCount > 0)) {
    const note = [
      input.lastSyncedAt
        ? `上次同步 ${formatSyncedAt(input.lastSyncedAt, input.now)}`
        : null,
      formatSyncNotes(input.categoryState),
    ]
      .filter((entry): entry is string => entry !== null)
      .join("；");
    return {
      label: note
        ? `已同步 · ${formattedCount}（${note}）`
        : `已同步 · ${formattedCount}`,
      tone: "success",
    };
  }
  if (input.connected) {
    return { label: `已连接 · ${formattedCount}`, tone: "success" };
  }
  if (input.canBrowseLocally) {
    return { label: `仅本地 · ${formattedCount}`, tone: "idle" };
  }
  return { label: "等待连接", tone: "idle" };
}

/**
 * 自动同步（增量检查）的防抖间隔。首次全量之后，每次打开归档页都会
 * 自动做一次增量检查：只拉上次之后的新增内容，没有新增就是一两个请求。
 * 5 分钟内反复开关页面不重复检查，避免来回切标签页把配额打光。
 */
export const AUTO_SYNC_COOLDOWN_MS = 5 * 60 * 1_000;

/** 上次同步时间的短展示：当天只看时刻，跨天带日期，跨年带年份。 */
export function formatSyncedAt(timestamp: number, now = Date.now()): string {
  const date = new Date(timestamp);
  const time = `${String(date.getHours()).padStart(2, "0")}:${String(
    date.getMinutes(),
  ).padStart(2, "0")}`;
  if (new Date(now).toDateString() === date.toDateString()) return time;
  const monthDay = `${date.getMonth() + 1}月${date.getDate()}日`;
  if (new Date(now).getFullYear() === date.getFullYear()) {
    return `${monthDay} ${time}`;
  }
  return `${date.getFullYear()}年${monthDay} ${time}`;
}

/**
 * 打开归档页时是否值得自动同步一次。取三个分类里最近的一次完成时间——
 * 只要有任一分类刚同步过，就说明用户刚来过，没必要再跑。
 */
export function shouldAutoSync(
  lastSyncedAtByCategory: ReadonlyArray<number | null | undefined>,
  now = Date.now(),
): boolean {
  const latest = lastSyncedAtByCategory.reduce<number>(
    (highest, value) => Math.max(highest, value ?? 0),
    0,
  );
  return now - latest >= AUTO_SYNC_COOLDOWN_MS;
}
