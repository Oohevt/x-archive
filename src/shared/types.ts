export type ArchiveCategory = "bookmark" | "like" | "following";

export type ViewMode = "list" | "preview" | "gallery";

/** 单个清晰度。X 对同一段视频提供多档 mp4。 */
export interface VideoVariant {
  url: string;
  bitrate: number;
  /** 展示用标签，按短边命名，如 "1080p"。 */
  label: string;
  /** 完整分辨率，如 "1046×1860"。竖屏视频的标签会掩盖真实尺寸。 */
  resolution?: string;
}

export interface MediaItem {
  id: string;
  type: "image" | "video" | "gif";
  /** 默认播放源，即码率最高的那一档。 */
  url: string;
  /**
   * 全部可选清晰度，按码率降序。可选：早于该字段归档的记录不含它，
   * 此时播放器退回单一 url，不显示画质菜单。
   */
  variants?: VideoVariant[];
  previewUrl?: string;
  width?: number;
  height?: number;
  durationMs?: number;
}

export interface TweetMetrics {
  replies: number;
  reposts: number;
  likes: number;
  views: number;
}

export interface ArchivedPost {
  id: string;
  ownerId: string;
  category: "bookmark" | "like";
  tweetId: string;
  sortIndex: string;
  authorId: string;
  authorName: string;
  authorHandle: string;
  authorAvatarUrl: string;
  authorVerified: boolean;
  text: string;
  createdAt: number;
  archivedAt: number;
  language?: string;
  media: MediaItem[];
  metrics: TweetMetrics;
  quotedPost?: Pick<
    ArchivedPost,
    "tweetId" | "authorName" | "authorHandle" | "text" | "media"
  >;
  raw?: unknown;
}

export interface ArchivedUser {
  id: string;
  ownerId: string;
  category: "following";
  userId: string;
  sortIndex: string;
  name: string;
  handle: string;
  avatarUrl: string;
  bannerUrl?: string;
  bio: string;
  location?: string;
  website?: string;
  createdAt: number;
  archivedAt: number;
  followersCount: number;
  followingCount: number;
  postsCount: number;
  likesCount: number;
  verified: boolean;
  protected: boolean;
  raw?: unknown;
}

export interface AccountProfile {
  id: string;
  name: string;
  handle: string;
  avatarUrl: string;
}

export type SyncPhase =
  | "idle"
  | "connecting"
  | "syncing"
  | "complete"
  | "rate-limited"
  | "error";

export interface SyncState {
  id: string;
  ownerId: string;
  category: ArchiveCategory;
  cursor: string;
  phase: SyncPhase;
  syncedCount: number;
  /**
   * 被 X 标记为已注销/停用而无法归档的条目数，用于解释数量差额。
   * 可选：早于该字段的本地记录不含它，读取处一律按 0 兜底。
   */
  unavailableCount?: number;
  /**
   * 上一次全量同步收尾时清理掉的本地记录数：X 不再返回的记录 + 以
   * 失效墓碑返回的推文。可选：早于该字段的本地记录不含它。
   */
  lastCleanupRemoved?: number;
  /**
   * 该分类最后一次全量同步的完成时间。关注列表的手动同步据此决定
   * 是否还需要全量（新鲜窗口内只做增量）。可选：旧记录不含它。
   */
  lastFullSyncedAt?: number;
  lastSyncedAt: number | null;
  errorMessage?: string;
}

export interface AuthSession {
  csrfToken: string;
  authorization: string;
  clientUuid?: string;
  capturedAt: number;
}

export interface CategoryCounts {
  bookmark: number;
  like: number;
  following: number;
}

export type ArchiveItem = ArchivedPost | ArchivedUser;

export function isArchivedUser(item: ArchiveItem): item is ArchivedUser {
  return item.category === "following";
}
