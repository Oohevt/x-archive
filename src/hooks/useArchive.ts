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
  type MediaFilter,
  type VideoDurationFilter,
} from "../data/filters";
import {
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
  isCursorKnown,
  resolveSelectedItem,
  shouldResetPagerOnCountChange,
} from "../components/pagerNavigation";
import {
  enterPreview,
  getDefaultArchiveViewMode,
  leavePreview,
} from "./archivePresentation";
import {
  createCategorySyncRequest,
  deriveSyncStatus,
  getCategorySyncState,
  shouldAutoSync,
  isCategorySyncRunning,
  type SyncStatusTone,
} from "./syncPresentation";
import {
  useArchiveConnection,
  useAuthRefresh,
} from "./useArchiveRuntime";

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

interface OwnerResult<T> {
  ownerId: string | null;
  value: T;
}

interface FilteredCountResult extends OwnerResult<number> {
  filterKey: string;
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
  /** 按媒体类型筛选推文；null 不筛。GIF 计入"视频"。 */
  setMediaFilter: (media: MediaFilter | null) => void;
  setVideoDuration: (duration: VideoDurationFilter | null) => void;
  /** 当前是否有生效的筛选条件，筛选后空态的展示依赖它。 */
  filtersActive: boolean;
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
  /** 跳到第 page 页（从 1 起），越界时收敛到边界。 */
  jumpToPage: (page: number) => void;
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
  statusTone: SyncStatusTone;
  errorMessage: string | null;
  connect: () => Promise<void>;
  /**
   * 同步当前分类。默认增量；传 { full: true } 强制全量——收尾时会清理
   * X 上已删除或已取消的记录，即"整理失效推文"。
   */
  sync: (options?: { full?: boolean }) => Promise<void>;
  removeItem: (item: ArchiveItem) => Promise<void>;
}

export function useArchive(): ArchiveController {
  const [category, setCategoryState] = useState<ArchiveCategory>("like");
  const [viewMode, setViewModeState] = useState<ViewMode>(() =>
    getDefaultArchiveViewMode("like"),
  );
  const [sortOrder, setSortOrderState] = useState<ArchiveSortOrder>("newest");
  const [filters, setFiltersState] = useState<ArchiveFilters>({});
  const [authorName, setAuthorName] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const [pageIndex, setPageIndex] = useState(0);
  const [pageCursors, setPageCursors] = useState<
    Array<CategoryPageCursor | undefined>
  >([undefined]);
  /**
   * 用 offset 定位的页码。游标只有顺序翻过才会留下，跳页落在没去过的
   * 页时没有游标可用，只能按 offset 扫；值为 null 表示当前页由游标定位。
   */
  const [offsetPage, setOffsetPage] = useState<number | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [seededProfile, setSeededProfile] = useState<AccountProfile | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isRequestingSync, setIsRequestingSync] = useState(false);
  /** 点过"整理失效推文"之后置位：让同步状态显示"整理中"而非"同步中"。 */
  const [tidyArmed, setTidyArmed] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  /** 因选中而自动切到预览之前的视图，收起预览时用于回退。 */
  const viewModeBeforePreviewRef = useRef<ViewMode | null>(null);
  /** 供筛选入口读取当前条件，避免把 filters 塞进每个 useCallback 的依赖。 */
  const filtersRef = useRef<ArchiveFilters>({});
  /** 自动连接与自动同步每次打开页面只尝试一次，不随焦点变化重复触发。 */
  const autoStartedRef = useRef(false);
  /** 用于判断归档条数是否变化，变化则作废已记录的翻页游标。 */
  const pagerCountRef = useRef<number | null>(null);

  const isExtension = isExtensionRuntimeAvailable();
  const { authStatus, refreshAuth } = useAuthRefresh(isExtension, setActionError);
  useArchiveConnection(isExtension);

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
  const filterKey = JSON.stringify([
    filters.range, filters.authorId, filters.search, filters.media, filters.videoDuration,
  ]);
  const pageCursor = filtering ? undefined : pageCursors[pageIndex];
  const locateByOffset = !filtering && offsetPage === pageIndex;
  const pageKey = `${ownerId ?? ""}:${category}:${sortOrder}:${filterKey}:${pageIndex}:${locateByOffset ? "offset" : pageCursor?.sortIndex ?? "start"}:${pageCursor?.id ?? "start"}`;
  const itemResult = useLiveQuery<
    PagedItemsResult,
    PagedItemsResult
  >(
    () => {
      const queryOwnerId = ownerId;
      if (!queryOwnerId) return Promise.resolve(EMPTY_PAGED_ITEMS_RESULT);
      return getCategoryItems(queryOwnerId, category, {
        limit: PAGE_SIZE,
        cursor: locateByOffset ? undefined : pageCursor,
        offset:
          filtering || locateByOffset ? pageIndex * PAGE_SIZE : 0,
        sortOrder,
        filters,
      }).then(
        (value) => ({ ownerId: queryOwnerId, pageKey, value }),
      );
    },
    [ownerId, category, sortOrder, pageKey, filtering, pageIndex, filters],
    EMPTY_PAGED_ITEMS_RESULT,
  );

  const countQueryKey = `${category}:${filterKey}`;
  const filteredCountResult = useLiveQuery<
    FilteredCountResult,
    FilteredCountResult
  >(
    () => {
      const queryOwnerId = ownerId;
      if (!queryOwnerId) {
        return Promise.resolve({ ownerId: "", filterKey: "", value: 0 });
      }
      return countCategoryItems(queryOwnerId, category, filters).then(
        (value) => ({
          ownerId: queryOwnerId,
          filterKey: countQueryKey,
          value,
        }),
      );
    },
    [ownerId, category, filterKey],
    { ownerId: "", filterKey: "", value: 0 },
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
    setOffsetPage(null);
    pagerCountRef.current = null;
  }, [ownerId]);

  useEffect(() => {
    pagerCountRef.current = null;
  }, [category]);

  useEffect(() => {
    if (isExtension) return;
    void seedDemoData()
      .then((profile) => {
        if (profile) setSeededProfile(profile);
      })
      // 开发期演示：?seed-bulk 注入数百条带视频的批量数据，供翻页与
      // 悬停预览在真实量级下检查。动态导入保持扩展构建不受影响。
      .then(() => import("../data/seedBulkDemo"))
      .then(({ seedBulkDemoIfRequested }) => seedBulkDemoIfRequested())
      .catch((error: unknown) => {
        setActionError(
          error instanceof Error ? error.message : "演示数据初始化失败。",
        );
      });
  }, [isExtension]);

  const selectedItem = useMemo(
    () => resolveSelectedItem(items, selectedId),
    [items, selectedId],
  );

  useEffect(() => {
    if (!selectedId || items.length === 0) return;
    if (!items.some((item) => item.id === selectedId)) {
      setSelectedId(null);
      setDetailOpen(false);
    }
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
  useEffect(() => {
    if (countResult.ownerId !== ownerId) return;
    if (shouldResetPagerOnCountChange(pagerCountRef.current, currentCount)) {
      setPageIndex(0);
      setPageCursors([undefined]);
      setOffsetPage(null);
    }
    pagerCountRef.current = currentCount;
  }, [ownerId, currentCount, countResult.ownerId]);
  /** 分页要按筛选后的条数算，否则会多出翻不到的空白页。 */
  const visibleCount =
    filteredCountResult.ownerId === ownerId &&
    filteredCountResult.filterKey === countQueryKey
      ? filteredCountResult.value
      : filtering
        ? 0
        : currentCount;
  /** 分页器按筛选后的条数算总页数，跳页越界时也用它收敛。 */
  const totalPages = Math.max(1, Math.ceil(visibleCount / PAGE_SIZE));
  const categorySyncState = getCategorySyncState(syncStates, category);
  const categoryIsRunning = isCategorySyncRunning(categorySyncState);
  const errorState =
    categorySyncState?.phase === "error" ? categorySyncState : null;
  const rateLimitedState =
    categorySyncState?.phase === "rate-limited" ? categorySyncState : null;
  const lastSyncedAt = categorySyncState?.lastSyncedAt ?? null;
  const isSyncing = isRequestingSync || categoryIsRunning;
  useEffect(() => {
    // 同步结束后解除"整理中"标记，下一次手动全量再置位。
    if (!isSyncing) setTidyArmed(false);
  }, [isSyncing]);
  const tidyRunning = tidyArmed && isSyncing;

  const { label: statusLabel, tone: statusTone } = deriveSyncStatus({
    isLoadingLocalArchive,
    isConnecting,
    isSyncing,
    hasCategoryError: errorState !== null,
    isRateLimited: rateLimitedState !== null,
    connected,
    canBrowseLocally,
    currentCount,
    lastSyncedAt,
    categoryState: categorySyncState,
    isTidying: tidyRunning,
    checkedCount: categorySyncState?.syncedCount ?? 0,
  });

  const setCategory = useCallback((nextCategory: ArchiveCategory) => {
    setCategoryState(nextCategory);
    setViewMode(getDefaultArchiveViewMode(nextCategory));
    // 作者与媒体筛选跨分类没有意义（关注没有媒体），换分类时一并清掉。
    setFiltersState((current) => {
      const next = { ...current };
      delete next.authorId;
      delete next.media;
      delete next.videoDuration;
      return next;
    });
    setAuthorName(null);
    setSelectedId(null);
    setDetailOpen(false);
    setPageIndex(0);
    setPageCursors([undefined]);
    setOffsetPage(null);
  }, []);

  /** 改变筛选条件会重排结果集，必须回到第一页并清掉已选中项。 */
  const setFilters = useCallback((next: ArchiveFilters) => {
    setFiltersState(next);
    setSelectedId(null);
    setDetailOpen(false);
    setPageIndex(0);
    setPageCursors([undefined]);
    setOffsetPage(null);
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

  /** 按媒体类型筛选：null 取消。GIF 归入"视频"。 */
  const setMediaFilter = useCallback(
    (media: MediaFilter | null) => {
      const next = { ...filtersRef.current };
      if (media) next.media = media;
      else delete next.media;
      if (media === "image") delete next.videoDuration;
      setFilters(next);
    },
    [setFilters],
  );

  const setVideoDuration = useCallback(
    (duration: VideoDurationFilter | null) => {
      const next = { ...filtersRef.current };
      if (duration) {
        next.videoDuration = duration;
        if (next.media === "image") delete next.media;
      } else {
        delete next.videoDuration;
      }
      setFilters(next);
    },
    [setFilters],
  );

  const setSortOrder = useCallback((nextOrder: ArchiveSortOrder) => {
    setSortOrderState(nextOrder);
    setSelectedId(null);
    setDetailOpen(false);
    setPageIndex(0);
    setPageCursors([undefined]);
    setOffsetPage(null);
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
    const target = Math.max(0, pageIndex - 1);
    // 跳页落到的页可能没有游标，往回走一步也未必有；没有就继续 offset。
    setOffsetPage(isCursorKnown(pageCursors, target) ? null : target);
    setPageIndex(target);
    setSelectedId(null);
    setDetailOpen(false);
  }, [pageCursors, pageIndex]);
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
    // 下一页的游标刚由当前页末条生成，必然走游标定位。
    setOffsetPage(null);
    setPageIndex((index) => index + 1);
    setSelectedId(null);
    setDetailOpen(false);
  }, [items, pageIndex]);

  /** 输入页码直接跳转。没去过的页没有游标，改用 offset 定位。 */
  const jumpToPage = useCallback(
    (page: number) => {
      const target =
        Math.min(Math.max(page, 1), Math.max(1, totalPages)) - 1;
      if (target === pageIndex) return;
      setOffsetPage(isCursorKnown(pageCursors, target) ? null : target);
      setPageIndex(target);
      setSelectedId(null);
      setDetailOpen(false);
    },
    [pageCursors, pageIndex, totalPages],
  );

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
    // 连接状态统一由 useAuthRefresh 持有，这里拉一次让它反映到 UI。
    await refreshAuth();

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
  }, [isExtension, refreshAuth]);

  useEffect(() => {
    void autoStart();
  }, [autoStart]);

  const sync = useCallback(async (options?: { full?: boolean }) => {
    if (!isExtension || !connected || isRequestingSync) return;
    setIsRequestingSync(true);
    setActionError(null);
    try {
      const response = await sendExtensionMessage<SyncStartResponse>({
        ...createCategorySyncRequest(category, currentCount, {
          forceFull: options?.full === true,
          lastFullSyncedAt: categorySyncState?.lastFullSyncedAt,
        }),
      });
      if (!response.ok) throw new Error(response.error);
      if (!response.data.accepted) {
        throw new Error("当前已有同步任务正在运行。");
      }
      if (options?.full) setTidyArmed(true);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "同步启动失败。");
    } finally {
      setIsRequestingSync(false);
    }
  }, [
    category,
    categorySyncState,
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
        ownerId: item.ownerId,
      });
      if (!response.ok) throw new Error(response.error);
      if (selectedIdRef.current === item.id) {
        setSelectedId(null);
        setDetailOpen(false);
      }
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
    setMediaFilter,
    setVideoDuration,
    filtersActive: filtering,
    authorName,
    visibleCount,
    items,
    currentPage: pageIndex + 1,
    totalPages,
    hasPreviousPage: pageIndex > 0,
    hasNextPage: (pageIndex + 1) * PAGE_SIZE < visibleCount,
    previousPage,
    nextPage,
    jumpToPage,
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
