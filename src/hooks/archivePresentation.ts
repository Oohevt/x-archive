import type { ArchiveCategory, ViewMode } from "../shared/types";

export function getDefaultArchiveViewMode(
  category: ArchiveCategory,
): ViewMode {
  return category === "following" ? "preview" : "list";
}
