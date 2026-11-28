import { deleteArchivedItem } from "../data/db";
import type { ArchiveCategory } from "../shared/types";
import { removeBookmark, removeLike, unfollowUser } from "../x/client";
import { getVerifiedAuthContext } from "./auth";

/**
 * 在 X 上取消收藏/点赞/关注，成功后再删除本地归档。
 *
 * 顺序不能反：先删本地再调 X，一旦 X 那边失败，归档就凭空少了一条，而且
 * 下一次增量同步碰到边界就停，根本补不回来。
 */
export async function removeArchivedItem(
  category: ArchiveCategory,
  entityId: string,
  ownerId: string,
): Promise<void> {
  const { session, profile } = await getVerifiedAuthContext();
  if (profile.id !== ownerId) {
    throw new Error("X 账号已切换，操作已取消。");
  }
  switch (category) {
    case "bookmark":
      await removeBookmark(session, entityId);
      break;
    case "like":
      await removeLike(session, entityId);
      break;
    case "following":
      await unfollowUser(session, entityId);
      break;
  }
  await deleteArchivedItem(profile.id, category, entityId);
}
