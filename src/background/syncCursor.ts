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
