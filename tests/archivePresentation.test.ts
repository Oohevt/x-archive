import { describe, expect, it } from "vitest";

import {
  getDefaultArchiveViewMode,
  getViewModeAfterSelect,
} from "../src/hooks/archivePresentation";

describe("archive view presentation", () => {
  it("opens bookmarks and likes in list view by default", () => {
    expect(getDefaultArchiveViewMode("bookmark")).toBe("list");
    expect(getDefaultArchiveViewMode("like")).toBe("list");
  });

  it("keeps following in preview view by default", () => {
    expect(getDefaultArchiveViewMode("following")).toBe("preview");
  });
});

describe("getViewModeAfterSelect", () => {
  it("列表视图下选中内容即进入预览", () => {
    expect(getViewModeAfterSelect("list")).toBe("preview");
  });

  it("画廊视图下同样进入预览", () => {
    expect(getViewModeAfterSelect("gallery")).toBe("preview");
  });

  it("已在预览时保持不变", () => {
    expect(getViewModeAfterSelect("preview")).toBe("preview");
  });
});
