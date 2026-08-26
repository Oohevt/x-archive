import { describe, expect, it } from "vitest";

import { reduceListboxKey } from "../src/components/listboxNavigation";

const CLOSED = { open: false, activeIndex: 2 };
const OPEN = { open: true, activeIndex: 2 };
const COUNT = 5;

describe("reduceListboxKey", () => {
  it("收起时上下键与确认键都用于展开，并保留当前高亮", () => {
    for (const key of ["ArrowDown", "ArrowUp", "Enter", " "]) {
      const action = reduceListboxKey(CLOSED, key, COUNT);
      expect(action.next).toEqual({ open: true, activeIndex: 2 });
      expect(action.preventDefault).toBe(true);
      expect(action.commit).toBe(false);
    }
  });

  it("收起时无关按键不产生任何变化", () => {
    const action = reduceListboxKey(CLOSED, "a", COUNT);
    expect(action.next).toBe(CLOSED);
    expect(action.preventDefault).toBe(false);
  });

  it("展开后上下键移动高亮", () => {
    expect(reduceListboxKey(OPEN, "ArrowDown", COUNT).next.activeIndex).toBe(3);
    expect(reduceListboxKey(OPEN, "ArrowUp", COUNT).next.activeIndex).toBe(1);
  });

  it("到达两端不回卷", () => {
    // 回卷会让人误以为列表还很长，反复越过边界。
    const atEnd = { open: true, activeIndex: COUNT - 1 };
    expect(reduceListboxKey(atEnd, "ArrowDown", COUNT).next.activeIndex).toBe(
      COUNT - 1,
    );
    const atStart = { open: true, activeIndex: 0 };
    expect(reduceListboxKey(atStart, "ArrowUp", COUNT).next.activeIndex).toBe(0);
  });

  it("Home 与 End 跳到两端", () => {
    expect(reduceListboxKey(OPEN, "Home", COUNT).next.activeIndex).toBe(0);
    expect(reduceListboxKey(OPEN, "End", COUNT).next.activeIndex).toBe(4);
  });

  it("确认键提交并收起", () => {
    for (const key of ["Enter", " "]) {
      const action = reduceListboxKey(OPEN, key, COUNT);
      expect(action.commit).toBe(true);
      expect(action.next.open).toBe(false);
    }
  });

  it("Escape 收起但不提交，让用户能反悔", () => {
    const action = reduceListboxKey(OPEN, "Escape", COUNT);
    expect(action.commit).toBe(false);
    expect(action.next.open).toBe(false);
    expect(action.preventDefault).toBe(true);
  });

  it("Tab 收起列表但不拦截，焦点应正常离开", () => {
    const action = reduceListboxKey(OPEN, "Tab", COUNT);
    expect(action.next.open).toBe(false);
    expect(action.preventDefault).toBe(false);
    expect(action.commit).toBe(false);
  });

  it("空列表下任何按键都不产生变化", () => {
    expect(reduceListboxKey(OPEN, "ArrowDown", 0).next).toBe(OPEN);
  });
});
