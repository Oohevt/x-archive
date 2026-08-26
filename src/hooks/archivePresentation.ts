import type { ArchiveCategory, ViewMode } from "../shared/types";

export function getDefaultArchiveViewMode(
  category: ArchiveCategory,
): ViewMode {
  return category === "following" ? "preview" : "list";
}

/**
 * 选中一条内容后应处于的视图。列表与画廊都只是入口，选中即展开预览，
 * 省掉"先选中、再手动切到预览"这一步。已在预览时保持不变。
 */
export function getViewModeAfterSelect(current: ViewMode): ViewMode {
  return current === "preview" ? current : "preview";
}
