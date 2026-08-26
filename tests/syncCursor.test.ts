import { describe, expect, it } from "vitest";

import {
  classifyTimelineCursor,
  hasResumableFullCursor,
  requiresProtocolFullSync,
  syncPageIsTerminal,
} from "../src/background/syncCursor";

describe("classifyTimelineCursor", () => {
  it("treats an echoed request cursor as a normal terminal page", () => {
    const seen = new Set(["cursor-current"]);

    expect(
      classifyTimelineCursor("cursor-current", "cursor-current", seen),
    ).toBe("complete");
  });

  it("keeps protecting against a non-adjacent cursor cycle", () => {
    const seen = new Set(["cursor-a", "cursor-b"]);

    expect(classifyTimelineCursor("cursor-b", "cursor-a", seen)).toBe(
      "cycle",
    );
  });

  it("advances for a fresh cursor and completes without one", () => {
    const seen = new Set(["cursor-current"]);

    expect(classifyTimelineCursor("cursor-current", "cursor-next", seen)).toBe(
      "advance",
    );
    expect(classifyTimelineCursor("cursor-current", "", seen)).toBe(
      "complete",
    );
  });
});

describe("hasResumableFullCursor", () => {
  it("keeps a persisted full cursor for manual retries after an error", () => {
    expect(hasResumableFullCursor("error", "full", "cursor-older")).toBe(
      true,
    );
    expect(
      hasResumableFullCursor("rate-limited", "full", "cursor-older"),
    ).toBe(true);
  });

  it("does not turn completed, empty, or incremental checkpoints into full syncs", () => {
    expect(hasResumableFullCursor("complete", "full", "cursor-older")).toBe(
      false,
    );
    expect(hasResumableFullCursor("error", "full", "")).toBe(false);
    expect(
      hasResumableFullCursor("error", "incremental", "cursor-older"),
    ).toBe(false);
  });
});

describe("requiresProtocolFullSync", () => {
  it("旧版 checkpoint 在点赞协议升级后必须重新全量同步一次", () => {
    expect(requiresProtocolFullSync("", "likes:Ov0p:page-size:20")).toBe(true);
    expect(
      requiresProtocolFullSync(
        "likes:xA8fDI:page-size:100",
        "likes:Ov0p:page-size:20",
      ),
    ).toBe(true);
    expect(
      requiresProtocolFullSync(
        "likes:Ov0p:page-size:20",
        "likes:Ov0p:page-size:20",
      ),
    ).toBe(false);
  });
});

describe("syncPageIsTerminal", () => {
  const base = {
    reachedPreviousData: false,
    cursorProgress: "advance" as const,
    entryCount: 20,
  };

  it("cursor 仍在推进且本页有条目时继续翻页", () => {
    expect(syncPageIsTerminal(base)).toBe(false);
  });

  it("空页即终止，避免 X 用轮换 cursor 拖着无限翻页", () => {
    // 这正是关注列表卡在"同步中"直到触发 429 的成因。
    expect(syncPageIsTerminal({ ...base, entryCount: 0 })).toBe(true);
  });

  it("整页都是无法归档的条目不算空页，仍然继续", () => {
    // entryCount 数的是 timeline 条目而非解析结果，因此一页全是已删除
    // 推文时不会被误判成时间线结束。
    expect(syncPageIsTerminal({ ...base, entryCount: 20 })).toBe(false);
  });

  it("cursor 判定结束时终止", () => {
    expect(
      syncPageIsTerminal({ ...base, cursorProgress: "complete" }),
    ).toBe(true);
  });

  it("增量同步碰到上次的边界时终止", () => {
    expect(syncPageIsTerminal({ ...base, reachedPreviousData: true })).toBe(
      true,
    );
  });
});
