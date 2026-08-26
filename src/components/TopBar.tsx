import { useRef } from "react";
import {
  ArrowDownUp,
  FileUp,
  Grid2X2,
  Images,
  List,
  RefreshCw,
} from "lucide-react";

import type { ArchiveSortOrder } from "../data/db";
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
  isImporting: boolean;
  isLoadingLocalArchive: boolean;
  isSyncing: boolean;
  statusLabel: string;
  statusTone: "success" | "working" | "error" | "idle";
  viewMode: ViewMode;
  sortOrder: ArchiveSortOrder;
  errorMessage: string | null;
  onConnect: () => void;
  onSync: () => void;
  onImportTwillot: (file: File) => void;
  onSortOrderChange: (order: ArchiveSortOrder) => void;
  onViewModeChange: (mode: ViewMode) => void;
}

export function TopBar({
  category,
  connected,
  isConnecting,
  isImporting,
  isLoadingLocalArchive,
  isSyncing,
  statusLabel,
  statusTone,
  viewMode,
  sortOrder,
  errorMessage,
  onConnect,
  onSync,
  onImportTwillot,
  onSortOrderChange,
  onViewModeChange,
}: TopBarProps) {
  const importInputRef = useRef<HTMLInputElement>(null);

  return (
    <header className="topbar">
      <h1>{TITLES[category]}</h1>

      <div className="topbar__actions">
        <span className="sync-status-copy">
          <span
            className={`sync-status sync-status--${statusTone}`}
            title={errorMessage ?? statusLabel}
          >
            <i aria-hidden="true" />
            {statusLabel}
          </span>
          {errorMessage ? (
            <small className="sync-error-message" role="alert">
              {errorMessage}
            </small>
          ) : null}
        </span>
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
        {category === "like" ? (
          <>
            <input
              ref={importInputRef}
              type="file"
              hidden
              accept=".jsonl,application/json,application/x-ndjson"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) onImportTwillot(file);
              }}
            />
            <button
              className="primary-button"
              type="button"
              disabled={isImporting || isSyncing}
              onClick={() => importInputRef.current?.click()}
              title="导入 Twillot 本地备份中的 posts.jsonl"
            >
              <FileUp size={20} strokeWidth={1.9} />
              {isImporting ? "导入中" : "导入"}
            </button>
          </>
        ) : null}
        {isLoadingLocalArchive ? (
          <button className="primary-button" type="button" disabled>
            <RefreshCw size={20} strokeWidth={1.9} className="is-spinning" />
            读取中
          </button>
        ) : connected ? (
          <button
            className="primary-button"
            type="button"
            disabled={isSyncing || isImporting}
            onClick={onSync}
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
        >
          <Grid2X2 size={19} strokeWidth={2} />
          <span>画廊</span>
        </button>
      </div>
    </header>
  );
}
