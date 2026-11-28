import {
  archiveDb, commitSyncPage, countCategoryItems, getActiveProfile, getSyncState, setActiveProfile,
} from "../data/db";
import type { SafariArchivePage } from "./readXPage";

export async function saveSafariPage(
  page: SafariArchivePage,
  run?: { id: string; first: boolean },
): Promise<number> {
  const { profile, category } = page;
  const posts = page.kind === "posts" ? page.posts : [];
  const users = page.kind === "users" ? page.users : [];
  const count = new Set([...posts, ...users].map((item) => item.id)).size;
  if (!count && !run) return 0;

  await archiveDb.transaction(
    "rw",
    [archiveDb.posts, archiveDb.users, archiveDb.syncStates, archiveDb.settings],
    async () => {
      const state = await getSyncState(profile.id, category);
      if (run) {
        const active = await getActiveProfile();
        const occupied = state?.phase === "syncing" && state.cursor !== run.id &&
          Date.now() - (state.lastSyncedAt ?? 0) < 15_000;
        if (active?.id !== profile.id || (run.first ? occupied : state?.cursor !== run.id)) {
          throw new Error("归档账号已切换，或该分类已在同步中。");
        }
      }
      const previousPosts = await archiveDb.posts.bulkGet(posts.map((post) => post.id));
      const mergedPosts = posts.map((post, index) => {
        const previous = previousPosts[index];
        return {
          ...post,
          media: post.media.length ? post.media.map((media) => {
            const saved = previous?.media.find((item) => item.id === media.id);
            return {
              ...media,
              url: media.url || saved?.url || "",
              previewUrl: media.previewUrl || saved?.previewUrl,
              durationMs: media.durationMs ?? saved?.durationMs,
            };
          }) : previous?.media ?? [],
        };
      });
      const existing = await countCategoryItems(profile.id, category);
      const itemIds = [...new Set([...posts, ...users].map((item) => item.id))];
      const table = category === "following" ? archiveDb.users : archiveDb.posts;
      const stored = await table.bulkGet(itemIds);
      const total = existing + stored.filter((item) => !item).length;
      await commitSyncPage({
        posts: mergedPosts,
        users,
        state: {
          ownerId: profile.id, category,
          phase: run ? "syncing" : state?.phase ?? "idle",
          cursor: run?.id ?? state?.cursor ?? "",
          syncedCount: total, lastSyncedAt: Date.now(),
        },
      });
      if (!run) await setActiveProfile(profile);
    },
  );
  return count;
}
