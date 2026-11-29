import {
  isEmptySearchQuery,
  matchesSearchQuery,
  parseSearchQuery,
} from "./search";
import type { ArchiveItem, MediaItem } from "../shared/types";
import { isArchivedUser } from "../shared/types";

export type DateRangePreset =
  | "all"
  | "thisWeek"
  | "lastWeek"
  | "thisMonth"
  | "lastMonth";

export interface DateRange {
  /** 闭区间起点。 */
  from: number;
  /** 开区间终点，避免边界那一毫秒被重复计入或漏掉。 */
  to: number;
}

export type MediaFilter = "image" | "video";

export const VIDEO_DURATION_RANGES = {
  under30s: { label: "不到 30 秒", from: 0, to: 30_000 },
  from30s: { label: "30 秒至不到 1 分钟", from: 30_000, to: 60_000 },
  from1m: { label: "1 分钟至不到 3 分钟", from: 60_000, to: 180_000 },
  from3m: { label: "3 分钟至不到 5 分钟", from: 180_000, to: 300_000 },
  from5m: { label: "5 分钟至不到 10 分钟", from: 300_000, to: 600_000 },
  from10m: { label: "10 分钟及以上", from: 600_000, to: Infinity },
} as const;

export type VideoDurationFilter = keyof typeof VIDEO_DURATION_RANGES;

export interface ArchiveFilters {
  range?: DateRangePreset;
  /** 只看这一个作者的内容。关注分类下即用户本人。 */
  authorId?: string;
  /** 搜索词，语法见 search.ts。 */
  search?: string;
  /** 只看某一类媒体的推文：image 有图，video 含视频与 GIF。 */
  media?: MediaFilter;
  videoDuration?: VideoDurationFilter;
}

/**
 * 参与搜索的文本。推文取正文加作者，用户取昵称、handle 与简介——
 * 只搜正文的话，"想找某人发的东西"这个最常见的需求就落空了。
 */
export function searchableText(item: ArchiveItem): string {
  if (isArchivedUser(item)) {
    return `${item.name} ${item.handle} ${item.bio}`;
  }
  const quoted = item.quotedPost
    ? ` ${item.quotedPost.authorName} ${item.quotedPost.text}`
    : "";
  return `${item.text} ${item.authorName} ${item.authorHandle}${quoted}`;
}

/** 一周从周一开始，与中文习惯一致；getDay() 周日为 0，需要单独换算。 */
function startOfWeek(date: Date): Date {
  const result = new Date(date);
  result.setHours(0, 0, 0, 0);
  const weekday = result.getDay();
  const daysSinceMonday = weekday === 0 ? 6 : weekday - 1;
  result.setDate(result.getDate() - daysSinceMonday);
  return result;
}

function startOfMonth(date: Date, monthOffset = 0): Date {
  const result = new Date(date);
  result.setHours(0, 0, 0, 0);
  result.setDate(1);
  result.setMonth(result.getMonth() + monthOffset);
  return result;
}

/**
 * 解析为本地时区的绝对区间。用本地时区而非 UTC：用户说"本周"指的是自己
 * 日历上的本周，跨时区换算只会让结果不符合直觉。
 */
export function resolveDateRange(
  preset: DateRangePreset | undefined,
  now = Date.now(),
): DateRange | null {
  if (!preset || preset === "all") return null;
  const current = new Date(now);
  const weekStart = startOfWeek(current);
  const WEEK_MS = 7 * 24 * 60 * 60 * 1_000;

  switch (preset) {
    case "thisWeek":
      return { from: weekStart.getTime(), to: weekStart.getTime() + WEEK_MS };
    case "lastWeek":
      return { from: weekStart.getTime() - WEEK_MS, to: weekStart.getTime() };
    case "thisMonth":
      return {
        from: startOfMonth(current).getTime(),
        to: startOfMonth(current, 1).getTime(),
      };
    case "lastMonth":
      return {
        from: startOfMonth(current, -1).getTime(),
        to: startOfMonth(current).getTime(),
      };
  }
}

/** 书签与点赞取作者，关注取用户本人。 */
export function itemAuthorId(item: ArchiveItem): string {
  return isArchivedUser(item) ? item.userId : item.authorId;
}

export function hasActiveFilters(filters: ArchiveFilters): boolean {
  return Boolean(
    (filters.range && filters.range !== "all") ||
      filters.authorId ||
      (filters.search && filters.search.trim()) ||
      filters.media ||
      filters.videoDuration,
  );
}

function mediaMatchesFilter(
  type: "image" | "video" | "gif",
  media: MediaFilter,
): boolean {
  return media === "video"
    ? type === "video" || type === "gif"
    : type === "image";
}

/** GIF 本质是循环 mp4，归在"视频"里：用户心智里它就是会动的图。 */
function postMatchesMedia(
  item: ArchiveItem,
  matches: (entry: MediaItem) => boolean,
): boolean {
  if (isArchivedUser(item)) return false;
  // 搜索已经覆盖引用正文；媒体筛选同样看引用，否则「只看视频」会漏掉
  // 自己没带媒体、引用里才有片的条目。
  return item.media.some(matches) || (item.quotedPost?.media.some(matches) ?? false);
}

/**
 * 编译为单个谓词。返回 null 表示没有需要逐条判断的条件，调用方可以走
 * 纯索引扫描的快路径。
 */
export function compileFilters(
  filters: ArchiveFilters,
  now = Date.now(),
): ((item: ArchiveItem) => boolean) | null {
  const range = resolveDateRange(filters.range, now);
  const authorId = filters.authorId;
  const query = filters.search ? parseSearchQuery(filters.search) : null;
  const searching = query !== null && !isEmptySearchQuery(query);
  const media = filters.media;
  const duration = filters.videoDuration
    ? VIDEO_DURATION_RANGES[filters.videoDuration]
    : null;
  const matchesMedia = media
    ? (entry: MediaItem) => mediaMatchesFilter(entry.type, media)
    : null;
  const matchesDuration = duration
    ? (entry: MediaItem) => {
        const ms = entry.durationMs;
        return mediaMatchesFilter(entry.type, "video") &&
          ms !== undefined && ms > 0 && ms >= duration.from && ms < duration.to;
      }
    : null;
  if (!range && !authorId && !searching && !matchesMedia && !matchesDuration) return null;

  return (item) => {
    if (range && (item.createdAt < range.from || item.createdAt >= range.to)) {
      return false;
    }
    if (authorId && itemAuthorId(item) !== authorId) return false;
    if (matchesMedia && !postMatchesMedia(item, matchesMedia)) return false;
    if (matchesDuration && !postMatchesMedia(item, matchesDuration)) return false;
    // 文本比对放最后：前几项是数值与字符串相等，代价远低于全文扫描。
    if (searching && !matchesSearchQuery(query, searchableText(item))) {
      return false;
    }
    return true;
  };
}
