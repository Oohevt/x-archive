import type { ArchiveCategory, ViewMode } from "../shared/types";

export function getDefaultArchiveViewMode(
  category: ArchiveCategory,
): ViewMode {
  return category === "following" ? "preview" : "list";
}

export interface PreviewTransition {
  viewMode: ViewMode;
  /** 进入预览前的视图，收起时用于回退；无来路时为 null。 */
  remembered: ViewMode | null;
}

/**
 * 选中一条内容。列表与画廊都只是入口，选中即展开预览，省掉"先选中、再手动
 * 切到预览"这一步，并记住来路。
 */
export function enterPreview(
  current: ViewMode,
  remembered: ViewMode | null,
): PreviewTransition {
  if (current === "preview") return { viewMode: current, remembered };
  return { viewMode: "preview", remembered: current };
}

/**
 * 收起预览，回到进入前的视图。
 *
 * 没有来路时留在原地：关注分类默认就是预览，用户并非从列表进来的，
 * 收起后把它踢到列表属于凭空改变视图。
 */
export function leavePreview(
  current: ViewMode,
  remembered: ViewMode | null,
): PreviewTransition {
  return remembered
    ? { viewMode: remembered, remembered: null }
    : { viewMode: current, remembered: null };
}
