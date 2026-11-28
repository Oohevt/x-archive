import { describe, expect, it } from "vitest";

import {
  createCategorySyncRequest,
  formatCategorySyncProgress,
  getCategorySyncState,
  isCategorySyncRunning,
  formatUnavailableNote,
  formatCleanupNote,
  formatSyncNotes,
  formatSyncedAt,
  deriveSyncStatus,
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

  it("整理失效推文强制走全量，增量看不到老条目的墓碑", () => {
    expect(createCategorySyncRequest("like", 1008, { forceFull: true }).full).toBe(true);
    expect(createCategorySyncRequest("bookmark", 42, { forceFull: true }).full).toBe(true);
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
      "另有 12 条已注销或停用，无法归档",
    );
  });
});

describe("formatCleanupNote", () => {
  function withCleanup(lastCleanupRemoved?: number): SyncState {
    return {
      ...state("bookmark", "complete", 500),
      ...(lastCleanupRemoved === undefined ? {} : { lastCleanupRemoved }),
    };
  }

  it("从未清理过或清理数为 0 时不显示说明", () => {
    expect(formatCleanupNote(null)).toBeNull();
    expect(formatCleanupNote(withCleanup())).toBeNull();
    expect(formatCleanupNote(withCleanup(0))).toBeNull();
  });

  it("有清理结果时如实报告条数", () => {
    expect(formatCleanupNote(withCleanup(37))).toBe("上次整理移除 37 条");
  });

  it("状态说明把不可归档与清理结果串在一起", () => {
    expect(formatSyncNotes({ ...withCleanup(37), unavailableCount: 5 })).toBe(
      "另有 5 条已注销或停用，无法归档；上次整理移除 37 条",
    );
    expect(formatSyncNotes(withCleanup(0))).toBe("");
  });
});

describe("createCategorySyncRequest", () => {
  const NOW = 1_800_000_000_000;

  it("关注列表没有全量记录或超过新鲜窗口才全量，否则取消关注反映不出来", () => {
    // 从未全量过（或旧版本升级，字段缺失）：先来一次全量。
    expect(createCategorySyncRequest("following", 27).full).toBe(true);
    // 距上次全量超过 24 小时：重新全量比对取关。
    expect(
      createCategorySyncRequest("following", 27, {
        lastFullSyncedAt: NOW - 24 * 60 * 60 * 1_000 - 1,
        now: NOW,
      }).full,
    ).toBe(true);
  });

  it("关注列表的新鲜窗口内点同步只做增量", () => {
    expect(
      createCategorySyncRequest("following", 27, {
        lastFullSyncedAt: NOW - 60_000,
        now: NOW,
      }).full,
    ).toBe(false);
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

describe("deriveSyncStatus", () => {
  const base = {
    isLoadingLocalArchive: false,
    isConnecting: false,
    isSyncing: false,
    hasCategoryError: false,
    isRateLimited: false,
    connected: true,
    canBrowseLocally: true,
    currentCount: 1008,
    lastSyncedAt: null as number | null,
    categoryState: null as SyncState | null,
    now: 1_800_000_000_000,
  };

  it("瞬时态优先于一切：读取、连接、同步中", () => {
    expect(deriveSyncStatus({ ...base, isLoadingLocalArchive: true })).toEqual({
      label: "正在读取本地归档",
      tone: "working",
    });
    expect(deriveSyncStatus({ ...base, isConnecting: true }).label).toBe(
      "正在连接",
    );
    expect(deriveSyncStatus({ ...base, isSyncing: true })).toEqual({
      label: "同步中 · 已保存 1,008",
      tone: "working",
    });
    expect(
      deriveSyncStatus({
        ...base,
        isSyncing: true,
        isTidying: true,
        checkedCount: 1234,
      }),
    ).toEqual({
      label: "整理中 · 已核对 1,234 条",
      tone: "working",
    });
  });

  it("失败态排在常态之前", () => {
    expect(deriveSyncStatus({ ...base, hasCategoryError: true })).toMatchObject({
      label: "同步失败",
      tone: "error",
    });
    expect(deriveSyncStatus({ ...base, isRateLimited: true })).toMatchObject({
      label: "稍后重试",
      tone: "error",
    });
  });

  it("已同步常态带计数量级与说明", () => {
    expect(deriveSyncStatus(base)).toEqual({
      label: "已同步 · 1,008",
      tone: "success",
    });
    expect(
      deriveSyncStatus({
        ...base,
        categoryState: { ...state("like", "complete", 500), lastCleanupRemoved: 12 },
      }),
    ).toEqual({
      label: "已同步 · 1,008（上次整理移除 12 条）",
      tone: "success",
    });
  });

  it("已同步常态显示上次同步时间", () => {
    const syncedAt = new Date("2026-09-11T14:30:00").getTime();
    const label = deriveSyncStatus({
      ...base,
      now: syncedAt + 5 * 3_600_000,
      lastSyncedAt: syncedAt,
      categoryState: { ...state("like", "complete", 500), lastCleanupRemoved: 12 },
    }).label;
    expect(label).toBe(
      "已同步 · 1,008（上次同步 14:30；上次整理移除 12 条）",
    );
  });

  it("已连接但从未同步过、仅本地、等待连接依次退让", () => {
    expect(
      deriveSyncStatus({ ...base, lastSyncedAt: null, currentCount: 0 }),
    ).toEqual({ label: "已连接 · 0", tone: "success" });
    expect(
      deriveSyncStatus({
        ...base,
        connected: false,
        lastSyncedAt: null,
        currentCount: 0,
      }),
    ).toEqual({ label: "仅本地 · 0", tone: "idle" });
    expect(
      deriveSyncStatus({
        ...base,
        connected: false,
        canBrowseLocally: false,
        lastSyncedAt: null,
        currentCount: 0,
      }),
    ).toEqual({ label: "等待连接", tone: "idle" });
  });
});

describe("formatSyncedAt", () => {
  const NOW = new Date("2026-09-11T15:30:00").getTime();

  it("当天只显示时刻", () => {
    expect(
      formatSyncedAt(new Date("2026-09-11T09:05:00").getTime(), NOW),
    ).toBe("09:05");
  });

  it("跨天带日期", () => {
    expect(
      formatSyncedAt(new Date("2026-09-02T21:00:00").getTime(), NOW),
    ).toBe("9月2日 21:00");
  });

  it("跨年带年份", () => {
    expect(
      formatSyncedAt(new Date("2025-12-31T23:59:00").getTime(), NOW),
    ).toBe("2025年12月31日 23:59");
  });
});
