import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";

import {
  archiveDb,
  countCategoryItems,
  getCategoryCounts,
  getCategoryItems,
  getActiveProfile,
  seedDemoData,
  type ArchiveSortOrder,
  type CategoryPageCursor,
} from "../data/db";
import {
  hasActiveFilters,
  type ArchiveFilters,
  type DateRangePreset,
} from "../data/filters";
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
import {
  enterPreview,
  getDefaultArchiveViewMode,
  leavePreview,
} from "./archivePresentation";
import {
  createCategorySyncRequest,
  formatCategorySyncProgress,
  formatUnavailableNote,
  getCategorySyncState,
  shouldAutoSync,
  isCategorySyncRunning,
} from "./syncPresentation";

const EMPTY_COUNTS: CategoryCounts = {
  bookmark: 0,
  like: 0,
  following: 0,
};

const ALL_SYNC_CATEGORIES: readonly ArchiveCategory[] = [
  "like",
  "bookmark",
  "following",
];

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
  filters: ArchiveFilters;
  setFilters: (filters: ArchiveFilters) => void;
  setDateRange: (range: DateRangePreset) => void;
  setAuthorFilter: (author: { id: string; name: string } | null) => void;
  setSearch: (search: string) => void;
  /** 当前作者筛选的显示名，未筛选时为 null。 */
  authorName: string | null;
  /** 当前筛选下的条数，用于分页与结果提示。 */
  visibleCount: number;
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
  isLoadingLocalArchive: boolean;
  isSyncing: boolean;
  syncStates: SyncState[];
  statusLabel: string;
  statusTone: "success" | "working" | "error" | "idle";
  errorMessage: string | null;
  connect: () => Promise<void>;
  sync: () => Promise<void>;
  removeItem: (item: ArchiveItem) => Promise<void>;
}

export function useArchive(): ArchiveController {
  const isExtension = isExtensionRuntimeAvailable();
  const [category, setCategoryState] = useState<ArchiveCategory>("like");
  const [viewMode, setViewModeState] = useState<ViewMode>(() =>
    getDefaultArchiveViewMode("like"),
  );
  const [sortOrder, setSortOrderState] = useState<ArchiveSortOrder>("newest");
  const [filters, setFiltersState] = useState<ArchiveFilters>({});
  const [authorName, setAuthorName] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageCursors, setPageCursors] = useState<
    Array<CategoryPageCursor | undefined>
  >([undefined]);
  const [detailOpen, setDetailOpen] = useState(false);
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [seededProfile, setSeededProfile] = useState<AccountProfile | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isRequestingSync, setIsRequestingSync] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const authRequestRef = useRef(0);
  /** 因选中而自动切到预览之前的视图，收起预览时用于回退。 */
  const viewModeBeforePreviewRef = useRef<ViewMode | null>(null);
  /** 供筛选入口读取当前条件，避免把 filters 塞进每个 useCallback 的依赖。 */
  const filtersRef = useRef<ArchiveFilters>({});
  /** 自动连接与自动同步每次打开页面只尝试一次，不随焦点变化重复触发。 */
  const autoStartedRef = useRef(false);

  const storedProfile = useLiveQuery<
    AccountProfile | null,
    AccountProfile | null | undefined
  >(() => getActiveProfile(), [], undefined);
  // The active profile in IndexedDB is the durable owner of local data. The
  // transient auth response is only used to decide whether syncing is allowed.
  const profile = storedProfile ?? (!isExtension ? seededProfile : null);
  const ownerId = profile?.id ?? null;

  filtersRef.current = filters;
  const filtering = hasActiveFilters(filters);
  const filterKey = `${filters.range ?? "all"}:${filters.authorId ?? ""}:${filters.search ?? ""}`;
  const pageCursor = filtering ? undefined : pageCursors[pageIndex];
  const pageKey = `${ownerId ?? ""}:${category}:${sortOrder}:${filterKey}:${pageIndex}:${pageCursor?.sortIndex ?? "start"}:${pageCursor?.id ?? "start"}`;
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
        offset: filtering ? pageIndex * PAGE_SIZE : 0,
        sortOrder,
        filters,
      }).then(
        (value) => ({ ownerId: queryOwnerId, pageKey, value }),
      );
    },
    [ownerId, category, sortOrder, pageKey, filtering, pageIndex, filters],
    EMPTY_PAGED_ITEMS_RESULT,
  );

  const filteredCountResult = useLiveQuery<OwnerResult<number>, OwnerResult<number>>(
    () => {
      const queryOwnerId = ownerId;
      if (!queryOwnerId) return Promise.resolve({ ownerId: "", value: 0 });
      return countCategoryItems(queryOwnerId, category, filters).then(
        (value) => ({ ownerId: queryOwnerId, value }),
      );
    },
    [ownerId, category, filterKey],
    { ownerId: "", value: 0 },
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
  /** 分页要按筛选后的条数算，否则会多出翻不到的空白页。 */
  const visibleCount =
    filteredCountResult.ownerId === ownerId
      ? filteredCountResult.value
      : currentCount;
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
    // 作者筛选跨分类没有意义，换分类时一并清掉。
    setFiltersState((current) => {
      const next = { ...current };
      delete next.authorId;
      return next;
    });
    setAuthorName(null);
    setSelectedId(null);
    setDetailOpen(false);
    setPageIndex(0);
    setPageCursors([undefined]);
  }, []);

  /** 改变筛选条件会重排结果集，必须回到第一页并清掉已选中项。 */
  const setFilters = useCallback((next: ArchiveFilters) => {
    setFiltersState(next);
    setSelectedId(null);
    setDetailOpen(false);
    setPageIndex(0);
    setPageCursors([undefined]);
  }, []);

  /**
   * 只看某个作者。传 null 取消。作者名一并记下：筛选条上要显示是谁，
   * 而结果集里未必还有该作者的记录可供反查（比如又叠加了时间范围）。
   */
  const setAuthorFilter = useCallback(
    (author: { id: string; name: string } | null) => {
      const next = { ...filtersRef.current };
      if (author) {
        next.authorId = author.id;
        setAuthorName(author.name);
      } else {
        delete next.authorId;
        setAuthorName(null);
      }
      setFilters(next);
    },
    [setFilters],
  );

  const setSearch = useCallback(
    (search: string) => {
      const next = { ...filtersRef.current };
      if (search.trim()) next.search = search;
      else delete next.search;
      setFilters(next);
    },
    [setFilters],
  );

  const setDateRange = useCallback(
    (range: DateRangePreset) => {
      setFilters({ ...filtersRef.current, range });
    },
    [setFilters],
  );

  const setSortOrder = useCallback((nextOrder: ArchiveSortOrder) => {
    setSortOrderState(nextOrder);
    setSelectedId(null);
    setDetailOpen(false);
    setPageIndex(0);
    setPageCursors([undefined]);
  }, []);

  /**
   * 手动切换视图会作废已记住的来路：用户自己选定了当前视图，之后收起预览
   * 不应再把他跳回更早之前的那个。
   */
  const setViewMode = useCallback((mode: ViewMode) => {
    viewModeBeforePreviewRef.current = null;
    setViewModeState(mode);
  }, []);

  /**
   * 收起预览，回到进入预览之前的视图。
   *
   * 只有"因为选中而自动切到预览"的情况才需要回退：关注分类默认就是预览，
   * 此时没有来路，收起后应留在原地而不是被踢到列表。
   */
  const closeDetail = useCallback(() => {
    setDetailOpen(false);
    // 在更新函数之外计算：StrictMode 会重复执行 updater，在里面改 ref
    // 会把记住的来路清掉，回退就失效了。
    const next = leavePreview(viewMode, viewModeBeforePreviewRef.current);
    viewModeBeforePreviewRef.current = next.remembered;
    setViewModeState(next.viewMode);
  }, [viewMode]);

  const selectItem = useCallback(
    (item: ArchiveItem) => {
      // 再次点击当前选中项即收起预览，与"点击进入"互为反向操作。
      if (selectedId === item.id && detailOpen) {
        closeDetail();
        return;
      }
      setSelectedId(item.id);
      setDetailOpen(true);
      const next = enterPreview(viewMode, viewModeBeforePreviewRef.current);
      viewModeBeforePreviewRef.current = next.remembered;
      setViewModeState(next.viewMode);
    },
    [closeDetail, detailOpen, selectedId, viewMode],
  );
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

  /*
   * 打开归档页时自动连接并同步，省掉每次两次点击。
   *
   * 三道约束：
   * 1. 每次打开只跑一次。刷新连接状态还挂在 focus 与 visibilitychange 上，
   *    不加这道会变成切一次标签页就同步一次。
   * 2. 距上次同步不足冷却时间就跳过。反复开关页面不该把 X 的配额打光。
   * 3. 后台连接失败不报错，安静退回手动——最常见的原因是当前浏览器没有
   *    登录 x.com，那不是错误。
   */
  const autoStart = useCallback(async () => {
    if (!isExtension || autoStartedRef.current) return;
    autoStartedRef.current = true;

    let status = await sendExtensionMessage<AuthStatusResponse>({
      type: "auth:get-status",
    });
    if (status.ok && !status.data.connected) {
      const connected = await sendExtensionMessage<boolean>({
        type: "auth:auto-connect",
      });
      if (!connected.ok || !connected.data) return;
      status = await sendExtensionMessage<AuthStatusResponse>({
        type: "auth:get-status",
      });
    }
    if (!status.ok || !status.data.connected) return;
    setAuthStatus(status.data);

    const states = await Promise.all(
      ALL_SYNC_CATEGORIES.map((item) =>
        sendExtensionMessage<SyncState | null>({
          type: "sync:get-state",
          category: item,
        }),
      ),
    );
    const lastSyncedAt = states.map((response) =>
      response.ok ? response.data?.lastSyncedAt : 0,
    );
    if (!shouldAutoSync(lastSyncedAt)) return;

    // 不带 category：自动同步覆盖三个分类，而手动按钮只同步当前分类。
    await sendExtensionMessage<SyncStartResponse>({ type: "sync:start" });
  }, [isExtension]);

  useEffect(() => {
    void autoStart();
  }, [autoStart]);

  const sync = useCallback(async () => {
    if (!isExtension || !connected || isRequestingSync) return;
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
    isRequestingSync,
  ]);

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
    filters,
    setFilters,
    setDateRange,
    setAuthorFilter,
    setSearch,
    authorName,
    visibleCount,
    items,
    currentPage: pageIndex + 1,
    totalPages: Math.max(1, Math.ceil(visibleCount / PAGE_SIZE)),
    hasPreviousPage: pageIndex > 0,
    hasNextPage: (pageIndex + 1) * PAGE_SIZE < visibleCount,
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
    isLoadingLocalArchive,
    isSyncing,
    syncStates,
    statusLabel,
    statusTone,
    errorMessage:
      actionError ?? errorState?.errorMessage ?? rateLimitedState?.errorMessage ?? null,
    connect,
    sync,
    removeItem,
  };
}
