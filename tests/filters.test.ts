import { describe, expect, it } from "vitest";

import {
  compileFilters,
  hasActiveFilters,
  itemAuthorId,
  resolveDateRange,
} from "../src/data/filters";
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
