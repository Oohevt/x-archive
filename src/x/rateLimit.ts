/**
 * X 在每次响应里回报当前窗口的配额，据此决定翻页间隔，替代拍脑袋的固定值。
 *
 * 固定间隔两头不讨好：小归档白等（174 条点赞要多花 9 秒），大归档又可能
 * 不够慢，翻到一半撞上 429。配额是 X 给的真实信号，按它来。
 */
export interface RateLimitSnapshot {
  /** 当前窗口剩余请求数。 */
  remaining: number;
  /** 窗口上限；X 未回报时为 0。 */
  limit: number;
  /** 配额恢复的时间戳（毫秒）。 */
  resetAt: number;
}

/** 配额充足时的间隔。仍留一点间隔，避免把请求挤成一串突发。 */
export const MIN_PAGE_INTERVAL_MS = 300;
/** 单次等待上限，避免 reset 很远时一页就卡住几分钟。 */
export const MAX_PAGE_INTERVAL_MS = 5_000;
/** 剩余配额低于上限的这个比例时开始减速。 */
const SLOWDOWN_THRESHOLD = 0.25;
/** 没有配额信息时的保守间隔。 */
const UNKNOWN_INTERVAL_MS = 1_000;

export function parseRateLimit(headers: Headers): RateLimitSnapshot | null {
  const remaining = Number(headers.get("x-rate-limit-remaining"));
  const resetSeconds = Number(headers.get("x-rate-limit-reset"));
  if (!Number.isFinite(remaining) || !Number.isFinite(resetSeconds)) return null;
  if (resetSeconds <= 0) return null;
  const limit = Number(headers.get("x-rate-limit-limit"));
  return {
    remaining: Math.max(0, remaining),
    limit: Number.isFinite(limit) && limit > 0 ? limit : 0,
    resetAt: resetSeconds * 1_000,
  };
}

/**
 * 配额宽裕就全速跑；接近耗尽时，把剩下的请求摊到窗口结束前，让同步
 * 减速而不是撞墙停下。
 */
export function pageIntervalMs(
  snapshot: RateLimitSnapshot | null,
  now: number,
): number {
  if (!snapshot) return UNKNOWN_INTERVAL_MS;

  const untilReset = snapshot.resetAt - now;
  // 窗口已过期，配额即将刷新，无需减速。
  if (untilReset <= 0) return MIN_PAGE_INTERVAL_MS;
  // 配额已耗尽，交给 429 处理，这里不必再等。
  if (snapshot.remaining <= 0) return MIN_PAGE_INTERVAL_MS;

  const comfortable =
    snapshot.limit > 0
      ? snapshot.remaining > snapshot.limit * SLOWDOWN_THRESHOLD
      : snapshot.remaining > 50;
  if (comfortable) return MIN_PAGE_INTERVAL_MS;

  const spread = untilReset / snapshot.remaining;
  return Math.min(
    MAX_PAGE_INTERVAL_MS,
    Math.max(MIN_PAGE_INTERVAL_MS, Math.ceil(spread)),
  );
}
