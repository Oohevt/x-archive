import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";

import {
  archiveDb,
  getCategoryCounts,
  getCategoryItems,
  getActiveProfile,
  seedDemoData,
  upsertPosts,
  type ArchiveSortOrder,
  type CategoryPageCursor,
} from "../data/db";
import { parseTwillotLikesJsonl } from "../data/twillotImport";
import {
  APP_PORT_NAME,
  isExtensionRuntimeAvailable,
  sendExtensionMessage,
  type AuthStatusResponse,
  type SyncStartResponse,
} from "../shared/messages";
import type {
  AccountProfile,
  ArchiveCategory,
  ArchiveItem,
  CategoryCounts,
  SyncState,
  ViewMode,
} from "../shared/types";
import { removeActionEntityId } from "../components/removeAction";
import { getDefaultArchiveViewMode } from "./archivePresentation";
import {
  createCategorySyncRequest,
  formatCategorySyncProgress,
  formatUnavailableNote,
  getCategorySyncState,
  isCategorySyncRunning,
} from "./syncPresentation";

const EMPTY_COUNTS: CategoryCounts = {
  bookmark: 0,
  like: 0,
  following: 0,
};

const PAGE_SIZE = 100;
const PORT_HEARTBEAT_MS = 22_000;
const PORT_RECONNECT_MS = 1_500;

interface OwnerResult<T> {
  ownerId: string | null;
  value: T;
}

const EMPTY_ITEMS_RESULT: OwnerResult<ArchiveItem[]> = {
  ownerId: null,
  value: [],
};

interface PagedItemsResult extends OwnerResult<ArchiveItem[]> {
  pageKey: string;
}

const EMPTY_PAGED_ITEMS_RESULT: PagedItemsResult = {
  ...EMPTY_ITEMS_RESULT,
  pageKey: "",
};

const EMPTY_COUNTS_RESULT: OwnerResult<CategoryCounts> = {
  ownerId: null,
  value: EMPTY_COUNTS,
};

const EMPTY_SYNC_STATES_RESULT: OwnerResult<SyncState[]> = {
  ownerId: null,
  value: [],
};

export interface ArchiveController {
  category: ArchiveCategory;
  setCategory: (category: ArchiveCategory) => void;
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;
  sortOrder: ArchiveSortOrder;
  setSortOrder: (order: ArchiveSortOrder) => void;
  items: ArchiveItem[];
  currentPage: number;
  totalPages: number;
  hasPreviousPage: boolean;
  hasNextPage: boolean;
  previousPage: () => void;
  nextPage: () => void;
  selectedItem: ArchiveItem | null;
  selectItem: (item: ArchiveItem) => void;
  detailOpen: boolean;
  closeDetail: () => void;
  counts: CategoryCounts;
  profile: AccountProfile | null;
  canBrowseLocally: boolean;
  connected: boolean;
  isExtension: boolean;
  isConnecting: boolean;
  isImporting: boolean;
  isLoadingLocalArchive: boolean;
  isSyncing: boolean;
  syncStates: SyncState[];
  statusLabel: string;
  statusTone: "success" | "working" | "error" | "idle";
  errorMessage: string | null;
  connect: () => Promise<void>;
  sync: () => Promise<void>;
  importTwillotLikes: (file: File) => Promise<void>;
  removeItem: (item: ArchiveItem) => Promise<void>;
}

export function useArchive(): ArchiveController {
  const isExtension = isExtensionRuntimeAvailable();
  const [category, setCategoryState] = useState<ArchiveCategory>("bookmark");
  const [viewMode, setViewMode] = useState<ViewMode>(() =>
    getDefaultArchiveViewMode("bookmark"),
  );
  const [sortOrder, setSortOrderState] = useState<ArchiveSortOrder>("newest");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageCursors, setPageCursors] = useState<
    Array<CategoryPageCursor | undefined>
  >([undefined]);
  const [detailOpen, setDetailOpen] = useState(false);
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [seededProfile, setSeededProfile] = useState<AccountProfile | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [isRequestingSync, setIsRequestingSync] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const authRequestRef = useRef(0);

  const storedProfile = useLiveQuery<
    AccountProfile | null,
    AccountProfile | null | undefined
  >(() => getActiveProfile(), [], undefined);
  // The active profile in IndexedDB is the durable owner of local data. The
  // transient auth response is only used to decide whether syncing is allowed.
  const profile = storedProfile ?? (!isExtension ? seededProfile : null);
  const ownerId = profile?.id ?? null;

  const pageCursor = pageCursors[pageIndex];
  const pageKey = `${ownerId ?? ""}:${category}:${sortOrder}:${pageIndex}:${pageCursor?.sortIndex ?? "start"}:${pageCursor?.id ?? "start"}`;
  const itemResult = useLiveQuery<
    PagedItemsResult,
    PagedItemsResult
  >(
    () => {
      const queryOwnerId = ownerId;
      if (!queryOwnerId) return Promise.resolve(EMPTY_PAGED_ITEMS_RESULT);
      return getCategoryItems(queryOwnerId, category, {
        limit: PAGE_SIZE,
        cursor: pageCursor,
        sortOrder,
      }).then(
        (value) => ({ ownerId: queryOwnerId, pageKey, value }),
      );
    },
    [ownerId, category, sortOrder, pageKey],
    EMPTY_PAGED_ITEMS_RESULT,
  );

  const countResult = useLiveQuery<
    OwnerResult<CategoryCounts>,
    OwnerResult<CategoryCounts>
  >(
    () => {
      const queryOwnerId = ownerId;
      if (!queryOwnerId) return Promise.resolve(EMPTY_COUNTS_RESULT);
      return getCategoryCounts(queryOwnerId).then((value) => ({
        ownerId: queryOwnerId,
        value,
      }));
    },
    [ownerId],
    EMPTY_COUNTS_RESULT,
  );

  const syncStateResult = useLiveQuery<
    OwnerResult<SyncState[]>,
    OwnerResult<SyncState[]>
  >(
    () => {
      const queryOwnerId = ownerId;
      if (!queryOwnerId) return Promise.resolve(EMPTY_SYNC_STATES_RESULT);
      return archiveDb.syncStates
        .where("ownerId")
        .equals(queryOwnerId)
        .toArray()
        .then((value) => ({ ownerId: queryOwnerId, value }));
    },
    [ownerId],
    EMPTY_SYNC_STATES_RESULT,
  );

  // useLiveQuery retains its previous value while dependencies change. Never
  // expose a previous account's rows or counters during that transition.
  const items =
    itemResult.ownerId === ownerId && itemResult.pageKey === pageKey
      ? itemResult.value
      : [];
  const counts = countResult.ownerId === ownerId
    ? countResult.value
    : EMPTY_COUNTS;
  const syncStates = syncStateResult.ownerId === ownerId
    ? syncStateResult.value
    : [];
  const isLoadingLocalArchive = isExtension && (
    storedProfile === undefined ||
    (ownerId !== null && (
      countResult.ownerId !== ownerId ||
      itemResult.ownerId !== ownerId ||
      itemResult.pageKey !== pageKey
    ))
  );

  useEffect(() => {
    setSelectedId(null);
    setDetailOpen(false);
    setPageIndex(0);
    setPageCursors([undefined]);
  }, [ownerId]);

  useEffect(() => {
    if (isExtension) return;
    void seedDemoData()
      .then((profile) => {
        if (profile) setSeededProfile(profile);
      })
      .catch((error: unknown) => {
        setActionError(
          error instanceof Error ? error.message : "演示数据初始化失败。",
        );
      });
  }, [isExtension]);

  useEffect(() => {
    if (!isExtension) return;

    let disposed = false;
    let port: chrome.runtime.Port | null = null;
    let heartbeatTimer: number | null = null;
    let reconnectTimer: number | null = null;

    const clearHeartbeat = () => {
      if (heartbeatTimer !== null) window.clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    };

    const scheduleReconnect = () => {
      if (disposed || reconnectTimer !== null) return;
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        connectPort();
      }, PORT_RECONNECT_MS);
    };

    const connectPort = () => {
      if (disposed) return;
      try {
        const nextPort = chrome.runtime.connect({ name: APP_PORT_NAME });
        port = nextPort;
        const progressListener = () => {
          // Progress is persisted in IndexedDB and rendered by useLiveQuery.
        };
        const disconnectListener = () => {
          void chrome.runtime.lastError;
          clearHeartbeat();
          nextPort.onMessage.removeListener(progressListener);
          nextPort.onDisconnect.removeListener(disconnectListener);
          if (port === nextPort) port = null;
          scheduleReconnect();
        };

        nextPort.onMessage.addListener(progressListener);
        nextPort.onDisconnect.addListener(disconnectListener);
        nextPort.postMessage({ type: "x-archive:keepalive" });
        heartbeatTimer = window.setInterval(() => {
          try {
            nextPort.postMessage({ type: "x-archive:keepalive" });
          } catch {
            clearHeartbeat();
            scheduleReconnect();
          }
        }, PORT_HEARTBEAT_MS);
      } catch {
        port = null;
        scheduleReconnect();
      }
    };

    connectPort();

    return () => {
      disposed = true;
      clearHeartbeat();
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (port) {
        try {
          port.disconnect();
        } catch {
          // The service worker may already have closed the port during reload.
        }
      }
    };
  }, [isExtension]);

  const refreshAuth = useCallback(async () => {
    if (!isExtension) return;
    const requestId = ++authRequestRef.current;
    try {
      const response = await sendExtensionMessage<AuthStatusResponse>({
        type: "auth:get-status",
      });
      if (requestId !== authRequestRef.current) return;
      if (response.ok) {
        setAuthStatus(response.data);
        setActionError(null);
      } else {
        setActionError(response.error);
      }
    } catch (error) {
      if (requestId !== authRequestRef.current) return;
      setAuthStatus(null);
      setActionError(
        error instanceof Error ? error.message : "无法读取 X 连接状态。",
      );
    }
  }, [isExtension]);

  useEffect(() => {
    void refreshAuth();
    if (!isExtension) return;

    const handleFocus = () => void refreshAuth();
    const handleVisibility = () => {
      if (document.visibilityState === "visible") void refreshAuth();
    };

    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      authRequestRef.current += 1;
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [isExtension, refreshAuth]);

  const selectedItem = useMemo(() => {
    if (items.length === 0) return null;
    return items.find((item) => item.id === selectedId) ?? items[0];
  }, [items, selectedId]);

  const connected = isExtension
    ? Boolean(
        authStatus?.connected &&
          profile &&
          authStatus.profile?.id === profile.id,
      )
    : Boolean(profile);
  const canBrowseLocally = Boolean(profile);
  const currentCount = counts[category];
  const categorySyncState = getCategorySyncState(syncStates, category);
  const categoryIsRunning = isCategorySyncRunning(categorySyncState);
  const errorState =
    categorySyncState?.phase === "error" ? categorySyncState : null;
  const rateLimitedState =
    categorySyncState?.phase === "rate-limited" ? categorySyncState : null;
  const lastSyncedAt = categorySyncState?.lastSyncedAt ?? null;
  const isSyncing = isRequestingSync || categoryIsRunning;

  let statusLabel = "等待连接";
  let statusTone: ArchiveController["statusTone"] = "idle";
  const formattedCount = currentCount.toLocaleString("zh-CN");
  if (isLoadingLocalArchive) {
    statusLabel = "正在读取本地归档";
    statusTone = "working";
  } else if (isImporting) {
    statusLabel = "正在导入 Twillot";
    statusTone = "working";
  } else if (isConnecting) {
    statusLabel = "正在连接";
    statusTone = "working";
  } else if (isSyncing) {
    statusLabel = formatCategorySyncProgress(currentCount);
    statusTone = "working";
  } else if (errorState) {
    statusLabel = "同步失败";
    statusTone = "error";
  } else if (rateLimitedState) {
    statusLabel = "稍后重试";
    statusTone = "error";
  } else if (connected && (lastSyncedAt || currentCount > 0)) {
    const note = formatUnavailableNote(categorySyncState);
    statusLabel = note
      ? `已同步 · ${formattedCount}（另有 ${note}）`
      : `已同步 · ${formattedCount}`;
    statusTone = "success";
  } else if (connected) {
    statusLabel = `已连接 · ${formattedCount}`;
    statusTone = "success";
  } else if (canBrowseLocally) {
    statusLabel = `仅本地 · ${formattedCount}`;
  }

  const setCategory = useCallback((nextCategory: ArchiveCategory) => {
    setCategoryState(nextCategory);
    setViewMode(getDefaultArchiveViewMode(nextCategory));
    setSelectedId(null);
    setDetailOpen(false);
    setPageIndex(0);
    setPageCursors([undefined]);
  }, []);

  const setSortOrder = useCallback((nextOrder: ArchiveSortOrder) => {
    setSortOrderState(nextOrder);
    setSelectedId(null);
    setDetailOpen(false);
    setPageIndex(0);
    setPageCursors([undefined]);
  }, []);

  const selectItem = useCallback((item: ArchiveItem) => {
    setSelectedId(item.id);
    setDetailOpen(true);
  }, []);

  const closeDetail = useCallback(() => setDetailOpen(false), []);
  const previousPage = useCallback(() => {
    setPageIndex((index) => Math.max(0, index - 1));
    setSelectedId(null);
    setDetailOpen(false);
  }, []);
  const nextPage = useCallback(() => {
    const lastItem = items.at(-1);
    if (!lastItem) return;
    const nextCursor: CategoryPageCursor = {
      sortIndex: lastItem.sortIndex,
      createdAt: lastItem.createdAt,
      id: lastItem.id,
    };
    setPageCursors((cursors) => {
      const next = cursors.slice(0, pageIndex + 1);
      next[pageIndex + 1] = nextCursor;
      return next;
    });
    setPageIndex((index) => index + 1);
    setSelectedId(null);
    setDetailOpen(false);
  }, [items, pageIndex]);

  const connect = useCallback(async () => {
    if (!isExtension) return;
    setIsConnecting(true);
    setActionError(null);
    try {
      const response = await sendExtensionMessage({ type: "auth:begin" });
      if (!response.ok) throw new Error(response.error);
      await refreshAuth();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "连接 X 失败。");
    } finally {
      setIsConnecting(false);
    }
  }, [isExtension, refreshAuth]);

  const sync = useCallback(async () => {
    if (!isExtension || !connected || isRequestingSync || isImporting) return;
    setIsRequestingSync(true);
    setActionError(null);
    try {
      const response = await sendExtensionMessage<SyncStartResponse>({
        ...createCategorySyncRequest(category, currentCount),
      });
      if (!response.ok) throw new Error(response.error);
      if (!response.data.accepted) {
        throw new Error("当前已有同步任务正在运行。");
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "同步启动失败。");
    } finally {
      setIsRequestingSync(false);
    }
  }, [
    category,
    connected,
    currentCount,
    isExtension,
    isImporting,
    isRequestingSync,
  ]);

  const importTwillotLikes = useCallback(async (file: File) => {
    if (!profile || isImporting) return;
    setIsImporting(true);
    setActionError(null);
    try {
      if (file.size > 100 * 1024 * 1024) {
        throw new Error("Twillot 数据文件超过 100 MB，已停止导入。");
      }
      const result = parseTwillotLikesJsonl(await file.text(), profile.id);
      if (result.posts.length === 0) {
        const detail = result.otherAccountLikes > 0
          ? `备份中有 ${result.otherAccountLikes.toLocaleString("zh-CN")} 条其他账号点赞。`
          : "文件中没有点赞记录。";
        throw new Error(`未找到当前 X 账号的 Twillot 点赞。${detail}`);
      }
      await upsertPosts(result.posts);
      setCategoryState("like");
      setViewMode(getDefaultArchiveViewMode("like"));
      setSelectedId(null);
      setDetailOpen(false);
      setPageIndex(0);
      setPageCursors([undefined]);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Twillot 导入失败。");
    } finally {
      setIsImporting(false);
    }
  }, [isImporting, profile]);

  /**
   * 在 X 上取消收藏/点赞/关注，成功后本地记录由后台删除。抛出的错误交给
   * 详情面板就地显示——它比全局错误条更贴近用户刚点的那个按钮。
   */
  const removeItem = useCallback(
    async (item: ArchiveItem) => {
      const response = await sendExtensionMessage<undefined>({
        type: "item:remove",
        category: item.category,
        entityId: removeActionEntityId(item),
      });
      if (!response.ok) throw new Error(response.error);
      setSelectedId(null);
      setDetailOpen(false);
    },
    [],
  );

  return {
    category,
    setCategory,
    viewMode,
    setViewMode,
    sortOrder,
    setSortOrder,
    items,
    currentPage: pageIndex + 1,
    totalPages: Math.max(1, Math.ceil(counts[category] / PAGE_SIZE)),
    hasPreviousPage: pageIndex > 0,
    hasNextPage: (pageIndex + 1) * PAGE_SIZE < counts[category],
    previousPage,
    nextPage,
    selectedItem,
    selectItem,
    detailOpen,
    closeDetail,
    counts: profile ? counts : EMPTY_COUNTS,
    profile,
    canBrowseLocally,
    connected,
    isExtension,
    isConnecting,
    isImporting,
    isLoadingLocalArchive,
    isSyncing,
    syncStates,
    statusLabel,
    statusTone,
    errorMessage:
      actionError ?? errorState?.errorMessage ?? rateLimitedState?.errorMessage ?? null,
    connect,
    sync,
    importTwillotLikes,
    removeItem,
  };
}
