import { describe, expect, it } from "vitest";

import { getDefaultArchiveViewMode } from "../src/hooks/archivePresentation";

describe("archive view presentation", () => {
  it("opens bookmarks and likes in list view by default", () => {
    expect(getDefaultArchiveViewMode("bookmark")).toBe("list");
    expect(getDefaultArchiveViewMode("like")).toBe("list");
  });

  it("keeps following in preview view by default", () => {
    expect(getDefaultArchiveViewMode("following")).toBe("preview");
  });
});
