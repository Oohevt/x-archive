export type TimelineCursorProgress = "advance" | "complete" | "cycle";
type ResumableSyncPhase = "connecting" | "syncing" | "rate-limited" | "error";
const RESUMABLE_SYNC_PHASES: ReadonlySet<string> = new Set<ResumableSyncPhase>([
  "connecting",
  "syncing",
  "rate-limited",
  "error",
]);

/**
 * X may echo the request cursor on the terminal page. That adjacent self-repeat
 * is an end-of-timeline signal; only a return to an older cursor is a cycle.
 */
export function classifyTimelineCursor(
  currentCursor: string,
  nextCursor: string,
  seenCursors: ReadonlySet<string>,
): TimelineCursorProgress {
  if (!nextCursor || nextCursor === currentCursor) return "complete";
  if (seenCursors.has(nextCursor)) return "cycle";
  return "advance";
}

export function hasResumableFullCursor(
  phase: string,
  mode: "full" | "incremental",
  apiCursor: string,
): boolean {
  return (
    mode === "full" && apiCursor !== "" && RESUMABLE_SYNC_PHASES.has(phase)
  );
}

export function requiresProtocolFullSync(
  storedRevision: string,
  currentRevision: string,
): boolean {
  return storedRevision !== currentRevision;
}

/**
 * 时间线翻到底后，X 仍会返回只带 cursor、没有任何条目的空页，且每次 cursor
 * 都不同。只看 cursor 判终止会一直翻下去，把配额烧到限流为止。
 *
 * entryCount 取的是 sortIndexes 长度：每个 timeline 条目都会记录，与能否
 * 解析成功无关。因此空页判定不会把"整页都是已删除推文"误判成结束。
 */
export function syncPageIsTerminal(options: {
  reachedPreviousData: boolean;
  cursorProgress: TimelineCursorProgress;
  entryCount: number;
}): boolean {
  return (
    options.reachedPreviousData ||
    options.cursorProgress === "complete" ||
    options.entryCount === 0
  );
}

/**
 * 自适应档位的降档判定。X 在 count 偏大时已知会发生：请求 100 条只回半
 * 页，随后的 cursor 直接指向空页，同步被"成功"骗停在半途。对策是优先用
 * 大档位拉数据，一旦触发终止信号且当前不在安全档，先降档、用同一 cursor
 * 复核一遍——真到尾，复核页还是空；是被截断，数据会继续出来。
 *
 * reachedPreviousData（增量碰到上次边界）按 sortIndex 位置判定，与档位
 * 无关，任何档位下都可信，不需要复核。
 */
export function shouldDemotePageSize(options: {
  complete: boolean;
  reachedPreviousData: boolean;
  requestSize: number;
  safeSize: number;
  alreadyDemoted: boolean;
}): boolean {
  if (!options.complete) return false;
  if (options.reachedPreviousData) return false;
  if (options.requestSize <= options.safeSize) return false;
  return !options.alreadyDemoted;
}

/**
 * 大档位回了不满一页：可能是真到尾，也可能是截断。先降档、同一 cursor
 * 重走，真到尾只会多几次小请求；是截断，后面的条目才会出来。
 */
export function shouldDemoteShortPage(options: {
  entryCount: number;
  requestSize: number;
  safeSize: number;
  alreadyDemoted: boolean;
  reachedPreviousData: boolean;
}): boolean {
  if (options.alreadyDemoted) return false;
  if (options.reachedPreviousData) return false;
  if (options.requestSize <= options.safeSize) return false;
  if (options.entryCount <= 0) return false;
  return options.entryCount < options.requestSize;
}

/**
 * 截断经常表现为：上一页看起来正常，下一页是空的。空页那个 cursor
 * 复核没有意义，要退回上一页的请求 cursor。没有上一页时就地复核。
 */
export function cursorToRetryAfterDemote(
  previousRequestCursor: string | undefined,
  currentRequestCursor: string,
): string {
  return previousRequestCursor ?? currentRequestCursor;
}
