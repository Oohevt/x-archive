import type { ArchivedPost, MediaItem } from "../shared/types";

interface JsonObject {
  [key: string]: unknown;
}

export interface TwillotImportResult {
  posts: ArchivedPost[];
  matchingLikes: number;
  otherAccountLikes: number;
  skippedRows: number;
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function number(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function epochMilliseconds(value: unknown, fallback: number): number {
  const parsed = number(value);
  if (parsed <= 0) return fallback;
  return parsed < 1_000_000_000_000 ? parsed * 1000 : parsed;
}

function bestVideoUrl(media: JsonObject): string {
  const videoInfo = isObject(media.video_info) ? media.video_info : null;
  const variants = Array.isArray(videoInfo?.variants) ? videoInfo.variants : [];
  const candidates = variants
    .filter(isObject)
    .filter((variant) => text(variant.content_type).includes("video/mp4"))
    .sort((left, right) => number(right.bitrate) - number(left.bitrate));
  return text(candidates[0]?.url);
}

function normalizeMedia(value: unknown, tweetId: string): MediaItem[] {
  if (!Array.isArray(value)) return [];

  return value.filter(isObject).flatMap((media, index) => {
    const sourceType = text(media.type);
    const type: MediaItem["type"] | null =
      sourceType === "photo"
        ? "image"
        : sourceType === "video"
          ? "video"
          : sourceType === "animated_gif"
            ? "gif"
            : null;
    if (!type) return [];

    const previewUrl = text(media.media_url_https);
    const url = type === "image" ? previewUrl : bestVideoUrl(media) || previewUrl;
    if (!url) return [];

    const originalInfo = isObject(media.original_info) ? media.original_info : null;
    const videoInfo = isObject(media.video_info) ? media.video_info : null;
    return [{
      id: text(media.id_str, `${tweetId}:${index}`),
      type,
      url,
      previewUrl: previewUrl || undefined,
      width: number(originalInfo?.width) || undefined,
      height: number(originalInfo?.height) || undefined,
      durationMs: number(videoInfo?.duration_millis) || undefined,
    }];
  });
}

function normalizeQuotedPost(value: unknown): ArchivedPost["quotedPost"] {
  if (!isObject(value)) return undefined;
  const tweetId = text(value.tweet_id);
  if (!tweetId) return undefined;
  return {
    tweetId,
    authorName: text(value.username),
    authorHandle: text(value.screen_name),
    text: text(value.full_text),
    media: normalizeMedia(value.media_items, tweetId),
  };
}

function normalizeLike(
  row: JsonObject,
  ownerId: string,
  importedAt: number,
): ArchivedPost | null {
  const tweetId = text(row.tweet_id);
  if (!tweetId) return null;

  return {
    id: `${ownerId}:like:${tweetId}`,
    ownerId,
    category: "like",
    tweetId,
    sortIndex: text(row.sort_index, tweetId),
    authorId: text(row.user_id),
    authorName: text(row.username),
    authorHandle: text(row.screen_name),
    authorAvatarUrl: text(row.avatar_url),
    authorVerified: false,
    text: text(row.full_text),
    createdAt: epochMilliseconds(row.created_at, importedAt),
    archivedAt: epochMilliseconds(row.request_at, importedAt),
    language: text(row.lang) || undefined,
    media: normalizeMedia(row.media_items, tweetId),
    metrics: {
      replies: number(row.reply_count),
      reposts: number(row.retweet_count),
      likes: number(row.favorite_count),
      views: number(row.views_count),
    },
    quotedPost: normalizeQuotedPost(row.quoted_tweet),
    raw: row,
  };
}

export function parseTwillotLikesJsonl(
  source: string,
  ownerId: string,
  importedAt = Date.now(),
): TwillotImportResult {
  const posts = new Map<string, ArchivedPost>();
  let matchingLikes = 0;
  let otherAccountLikes = 0;
  let skippedRows = 0;

  const lines = source.replace(/^\uFEFF/, "").split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line) continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new Error(`Twillot 数据第 ${index + 1} 行不是有效 JSON。`);
    }

    if (!isObject(parsed) || text(parsed.category_name) !== "like") {
      skippedRows += 1;
      continue;
    }
    if (text(parsed.owner_id) !== ownerId) {
      otherAccountLikes += 1;
      continue;
    }

    matchingLikes += 1;
    const post = normalizeLike(parsed, ownerId, importedAt);
    if (post) posts.set(post.tweetId, post);
    else skippedRows += 1;
  }

  return {
    posts: [...posts.values()],
    matchingLikes,
    otherAccountLikes,
    skippedRows,
  };
}
