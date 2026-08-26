import { describe, expect, it } from "vitest";

import {
  enterPreview,
  getDefaultArchiveViewMode,
  leavePreview,
} from "../src/hooks/archivePresentation";

describe("archive view presentation", () => {
  it("点赞与书签默认进入列表视图", () => {
    expect(getDefaultArchiveViewMode("bookmark")).toBe("list");
    expect(getDefaultArchiveViewMode("like")).toBe("list");
  });

  it("keeps following in preview view by default", () => {
    expect(getDefaultArchiveViewMode("following")).toBe("preview");
  });
});


describe("预览的进入与退出", () => {
  it("列表中选中内容进入预览，并记住来路", () => {
    expect(enterPreview("list", null)).toEqual({
      viewMode: "preview",
      remembered: "list",
    });
  });

  it("画廊中选中内容同样进入预览并记住来路", () => {
    expect(enterPreview("gallery", null)).toEqual({
      viewMode: "preview",
      remembered: "gallery",
    });
  });

  it("已在预览时不覆盖已记住的来路", () => {
    // 在预览里换选另一条，仍应能退回最初那个列表。
    expect(enterPreview("preview", "list")).toEqual({
      viewMode: "preview",
      remembered: "list",
    });
  });

  it("收起预览回到进入前的视图", () => {
    expect(leavePreview("preview", "list")).toEqual({
      viewMode: "list",
      remembered: null,
    });
    expect(leavePreview("preview", "gallery")).toEqual({
      viewMode: "gallery",
      remembered: null,
    });
  });

  it("没有来路时留在原地", () => {
    // 关注分类默认就是预览，用户并非从列表进来，收起后不该被踢到列表。
    expect(leavePreview("preview", null)).toEqual({
      viewMode: "preview",
      remembered: null,
    });
  });

  it("进入再退出是一次完整往返", () => {
    const entered = enterPreview("list", null);
    expect(leavePreview(entered.viewMode, entered.remembered).viewMode).toBe(
      "list",
    );
  });
});
