import { X } from "lucide-react";

import type { ArchiveFilters } from "../data/filters";

const RANGE_LABELS: Record<string, string> = {
  thisWeek: "本周",
  lastWeek: "上周",
  thisMonth: "本月",
  lastMonth: "上月",
};

/**
 * 当前生效的筛选条件。筛选让结果集变少却不说明原因，是最容易让人
 * 误以为"数据丢了"的地方——把条件摆出来，并且每条都能单独取消。
 */
export function FilterBar({
  filters,
  authorName,
  visibleCount,
  onClearAuthor,
  onClearRange,
}: {
  filters: ArchiveFilters;
  authorName: string | null;
  visibleCount: number;
  onClearAuthor: () => void;
  onClearRange: () => void;
}) {
  const rangeLabel = filters.range ? RANGE_LABELS[filters.range] : undefined;
  if (!rangeLabel && !filters.authorId) return null;

  return (
    <div className="filter-bar" role="status">
      <span className="filter-bar__count">
        {visibleCount.toLocaleString("zh-CN")} 条结果
      </span>
      {filters.authorId ? (
        <button
          className="filter-chip"
          type="button"
          onClick={onClearAuthor}
          aria-label={`取消作者筛选：${authorName ?? filters.authorId}`}
        >
          作者 · {authorName ?? filters.authorId}
          <X size={14} strokeWidth={2.4} aria-hidden="true" />
        </button>
      ) : null}
      {rangeLabel ? (
        <button
          className="filter-chip"
          type="button"
          onClick={onClearRange}
          aria-label={`取消时间筛选：${rangeLabel}`}
        >
          时间 · {rangeLabel}
          <X size={14} strokeWidth={2.4} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
