import Dexie, { type Table } from "dexie";

import { compileFilters, hasActiveFilters } from "./filters";
import type { ArchiveFilters } from "./filters";
import type {
  AccountProfile,
  ArchiveCategory,
  ArchiveItem,
  ArchivedPost,
  ArchivedUser,
  CategoryCounts,
  SyncState,
} from "../shared/types";

export const DATABASE_NAME = "x-archive";
export const ACTIVE_PROFILE_SETTING_KEY = "activeProfile";

export interface SettingRecord<T = unknown> {
  key: string;
  value: T;
  updatedAt: number;
}

export interface CategoryPageOptions {
  /**
   * 逐条判断的筛选条件。一旦存在，分页必须改用 offset：游标分页依赖
   * "末条的键就是下一页的起点"，而筛选会在索引扫描之后剔除记录，这个
   * 前提不再成立，继续用游标会跳条。
   */
  filters?: ArchiveFilters;
  /** Maximum number of records returned. Defaults to 50. */
  limit?: number;
  /** Number of records to skip after applying the requested sort. */
  offset?: number;
  /** Exclusive, stable cursor used to request the next page. */
  cursor?: CategoryPageCursor;
  /** Tweet publication-time order. Following users keep timeline order. */
  sortOrder?: ArchiveSortOrder;
}

export type ArchiveSortOrder = "newest" | "oldest";

export interface CategoryPageCursor {
  sortIndex: string;
  createdAt: number;
  id: string;
}

export type SyncStateInput = Omit<SyncState, "id"> & { id?: string };

export interface SyncPageCommit {
  posts?: ArchivedPost[];
  users?: ArchivedUser[];
  state: SyncStateInput;
}

export class XArchiveDB extends Dexie {
  posts!: Table<ArchivedPost, string>;
  users!: Table<ArchivedUser, string>;
  syncStates!: Table<SyncState, string>;
  settings!: Table<SettingRecord, string>;

  constructor(databaseName = DATABASE_NAME) {
    super(databaseName);

    this.version(1).stores({
      posts:
        "&id, [ownerId+category], [ownerId+category+sortIndex], ownerId, category, sortIndex, tweetId, authorId, createdAt, archivedAt",
      users:
        "&id, [ownerId+category], [ownerId+category+sortIndex], ownerId, category, sortIndex, userId, createdAt, archivedAt",
      syncStates:
        "&id, &[ownerId+category], ownerId, category, phase, lastSyncedAt",
      settings: "&key, updatedAt",
    });

    // Version 2 adds an id tie-breaker to timeline indexes. Keeping the v1
    // declaration intact lets existing development/extension databases
    // migrate without losing their locally archived records.
    this.version(2).stores({
      posts:
        "&id, [ownerId+category], [ownerId+category+sortIndex], [ownerId+category+sortIndex+id], ownerId, category, sortIndex, tweetId, authorId, createdAt, archivedAt",
      users:
        "&id, [ownerId+category], [ownerId+category+sortIndex], [ownerId+category+sortIndex+id], ownerId, category, sortIndex, userId, createdAt, archivedAt",
      syncStates:
        "&id, &[ownerId+category], ownerId, category, phase, lastSyncedAt",
      settings: "&key, updatedAt",
    });

    // Version 3 adds a stable publication-time index for global oldest/newest
    // pagination. This is an index-only migration and does not rewrite rows.
    this.version(3).stores({
      posts:
        "&id, [ownerId+category], [ownerId+category+sortIndex], [ownerId+category+sortIndex+id], [ownerId+category+createdAt+id], ownerId, category, sortIndex, tweetId, authorId, createdAt, archivedAt",
      users:
        "&id, [ownerId+category], [ownerId+category+sortIndex], [ownerId+category+sortIndex+id], ownerId, category, sortIndex, userId, createdAt, archivedAt",
      syncStates:
        "&id, &[ownerId+category], ownerId, category, phase, lastSyncedAt",
      settings: "&key, updatedAt",
    });
  }
}

export const archiveDb = new XArchiveDB();

const LOWEST_STRING_KEY = "";
const HIGHEST_STRING_KEY = "\uffff";

function positiveInteger(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.floor(value));
}

async function getPosts(
  ownerId: string,
  category: "bookmark" | "like",
  options: CategoryPageOptions,
): Promise<ArchivedPost[]> {
  const { cursor, sortOrder = "newest" } = options;
  const index = archiveDb.posts.where("[ownerId+category+sortIndex+id]");
  const lowestKey: [string, "bookmark" | "like", string, string] = [
    ownerId,
    category,
    LOWEST_STRING_KEY,
    LOWEST_STRING_KEY,
  ];
  const highestKey: [string, "bookmark" | "like", string, string] = [
    ownerId,
    category,
    HIGHEST_STRING_KEY,
    HIGHEST_STRING_KEY,
  ];
  const cursorKey: [string, "bookmark" | "like", string, string] | null = cursor
    ? [ownerId, category, cursor.sortIndex, cursor.id]
    : null;

  const filtered = options.filters ? hasActiveFilters(options.filters) : false;
  // 有筛选时忽略游标，从头扫起并用 offset 定位：见 CategoryPageOptions.filters。
  const effectiveCursor = filtered ? null : cursorKey;

  let collection = sortOrder === "oldest"
    ? index.between(
        effectiveCursor ?? lowestKey,
        highestKey,
        effectiveCursor === null,
        true,
      )
    : index
        .between(
          lowestKey,
          effectiveCursor ?? highestKey,
          true,
          effectiveCursor === null,
        )
        .reverse();

  const match = options.filters ? compileFilters(options.filters) : null;
  if (match) collection = collection.filter(match);

  const offset = positiveInteger(options.offset, 0);
  if (offset > 0) {
    collection = collection.offset(offset);
  }

  return collection.limit(positiveInteger(options.limit, 50)).toArray();
}

async function getUsers(
  ownerId: string,
  options: CategoryPageOptions,
): Promise<ArchivedUser[]> {
  const { cursor } = options;
  const filtered = options.filters ? hasActiveFilters(options.filters) : false;
  const effectiveCursor = filtered ? undefined : cursor;
  let collection = archiveDb.users
    .where("[ownerId+category+sortIndex+id]")
    .between(
      [ownerId, "following", LOWEST_STRING_KEY, LOWEST_STRING_KEY],
      effectiveCursor
        ? [ownerId, "following", effectiveCursor.sortIndex, effectiveCursor.id]
        : [ownerId, "following", HIGHEST_STRING_KEY, HIGHEST_STRING_KEY],
      true,
      effectiveCursor === undefined,
    )
    .reverse();

  const match = options.filters ? compileFilters(options.filters) : null;
  if (match) collection = collection.filter(match);

  const offset = positiveInteger(options.offset, 0);
  if (offset > 0) {
    collection = collection.offset(offset);
  }

  return collection.limit(positiveInteger(options.limit, 50)).toArray();
}

/**
 * 按 X 时间线顺序读取一页，也就是收藏/点赞的先后顺序，与 x.com 上看到的
 * 一致。此前书签与点赞按推文发布时间排序，导致新点赞一条旧推文时它被插到
 * 列表中间——数量涨了，顶部却没有变化，看起来像没同步到。
 *
 * 末条的 sortIndex 与 id 构成下一页的排他游标，相同 sortIndex 不会在翻页
 * 边界被跳过。
 */
export async function getCategoryItems(
  ownerId: string,
  category: ArchiveCategory,
  options: CategoryPageOptions = {},
): Promise<ArchiveItem[]> {
  if (category === "following") {
    return getUsers(ownerId, options);
  }
  return getPosts(ownerId, category, options);
}

/**
 * 筛选生效后的条数。分页器要靠它算总页数——继续用全量计数会显示出
 * 翻不到的空白页。无筛选时走索引计数，与 getCategoryCounts 等价。
 */
export async function countCategoryItems(
  ownerId: string,
  category: ArchiveCategory,
  filters?: ArchiveFilters,
): Promise<number> {
  const match = filters ? compileFilters(filters) : null;
  if (category === "following") {
    const base = archiveDb.users
      .where("[ownerId+category]")
      .equals([ownerId, "following"]);
    return match ? base.filter(match).count() : base.count();
  }
  const base = archiveDb.posts
    .where("[ownerId+category]")
    .equals([ownerId, category]);
  return match ? base.filter(match).count() : base.count();
}

export async function getCategoryCounts(
  ownerId: string,
): Promise<CategoryCounts> {
  const [bookmark, like, following] = await Promise.all([
    archiveDb.posts
      .where("[ownerId+category]")
      .equals([ownerId, "bookmark"])
      .count(),
    archiveDb.posts
      .where("[ownerId+category]")
      .equals([ownerId, "like"])
      .count(),
    archiveDb.users
      .where("[ownerId+category]")
      .equals([ownerId, "following"])
      .count(),
  ]);

  return { bookmark, like, following };
}

function isAccountProfile(value: unknown): value is AccountProfile {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const profile = value as Partial<AccountProfile>;
  return (
    typeof profile.id === "string" &&
    typeof profile.name === "string" &&
    typeof profile.handle === "string" &&
    typeof profile.avatarUrl === "string"
  );
}

export async function getActiveProfile(): Promise<AccountProfile | null> {
  const setting = await archiveDb.settings.get(ACTIVE_PROFILE_SETTING_KEY);
  return isAccountProfile(setting?.value) ? setting.value : null;
}

export async function setActiveProfile(
  profile: AccountProfile | null,
): Promise<void> {
  if (profile === null) {
    await archiveDb.settings.delete(ACTIVE_PROFILE_SETTING_KEY);
    return;
  }

  await archiveDb.settings.put({
    key: ACTIVE_PROFILE_SETTING_KEY,
    value: profile,
    updatedAt: Date.now(),
  });
}

function syncStateId(ownerId: string, category: ArchiveCategory): string {
  return `${ownerId}:${category}`;
}

function prepareSyncState(state: SyncStateInput): SyncState {
  return {
    ...state,
    id: syncStateId(state.ownerId, state.category),
  };
}

export async function getSyncState(
  ownerId: string,
  category: ArchiveCategory,
): Promise<SyncState | null> {
  const state = await archiveDb.syncStates
    .where("[ownerId+category]")
    .equals([ownerId, category])
    .first();
  return state ?? null;
}

export async function putSyncState(state: SyncStateInput): Promise<void> {
  await archiveDb.syncStates.put(prepareSyncState(state));
}

function preparePosts(posts: ArchivedPost[]): ArchivedPost[] {
  return posts.map((post) => ({
    ...post,
    // The same tweet can exist for two accounts and in both categories.
    // Build the primary key here instead of trusting every normalizer.
    id: `${post.ownerId}:${post.category}:${post.tweetId}`,
  }));
}

function prepareUsers(users: ArchivedUser[]): ArchivedUser[] {
  return users.map((user) => ({
    ...user,
    id: `${user.ownerId}:following:${user.userId}`,
  }));
}

export async function upsertPosts(posts: ArchivedPost[]): Promise<void> {
  if (posts.length > 0) {
    await archiveDb.posts.bulkPut(preparePosts(posts));
  }
}

export async function upsertUsers(users: ArchivedUser[]): Promise<void> {
  if (users.length > 0) {
    await archiveDb.users.bulkPut(prepareUsers(users));
  }
}

/**
 * Atomically persists a parsed X page and its cursor/progress checkpoint.
 * A service-worker interruption can therefore replay a whole page, but can
 * never advance the cursor without the corresponding records being durable.
 */
export async function commitSyncPage({
  posts = [],
  users = [],
  state,
}: SyncPageCommit): Promise<void> {
  const validFollowingPage =
    state.category === "following" &&
    posts.length === 0 &&
    users.every(
      (user) =>
        user.ownerId === state.ownerId && user.category === "following",
    );
  const validPostPage =
    state.category !== "following" &&
    users.length === 0 &&
    posts.every(
      (post) =>
        post.ownerId === state.ownerId && post.category === state.category,
    );

  if (!validFollowingPage && !validPostPage) {
    throw new Error("同步页与账号或分类不匹配，已阻止游标写入。");
  }

  await archiveDb.transaction(
    "rw",
    [archiveDb.posts, archiveDb.users, archiveDb.syncStates],
    async () => {
      if (posts.length > 0) {
        await archiveDb.posts.bulkPut(preparePosts(posts));
      }
      if (users.length > 0) {
        await archiveDb.users.bulkPut(prepareUsers(users));
      }
      await archiveDb.syncStates.put(prepareSyncState(state));
    },
  );
}

/**
 * 删除本轮全量同步中 X 不再返回的记录，用于反映取消关注、取消收藏、
 * 取消点赞。archivedAt 每次入库都会被 bulkPut 刷新，因此"早于本轮开始
 * 时间"等价于"这一轮 X 没有再返回它"。
 *
 * 只在全量同步正常跑到时间线末尾时调用。增量同步碰到上次边界就停，
 * 看到的不是完整集合，据此删除会误杀历史数据。
 *
 * seenSince 必须取整轮全量的起始时间而非本次续跑的时间：全量可能被
 * 中断后续跑，第一段写入的记录时间戳更早，用续跑时间会把它们全删掉。
 */
export async function sweepRecordsMissingSince(
  ownerId: string,
  category: ArchiveCategory,
  seenSince: number,
): Promise<number> {
  if (!Number.isFinite(seenSince) || seenSince <= 0) return 0;
  const stale = (record: ArchiveItem): boolean =>
    record.archivedAt < seenSince;
  if (category === "following") {
    return archiveDb.users
      .where("[ownerId+category]")
      .equals([ownerId, category])
      .filter(stale)
      .delete();
  }
  return archiveDb.posts
    .where("[ownerId+category]")
    .equals([ownerId, category])
    .filter(stale)
    .delete();
}

/**
 * 删除本地归档中已被 X 换成墓碑的推文。时间线对已删除的推文仍会返回
 * 条目（内容是墓碑），sweepRecordsMissingSince 因此永远不会碰到它们；
 * 这里的入参是本轮全量同步里失效条目的 sortIndex，与本地记录逐字一致，
 * 命中即删除——不匹配的记录（含其他账号、其他分类）一律不动。
 */
export async function sweepUnavailablePosts(
  ownerId: string,
  category: "bookmark" | "like",
  sortIndexes: readonly string[],
): Promise<number> {
  const unique = [...new Set(sortIndexes)].filter((key) => key !== "");
  let removed = 0;
  // anyOf 的键列表分块下发，超大归档一次塞几十万个键没有意义。
  const CHUNK_SIZE = 500;
  for (let start = 0; start < unique.length; start += CHUNK_SIZE) {
    removed += await archiveDb.posts
      .where("sortIndex")
      .anyOf(unique.slice(start, start + CHUNK_SIZE))
      .filter((post) => post.ownerId === ownerId && post.category === category)
      .delete();
  }
  return removed;
}

/** 删除一条归档记录。X 侧操作成功后调用，让本地立刻反映结果。 */
export async function deleteArchivedItem(
  ownerId: string,
  category: ArchiveCategory,
  entityId: string,
): Promise<void> {
  const id = `${ownerId}:${category === "following" ? "following" : category}:${entityId}`;
  if (category === "following") await archiveDb.users.delete(id);
  else await archiveDb.posts.delete(id);
}

/** Clears one X account without touching any other locally archived account. */
export async function clearOwnerData(ownerId: string): Promise<void> {
  await archiveDb.transaction(
    "rw",
    [
      archiveDb.posts,
      archiveDb.users,
      archiveDb.syncStates,
      archiveDb.settings,
    ],
    async () => {
      await Promise.all([
        archiveDb.posts.where("ownerId").equals(ownerId).delete(),
        archiveDb.users.where("ownerId").equals(ownerId).delete(),
        archiveDb.syncStates.where("ownerId").equals(ownerId).delete(),
      ]);

      const profile = await getActiveProfile();
      if (profile?.id === ownerId) {
        await archiveDb.settings.delete(ACTIVE_PROFILE_SETTING_KEY);
      }
    },
  );
}

function isExtensionPage(): boolean {
  // In-app browsers may expose a chrome.runtime object to regular http pages.
  // The document protocol is the reliable distinction between the Vite demo
  // and the actual packaged extension app.
  return (
    typeof globalThis.location !== "undefined" &&
    globalThis.location.protocol === "chrome-extension:"
  );
}

function isDevelopmentBuild(): boolean {
  return import.meta.env.DEV || import.meta.env.MODE === "development";
}

const DEMO_PROFILE: AccountProfile = {
  id: "demo-owner",
  name: "林屿",
  handle: "linyu_notes",
  avatarUrl: "https://i.pravatar.cc/160?img=12",
};

function demoPost(
  category: "bookmark" | "like",
  sequence: number,
  values: Pick<
    ArchivedPost,
    | "authorId"
    | "authorName"
    | "authorHandle"
    | "authorAvatarUrl"
    | "authorVerified"
    | "text"
    | "language"
    | "media"
    | "metrics"
  >,
): ArchivedPost {
  const tweetId = `1959800000000000${String(sequence).padStart(3, "0")}`;
  const now = Date.now();

  return {
    id: `${DEMO_PROFILE.id}:${category}:${tweetId}`,
    ownerId: DEMO_PROFILE.id,
    category,
    tweetId,
    sortIndex: `1959800000000000${String(900 - sequence).padStart(3, "0")}`,
    createdAt: now - sequence * 3_600_000,
    archivedAt: now - Math.max(1, sequence - 2) * 1_800_000,
    ...values,
  };
}

function demoUser(
  sequence: number,
  values: Omit<
    ArchivedUser,
    | "id"
    | "ownerId"
    | "category"
    | "userId"
    | "sortIndex"
    | "createdAt"
    | "archivedAt"
  >,
): ArchivedUser {
  const userId = `1842000000000000${String(sequence).padStart(3, "0")}`;
  const now = Date.now();

  return {
    id: `${DEMO_PROFILE.id}:following:${userId}`,
    ownerId: DEMO_PROFILE.id,
    category: "following",
    userId,
    sortIndex: `1959700000000000${String(900 - sequence).padStart(3, "0")}`,
    createdAt: now - (1_200 + sequence * 90) * 86_400_000,
    archivedAt: now - sequence * 86_400_000,
    ...values,
  };
}

function createDemoPosts(): ArchivedPost[] {
  return [
    demoPost("bookmark", 1, {
      authorId: "44196397",
      authorName: "Elon Musk",
      authorHandle: "elonmusk",
      authorAvatarUrl: "https://i.pravatar.cc/160?img=11",
      authorVerified: true,
      text: "The best interfaces remove a decision instead of adding another setting.",
      language: "en",
      media: [],
      metrics: { replies: 2_841, reposts: 8_392, likes: 63_205, views: 8_740_000 },
    }),
    demoPost("bookmark", 2, {
      authorId: "demo-design-lab",
      authorName: "Design Details",
      authorHandle: "designdetailsfm",
      authorAvatarUrl: "https://i.pravatar.cc/160?img=5",
      authorVerified: true,
      text: "收藏了一套很实用的空状态设计方法：先说明发生了什么，再给一个明确且低成本的下一步。",
      language: "zh",
      media: [
        {
          id: "demo-media-1",
          type: "image",
          url: "https://images.unsplash.com/photo-1559028012-481c04fa702d?auto=format&fit=crop&w=1200&q=80",
          previewUrl: "https://images.unsplash.com/photo-1559028012-481c04fa702d?auto=format&fit=crop&w=640&q=70",
          width: 1200,
          height: 800,
        },
      ],
      metrics: { replies: 38, reposts: 416, likes: 2_701, views: 186_000 },
    }),
    demoPost("bookmark", 3, {
      authorId: "demo-engineering",
      authorName: "Engineering Notes",
      authorHandle: "engineeringnotes",
      authorAvatarUrl: "https://i.pravatar.cc/160?img=8",
      authorVerified: false,
      text: "A reliable sync job needs three durable facts: the last cursor, the last successful timestamp, and enough context to explain its last failure.",
      language: "en",
      media: [],
      metrics: { replies: 16, reposts: 129, likes: 1_084, views: 72_300 },
    }),
    demoPost("like", 4, {
      authorId: "demo-product",
      authorName: "产品沉思录",
      authorHandle: "pmthinking",
      authorAvatarUrl: "https://i.pravatar.cc/160?img=32",
      authorVerified: false,
      text: "产品的第一版，真正需要回答的不是“还能加什么”，而是“用户最短多久能得到第一次价值”。",
      language: "zh",
      media: [],
      metrics: { replies: 91, reposts: 632, likes: 4_812, views: 382_000 },
    }),
    demoPost("like", 5, {
      authorId: "demo-space",
      authorName: "NASA Webb Telescope",
      authorHandle: "NASAWebb",
      authorAvatarUrl: "https://i.pravatar.cc/160?img=47",
      authorVerified: true,
      text: "A new view of a stellar nursery, captured in layers of gas, dust, and young stars.",
      language: "en",
      media: [
        {
          id: "demo-media-2",
          type: "image",
          url: "https://images.unsplash.com/photo-1462331940025-496dfbfc7564?auto=format&fit=crop&w=1200&q=80",
          previewUrl: "https://images.unsplash.com/photo-1462331940025-496dfbfc7564?auto=format&fit=crop&w=640&q=70",
          width: 1200,
          height: 800,
        },
      ],
      metrics: { replies: 1_203, reposts: 14_892, likes: 86_041, views: 12_700_000 },
    }),
  ];
}

function createDemoUsers(): ArchivedUser[] {
  return [
    demoUser(1, {
      name: "Karpathy",
      handle: "karpathy",
      avatarUrl: "https://i.pravatar.cc/160?img=14",
      bannerUrl: "https://images.unsplash.com/photo-1518770660439-4636190af475?auto=format&fit=crop&w=1400&q=75",
      bio: "I like to train deep neural nets on large datasets.",
      location: "San Francisco",
      website: "https://karpathy.ai",
      followersCount: 1_420_000,
      followingCount: 872,
      postsCount: 6_812,
      likesCount: 12_403,
      verified: true,
      protected: false,
    }),
    demoUser(2, {
      name: "少楠",
      handle: "shaonan",
      avatarUrl: "https://i.pravatar.cc/160?img=3",
      bio: "产品、设计与长期主义。记录那些真正改变工作方式的细节。",
      location: "杭州",
      website: "https://example.com",
      followersCount: 68_420,
      followingCount: 1_103,
      postsCount: 9_481,
      likesCount: 24_901,
      verified: false,
      protected: false,
    }),
    demoUser(3, {
      name: "Linear",
      handle: "linear",
      avatarUrl: "https://i.pravatar.cc/160?img=21",
      bannerUrl: "https://images.unsplash.com/photo-1557682250-33bd709cbe85?auto=format&fit=crop&w=1400&q=75",
      bio: "The system for modern product development.",
      location: "Remote",
      website: "https://linear.app",
      followersCount: 192_600,
      followingCount: 102,
      postsCount: 2_112,
      likesCount: 3_820,
      verified: true,
      protected: false,
    }),
  ];
}

/**
 * Adds a local-only demo account for Vite development. Production extension
 * builds, including unpacked extension pages with a runtime id, are never
 * seeded. Existing user data is also left untouched.
 */
export async function seedDemoData(): Promise<AccountProfile | null> {
  if (!isDevelopmentBuild() || isExtensionPage()) {
    return null;
  }

  const existingProfile = await getActiveProfile();
  if (existingProfile) {
    return existingProfile;
  }

  await archiveDb.transaction(
    "rw",
    [archiveDb.posts, archiveDb.users, archiveDb.settings],
    async () => {
      await archiveDb.posts.bulkPut(createDemoPosts());
      await archiveDb.users.bulkPut(createDemoUsers());
      await archiveDb.settings.put({
        key: ACTIVE_PROFILE_SETTING_KEY,
        value: DEMO_PROFILE,
        updatedAt: Date.now(),
      });
    },
  );

  return DEMO_PROFILE;
}
