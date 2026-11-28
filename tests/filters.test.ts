import { describe, expect, it } from "vitest";

import {
  compileFilters,
  hasActiveFilters,
  itemAuthorId,
  resolveDateRange,
} from "../src/data/filters";
import { searchableText } from "../src/data/filters";
import type { ArchivedPost, ArchivedUser } from "../src/shared/types";

// 2026-08-26 是周三，用它做基准能同时验证"周内"和"跨周"两种边界。
const WEDNESDAY = new Date(2026, 7, 26, 15, 30).getTime();

function at(year: number, month: number, day: number, hour = 12): number {
  return new Date(year, month - 1, day, hour).getTime();
}

describe("resolveDateRange", () => {
  it("不筛选时返回 null，调用方可以走索引快路径", () => {
    expect(resolveDateRange(undefined, WEDNESDAY)).toBeNull();
    expect(resolveDateRange("all", WEDNESDAY)).toBeNull();
  });

  it("本周从周一零点开始，而不是周日", () => {
    const range = resolveDateRange("thisWeek", WEDNESDAY)!;
    const from = new Date(range.from);
    expect(from.getDay()).toBe(1);
    expect(from.getDate()).toBe(24);
    expect([from.getHours(), from.getMinutes(), from.getSeconds()]).toEqual([
      0, 0, 0,
    ]);
  });

  it("周日归入上一周，不被当成新一周的开始", () => {
    const sunday = new Date(2026, 7, 30, 10).getTime();
    const range = resolveDateRange("thisWeek", sunday)!;
    expect(new Date(range.from).getDate()).toBe(24);
  });

  it("上周与本周首尾相接，不重叠也不留空隙", () => {
    const thisWeek = resolveDateRange("thisWeek", WEDNESDAY)!;
    const lastWeek = resolveDateRange("lastWeek", WEDNESDAY)!;
    expect(lastWeek.to).toBe(thisWeek.from);
    expect(thisWeek.from - lastWeek.from).toBe(7 * 24 * 3600 * 1000);
  });

  it("本月与上月按自然月边界切分", () => {
    const thisMonth = resolveDateRange("thisMonth", WEDNESDAY)!;
    const lastMonth = resolveDateRange("lastMonth", WEDNESDAY)!;
    expect(new Date(thisMonth.from).getMonth()).toBe(7);
    expect(new Date(thisMonth.from).getDate()).toBe(1);
    expect(new Date(lastMonth.from).getMonth()).toBe(6);
    expect(lastMonth.to).toBe(thisMonth.from);
  });

  it("跨年时上月回到去年十二月", () => {
    const january = new Date(2026, 0, 15).getTime();
    const lastMonth = resolveDateRange("lastMonth", january)!;
    expect(new Date(lastMonth.from).getFullYear()).toBe(2025);
    expect(new Date(lastMonth.from).getMonth()).toBe(11);
  });
});

describe("compileFilters", () => {
  const post = (createdAt: number, authorId = "a1") =>
    ({ category: "like", createdAt, authorId } as ArchivedPost);

  it("没有条件时返回 null", () => {
    expect(compileFilters({}, WEDNESDAY)).toBeNull();
    expect(compileFilters({ range: "all" }, WEDNESDAY)).toBeNull();
  });

  it("区间是左闭右开，边界那一刻只归属一侧", () => {
    const match = compileFilters({ range: "thisMonth" }, WEDNESDAY)!;
    const monthStart = resolveDateRange("thisMonth", WEDNESDAY)!;
    expect(match(post(monthStart.from))).toBe(true);
    expect(match(post(monthStart.to))).toBe(false);
    expect(match(post(monthStart.to - 1))).toBe(true);
  });

  it("按作者过滤", () => {
    const match = compileFilters({ authorId: "a1" }, WEDNESDAY)!;
    expect(match(post(at(2026, 8, 25), "a1"))).toBe(true);
    expect(match(post(at(2026, 8, 25), "a2"))).toBe(false);
  });

  it("多个条件之间是与关系", () => {
    const match = compileFilters(
      { range: "thisMonth", authorId: "a1" },
      WEDNESDAY,
    )!;
    expect(match(post(at(2026, 8, 25), "a1"))).toBe(true);
    expect(match(post(at(2026, 7, 25), "a1"))).toBe(false);
    expect(match(post(at(2026, 8, 25), "a2"))).toBe(false);
  });
});

describe("itemAuthorId", () => {
  it("推文取作者，关注取用户本人", () => {
    expect(itemAuthorId({ category: "like", authorId: "a1" } as ArchivedPost)).toBe("a1");
    expect(
      itemAuthorId({ category: "following", userId: "u9" } as ArchivedUser),
    ).toBe("u9");
  });
});

describe("hasActiveFilters", () => {
  it("只有真正会缩小结果集的条件才算生效", () => {
    expect(hasActiveFilters({})).toBe(false);
    expect(hasActiveFilters({ range: "all" })).toBe(false);
    expect(hasActiveFilters({ range: "thisWeek" })).toBe(true);
    expect(hasActiveFilters({ authorId: "a1" })).toBe(true);
  });
});

describe("searchableText", () => {
  it("推文搜正文、作者名与 handle，不只是正文", () => {
    const text = searchableText({
      category: "like",
      text: "Clash 客户端上线了",
      authorName: "花伤情犹在",
      authorHandle: "Flowers_hurt",
    } as ArchivedPost);
    expect(text).toContain("Clash");
    expect(text).toContain("花伤情犹在");
    expect(text).toContain("Flowers_hurt");
  });

  it("引用推文的内容一并纳入", () => {
    const text = searchableText({
      category: "like",
      text: "转",
      authorName: "A",
      authorHandle: "a",
      quotedPost: { authorName: "B", text: "被引用的原文" },
    } as ArchivedPost);
    expect(text).toContain("被引用的原文");
    expect(text).toContain("B");
  });

  it("用户搜昵称、handle 与简介", () => {
    const text = searchableText({
      category: "following",
      name: "某人",
      handle: "someone",
      bio: "做前端的",
    } as ArchivedUser);
    expect(text).toContain("某人");
    expect(text).toContain("someone");
    expect(text).toContain("做前端的");
  });
});

describe("搜索并入筛选", () => {
  const post = {
    category: "like",
    createdAt: new Date(2026, 7, 25).getTime(),
    authorId: "a1",
    text: "Clash 客户端上线了",
    authorName: "花伤情犹在",
    authorHandle: "Flowers_hurt",
  } as ArchivedPost;

  it("空搜索词不算生效条件", () => {
    expect(hasActiveFilters({ search: "   " })).toBe(false);
    expect(compileFilters({ search: "  " }, WEDNESDAY)).toBeNull();
  });

  it("搜索与时间、作者是与关系", () => {
    const match = compileFilters(
      { search: "clash", authorId: "a1", range: "thisMonth" },
      WEDNESDAY,
    )!;
    expect(match(post)).toBe(true);
    expect(match({ ...post, authorId: "a2" })).toBe(false);
    expect(match({ ...post, text: "别的内容", authorName: "x", authorHandle: "x" })).toBe(false);
  });
});

describe("media 筛选", () => {
  const withMedia = (types: Array<"image" | "video" | "gif">) =>
    ({
      category: "like",
      createdAt: at(2026, 8, 25),
      authorId: "a1",
      media: types.map((type, index) => ({
        id: `m-${index}`,
        type,
        url: `https://pbs.twimg.com/media/${index}.jpg`,
      })),
    }) as ArchivedPost;

  it("只看图片命中带图推文，纯文字与视频不命中", () => {
    const match = compileFilters({ media: "image" }, WEDNESDAY)!;
    expect(match(withMedia(["image"]))).toBe(true);
    expect(match(withMedia(["video"]))).toBe(false);
    expect(match(withMedia([]))).toBe(false);
  });

  it("只看视频把 GIF 一并计入", () => {
    // GIF 本质是循环 mp4，用户心智里它就是会动的内容。
    const match = compileFilters({ media: "video" }, WEDNESDAY)!;
    expect(match(withMedia(["video"]))).toBe(true);
    expect(match(withMedia(["gif"]))).toBe(true);
    expect(match(withMedia(["image"]))).toBe(false);
  });

  it("引用推文里的媒体也计入，正文没片但引用有视频时仍命中", () => {
    const quotedVideo = {
      ...withMedia([]),
      quotedPost: {
        tweetId: "q1",
        authorName: "B",
        authorHandle: "b",
        text: "引用",
        media: [
          {
            id: "q-m",
            type: "video" as const,
            url: "https://video.twimg.com/ext.mp4",
          },
        ],
      },
    };
    expect(compileFilters({ media: "video" }, WEDNESDAY)!(quotedVideo)).toBe(
      true,
    );
    expect(compileFilters({ media: "image" }, WEDNESDAY)!(quotedVideo)).toBe(
      false,
    );
  });

  it("关注用户没有媒体，媒体筛选下不命中", () => {
    const match = compileFilters({ media: "image" }, WEDNESDAY)!;
    const user = {
      category: "following",
      createdAt: at(2026, 8, 25),
    } as ArchivedUser;
    expect(match(user)).toBe(false);
  });

  it("media 单独存在即触发逐条筛选", () => {
    expect(compileFilters({ media: "image" }, WEDNESDAY)).not.toBeNull();
    expect(hasActiveFilters({ media: "video" })).toBe(true);
    expect(hasActiveFilters({})).toBe(false);
  });
});

describe("视频时长筛选", () => {
  const video = (durationMs?: number) => ({
    id: "video",
    type: "video" as const,
    url: "https://video.twimg.com/test.mp4",
    durationMs,
  });
  const post = (durationMs?: number) => ({
    category: "bookmark",
    media: [video(durationMs)],
  }) as ArchivedPost;

  it.each([
    ["under30s", 1, 29_999, 30_000],
    ["from30s", 30_000, 59_999, 60_000],
    ["from1m", 60_000, 179_999, 180_000],
    ["from3m", 180_000, 300_000, Infinity],
    ["from5m", 300_000, 600_000, Infinity],
    ["from10m", 600_000, 900_000, Infinity],
  ] as const)("按毫秒区分 %s 的边界", (videoDuration, from, last, excluded) => {
    const match = compileFilters({ videoDuration })!;
    expect(hasActiveFilters({ videoDuration })).toBe(true);
    expect(match(post(from))).toBe(true);
    expect(match(post(last))).toBe(true);
    expect(match(post(excluded))).toBe(false);
    expect(match(post(from - 1))).toBe(false);
  });

  it("排除时长未知的视频、图片和用户，匹配引用里的已知时长 GIF", () => {
    const match = compileFilters({ videoDuration: "under30s" })!;
    expect(match(post())).toBe(false);
    expect(match({ ...post(), media: [{ ...video(10_000), type: "image" }] })).toBe(false);
    expect(match({ category: "following" } as ArchivedUser)).toBe(false);
    expect(match({
      ...post(),
      quotedPost: {
        tweetId: "quoted",
        authorName: "A",
        authorHandle: "a",
        text: "引用",
        media: [{ ...video(10_000), type: "gif" }],
      },
    })).toBe(true);
  });
});
