import type {
  AccountProfile,
  ArchiveCategory,
  ArchivedPost,
  ArchivedUser,
  MediaItem,
  VideoVariant,
} from "../shared/types";

type UnknownRecord = Record<string, unknown>;

export interface ParsedTimelinePage {
  posts: ArchivedPost[];
  users: ArchivedUser[];
  /**
   * 本页被 X 标记为已注销/停用/已删除而无法归档的条目数。它们不是解析
   * 失败，静默丢弃会让"归档数量和 X 上显示的对不上"永远查不出原因。
   */
  unavailableCount: number;
  /**
   * 失效条目在时间线里的 sortIndex。条目还在、内容已被 X 换成墓碑，
   * 全量同步收尾时按它精确删除本地对应的已存记录。
   */
  unavailableSortIndexes: string[];
  bottomCursor: string | null;
  topSortIndex: string | null;
  sortIndexes: string[];
}

export class XSchemaError extends Error {
  constructor(message = "X 时间线响应结构已变化，无法安全继续同步。") {
    super(message);
    this.name = "XSchemaError";
  }
}

interface TimelineItem {
  itemContent: UnknownRecord;
  sortIndex: string;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown): UnknownRecord | null {
  return isRecord(value) ? value : null;
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function string(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function number(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function bool(value: unknown): boolean {
  return value === true;
}

function at(value: unknown, ...path: string[]): unknown {
  let current = value;
  for (const key of path) {
    if (!isRecord(current)) return undefined;
    current = current[key];
  }
  return current;
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    const candidate = string(value);
    if (candidate) return candidate;
  }
  return "";
}

function parseDate(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value > 10_000_000_000 ? value : value * 1_000;
  }
  const raw = string(value);
  if (!raw) return 0;
  const timestamp = Date.parse(raw);
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function unwrapTweetResult(value: unknown): UnknownRecord | null {
  let current = record(value);
  for (let index = 0; current && index < 5; index += 1) {
    const typename = string(current.__typename);
    if (typename === "TweetWithVisibilityResults") {
      current = record(current.tweet);
      continue;
    }
    if (isRecord(current.result)) {
      current = current.result;
      continue;
    }
    if (isRecord(current.tweet)) {
      current = current.tweet;
      continue;
    }
    break;
  }
  if (!current) return null;
  const typename = string(current.__typename);
  if (typename === "TweetUnavailable" || typename === "TweetTombstone") {
    return null;
  }
  return current;
}

function unwrapUserResult(value: unknown): UnknownRecord | null {
  let current = record(value);
  for (let index = 0; current && index < 4; index += 1) {
    if (isRecord(current.result)) {
      current = current.result;
      continue;
    }
    if (isRecord(current.user)) {
      current = current.user;
      continue;
    }
    break;
  }
  if (!current) return null;
  const typename = string(current.__typename);
  if (typename === "UserUnavailable" || typename === "UserTombstone") {
    return null;
  }
  return current;
}

function itemIsKnownUnavailable(
  itemContent: UnknownRecord,
  category: ArchiveCategory,
): boolean {
  let current = record(
    category === "following"
      ? at(itemContent, "user_results", "result") ?? itemContent.user
      : at(itemContent, "tweet_results", "result") ?? itemContent.tweet,
  );
  for (let index = 0; current && index < 6; index += 1) {
    const typename = string(current.__typename);
    if (
      typename === "TweetUnavailable" ||
      typename === "TweetTombstone" ||
      typename === "UserUnavailable" ||
      typename === "UserTombstone"
    ) return true;
    current =
      record(current.result) ??
      record(current.tweet) ??
      record(current.user);
  }
  return false;
}

function userLegacy(user: UnknownRecord): UnknownRecord {
  return record(user.legacy) ?? {};
}

function userCore(user: UnknownRecord): UnknownRecord {
  return record(user.core) ?? {};
}

function userName(user: UnknownRecord): string {
  const legacy = userLegacy(user);
  const core = userCore(user);
  return firstString(legacy.name, core.name, user.name);
}

function userHandle(user: UnknownRecord): string {
  const legacy = userLegacy(user);
  const core = userCore(user);
  return firstString(legacy.screen_name, core.screen_name, user.screen_name);
}

function userAvatar(user: UnknownRecord): string {
  const legacy = userLegacy(user);
  return firstString(
    legacy.profile_image_url_https,
    legacy.profile_image_url,
    user.profile_image_url_https,
    user.profile_image_url,
    at(user, "avatar", "image_url"),
  );
}

function userVerified(user: UnknownRecord): boolean {
  const legacy = userLegacy(user);
  return (
    bool(user.is_blue_verified) ||
    bool(legacy.verified) ||
    bool(at(user, "verification", "verified"))
  );
}

function userFromTweet(tweet: UnknownRecord): UnknownRecord | null {
  return unwrapUserResult(at(tweet, "core", "user_results", "result"));
}

interface VariantDimensions {
  width: number;
  height: number;
}

/** X 把分辨率写在 mp4 的 URL 路径里，例如 .../vid/avc1/1280x720/xxx.mp4。 */
function variantDimensions(url: string): VariantDimensions | null {
  const match = /\/(\d{2,5})x(\d{2,5})\//.exec(url);
  if (!match) return null;
  return { width: Number(match[1]), height: Number(match[2]) };
}

/**
 * 按短边命名，与 YouTube 等一致：一段 1080x1920 的竖屏视频是 1080p，
 * 不是 1920p。
 *
 * 取高度会让竖屏视频虚标——X 的 1046x1860 竖屏会显示成 "1860p"，看着
 * 比 1440p 的 2K 还高，实际只相当于 1080p。
 */
function variantLabel(url: string, bitrate: number): string {
  const size = variantDimensions(url);
  if (size) return `${Math.min(size.width, size.height)}p`;
  if (bitrate > 0) return `${Math.round(bitrate / 1000)}kbps`;
  return "未知";
}

function videoVariants(media: UnknownRecord): VideoVariant[] {
  const seen = new Set<string>();
  return array(at(media, "video_info", "variants"))
    .map(record)
    .filter((variant): variant is UnknownRecord => variant !== null)
    .filter((variant) => string(variant.content_type) === "video/mp4")
    .map((variant) => ({
      url: string(variant.url),
      bitrate: number(variant.bitrate),
    }))
    .filter((variant) => variant.url !== "")
    .sort((left, right) => right.bitrate - left.bitrate)
    .flatMap((variant) => {
      const label = variantLabel(variant.url, variant.bitrate);
      const size = variantDimensions(variant.url);
      // 同一清晰度只保留码率最高的一档，菜单里不出现两个 "720p"。
      if (seen.has(label)) return [];
      seen.add(label);
      return [
        {
          ...variant,
          label,
          resolution: size ? `${size.width}×${size.height}` : undefined,
        },
      ];
    });
}

function parseMediaFromTweet(
  tweet: UnknownRecord,
  recursionDepth = 0,
): MediaItem[] {
  if (recursionDepth > 4) return [];
  const legacy = record(tweet.legacy) ?? {};
  let rawMedia = array(at(legacy, "extended_entities", "media"));
  if (rawMedia.length === 0) rawMedia = array(at(legacy, "entities", "media"));

  if (rawMedia.length === 0) {
    const retweeted = unwrapTweetResult(
      at(legacy, "retweeted_status_result", "result"),
    );
    if (retweeted) return parseMediaFromTweet(retweeted, recursionDepth + 1);
  }

  return rawMedia.flatMap((value, index): MediaItem[] => {
    const media = record(value);
    if (!media) return [];
    const rawType = string(media.type);
    const type: MediaItem["type"] =
      rawType === "video"
        ? "video"
        : rawType === "animated_gif"
          ? "gif"
          : "image";
    const previewUrl = firstString(media.media_url_https, media.media_url);
    const variants = type === "image" ? [] : videoVariants(media);
    const url =
      type === "image"
        ? previewUrl
        : firstString(variants[0]?.url, media.media_url_https, media.media_url);
    if (!url) return [];

    return [
      {
        id: firstString(media.id_str, media.id, `${index}`),
        type,
        url,
        variants: variants.length > 1 ? variants : undefined,
        previewUrl: previewUrl || undefined,
        width: number(at(media, "original_info", "width")) || undefined,
        height: number(at(media, "original_info", "height")) || undefined,
        durationMs:
          number(at(media, "video_info", "duration_millis")) || undefined,
      },
    ];
  });
}

function tweetText(tweet: UnknownRecord, recursionDepth = 0): string {
  if (recursionDepth > 4) return "";
  const legacy = record(tweet.legacy) ?? {};
  const retweeted = unwrapTweetResult(
    at(legacy, "retweeted_status_result", "result"),
  );
  return firstString(
    at(tweet, "note_tweet", "note_tweet_results", "result", "text"),
    legacy.full_text,
    legacy.text,
    retweeted ? tweetText(retweeted, recursionDepth + 1) : "",
  );
}

function normalizeQuotedPost(
  tweet: UnknownRecord,
): ArchivedPost["quotedPost"] | undefined {
  const quoted = unwrapTweetResult(
    at(tweet, "quoted_status_result", "result") ??
      at(tweet, "quotedRefResult", "result"),
  );
  if (!quoted) return undefined;
  const author = userFromTweet(quoted);
  return {
    tweetId: firstString(quoted.rest_id, at(quoted, "legacy", "id_str")),
    authorName: author ? userName(author) : "",
    authorHandle: author ? userHandle(author) : "",
    text: tweetText(quoted),
    media: parseMediaFromTweet(quoted),
  };
}

function normalizePost(
  itemContent: UnknownRecord,
  ownerId: string,
  category: "bookmark" | "like",
  sortIndex: string,
  archivedAt: number,
): ArchivedPost | null {
  const tweet = unwrapTweetResult(
    at(itemContent, "tweet_results", "result") ?? itemContent.tweet,
  );
  if (!tweet) return null;
  const legacy = record(tweet.legacy) ?? {};
  const author = userFromTweet(tweet);
  if (!author) return null;
  const tweetId = firstString(tweet.rest_id, legacy.id_str);
  const authorId = firstString(author.rest_id, at(author, "legacy", "id_str"));
  if (!tweetId || !authorId) return null;
  const createdAt = parseDate(legacy.created_at);

  return {
    id: `${ownerId}:${category}:${tweetId}`,
    ownerId,
    category,
    tweetId,
    sortIndex: sortIndex || `${createdAt}`,
    authorId,
    authorName: userName(author),
    authorHandle: userHandle(author),
    authorAvatarUrl: userAvatar(author),
    authorVerified: userVerified(author),
    text: tweetText(tweet),
    createdAt,
    archivedAt,
    language: string(legacy.lang) || undefined,
    media: parseMediaFromTweet(tweet),
    metrics: {
      replies: number(legacy.reply_count),
      reposts: number(legacy.retweet_count),
      likes: number(legacy.favorite_count),
      views: number(at(tweet, "views", "count")),
    },
    quotedPost: normalizeQuotedPost(tweet),
  };
}

function expandedWebsite(legacy: UnknownRecord): string | undefined {
  const urls = array(at(legacy, "entities", "url", "urls"));
  for (const value of urls) {
    const url = record(value);
    const expanded = firstString(url?.expanded_url, url?.display_url, url?.url);
    if (expanded) return expanded;
  }
  return undefined;
}

function normalizeUser(
  itemContent: UnknownRecord,
  ownerId: string,
  sortIndex: string,
  archivedAt: number,
): ArchivedUser | null {
  const user = unwrapUserResult(
    at(itemContent, "user_results", "result") ?? itemContent.user,
  );
  if (!user) return null;
  const legacy = userLegacy(user);
  const core = userCore(user);
  const userId = firstString(user.rest_id, legacy.id_str, user.id_str);
  if (!userId) return null;
  const createdAt = parseDate(core.created_at ?? legacy.created_at);

  return {
    id: `${ownerId}:following:${userId}`,
    ownerId,
    category: "following",
    userId,
    sortIndex: sortIndex || `${createdAt}`,
    name: userName(user),
    handle: userHandle(user),
    avatarUrl: userAvatar(user),
    bannerUrl:
      firstString(legacy.profile_banner_url, user.profile_banner_url) ||
      undefined,
    bio: firstString(legacy.description, user.description),
    location: firstString(legacy.location, user.location) || undefined,
    website: expandedWebsite(legacy),
    createdAt,
    archivedAt,
    followersCount: number(legacy.followers_count),
    followingCount: number(legacy.friends_count),
    postsCount: number(legacy.statuses_count),
    likesCount: number(legacy.favourites_count),
    verified: userVerified(user),
    protected: bool(legacy.protected),
  };
}

function collectInstructions(root: unknown): UnknownRecord[] {
  const results: UnknownRecord[] = [];
  const seen = new WeakSet<object>();
  const stack: Array<{ value: unknown; depth: number }> = [
    { value: root, depth: 0 },
  ];
  let visitedNodes = 0;

  while (stack.length > 0) {
    const { value, depth } = stack.pop()!;
    if (depth > 64) {
      throw new XSchemaError("X 时间线响应嵌套过深，已停止解析。");
    }
    if (typeof value !== "object" || value === null || seen.has(value)) {
      continue;
    }
    seen.add(value);
    visitedNodes += 1;
    if (visitedNodes > 250_000) {
      throw new XSchemaError("X 时间线响应过于复杂，已停止解析。");
    }
    if (Array.isArray(value)) {
      for (let index = value.length - 1; index >= 0; index -= 1) {
        stack.push({ value: value[index], depth: depth + 1 });
      }
      continue;
    }
    const node = value as UnknownRecord;
    const type = string(node.type);
    if (
      type === "TimelineAddEntries" ||
      type === "TimelineAddToModule" ||
      type === "TimelineReplaceEntry"
    ) {
      results.push(node);
    }
    const children = Object.values(node);
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push({ value: children[index], depth: depth + 1 });
    }
  }
  return results;
}

function itemFromContainer(
  value: unknown,
  inheritedSortIndex = "",
): TimelineItem | null {
  const container = record(value);
  if (!container) return null;
  const item = record(container.item) ?? container;
  const itemContent =
    record(item.itemContent) ??
    record(at(item, "content", "itemContent")) ??
    record(container.itemContent);
  if (!itemContent) return null;
  return {
    itemContent,
    sortIndex: firstString(
      item.sortIndex,
      container.sortIndex,
      inheritedSortIndex,
    ),
  };
}

function consumeEntry(
  value: unknown,
  items: TimelineItem[],
  cursor: { bottom: string | null },
): number {
  const entry = record(value);
  if (!entry) return 1;
  const content = record(entry.content) ?? {};
  const cursorType = string(content.cursorType).toLowerCase();
  if (cursorType === "bottom") {
    cursor.bottom = firstString(content.value, content.cursor) || cursor.bottom;
  }

  const direct = itemFromContainer(content, string(entry.sortIndex));
  if (direct) items.push(direct);

  let parsedChildren = 0;
  let unrecognizedChildren = 0;
  const children = array(content.items);
  for (const child of children) {
    const parsed = itemFromContainer(child, string(entry.sortIndex));
    if (parsed) {
      items.push(parsed);
      parsedChildren += 1;
    } else unrecognizedChildren += 1;
  }
  const entryType = string(content.entryType);
  const recognized = Boolean(
    cursorType ||
      direct ||
      parsedChildren > 0 ||
      (entryType === "TimelineTimelineModule" && children.length === 0),
  );
  return unrecognizedChildren + (recognized ? 0 : 1);
}

function timelineItems(root: unknown): {
  items: TimelineItem[];
  bottomCursor: string | null;
  unrecognizedContainers: number;
} {
  const items: TimelineItem[] = [];
  const cursor = { bottom: null as string | null };
  let unrecognizedContainers = 0;
  const instructions = collectInstructions(root);
  if (instructions.length === 0) throw new XSchemaError();
  for (const instruction of instructions) {
    switch (string(instruction.type)) {
      case "TimelineAddEntries":
        for (const entry of array(instruction.entries)) {
          unrecognizedContainers += consumeEntry(entry, items, cursor);
        }
        break;
      case "TimelineAddToModule":
        for (const moduleItem of array(instruction.moduleItems)) {
          const parsed = itemFromContainer(moduleItem);
          if (parsed) items.push(parsed);
          else unrecognizedContainers += 1;
        }
        break;
      case "TimelineReplaceEntry":
        unrecognizedContainers += consumeEntry(
          instruction.entry,
          items,
          cursor,
        );
        break;
    }
  }
  return { items, bottomCursor: cursor.bottom, unrecognizedContainers };
}

export function parseTimelinePage(
  payload: unknown,
  ownerId: string,
  category: ArchiveCategory,
  archivedAt = Date.now(),
): ParsedTimelinePage {
  const timeline = timelineItems(payload);
  if (timeline.unrecognizedContainers > 0) {
    throw new XSchemaError(
      `X 时间线有 ${timeline.unrecognizedContainers} 个容器无法识别，已停止同步。`,
    );
  }
  const posts = new Map<string, ArchivedPost>();
  const users = new Map<string, ArchivedUser>();
  const sortIndexes: string[] = [];
  const unavailableSortIndexes: string[] = [];
  let unrecognizedItems = 0;
  let unavailableCount = 0;

  for (const item of timeline.items) {
    if (item.sortIndex) sortIndexes.push(item.sortIndex);
    const parsed =
      category === "following"
        ? normalizeUser(item.itemContent, ownerId, item.sortIndex, archivedAt)
        : normalizePost(
            item.itemContent,
            ownerId,
            category,
            item.sortIndex,
            archivedAt,
          );
    if (parsed) {
      if (category === "following") users.set(parsed.id, parsed as ArchivedUser);
      else posts.set(parsed.id, parsed as ArchivedPost);
    } else if (itemIsKnownUnavailable(item.itemContent, category)) {
      unavailableCount += 1;
      if (item.sortIndex) unavailableSortIndexes.push(item.sortIndex);
    } else {
      unrecognizedItems += 1;
    }
  }

  if (unrecognizedItems > 0) {
    throw new XSchemaError(
      `X 时间线有 ${unrecognizedItems} 条记录无法识别，已停止同步以避免丢失数据。`,
    );
  }

  return {
    posts: [...posts.values()],
    users: [...users.values()],
    unavailableCount,
    unavailableSortIndexes,
    bottomCursor: timeline.bottomCursor,
    topSortIndex:
      sortIndexes.reduce<string | null>((highest, current) => {
        if (highest === null) return current;
        if (/^\d+$/.test(highest) && /^\d+$/.test(current)) {
          return BigInt(current) > BigInt(highest) ? current : highest;
        }
        return current.localeCompare(highest) > 0 ? current : highest;
      }, null),
    sortIndexes,
  };
}

export function parseAccountProfile(payload: unknown): AccountProfile | null {
  const user = unwrapUserResult(
    at(payload, "data", "user", "result") ??
      at(payload, "data", "viewer", "user_results", "result") ??
      at(payload, "data", "user_result_by_screen_name", "result") ??
      payload,
  );
  if (!user) return null;
  const legacy = userLegacy(user);
  const id = firstString(user.rest_id, legacy.id_str, user.id_str, user.id);
  const name = userName(user);
  const handle = userHandle(user);
  if (!id || !handle) return null;
  return { id, name: name || handle, handle, avatarUrl: userAvatar(user) };
}

function balancedObjectAt(
  source: string,
  openingBraceIndex: number,
): string | null {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = openingBraceIndex; index < source.length; index += 1) {
    const character = source[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') {
      inString = true;
      continue;
    }
    if (character === "{") depth += 1;
    else if (character === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(openingBraceIndex, index + 1);
      if (depth < 0) return null;
    }
  }
  return null;
}

function firstProfileInUsers(value: unknown, depth = 0): AccountProfile | null {
  if (depth > 8) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const profile = firstProfileInUsers(item, depth + 1);
      if (profile) return profile;
    }
    return null;
  }
  if (!isRecord(value)) return null;
  const direct = parseAccountProfile(value);
  if (direct) return direct;

  for (const [key, child] of Object.entries(value)) {
    if (isRecord(child)) {
      const withMappingId = parseAccountProfile({ id_str: key, ...child });
      if (withMappingId) return withMappingId;
    }
    const nested = firstProfileInUsers(child, depth + 1);
    if (nested) return nested;
  }
  return null;
}

/**
 * X embeds the signed-in user's normalized entity map in its server-rendered
 * homepage. The map is not valid to extract with a non-greedy regex because
 * profile fields can contain nested objects and braces inside strings.
 */
export function parseProfileFromXHomeHtml(
  html: string,
): AccountProfile | null {
  const usersMarker = /["']users["']\s*:\s*\{/g;
  let match = usersMarker.exec(html);
  while (match) {
    const openingBraceIndex = html.indexOf("{", match.index);
    const objectSource = balancedObjectAt(html, openingBraceIndex);
    if (objectSource) {
      try {
        const users = JSON.parse(objectSource) as unknown;
        const profile = firstProfileInUsers(users);
        if (profile) return profile;
      } catch {
        // Other `users` strings can occur in JavaScript source. Continue until
        // a balanced, valid JSON entity map is found.
      }
    }
    match = usersMarker.exec(html);
  }
  return null;
}
