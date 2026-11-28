import { describe, expect, it } from "vitest";

import {
  classifyTimelineCursor,
  cursorToRetryAfterDemote,
  hasResumableFullCursor,
  requiresProtocolFullSync,
  shouldDemotePageSize,
  shouldDemoteShortPage,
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
  it("协议字符串变化时必须重新全量，三个分类都适用", () => {
    expect(requiresProtocolFullSync("", "likes:Ov0p:page-size:20")).toBe(true);
    expect(
      requiresProtocolFullSync(
        "bookmark:old:schema:3",
        "bookmark:old:schema:4",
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

describe("shouldDemotePageSize", () => {
  const base = {
    complete: true,
    reachedPreviousData: false,
    requestSize: 50,
    safeSize: 20,
    alreadyDemoted: false,
  };

  it("大档位上的终止信号不可信，先降档复核", () => {
    // X 在 count 偏大时会截断页面并给出指向空页的 cursor，把同步骗停。
    expect(shouldDemotePageSize(base)).toBe(true);
  });

  it("安全档下的终止可信", () => {
    expect(shouldDemotePageSize({ ...base, requestSize: 20 })).toBe(false);
  });

  it("未触发终止时不降档，继续翻页", () => {
    expect(shouldDemotePageSize({ ...base, complete: false })).toBe(false);
  });

  it("增量碰到边界按位置判定，任何档位都可信", () => {
    expect(
      shouldDemotePageSize({ ...base, reachedPreviousData: true }),
    ).toBe(false);
  });

  it("已降档过就不再重复复核", () => {
    expect(shouldDemotePageSize({ ...base, alreadyDemoted: true })).toBe(false);
  });
});

describe("shouldDemoteShortPage", () => {
  const base = {
    entryCount: 20,
    requestSize: 50,
    safeSize: 20,
    alreadyDemoted: false,
    reachedPreviousData: false,
  };

  it("大档位不满页先降档，避免截断后的条目被跳过", () => {
    expect(shouldDemoteShortPage(base)).toBe(true);
  });

  it("满页、空页、安全档、已降档、碰到边界都不走这条", () => {
    expect(shouldDemoteShortPage({ ...base, entryCount: 50 })).toBe(false);
    expect(shouldDemoteShortPage({ ...base, entryCount: 0 })).toBe(false);
    expect(shouldDemoteShortPage({ ...base, requestSize: 20 })).toBe(false);
    expect(shouldDemoteShortPage({ ...base, alreadyDemoted: true })).toBe(false);
    expect(
      shouldDemoteShortPage({ ...base, reachedPreviousData: true }),
    ).toBe(false);
  });
});

describe("cursorToRetryAfterDemote", () => {
  it("空页复核退回上一页 cursor，没有上一页时就地重试", () => {
    expect(cursorToRetryAfterDemote("cursor-a", "cursor-empty")).toBe(
      "cursor-a",
    );
    expect(cursorToRetryAfterDemote(undefined, "cursor-empty")).toBe(
      "cursor-empty",
    );
  });
});
