export type ArchiveCategory = "bookmark" | "like" | "following";

export type ViewMode = "list" | "preview" | "gallery";

export interface MediaItem {
  id: string;
  type: "image" | "video" | "gif";
  url: string;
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
