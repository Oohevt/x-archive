import { describe, expect, it } from "vitest";

import {
  BULK_DEMO_COUNTS,
  generateBulkPosts,
} from "../src/data/seedBulkDemo";

describe("generateBulkPosts", () => {
  it("按请求的数量生成，并带正确的归属与主键", () => {
    const posts = generateBulkPosts("like", BULK_DEMO_COUNTS.like);
    expect(posts).toHaveLength(250);
    expect(posts[0]).toMatchObject({
      id: "demo-owner:like:like-bulk-0",
      ownerId: "demo-owner",
      category: "like",
      tweetId: "like-bulk-0",
    });
  });

  it("sortIndex 严格递减且唯一，保证分页顺序稳定", () => {
    const posts = generateBulkPosts("bookmark", BULK_DEMO_COUNTS.bookmark);
    const sortIndexes = posts.map((post) => post.sortIndex);
    expect(new Set(sortIndexes).size).toBe(sortIndexes.length);
    // 19 位数字超出 Number 安全整数范围，同步层就是用 BigInt 比较的。
    for (let index = 1; index < sortIndexes.length; index += 1) {
      expect(BigInt(sortIndexes[index - 1])).toBeGreaterThan(
        BigInt(sortIndexes[index]),
      );
    }
  });

  it("动效卡片落在每页开头附近，视频带可切码率变体", () => {
    const posts = generateBulkPosts("like", 250);
    const byIndex = (index: number) =>
      posts.find((post) => post.tweetId === `like-bulk-${index}`)!;

    // 第 0 条是带双档码率的视频：悬停选低档，详情面板播高档。
    const featured = byIndex(0);
    expect(featured.media[0].type).toBe("video");
    expect(featured.media[0].variants).toHaveLength(2);
    expect(featured.media[0].variants![0].bitrate).toBeGreaterThan(
      featured.media[0].variants![1].bitrate,
    );

    for (const index of [7, 100, 150, 200, 249]) {
      const media = byIndex(index).media[0];
      expect(["video", "gif"]).toContain(media.type);
    }

    // 非动效位置应是文字或图片，且每张卡都有媒体（文字卡除外）。
    const plain = byIndex(1);
    expect(plain.media[0].type).toBe("image");
    const textOnly = byIndex(3);
    expect(textOnly.media).toEqual([]);
  });

  it("createdAt 由基准时间推导，保证两次生成之间幂等可用", () => {
    const [first] = generateBulkPosts("like", 1, 1_777_777_777_000);
    const [second] = generateBulkPosts("like", 1, 1_777_777_777_000);
    expect(second.createdAt).toBe(first.createdAt);
  });
});
