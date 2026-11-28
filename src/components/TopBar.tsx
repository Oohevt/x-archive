import {
  ArrowDownUp,
  Eraser,
  Grid2X2,
  Images,
  List,
  RefreshCw,
} from "lucide-react";

import type { ArchiveSortOrder } from "../data/db";
import { DateRangeFilter } from "./DateRangeFilter";
import { MediaTypeFilter, VideoDurationFilterControl } from "./MediaTypeFilter";
import { SearchBox } from "./SearchBox";
import type { DateRangePreset, MediaFilter, VideoDurationFilter } from "../data/filters";
import type { ArchiveCategory, ViewMode } from "../shared/types";

const TITLES: Record<ArchiveCategory, string> = {
  bookmark: "书签",
  like: "点赞",
  following: "关注",
};

interface TopBarProps {
  category: ArchiveCategory;
  connected: boolean;
  isConnecting: boolean;
  isLoadingLocalArchive: boolean;
  isSyncing: boolean;
  statusLabel: string;
  statusTone: "success" | "working" | "error" | "idle";
  viewMode: ViewMode;
  sortOrder: ArchiveSortOrder;
  errorMessage: string | null;
  onConnect: () => void;
  onSync: () => void;
  /** 整理失效推文：全量核对归档并移除 X 上已删除的推文。 */
  onTidyPosts: () => void;
  search: string;
  onSearchChange: (next: string) => void;
  dateRange: DateRangePreset;
  onDateRangeChange: (next: DateRangePreset) => void;
  /** 媒体类型筛选；null 表示不筛。关注分类没有媒体，控件不渲染。 */
  mediaFilter: MediaFilter | null;
  onMediaFilterChange: (next: MediaFilter | null) => void;
  videoDuration: VideoDurationFilter | null;
  onVideoDurationChange: (next: VideoDurationFilter | null) => void;
  onSortOrderChange: (order: ArchiveSortOrder) => void;
  onViewModeChange: (mode: ViewMode) => void;
}

export function TopBar({
  category,
  connected,
  isConnecting,
  isLoadingLocalArchive,
  isSyncing,
  statusLabel,
  statusTone,
  viewMode,
  sortOrder,
  errorMessage,
  onConnect,
  onSync,
  onTidyPosts,
  search,
  onSearchChange,
  dateRange,
  onDateRangeChange,
  mediaFilter,
  onMediaFilterChange,
  videoDuration,
  onVideoDurationChange,
  onSortOrderChange,
  onViewModeChange,
}: TopBarProps) {

  return (
    <header className="topbar">
      <h1>{TITLES[category]}</h1>

      <SearchBox value={search} onChange={onSearchChange} />

      <div className="topbar__actions">
        <span className="sync-status-copy">
          <span
            className={`sync-status sync-status--${statusTone}`}
            title={errorMessage ?? statusLabel}
          >
            <i aria-hidden="true" />
            {/* 溢出省略挂在文案上：容器被压缩时状态缩成省略号而非压到相邻控件。 */}
            <span className="sync-status__label">{statusLabel}</span>
          </span>
          {errorMessage ? (
            <small className="sync-error-message" role="alert">
              {errorMessage}
            </small>
          ) : null}
        </span>
        <DateRangeFilter value={dateRange} onChange={onDateRangeChange} />
        {category !== "following" ? (
          <>
            <MediaTypeFilter value={mediaFilter} onChange={onMediaFilterChange} />
            <VideoDurationFilterControl value={videoDuration} onChange={onVideoDurationChange} />
          </>
        ) : null}
        {category !== "following" ? (
          <button
            className="sort-button"
            type="button"
            onClick={() => onSortOrderChange(
              sortOrder === "newest" ? "oldest" : "newest",
            )}
            aria-label={`时间排序：${sortOrder === "newest" ? "最新优先" : "最早优先"}，点击切换`}
            title={`当前${sortOrder === "newest" ? "最新优先" : "最早优先"}，点击切换`}
          >
            <ArrowDownUp size={18} strokeWidth={1.9} />
            <span>{sortOrder === "newest" ? "最新优先" : "最早优先"}</span>
          </button>
        ) : null}
        {connected && category !== "following" ? (
          <button
            className="sort-button"
            type="button"
            disabled={isSyncing}
            onClick={onTidyPosts}
            title="重新核对全部归档，移除 X 上已删除的推文（等同一次全量同步，只删本地归档）"
          >
            <Eraser size={18} strokeWidth={1.9} />
            <span>整理失效推文</span>
          </button>
        ) : null}
        {isLoadingLocalArchive ? (
          <button className="primary-button" type="button" disabled title="正在读取本地归档">
            <RefreshCw size={20} strokeWidth={1.9} className="is-spinning" />
            读取中
          </button>
        ) : connected ? (
          <button
            className="primary-button"
            type="button"
            disabled={isSyncing}
            onClick={onSync}
            title="同步当前分类的 X 归档"
          >
            <RefreshCw
              size={20}
              strokeWidth={1.9}
              className={isSyncing ? "is-spinning" : undefined}
            />
            {isSyncing ? "同步中" : "同步"}
          </button>
        ) : (
          <button
            className="primary-button"
            type="button"
            disabled={isConnecting}
            onClick={onConnect}
            title="连接浏览器里已登录的 X 账号"
          >
            <RefreshCw
              size={20}
              strokeWidth={1.9}
              className={isConnecting ? "is-spinning" : undefined}
            />
            {isConnecting ? "连接中" : "连接 X"}
          </button>
        )}
      </div>

      <div className="view-switch" aria-label="显示方式">
        <button
          type="button"
          className={viewMode === "list" ? "is-active" : undefined}
          onClick={() => onViewModeChange("list")}
          aria-pressed={viewMode === "list"}
          aria-label="列表视图"
          title="列表视图：紧凑浏览归档"
        >
          <List size={19} strokeWidth={2} />
          <span>列表</span>
        </button>
        <button
          type="button"
          className={viewMode === "preview" ? "is-active" : undefined}
          onClick={() => onViewModeChange("preview")}
          aria-pressed={viewMode === "preview"}
          aria-label="内容预览视图"
          title="预览视图：并排显示列表和详情"
        >
          <Images size={19} strokeWidth={2} />
          <span>预览</span>
        </button>
        <button
          type="button"
          className={viewMode === "gallery" ? "is-active" : undefined}
          onClick={() => onViewModeChange("gallery")}
          aria-pressed={viewMode === "gallery"}
          aria-label="画廊视图"
          title={category === "following" ? "画廊视图：以卡片浏览关注用户" : "画廊视图：浏览图片和视频"}
        >
          <Grid2X2 size={19} strokeWidth={2} />
          <span>画廊</span>
        </button>
      </div>
    </header>
  );
}
