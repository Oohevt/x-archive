import Dexie from "dexie";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  XArchiveDB,
  archiveDb,
  clearOwnerData,
  commitSyncPage,
  getActiveProfile,
  getCategoryCounts,
  getCategoryItems,
  getSyncState,
  putSyncState,
  seedDemoData,
  setActiveProfile,
  upsertPosts,
  upsertUsers,
  sweepRecordsMissingSince,
  sweepUnavailablePosts,
  countCategoryItems,
} from "../src/data/db";
import type {
  ArchivedPost,
  ArchivedUser,
  SyncState,
} from "../src/shared/types";

function post(
  ownerId: string,
  category: "bookmark" | "like",
  tweetId: string,
  sortIndex: string,
  text = `post-${tweetId}`,
  createdAt = 1_700_000_000_000,
): ArchivedPost {
  return {
    id: `${ownerId}:${category}:${tweetId}`,
    ownerId,
    category,
    tweetId,
    sortIndex,
    authorId: `author-${tweetId}`,
    authorName: "Test Author",
    authorHandle: "testauthor",
    authorAvatarUrl: "https://example.com/avatar.png",
    authorVerified: false,
    text,
    createdAt,
    archivedAt: 1_700_000_001_000,
    media: [],
    metrics: { replies: 1, reposts: 2, likes: 3, views: 4 },
  };
}

function user(
  ownerId: string,
  userId: string,
  sortIndex: string,
  name = `user-${userId}`,
): ArchivedUser {
  return {
    id: `${ownerId}:following:${userId}`,
    ownerId,
    category: "following",
    userId,
    sortIndex,
    name,
    handle: `handle${userId}`,
    avatarUrl: "https://example.com/user.png",
    bio: "Test profile",
    createdAt: 1_600_000_000_000,
    archivedAt: 1_700_000_000_000,
    followersCount: 10,
    followingCount: 20,
    postsCount: 30,
    likesCount: 40,
    verified: false,
    protected: false,
  };
}

beforeEach(async () => {
  archiveDb.close();
  await archiveDb.delete();
  await archiveDb.open();
});

afterAll(async () => {
  archiveDb.close();
  await archiveDb.delete();
});

describe("XArchiveDB", () => {
  it("isolates records by owner and category", async () => {
    const ownerAPost = post("owner-a", "bookmark", "1", "0003");
    const ownerBPost = post("owner-b", "bookmark", "1", "0001");
    const ownerAUser = user("owner-a", "10", "0004");
    const ownerBUser = user("owner-b", "10", "0005");
    // Deliberately provide colliding caller ids. The storage boundary must
    // derive account-scoped ids instead of allowing one account to overwrite
    // another account's record.
    ownerAPost.id = "1";
    ownerBPost.id = "1";
    ownerAUser.id = "10";
    ownerBUser.id = "10";

    await upsertPosts([
      ownerAPost,
      post("owner-a", "like", "2", "0002"),
      ownerBPost,
    ]);
    await upsertUsers([ownerAUser, ownerBUser]);

    const ownerABookmarks = await getCategoryItems("owner-a", "bookmark");
    const ownerALikes = await getCategoryItems("owner-a", "like");
    const ownerAFollowing = await getCategoryItems("owner-a", "following");

    expect(ownerABookmarks.map((item) => item.id)).toEqual([
      "owner-a:bookmark:1",
    ]);
    expect(ownerALikes.map((item) => item.id)).toEqual(["owner-a:like:2"]);
    expect(ownerAFollowing.map((item) => item.id)).toEqual([
      "owner-a:following:10",
    ]);
  });

  it("按 X 时间线顺序翻页，并以 id 作为稳定的并列打破项", async () => {
    await upsertPosts([
      post("owner-a", "bookmark", "1", "0001", undefined, 1_000),
      post("owner-a", "bookmark", "2", "0003", undefined, 3_000),
      post("owner-a", "bookmark", "3", "0002", undefined, 2_000),
      post("owner-a", "bookmark", "4", "0003", undefined, 3_000),
      post("owner-a", "bookmark", "5", "0003", undefined, 3_000),
    ]);

    const firstPage = await getCategoryItems("owner-a", "bookmark", {
      limit: 2,
    });
    const secondPage = await getCategoryItems("owner-a", "bookmark", {
      limit: 3,
      cursor: firstPage.at(-1)
        ? {
            sortIndex: firstPage.at(-1)!.sortIndex,
            createdAt: firstPage.at(-1)!.createdAt,
            id: firstPage.at(-1)!.id,
          }
        : undefined,
    });
    const offsetPage = await getCategoryItems("owner-a", "bookmark", {
      limit: 2,
      offset: 1,
    });

    expect(firstPage.map((item) => item.id)).toEqual([
      "owner-a:bookmark:5",
      "owner-a:bookmark:4",
    ]);
    expect(secondPage.map((item) => item.id)).toEqual([
      "owner-a:bookmark:2",
      "owner-a:bookmark:3",
      "owner-a:bookmark:1",
    ]);
    expect(offsetPage.map((item) => item.id)).toEqual([
      "owner-a:bookmark:4",
      "owner-a:bookmark:2",
    ]);
  });

  it("paginates oldest posts globally without skipping equal timestamps", async () => {
    await upsertPosts([
      post("owner-a", "like", "1", "0099", undefined, 3_000),
      post("owner-a", "like", "2", "0001", undefined, 1_000),
      post("owner-a", "like", "3", "0050", undefined, 2_000),
      post("owner-a", "like", "4", "0002", undefined, 1_000),
    ]);

    const firstPage = await getCategoryItems("owner-a", "like", {
      limit: 2,
      sortOrder: "oldest",
    });
    const last = firstPage.at(-1)!;
    const secondPage = await getCategoryItems("owner-a", "like", {
      limit: 2,
      sortOrder: "oldest",
      cursor: {
        sortIndex: last.sortIndex,
        createdAt: last.createdAt,
        id: last.id,
      },
    });

    expect(firstPage.map((item) => item.id)).toEqual([
      "owner-a:like:2",
      "owner-a:like:4",
    ]);
    expect(secondPage.map((item) => item.id)).toEqual([
      "owner-a:like:3",
      "owner-a:like:1",
    ]);
  });

  it("counts all categories for only the requested owner", async () => {
    await upsertPosts([
      post("owner-a", "bookmark", "1", "0004"),
      post("owner-a", "bookmark", "2", "0003"),
      post("owner-a", "like", "3", "0002"),
      post("owner-b", "like", "4", "0001"),
    ]);
    await upsertUsers([
      user("owner-a", "10", "0002"),
      user("owner-a", "11", "0001"),
      user("owner-b", "12", "0003"),
    ]);

    await expect(getCategoryCounts("owner-a")).resolves.toEqual({
      bookmark: 2,
      like: 1,
      following: 2,
    });
    await expect(getCategoryCounts("owner-b")).resolves.toEqual({
      bookmark: 0,
      like: 1,
      following: 1,
    });
  });

  it("upserts existing posts and users instead of duplicating them", async () => {
    const initialPost = post("owner-a", "bookmark", "1", "0001", "before");
    const initialUser = user("owner-a", "10", "0001", "Before");
    await upsertPosts([initialPost]);
    await upsertUsers([initialUser]);

    await upsertPosts([{ ...initialPost, text: "after", sortIndex: "0002" }]);
    await upsertUsers([{ ...initialUser, name: "After", sortIndex: "0002" }]);

    const posts = await getCategoryItems("owner-a", "bookmark");
    const users = await getCategoryItems("owner-a", "following");
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ text: "after", sortIndex: "0002" });
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({ name: "After", sortIndex: "0002" });
  });

  it("persists sync state and clears only the selected account", async () => {
    const syncState: SyncState = {
      id: "caller-provided-id",
      ownerId: "owner-a",
      category: "bookmark",
      cursor: "cursor-a",
      phase: "complete",
      syncedCount: 12,
      lastSyncedAt: 1_700_000_000_000,
    };

    await putSyncState(syncState);
    await setActiveProfile({
      id: "owner-a",
      name: "Owner A",
      handle: "owner_a",
      avatarUrl: "https://example.com/a.png",
    });
    await upsertPosts([
      post("owner-a", "bookmark", "1", "0002"),
      post("owner-b", "bookmark", "2", "0001"),
    ]);

    await expect(getSyncState("owner-a", "bookmark")).resolves.toMatchObject({
      id: "owner-a:bookmark",
      cursor: "cursor-a",
    });

    await clearOwnerData("owner-a");

    await expect(getActiveProfile()).resolves.toBeNull();
    await expect(getSyncState("owner-a", "bookmark")).resolves.toBeNull();
    await expect(getCategoryCounts("owner-a")).resolves.toEqual({
      bookmark: 0,
      like: 0,
      following: 0,
    });
    await expect(getCategoryCounts("owner-b")).resolves.toMatchObject({
      bookmark: 1,
    });
  });

  it("migrates an existing version 1 database without losing records", async () => {
    const databaseName = `x-archive-v1-migration-${Date.now()}`;
    const legacyDb = new Dexie(databaseName);
    legacyDb.version(1).stores({
      posts:
        "&id, [ownerId+category], [ownerId+category+sortIndex], ownerId, category, sortIndex, tweetId, authorId, createdAt, archivedAt",
      users:
        "&id, [ownerId+category], [ownerId+category+sortIndex], ownerId, category, sortIndex, userId, createdAt, archivedAt",
      syncStates:
        "&id, &[ownerId+category], ownerId, category, phase, lastSyncedAt",
      settings: "&key, updatedAt",
    });

    try {
      await legacyDb.table<ArchivedPost, string>("posts").put(
        post("owner-a", "bookmark", "legacy", "0001"),
      );
      legacyDb.close();

      const upgradedDb = new XArchiveDB(databaseName);
      try {
        await upgradedDb.open();
        const migrated = await upgradedDb.posts
          .where("[ownerId+category+sortIndex+id]")
          .between(
            ["owner-a", "bookmark", "", ""],
            ["owner-a", "bookmark", "\uffff", "\uffff"],
            true,
            true,
          )
          .toArray();

        expect(upgradedDb.verno).toBe(3);
        expect(migrated.map((item) => item.tweetId)).toEqual(["legacy"]);
      } finally {
        upgradedDb.close();
      }
    } finally {
      legacyDb.close();
      await Dexie.delete(databaseName);
    }
  });

  it("commits a sync page and checkpoint atomically", async () => {
    const invalidState = {
      ownerId: "owner-a",
      category: "bookmark" as const,
      cursor: "next-cursor",
      phase: "syncing" as const,
      syncedCount: 1,
      lastSyncedAt: null,
      // IndexedDB cannot clone a function. This deliberately fails after the
      // page write so the test can prove that the transaction rolls it back.
      errorMessage: (() => undefined) as unknown as string,
    };

    await expect(
      commitSyncPage({
        posts: [post("owner-a", "bookmark", "atomic", "0001")],
        state: invalidState,
      }),
    ).rejects.toBeDefined();
    await expect(getCategoryCounts("owner-a")).resolves.toMatchObject({
      bookmark: 0,
    });
    await expect(getSyncState("owner-a", "bookmark")).resolves.toBeNull();

    await commitSyncPage({
      posts: [post("owner-a", "bookmark", "atomic", "0001")],
      state: { ...invalidState, errorMessage: undefined },
    });

    await expect(getCategoryCounts("owner-a")).resolves.toMatchObject({
      bookmark: 1,
    });
    await expect(getSyncState("owner-a", "bookmark")).resolves.toMatchObject({
      cursor: "next-cursor",
      syncedCount: 1,
    });
  });

  it("rejects a sync page that does not match its owner and category", async () => {
    const state = {
      ownerId: "owner-a",
      category: "bookmark" as const,
      cursor: "must-not-advance",
      phase: "syncing" as const,
      syncedCount: 1,
      lastSyncedAt: null,
    };

    await expect(
      commitSyncPage({
        posts: [post("owner-b", "bookmark", "wrong-owner", "0002")],
        state,
      }),
    ).rejects.toThrow("同步页与账号或分类不匹配");
    await expect(
      commitSyncPage({
        users: [user("owner-a", "wrong-category", "0001")],
        state,
      }),
    ).rejects.toThrow("同步页与账号或分类不匹配");

    await expect(getCategoryCounts("owner-a")).resolves.toEqual({
      bookmark: 0,
      like: 0,
      following: 0,
    });
    await expect(getCategoryCounts("owner-b")).resolves.toEqual({
      bookmark: 0,
      like: 0,
      following: 0,
    });
    await expect(getSyncState("owner-a", "bookmark")).resolves.toBeNull();
  });

  it("seeds realistic demo data once on a non-extension development page", async () => {
    expect(globalThis.location.protocol).not.toBe("chrome-extension:");

    const profile = await seedDemoData();
    expect(profile).toMatchObject({ id: "demo-owner", handle: "linyu_notes" });
    await expect(getActiveProfile()).resolves.toEqual(profile);
    await expect(getCategoryCounts("demo-owner")).resolves.toEqual({
      bookmark: 3,
      like: 2,
      following: 3,
    });

    await seedDemoData();
    await expect(getCategoryCounts("demo-owner")).resolves.toEqual({
      bookmark: 3,
      like: 2,
      following: 3,
    });
  });

  it("repairs orphaned demo records when the active profile is missing", async () => {
    await seedDemoData();
    await archiveDb.settings.delete("activeProfile");
    await archiveDb.posts.delete(
      "demo-owner:bookmark:1959800000000000001",
    );

    await expect(getActiveProfile()).resolves.toBeNull();
    await expect(getCategoryCounts("demo-owner")).resolves.toMatchObject({
      bookmark: 2,
    });

    await expect(seedDemoData()).resolves.toMatchObject({ id: "demo-owner" });
    await expect(getActiveProfile()).resolves.toMatchObject({ id: "demo-owner" });
    await expect(getCategoryCounts("demo-owner")).resolves.toEqual({
      bookmark: 3,
      like: 2,
      following: 3,
    });
  });
});

describe("sweepRecordsMissingSince", () => {
  const OWNER = "owner-1";

  function follower(userId: string, archivedAt: number): ArchivedUser {
    return {
      id: `${OWNER}:following:${userId}`,
      ownerId: OWNER,
      category: "following",
      userId,
      sortIndex: userId,
      name: `User ${userId}`,
      handle: `user${userId}`,
      avatarUrl: "",
      bio: "",
      createdAt: 1,
      archivedAt,
      followersCount: 0,
      followingCount: 0,
      postsCount: 0,
      likesCount: 0,
      verified: false,
      protected: false,
    };
  }

  it("删除本轮未再返回的记录，保留本轮见过的", async () => {
    await archiveDb.users.bulkPut([
      follower("kept-a", 2_000),
      follower("kept-b", 2_500),
      follower("unfollowed", 1_000),
    ]);

    await expect(
      sweepRecordsMissingSince(OWNER, "following", 2_000),
    ).resolves.toBe(1);

    const remaining = await archiveDb.users
      .where("[ownerId+category]")
      .equals([OWNER, "following"])
      .toArray();
    expect(remaining.map((user) => user.userId).sort()).toEqual([
      "kept-a",
      "kept-b",
    ]);
  });

  it("不触碰其他账号的归档", async () => {
    await archiveDb.users.bulkPut([
      follower("mine", 1_000),
      { ...follower("theirs", 1_000), id: "owner-2:following:theirs", ownerId: "owner-2" },
    ]);

    await sweepRecordsMissingSince(OWNER, "following", 5_000);

    await expect(
      archiveDb.users.where("ownerId").equals("owner-2").count(),
    ).resolves.toBe(1);
  });


  it("起始时间无效时不删除任何东西", async () => {
    await archiveDb.users.bulkPut([follower("safe", 1_000)]);

    await expect(
      sweepRecordsMissingSince(OWNER, "following", 0),
    ).resolves.toBe(0);
    await expect(
      sweepRecordsMissingSince(OWNER, "following", Number.NaN),
    ).resolves.toBe(0);
    await expect(archiveDb.users.count()).resolves.toBe(1);
  });
});

describe("sweepUnavailablePosts", () => {
  it("仅删除同账号同分类且 sortIndex 命中的记录", async () => {
    await archiveDb.posts.bulkPut([
      post("owner-a", "bookmark", "1", "300"),
      post("owner-a", "bookmark", "2", "299"),
      post("owner-a", "like", "3", "300"),
      post("owner-b", "bookmark", "4", "300"),
    ]);

    await expect(
      sweepUnavailablePosts("owner-a", "bookmark", ["300", "888"]),
    ).resolves.toBe(1);

    const remaining = await archiveDb.posts.toArray();
    expect(remaining.map((item) => item.id).sort()).toEqual([
      "owner-a:bookmark:2",
      "owner-a:like:3",
      "owner-b:bookmark:4",
    ]);
  });

  it("空列表与空 sortIndex 不删除任何东西", async () => {
    await archiveDb.posts.bulkPut([
      post("owner-a", "bookmark", "1", "300"),
      post("owner-a", "bookmark", "2", ""),
    ]);

    await expect(sweepUnavailablePosts("owner-a", "bookmark", [])).resolves.toBe(0);
    await expect(
      sweepUnavailablePosts("owner-a", "bookmark", [""]),
    ).resolves.toBe(0);
    await expect(archiveDb.posts.count()).resolves.toBe(2);
  });
});

describe("点赞列表按点赞顺序排列", () => {
  const OWNER = "owner-order";

  it("新点赞的旧推文排在最前，而不是按发布时间沉到中间", async () => {
    // 用户在 X 上点赞一条 2024 年的旧推文：它在时间线顶部，sortIndex 最大，
    // 但 createdAt 最小。按发布时间排会沉到列表中段，看起来像没同步到。
    await archiveDb.posts.bulkPut([
      post(OWNER, "like", "recent-tweet", "900", "近期推文", 1_700_000_000_000),
      post(OWNER, "like", "older-tweet", "800", "较早推文", 1_600_000_000_000),
      post(OWNER, "like", "just-liked-old", "999", "刚点赞的旧推文", 1_400_000_000_000),
    ]);

    const page = await getCategoryItems(OWNER, "like", { limit: 10 });

    expect(page.map((item) => item.sortIndex)).toEqual(["999", "900", "800"]);
    expect((page[0] as ArchivedPost).text).toBe("刚点赞的旧推文");
  });

  it("翻页游标用 sortIndex，不会在边界跳条目", async () => {
    await archiveDb.posts.bulkPut(
      ["500", "400", "300", "200"].map((sortIndex) =>
        post(OWNER, "like", `t-${sortIndex}`, sortIndex),
      ),
    );

    const first = await getCategoryItems(OWNER, "like", { limit: 2 });
    const last = first.at(-1)!;
    const second = await getCategoryItems(OWNER, "like", {
      limit: 2,
      cursor: {
        sortIndex: last.sortIndex,
        createdAt: last.createdAt,
        id: last.id,
      },
    });

    expect(first.map((i) => i.sortIndex)).toEqual(["500", "400"]);
    expect(second.map((i) => i.sortIndex)).toEqual(["300", "200"]);
  });
});

describe("按条件筛选归档", () => {
  const OWNER = "owner-filter";
  const AUG = new Date(2026, 7, 20).getTime();
  const JUL = new Date(2026, 6, 20).getTime();

  beforeEach(async () => {
    await archiveDb.posts.bulkPut([
      post(OWNER, "like", "aug-a1", "900", "八月-作者1", AUG),
      post(OWNER, "like", "aug-a2", "800", "八月-作者2", AUG),
      post(OWNER, "like", "jul-a1", "700", "七月-作者1", JUL),
    ]);
    await archiveDb.posts.update(`${OWNER}:like:aug-a2`, { authorId: "other" });
    await archiveDb.posts.update(`${OWNER}:like:jul-a1`, {
      authorId: "author-aug-a1",
    });
  });

  it("按作者筛选只留下该作者的内容", async () => {
    const page = await getCategoryItems(OWNER, "like", {
      filters: { authorId: "author-aug-a1" },
    });
    expect(page.map((item) => item.sortIndex)).toEqual(["900", "700"]);
  });

  it("筛选结果仍按时间线顺序排列", async () => {
    const page = await getCategoryItems(OWNER, "like", {
      filters: { authorId: "author-aug-a1" },
    });
    expect(page[0].sortIndex).toBe("900");
  });

  it("筛选后的计数与结果条数一致，分页器才不会多出空白页", async () => {
    const filters = { authorId: "author-aug-a1" };
    const page = await getCategoryItems(OWNER, "like", { filters, limit: 100 });
    await expect(countCategoryItems(OWNER, "like", filters)).resolves.toBe(
      page.length,
    );
  });

  it("无筛选时计数等于该分类全部条数", async () => {
    await expect(countCategoryItems(OWNER, "like")).resolves.toBe(3);
    await expect(
      countCategoryItems(OWNER, "like", { range: "all" }),
    ).resolves.toBe(3);
  });

  it("筛选时用 offset 分页，不会因游标跳过记录", async () => {
    const filters = { authorId: "author-aug-a1" };
    const first = await getCategoryItems(OWNER, "like", { filters, limit: 1 });
    const second = await getCategoryItems(OWNER, "like", {
      filters,
      limit: 1,
      offset: 1,
    });
    expect(first[0].sortIndex).toBe("900");
    expect(second[0].sortIndex).toBe("700");
  });
});
