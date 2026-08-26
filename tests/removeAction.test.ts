import { describe, expect, it } from "vitest";

import {
  removeActionCopy,
  removeActionEntityId,
} from "../src/components/removeAction";
import type { ArchivedPost, ArchivedUser } from "../src/shared/types";

describe("removeActionCopy", () => {
  it("三个分类各自给出对应文案", () => {
    expect(removeActionCopy("bookmark").label).toBe("取消收藏");
    expect(removeActionCopy("like").label).toBe("取消点赞");
    expect(removeActionCopy("following").label).toBe("取消关注");
  });

  it("每个分类都有确认文案，不允许一击生效", () => {
    // 这些操作会改动真实 X 账号且无法撤销。
    for (const category of ["bookmark", "like", "following"] as const) {
      expect(removeActionCopy(category).confirm).toMatch(/确认/);
    }
  });
});

describe("removeActionEntityId", () => {
  it("书签与点赞取 tweetId", () => {
    const post = {
      id: "owner:like:1",
      category: "like",
      tweetId: "1880951462588805562",
      authorId: "42",
    } as ArchivedPost;
    expect(removeActionEntityId(post)).toBe("1880951462588805562");
  });

  it("关注取 userId 而非 authorId", () => {
    // 取关调用的是 friendships/destroy，参数必须是被关注者的 user_id。
    const user = {
      id: "owner:following:99",
      category: "following",
      userId: "99",
    } as ArchivedUser;
    expect(removeActionEntityId(user)).toBe("99");
  });
});
