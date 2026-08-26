import { describe, expect, it } from "vitest";

import {
  createCategorySyncRequest,
  formatCategorySyncProgress,
  getCategorySyncState,
  isCategorySyncRunning,
  formatUnavailableNote,
  shouldAutoSync,
  AUTO_SYNC_COOLDOWN_MS,
} from "../src/hooks/syncPresentation";
import type { SyncState } from "../src/shared/types";

function state(
  category: SyncState["category"],
  phase: SyncState["phase"],
  syncedCount: number,
): SyncState {
  return {
    id: `owner:${category}`,
    ownerId: "owner",
    category,
    cursor: "",
    phase,
    syncedCount,
    lastSyncedAt: null,
  };
}

describe("category sync presentation", () => {
  it("selects status only from the current category", () => {
    const states = [
      state("bookmark", "syncing", 1008),
      state("like", "complete", 420),
    ];

    const current = getCategorySyncState(states, "like");
    expect(current).toMatchObject({
      category: "like",
      phase: "complete",
      syncedCount: 420,
    });
    expect(isCategorySyncRunning(current)).toBe(false);
    expect(isCategorySyncRunning(getCategorySyncState(states, "bookmark"))).toBe(
      true,
    );
  });

  it("starts only the visible category and decides full sync from its count", () => {
    expect(createCategorySyncRequest("bookmark", 0)).toEqual({
      type: "sync:start",
      category: "bookmark",
      full: true,
    });
    expect(createCategorySyncRequest("like", 1008)).toEqual({
      type: "sync:start",
      category: "like",
      full: false,
    });
  });

  it("labels progress with the current category's stored record count", () => {
    expect(formatCategorySyncProgress(1008)).toBe("同步中 · 已保存 1,008");
    expect(formatCategorySyncProgress(0)).toBe("同步中");
  });
});

describe("formatUnavailableNote", () => {
  function withUnavailable(unavailableCount?: number): SyncState {
    return {
      ...state("following", "complete", 70),
      ...(unavailableCount === undefined ? {} : { unavailableCount }),
    };
  }

  it("没有不可归档条目时不显示任何说明", () => {
    expect(formatUnavailableNote(null)).toBeNull();
    expect(formatUnavailableNote(withUnavailable(0))).toBeNull();
  });

  it("字段缺失的旧记录按 0 处理，不显示说明", () => {
    // 该字段晚于首批本地记录加入，旧记录读回来是 undefined。
    expect(formatUnavailableNote(withUnavailable())).toBeNull();
  });

  it("有不可归档条目时说明差额来源", () => {
    expect(formatUnavailableNote(withUnavailable(12))).toBe(
      "12 条已注销或停用，无法归档",
    );
  });
});

describe("createCategorySyncRequest", () => {
  it("关注列表每次都走全量，否则取消关注永远反映不出来", () => {
    // 增量碰到上次边界就停，被移除的条目根本不会出现在响应里。
    expect(createCategorySyncRequest("following", 27).full).toBe(true);
    expect(createCategorySyncRequest("following", 0).full).toBe(true);
  });

  it("书签与点赞已有数据时保持增量", () => {
    expect(createCategorySyncRequest("bookmark", 500).full).toBe(false);
    expect(createCategorySyncRequest("like", 500).full).toBe(false);
  });

  it("书签与点赞首次同步走全量", () => {
    expect(createCategorySyncRequest("bookmark", 0).full).toBe(true);
    expect(createCategorySyncRequest("like", 0).full).toBe(true);
  });
});

describe("shouldAutoSync", () => {
  const NOW = 1_800_000_000_000;

  it("从未同步过时应当自动同步", () => {
    expect(shouldAutoSync([null, undefined, 0], NOW)).toBe(true);
  });

  it("冷却期内跳过，反复开关页面不该把配额打光", () => {
    expect(shouldAutoSync([NOW - 60_000], NOW)).toBe(false);
  });

  it("超过冷却时间后恢复自动同步", () => {
    expect(shouldAutoSync([NOW - AUTO_SYNC_COOLDOWN_MS - 1], NOW)).toBe(true);
  });

  it("取三个分类里最近的一次，任一刚同步过就跳过", () => {
    // 只要有一个分类刚跑完，说明用户刚来过，其余分类也不必立刻再跑。
    expect(
      shouldAutoSync([NOW - 10 * 60_000, NOW - 1_000, null], NOW),
    ).toBe(false);
  });

  it("边界值按已达冷却处理，不额外多等一轮", () => {
    expect(shouldAutoSync([NOW - AUTO_SYNC_COOLDOWN_MS], NOW)).toBe(true);
  });
});
