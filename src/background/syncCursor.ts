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
