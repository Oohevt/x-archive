import type { ArchiveCategory, ArchiveItem } from "../shared/types";
import { isArchivedUser } from "../shared/types";

export interface RemoveActionCopy {
  /** 按钮文案。 */
  label: string;
  /** 确认态文案。这些操作在 X 上不可撤销，必须二次确认。 */
  confirm: string;
  pending: string;
}

const COPY: Record<ArchiveCategory, RemoveActionCopy> = {
  bookmark: {
    label: "取消收藏",
    confirm: "确认取消收藏？",
    pending: "正在取消收藏",
  },
  like: {
    label: "取消点赞",
    confirm: "确认取消点赞？",
    pending: "正在取消点赞",
  },
  following: {
    label: "取消关注",
    confirm: "确认取消关注？",
    pending: "正在取消关注",
  },
};

export function removeActionCopy(category: ArchiveCategory): RemoveActionCopy {
  return COPY[category];
}

/** 书签与点赞对 X 而言是推文，关注是用户。 */
export function removeActionEntityId(item: ArchiveItem): string {
  return isArchivedUser(item) ? item.userId : item.tweetId;
}
