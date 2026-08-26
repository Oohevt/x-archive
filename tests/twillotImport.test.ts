import { describe, expect, it } from "vitest";

import { parseTwillotLikesJsonl } from "../src/data/twillotImport";

function row(values: Record<string, unknown> = {}): string {
  return JSON.stringify({
    tweet_id: "100",
    owner_id: "owner-a",
    category_name: "like",
    sort_index: "900",
    user_id: "author-1",
    username: "作者",
    screen_name: "author",
    avatar_url: "https://example.com/avatar.jpg",
    full_text: "测试推文",
    created_at: 1_700_000_000,
    request_at: 1_700_000_100,
    reply_count: 2,
    retweet_count: 3,
    favorite_count: 4,
    views_count: "5",
    media_items: [],
    ...values,
  });
}

describe("Twillot likes import", () => {
  it("imports only likes belonging to the active account", () => {
    const result = parseTwillotLikesJsonl([
      row(),
      row({ tweet_id: "200", owner_id: "owner-b" }),
      row({ tweet_id: "300", category_name: "bookmark" }),
    ].join("\n"), "owner-a", 123);

    expect(result).toMatchObject({
      matchingLikes: 1,
      otherAccountLikes: 1,
      skippedRows: 1,
    });
    expect(result.posts).toHaveLength(1);
    expect(result.posts[0]).toMatchObject({
      id: "owner-a:like:100",
      ownerId: "owner-a",
      category: "like",
      tweetId: "100",
      createdAt: 1_700_000_000_000,
      archivedAt: 1_700_000_100_000,
      metrics: { replies: 2, reposts: 3, likes: 4, views: 5 },
    });
  });

  it("deduplicates tweets and keeps media usable", () => {
    const media = [{
      id_str: "media-1",
      type: "photo",
      media_url_https: "https://example.com/image.jpg",
      original_info: { width: 1200, height: 800 },
    }];
    const result = parseTwillotLikesJsonl([
      row({ media_items: media }),
      row({ full_text: "更新后的内容", media_items: media }),
    ].join("\n"), "owner-a");

    expect(result.matchingLikes).toBe(2);
    expect(result.posts).toHaveLength(1);
    expect(result.posts[0].text).toBe("更新后的内容");
    expect(result.posts[0].media[0]).toMatchObject({
      id: "media-1",
      type: "image",
      url: "https://example.com/image.jpg",
      width: 1200,
      height: 800,
    });
  });

  it("reports the exact invalid JSON line", () => {
    expect(() => parseTwillotLikesJsonl(`${row()}\n{bad`, "owner-a"))
      .toThrow("第 2 行不是有效 JSON");
  });
});
