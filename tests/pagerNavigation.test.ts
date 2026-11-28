import { describe, expect, it } from "vitest";

import { isCursorKnown, parsePageJump, resolveSelectedItem, shouldResetPagerOnCountChange } from "../src/components/pagerNavigation";
import type { CategoryPageCursor } from "../src/data/db";

function cursor(id: string): CategoryPageCursor {
  return { sortIndex: `idx-${id}`, createdAt: 0, id };
}

describe("isCursorKnown", () => {
  it("第 1 页永远视为有游标，空游标即从头开始", () => {
    expect(isCursorKnown([undefined], 0)).toBe(true);
    expect(isCursorKnown([], 0)).toBe(true);
  });

  it("顺序翻过的页有游标，跳页落点没有", () => {
    const cursors = [undefined, cursor("p1"), cursor("p2")];
    expect(isCursorKnown(cursors, 2)).toBe(true);
    expect(isCursorKnown(cursors, 5)).toBe(false);
  });
});

describe("parsePageJump", () => {
  it("解析纯数字并保持原值", () => {
    expect(parsePageJump("7", 42)).toBe(7);
    expect(parsePageJump(" 12 ", 42)).toBe(12);
  });

  it("非数字或小于 1 时返回 null", () => {
    expect(parsePageJump("", 42)).toBeNull();
    expect(parsePageJump("abc", 42)).toBeNull();
    expect(parsePageJump("1.5", 42)).toBeNull();
    expect(parsePageJump("-3", 42)).toBeNull();
    expect(parsePageJump("0", 42)).toBeNull();
  });

  it("越界时收敛到边界而不是拒绝", () => {
    expect(parsePageJump("999", 42)).toBe(42);
    expect(parsePageJump("1", 1)).toBe(1);
  });
});

describe("shouldResetPagerOnCountChange", () => {
  it("条数变化才作废游标，初次读入不算", () => {
    expect(shouldResetPagerOnCountChange(null, 100)).toBe(false);
    expect(shouldResetPagerOnCountChange(100, 100)).toBe(false);
    expect(shouldResetPagerOnCountChange(100, 105)).toBe(true);
    expect(shouldResetPagerOnCountChange(100, 90)).toBe(true);
  });
});

describe("resolveSelectedItem", () => {
  const items = [{ id: "a" }, { id: "b" }];

  it("未选中时预览默认第一条，选中了却不在本页时返回空", () => {
    expect(resolveSelectedItem(items, null)?.id).toBe("a");
    expect(resolveSelectedItem(items, "b")?.id).toBe("b");
    expect(resolveSelectedItem(items, "missing")).toBeNull();
    expect(resolveSelectedItem([], "a")).toBeNull();
  });
});
