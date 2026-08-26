import { describe, expect, it } from "vitest";

import {
  createCategorySyncRequest,
  formatCategorySyncProgress,
  getCategorySyncState,
  isCategorySyncRunning,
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
