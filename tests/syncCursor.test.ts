import { describe, expect, it } from "vitest";

import {
  classifyTimelineCursor,
  hasResumableFullCursor,
  requiresProtocolFullSync,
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
