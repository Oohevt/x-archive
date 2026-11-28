import {
  commitSyncPage,
  getActiveProfile,
  getCategoryCounts,
  getSyncState,
  sweepRecordsMissingSince,
  sweepUnavailablePosts,
  putSyncState,
} from "../data/db";
import { APP_PORT_NAME, type SyncStartResponse } from "../shared/messages";
import type {
  AccountProfile,
  ArchiveCategory,
  AuthSession,
  SyncState,
} from "../shared/types";
import {
  readLatestRateLimit,
  requestTimelinePage,
  XRequestError,
} from "../x/client";
import { pageIntervalMs } from "../x/rateLimit";
import {
  PREFERRED_PAGE_SIZE,
  SYNC_PAGE_SIZE,
  syncProtocolRevision,
} from "../x/config";
import { parseTimelinePage } from "../x/parser";
import { TransactionIdError } from "../x/transaction";
import {
  authContextIsCurrent,
  getVerifiedAuthContext,
} from "./auth";
import {
  classifyTimelineCursor,
  hasResumableFullCursor,
  syncPageIsTerminal,
  requiresProtocolFullSync,
  shouldDemotePageSize,
  shouldDemoteShortPage,
  cursorToRetryAfterDemote,
} from "./syncCursor";

const ALL_CATEGORIES: ArchiveCategory[] = ["bookmark", "like", "following"];
const CHECKPOINT_PREFIX = "v1:";
const MAX_PAGES_PER_RUN = 10_000;
const MAX_RUN_TIME_MS = 30 * 60 * 1_000;

interface SyncCheckpoint {
  mode: "full" | "incremental";
  apiCursor: string;
  boundary: string;
  nextBoundary: string;
  protocolRevision: string;
  /**
   * 整轮全量同步的起始时间，续跑时保持不变。收尾清理以它为界，
   * 用续跑时间会把中断前那一段写入的记录全部误删。
   */
  fullRunStartedAt: number;
}

interface SyncProgressMessage {
  type: "x-archive:sync-progress";
  state: SyncState;
}

const ports = new Set<chrome.runtime.Port>();
const running = new Map<ArchiveCategory, Promise<void>>();
const launching = new Set<ArchiveCategory>();

function defaultCheckpoint(mode: SyncCheckpoint["mode"]): SyncCheckpoint {
  return {
    mode,
    apiCursor: "",
    boundary: "",
    nextBoundary: "",
    protocolRevision: "",
    fullRunStartedAt: 0,
  };
}

function encodeCheckpoint(checkpoint: SyncCheckpoint): string {
  return `${CHECKPOINT_PREFIX}${JSON.stringify(checkpoint)}`;
}

function decodeCheckpoint(
  value: string,
  fallbackMode: SyncCheckpoint["mode"],
): SyncCheckpoint {
  if (!value.startsWith(CHECKPOINT_PREFIX)) {
    return { ...defaultCheckpoint(fallbackMode), apiCursor: value };
  }
  try {
    const parsed = JSON.parse(value.slice(CHECKPOINT_PREFIX.length)) as Partial<SyncCheckpoint>;
    return {
      mode: parsed.mode === "full" ? "full" : "incremental",
      apiCursor: typeof parsed.apiCursor === "string" ? parsed.apiCursor : "",
      boundary: typeof parsed.boundary === "string" ? parsed.boundary : "",
      nextBoundary:
        typeof parsed.nextBoundary === "string" ? parsed.nextBoundary : "",
      protocolRevision:
        typeof parsed.protocolRevision === "string"
          ? parsed.protocolRevision
          : "",
      fullRunStartedAt:
        typeof parsed.fullRunStartedAt === "number" &&
        Number.isFinite(parsed.fullRunStartedAt)
          ? parsed.fullRunStartedAt
          : 0,
    };
  } catch {
    return defaultCheckpoint(fallbackMode);
  }
}

function stateId(ownerId: string, category: ArchiveCategory): string {
  return `${ownerId}:${category}`;
}

function createState(
  ownerId: string,
  category: ArchiveCategory,
  checkpoint: SyncCheckpoint,
  phase: SyncState["phase"],
): SyncState {
  return {
    id: stateId(ownerId, category),
    ownerId,
    category,
    cursor: encodeCheckpoint(checkpoint),
    phase,
    syncedCount: 0,
    unavailableCount: 0,
    lastSyncedAt: null,
  };
}

/**
 * 收尾清理的三道护栏，任一不满足就不删：
 * 1. 必须是全量。增量碰到上次边界就停，看到的不是完整集合。
 * 2. 必须有本轮起始时间戳，否则无从判断"这一轮有没有见过"。
 * 3. 本轮必须至少入库一条。一条都没有时更可能是协议出错而非真的清空了，
 *    此时删除等于把整个归档抹掉。
 */
function fullSyncSweepEligible(
  checkpoint: SyncCheckpoint,
  syncedCount: number,
): boolean {
  return (
    checkpoint.mode === "full" &&
    checkpoint.fullRunStartedAt > 0 &&
    syncedCount > 0
  );
}

/** 全量同步跑到时间线末尾后，删除 X 本轮不再返回的记录。 */
async function sweepAfterFullSync(
  ownerId: string,
  category: ArchiveCategory,
  checkpoint: SyncCheckpoint,
  syncedCount: number,
): Promise<number> {
  if (!fullSyncSweepEligible(checkpoint, syncedCount)) return 0;
  return sweepRecordsMissingSince(
    ownerId,
    category,
    checkpoint.fullRunStartedAt,
  );
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function safeMessage(error: unknown): string {
  if (error instanceof TransactionIdError) return error.message;
  if (error instanceof XRequestError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return "同步失败，请刷新 x.com 并重试。";
}

function compareSortIndexes(left: string, right: string): number {
  if (/^\d+$/.test(left) && /^\d+$/.test(right)) {
    const a = BigInt(left);
    const b = BigInt(right);
    return a === b ? 0 : a < b ? -1 : 1;
  }
  return left.localeCompare(right);
}

function crossedBoundary(sortIndexes: string[], boundary: string): boolean {
  if (!boundary) return false;
  return sortIndexes.some(
    (sortIndex) => compareSortIndexes(sortIndex, boundary) <= 0,
  );
}

async function broadcast(state: SyncState): Promise<void> {
  const message: SyncProgressMessage = {
    type: "x-archive:sync-progress",
    state,
  };
  for (const port of ports) {
    try {
      port.postMessage(message);
    } catch {
      ports.delete(port);
    }
  }
  try {
    await chrome.runtime.sendMessage(message);
  } catch {
    // Receiving progress is optional; persisted SyncState remains authoritative.
  }
}

async function saveAndBroadcast(state: SyncState): Promise<void> {
  await putSyncState(state);
  await broadcast(state);
}

function resumeCheckpoint(
  previous: SyncState | null,
  full: boolean,
): { checkpoint: SyncCheckpoint; syncedCount: number } {
  const requestedMode: SyncCheckpoint["mode"] = full ? "full" : "incremental";
  if (!previous) {
    return { checkpoint: defaultCheckpoint(requestedMode), syncedCount: 0 };
  }

  const previousCheckpoint = decodeCheckpoint(previous.cursor, requestedMode);
  if (
    (previous.phase === "error" ||
      previous.phase === "rate-limited" ||
      previous.phase === "syncing" ||
      previous.phase === "connecting") &&
    previousCheckpoint.apiCursor &&
    previousCheckpoint.mode === requestedMode
  ) {
    return {
      checkpoint: previousCheckpoint,
      syncedCount: previous.syncedCount,
    };
  }

  if (full) {
    return { checkpoint: defaultCheckpoint("full"), syncedCount: 0 };
  }

  return {
    checkpoint: {
      ...defaultCheckpoint("incremental"),
      boundary:
        previousCheckpoint.nextBoundary || previousCheckpoint.boundary,
    },
    syncedCount: 0,
  };
}

async function syncCategory(
  category: ArchiveCategory,
  full: boolean,
  session: AuthSession,
  profile: AccountProfile,
): Promise<void> {
  const previous = await getSyncState(profile.id, category);
  const resumed = resumeCheckpoint(previous, full);
  const runStartedAt = Date.now();
  let checkpoint = {
    ...resumed.checkpoint,
    protocolRevision: syncProtocolRevision(category),
    fullRunStartedAt:
      resumed.checkpoint.mode === "full"
        ? resumed.checkpoint.fullRunStartedAt || runStartedAt
        : 0,
  };
  let state: SyncState = {
    ...(previous ??
      createState(profile.id, category, checkpoint, "connecting")),
    id: stateId(profile.id, category),
    ownerId: profile.id,
    category,
    cursor: encodeCheckpoint(checkpoint),
    phase: "syncing",
    syncedCount: resumed.syncedCount,
    unavailableCount: full ? 0 : (previous?.unavailableCount ?? 0),
    errorMessage: undefined,
  };
  await saveAndBroadcast(state);

  // 优先用大档位拉数据，减少大归档的请求数；一旦页面不满额（X 已知会
  // 在大 count 下截断页面）就降回安全档，此后整个运行不再回升。
  let requestSize = PREFERRED_PAGE_SIZE;
  let demotedToSafeSize = false;
  const seenCursors = new Set<string>();
  const startedAt = Date.now();
  if (checkpoint.apiCursor) seenCursors.add(checkpoint.apiCursor);
  // 上一页的请求 cursor 与入库前计数：空页降档时要退回去复核，不能拿
  // 指向空页的 cursor 重试。
  let previousRequestCursor: string | undefined;
  let previousSyncedCountBefore: number | undefined;
  // 本轮见过的失效条目（X 已把内容换成墓碑）。只在全量收尾时使用。
  const deadSortIndexes = new Set<string>();

  try {
    for (let pageNumber = 0; pageNumber < MAX_PAGES_PER_RUN; pageNumber += 1) {
      if (Date.now() - startedAt >= MAX_RUN_TIME_MS) {
        throw new Error(
          "单次同步已达到 30 分钟安全上限，进度已保存，请继续同步。",
        );
      }
      if (!(await authContextIsCurrent(session, profile.id))) {
        throw new Error("检测到 X 账号已切换，本次同步已安全停止。");
      }
      // 间隔按 X 回报的剩余配额动态决定：宽裕时全速，接近耗尽时自动
      // 减速，而不是所有归档一律等固定时长。
      if (pageNumber > 0) {
        await wait(pageIntervalMs(readLatestRateLimit(), Date.now()));
      }
      const payload = await requestTimelinePage(
        category,
        session,
        profile.id,
        checkpoint.apiCursor,
        requestSize,
      );
      const page = parseTimelinePage(payload, profile.id, category);
      for (const index of page.unavailableSortIndexes) {
        deadSortIndexes.add(index);
      }
      if (!(await authContextIsCurrent(session, profile.id))) {
        throw new Error(
          "X 账号在请求期间发生切换，本页响应已丢弃，未写入本地归档。",
        );
      }
      const pageCheckpoint: SyncCheckpoint = {
        ...checkpoint,
        nextBoundary:
          checkpoint.nextBoundary || page.topSortIndex || "",
      };

      const pageCount =
        category === "following" ? page.users.length : page.posts.length;
      // 归档数量和 X 上显示的对不上时，只有逐页数据能区分三种成因：
      // X 只发了这么多、X 发了重复条目、解析吃掉了条目。不打印任何
      // 凭据或正文，只有计数与 cursor 走向。
      console.info(
        `[x-archive] ${category} 第 ${pageNumber + 1} 页：` +
          `条目 ${page.sortIndexes.length}、入库 ${pageCount}、` +
          `不可归档 ${page.unavailableCount}、累计 ${state.syncedCount + pageCount}`,
      );
      const nextSyncedCount = state.syncedCount + pageCount;
      const nextUnavailableCount =
        (state.unavailableCount ?? 0) + page.unavailableCount;
      const reachedPreviousData =
        pageCheckpoint.mode === "incremental" &&
        crossedBoundary(page.sortIndexes, pageCheckpoint.boundary);
      const nextCursor = page.bottomCursor ?? "";
      const cursorProgress = classifyTimelineCursor(
        checkpoint.apiCursor,
        nextCursor,
        seenCursors,
      );
      if (cursorProgress === "cycle") {
        throw new Error(
          "X 返回了重复 cursor，同步已暂停以避免遗漏历史数据，请稍后重试。",
        );
      }
      const entryCount = page.sortIndexes.length;
      const complete = syncPageIsTerminal({
        reachedPreviousData,
        cursorProgress,
        entryCount,
      });
      const demote =
        shouldDemoteShortPage({
          entryCount,
          requestSize,
          safeSize: SYNC_PAGE_SIZE,
          alreadyDemoted: demotedToSafeSize,
          reachedPreviousData,
        }) ||
        shouldDemotePageSize({
          complete,
          reachedPreviousData,
          requestSize,
          safeSize: SYNC_PAGE_SIZE,
          alreadyDemoted: demotedToSafeSize,
        });
      if (demote) {
        // 大档位上的终止/短页不可信。有条目时入库但不累加 syncedCount——
        // 同一 cursor 复核会再计一次。空页则退回上一页 cursor 重走。
        const retryCursor =
          entryCount === 0
            ? cursorToRetryAfterDemote(
                previousRequestCursor,
                checkpoint.apiCursor,
              )
            : checkpoint.apiCursor;
        demotedToSafeSize = true;
        requestSize = SYNC_PAGE_SIZE;
        console.info(
          `[x-archive] ${category} 第 ${pageNumber + 1} 页返回 ` +
            `${entryCount} 条，降回安全档从 cursor 复核`,
        );
        if (retryCursor !== checkpoint.apiCursor) {
          checkpoint = { ...checkpoint, apiCursor: retryCursor };
          if (previousSyncedCountBefore !== undefined) {
            state = { ...state, syncedCount: previousSyncedCountBefore };
          }
          continue;
        }
        if (page.posts.length > 0 || page.users.length > 0) {
          if (!(await authContextIsCurrent(session, profile.id))) {
            throw new Error("X 账号已切换，本页数据未写入本地归档。");
          }
          await commitSyncPage({
            posts: page.posts,
            users: page.users,
            state,
          });
        }
        continue;
      }

      if (complete) {
        const completedCheckpoint: SyncCheckpoint = {
          mode: "incremental",
          apiCursor: "",
          boundary:
            pageCheckpoint.nextBoundary || pageCheckpoint.boundary,
          nextBoundary: "",
          protocolRevision: syncProtocolRevision(category),
          // 本轮已收尾，下一轮全量重新计时。
          fullRunStartedAt: 0,
        };
        const completedState: SyncState = {
          ...state,
          syncedCount: nextSyncedCount,
          unavailableCount: nextUnavailableCount,
          cursor: encodeCheckpoint(completedCheckpoint),
          phase: "complete",
          lastSyncedAt: Date.now(),
          errorMessage: undefined,
          // 全量收尾时记录完成时间：关注列表的手动同步据此决定是否
          // 还需要全量（新鲜窗口内只做增量）。增量收尾沿用旧值。
          lastFullSyncedAt:
            checkpoint.mode === "full" ? Date.now() : state.lastFullSyncedAt,
          // 全量必须写入本次清理数（含 0），否则上一次的 N 会永远挂在状态栏。
          lastCleanupRemoved:
            checkpoint.mode === "full"
              ? 0
              : state.lastCleanupRemoved,
        };
        if (!(await authContextIsCurrent(session, profile.id))) {
          throw new Error("X 账号已切换，本页数据未写入本地归档。");
        }
        await commitSyncPage({
          posts: page.posts,
          users: page.users,
          state: completedState,
        });
        // 必须用收尾前的 checkpoint：completedCheckpoint 已被重置为
        // incremental 且 fullRunStartedAt 归零，据此判断会永远不清理。
        const swept = await sweepAfterFullSync(
          profile.id,
          category,
          checkpoint,
          nextSyncedCount,
        );
        // X 对已删除的推文仍返回条目（内容换成墓碑），上面的按缺席清理
        // 永远扫不到它们；按本轮收集的失效 sortIndex 精确清除。关注列表
        // 的失效用户可能只是受保护或受限，保守起见不参与。
        const sweptTombstones =
          category !== "following" &&
          fullSyncSweepEligible(checkpoint, nextSyncedCount)
            ? await sweepUnavailablePosts(
                profile.id,
                category,
                [...deadSortIndexes],
              )
            : 0;
        const removedTotal = swept + sweptTombstones;
        const wasFull = checkpoint.mode === "full";
        checkpoint = completedCheckpoint;
        if (wasFull) {
          state = { ...completedState, lastCleanupRemoved: removedTotal };
          await putSyncState(state);
        } else {
          state = completedState;
        }
        const stored = (await getCategoryCounts(profile.id))[category];
        console.info(
          `[x-archive] ${category} 同步结束：共 ${pageNumber + 1} 页、` +
            `X 累计返回 ${nextSyncedCount} 条、本地实存 ${stored} 条、` +
            `不可归档 ${nextUnavailableCount} 条` +
            (removedTotal > 0
              ? `、清理 ${removedTotal} 条${
                  sweptTombstones > 0
                    ? `（其中失效推文 ${sweptTombstones} 条）`
                    : ""
                }`
              : "") +
            (stored < nextSyncedCount
              ? `。差额 ${nextSyncedCount - stored} 条为 X 跨页重复返回`
              : ""),
        );
        await broadcast(state);
        return;
      }

      const nextCheckpoint: SyncCheckpoint = {
        ...pageCheckpoint,
        apiCursor: nextCursor,
      };
      const nextState: SyncState = {
        ...state,
        syncedCount: nextSyncedCount,
        unavailableCount: nextUnavailableCount,
        cursor: encodeCheckpoint(nextCheckpoint),
      };
      if (!(await authContextIsCurrent(session, profile.id))) {
        throw new Error("X 账号已切换，本页数据未写入本地归档。");
      }
      await commitSyncPage({
        posts: page.posts,
        users: page.users,
        state: nextState,
      });
      previousRequestCursor = checkpoint.apiCursor;
      previousSyncedCountBefore = state.syncedCount;
      checkpoint = nextCheckpoint;
      state = nextState;
      seenCursors.add(nextCursor);
      await broadcast(state);
    }
    throw new Error(
      "同步页数超过安全上限，已暂停以避免 X cursor 异常导致无限请求。",
    );
  } catch (error) {
    state = {
      ...state,
      cursor: encodeCheckpoint(checkpoint),
      phase:
        error instanceof XRequestError && error.rateLimited
          ? "rate-limited"
          : "error",
      errorMessage: safeMessage(error),
    };
    await saveAndBroadcast(state);
  }
}

export function registerAppPort(port: chrome.runtime.Port): void {
  if (port.name !== APP_PORT_NAME) return;

  const onMessage = (message: unknown): void => {
    if (
      typeof message === "object" &&
      message !== null &&
      "type" in message &&
      message.type === "x-archive:keepalive"
    ) {
      // Receiving this heartbeat is sufficient to reset Chrome's service
      // worker idle timer; it intentionally has no application side effect.
    }
  };
  const onDisconnect = (): void => {
    ports.delete(port);
    port.onMessage.removeListener(onMessage);
    port.onDisconnect.removeListener(onDisconnect);
  };

  ports.add(port);
  port.onMessage.addListener(onMessage);
  port.onDisconnect.addListener(onDisconnect);
}

async function scheduleSync(
  requested: ArchiveCategory[],
  fullForCategory: (category: ArchiveCategory) => boolean,
  session: AuthSession,
  profile: AccountProfile,
): Promise<SyncStartResponse> {
  const states: SyncState[] = [];
  const pending: Array<{ category: ArchiveCategory; full: boolean }> = [];
  const claimed: ArchiveCategory[] = [];
  try {
    for (const item of requested) {
      if (running.has(item) || launching.has(item)) {
        const existing = await getSyncState(profile.id, item);
        if (existing) states.push(existing);
        continue;
      }
      launching.add(item);
      claimed.push(item);
      const existing = await getSyncState(profile.id, item);
      const currentProtocolRevision = syncProtocolRevision(item);
      const previousCheckpoint = existing
        ? decodeCheckpoint(existing.cursor, "incremental")
        : null;
      const protocolChanged = Boolean(
        previousCheckpoint &&
          requiresProtocolFullSync(
            previousCheckpoint.protocolRevision,
            currentProtocolRevision,
          ),
      );
      const requestedFull =
        fullForCategory(item) ||
        existing?.lastSyncedAt == null ||
        protocolChanged;
      const storedCheckpoint = existing
        ? decodeCheckpoint(
            existing.cursor,
            requestedFull ? "full" : "incremental",
          )
        : null;
      const effectiveFull =
        requestedFull ||
        Boolean(
          existing &&
            storedCheckpoint &&
            hasResumableFullCursor(
              existing.phase,
              storedCheckpoint.mode,
              storedCheckpoint.apiCursor,
            ),
        );
      const resumed = resumeCheckpoint(existing, effectiveFull);
      const checkpoint = {
        ...resumed.checkpoint,
        protocolRevision: currentProtocolRevision,
      };
      const connecting: SyncState = {
        ...(existing ??
          createState(profile.id, item, checkpoint, "connecting")),
        id: stateId(profile.id, item),
        ownerId: profile.id,
        category: item,
        cursor: encodeCheckpoint(checkpoint),
        phase: "connecting",
        syncedCount: resumed.syncedCount,
        errorMessage: undefined,
      };
      await saveAndBroadcast(connecting);
      states.push(connecting);
      pending.push({ category: item, full: effectiveFull });
    }

    if (pending.length > 0) {
      const batch = (async () => {
        for (const item of pending) {
          await syncCategory(item.category, item.full, session, profile);
        }
      })().finally(() => {
        for (const item of pending) running.delete(item.category);
      });
      for (const item of pending) running.set(item.category, batch);
      void batch;
    }

    return { accepted: pending.length > 0, states };
  } finally {
    for (const item of claimed) launching.delete(item);
  }
}

export async function startSync(
  category?: ArchiveCategory,
  full = false,
): Promise<SyncStartResponse> {
  const { session, profile } = await getVerifiedAuthContext();
  return scheduleSync(
    category ? [category] : ALL_CATEGORIES,
    () => full,
    session,
    profile,
  );
}

export async function resumeInterruptedSyncs(): Promise<void> {
  let context: { session: AuthSession; profile: AccountProfile };
  try {
    context = await getVerifiedAuthContext();
  } catch {
    return;
  }
  const interrupted: Array<{
    category: ArchiveCategory;
    full: boolean;
  }> = [];
  for (const category of ALL_CATEGORIES) {
    const state = await getSyncState(context.profile.id, category);
    if (state?.phase !== "syncing" && state?.phase !== "connecting") continue;
    const checkpoint = decodeCheckpoint(state.cursor, "incremental");
    interrupted.push({ category, full: checkpoint.mode === "full" });
  }
  if (interrupted.length > 0) {
    const fullByCategory = new Map(
      interrupted.map((item) => [item.category, item.full] as const),
    );
    await scheduleSync(
      interrupted.map((item) => item.category),
      (category) => fullByCategory.get(category) ?? false,
      context.session,
      context.profile,
    );
  }
}

export async function readSyncState(
  category: ArchiveCategory,
): Promise<SyncState | null> {
  const profile = await getActiveProfile();
  if (!profile) return null;
  return getSyncState(profile.id, category);
}
