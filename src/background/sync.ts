import {
  commitSyncPage,
  getActiveProfile,
  getCategoryCounts,
  getSyncState,
  putSyncState,
} from "../data/db";
import { APP_PORT_NAME, type SyncStartResponse } from "../shared/messages";
import type {
  AccountProfile,
  ArchiveCategory,
  AuthSession,
  SyncState,
} from "../shared/types";
import { requestTimelinePage, XRequestError } from "../x/client";
import {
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
} from "./syncCursor";

const ALL_CATEGORIES: ArchiveCategory[] = ["bookmark", "like", "following"];
const CHECKPOINT_PREFIX = "v1:";
const MAX_PAGES_PER_RUN = 10_000;
/**
 * X 会对短时间内的连续 GraphQL 翻页限流。此前页与页之间零间隔连发，
 * 几十页就足以触发 429，同步停在半途。这个间隔换取的是能跑完。
 */
const PAGE_INTERVAL_MS = 1_000;
const MAX_RUN_TIME_MS = 30 * 60 * 1_000;

interface SyncCheckpoint {
  mode: "full" | "incremental";
  apiCursor: string;
  boundary: string;
  nextBoundary: string;
  protocolRevision: string;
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
  let checkpoint = {
    ...resumed.checkpoint,
    protocolRevision: syncProtocolRevision(category),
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

  const pageSize = SYNC_PAGE_SIZE;
  const seenCursors = new Set<string>();
  const startedAt = Date.now();
  if (checkpoint.apiCursor) seenCursors.add(checkpoint.apiCursor);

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
      if (pageNumber > 0) await wait(PAGE_INTERVAL_MS);
      const payload = await requestTimelinePage(
        category,
        session,
        profile.id,
        checkpoint.apiCursor,
        pageSize,
      );
      const page = parseTimelinePage(payload, profile.id, category);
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
      const complete = syncPageIsTerminal({
        reachedPreviousData,
        cursorProgress,
        entryCount: page.sortIndexes.length,
      });

      if (complete) {
        const completedCheckpoint: SyncCheckpoint = {
          mode: "incremental",
          apiCursor: "",
          boundary:
            pageCheckpoint.nextBoundary || pageCheckpoint.boundary,
          nextBoundary: "",
          protocolRevision: syncProtocolRevision(category),
        };
        const completedState: SyncState = {
          ...state,
          syncedCount: nextSyncedCount,
          unavailableCount: nextUnavailableCount,
          cursor: encodeCheckpoint(completedCheckpoint),
          phase: "complete",
          lastSyncedAt: Date.now(),
          errorMessage: undefined,
        };
        if (!(await authContextIsCurrent(session, profile.id))) {
          throw new Error("X 账号已切换，本页数据未写入本地归档。");
        }
        await commitSyncPage({
          posts: page.posts,
          users: page.users,
          state: completedState,
        });
        state = completedState;
        checkpoint = completedCheckpoint;
        const stored = (await getCategoryCounts(profile.id))[category];
        console.info(
          `[x-archive] ${category} 同步结束：共 ${pageNumber + 1} 页、` +
            `X 累计返回 ${nextSyncedCount} 条、本地实存 ${stored} 条、` +
            `不可归档 ${nextUnavailableCount} 条` +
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
        item === "like" &&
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
