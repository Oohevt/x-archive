import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useRef, useState } from "react";
import { safeImageUrl } from "../components/safeImageUrl";
import { countCategoryItems, getActiveProfile, getCategoryItems, getSyncState } from "../data/db";
import { VIDEO_DURATION_RANGES, type ArchiveFilters, type VideoDurationFilter } from "../data/filters";
import { isArchivedUser, type ArchiveCategory, type ArchiveItem } from "../shared/types";
import { SAFARI_CATEGORY_LABELS } from "./labels";

const PAGE_SIZE = 40;

function itemTitle(item: ArchiveItem): string {
  return isArchivedUser(item) ? item.name : item.authorName;
}

function itemHandle(item: ArchiveItem): string {
  return isArchivedUser(item) ? item.handle : item.authorHandle;
}

function itemText(item: ArchiveItem): string {
  return isArchivedUser(item) ? item.bio : item.text;
}

export function SafariArchive() {
  const profile = useLiveQuery(getActiveProfile);
  const [category, setCategory] = useState<ArchiveCategory>("like");
  const [filters, setFilters] = useState<ArchiveFilters>({});
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<ArchiveItem | null>(null);
  const detail = useRef<HTMLDialogElement>(null);
  const ownerId = profile?.id;

  const results = useLiveQuery(async () => {
    if (!ownerId) return null;
    const [items, count, sync] = await Promise.all([
      getCategoryItems(ownerId, category, { filters, offset: page * PAGE_SIZE, limit: PAGE_SIZE }),
      countCategoryItems(ownerId, category, filters),
      getSyncState(ownerId, category),
    ]);
    return { ownerId, category, filters, page, items, count, sync };
  }, [ownerId, category, filters, page]);

  const current = results?.ownerId === ownerId && results?.category === category &&
    results.filters === filters && results.page === page ? results : null;

  useEffect(() => {
    if (selected?.ownerId === ownerId && selected && !detail.current?.open) detail.current?.showModal();
  }, [selected, ownerId]);

  function selectCategory(value: ArchiveCategory) {
    setCategory(value);
    setPage(0);
    setFilters({});
  }

  function changeFilters(value: ArchiveFilters) {
    setFilters(value);
    setPage(0);
  }

  return (
    <main className="safari-archive">
      <header>
        <h1>X Archive</h1>
        <p className="safari-muted">{profile ? `@${profile.handle}` : profile === undefined ? "正在读取…" : "请先从 Safari 扩展菜单连接 X。"}</p>
      </header>
      {profile === null && (
        <a className="safari-link-button" href="https://x.com/" target="_blank" rel="noreferrer">
          在 Safari 打开 X
        </a>
      )}
      {profile && (
        <>
          <nav aria-label="归档分类" className="safari-actions">
            {(["like", "bookmark", "following"] as const).map((value) => (
              <button key={value} aria-pressed={category === value} onClick={() => selectCategory(value)}>
                {SAFARI_CATEGORY_LABELS[value]}
              </button>
            ))}
          </nav>
          <label>搜索归档
            <input type="search" value={filters.search ?? ""} placeholder="搜索文字或账号"
              onChange={(event) => changeFilters({ ...filters, search: event.target.value })} />
          </label>
          {category !== "following" && (
            <div className="safari-filters">
              <label>媒体类型
                <select value={filters.media ?? ""} onChange={(event) => {
                  const value = event.target.value;
                  changeFilters({
                    ...filters,
                    media: value === "image" || value === "video" ? value : undefined,
                    videoDuration: value === "image" ? undefined : filters.videoDuration,
                  });
                }}>
                  <option value="">全部</option>
                  <option value="image">图片</option>
                  <option value="video">视频</option>
                </select>
              </label>
              <label>视频时长
                <select value={filters.videoDuration ?? ""} onChange={(event) => {
                  const value = event.target.value as VideoDurationFilter | "";
                  changeFilters({
                    ...filters,
                    media: value && filters.media === "image" ? undefined : filters.media,
                    videoDuration: value || undefined,
                  });
                }}>
                  <option value="">不限时长</option>
                  {Object.entries(VIDEO_DURATION_RANGES).map(([value, range]) => (
                    <option key={value} value={value}>{range.label}</option>
                  ))}
                </select>
              </label>
            </div>
          )}
          <p role="status" className="safari-muted">
            {current ? `${current.count} 条归档` : "正在读取…"}
          </p>
          {current?.sync && (
            <p className="safari-muted">
              已保存 {current.sync.syncedCount} 条
              {current.sync.phase === "syncing"
                ? " · 继续同步请回到 X 标签页"
                : current.sync.errorMessage ? ` · ${current.sync.errorMessage}` : ""}
            </p>
          )}
          {current?.count === 0 && <p>暂无符合条件的归档。</p>}
          <ul className="safari-list">
            {current?.items.map((item) => (
              <li key={item.id}>
                <button onClick={() => setSelected(item)}>
                  <strong>{itemTitle(item)}</strong>
                  <span className="safari-muted"> @{itemHandle(item)}</span>
                  <span className="safari-summary">{itemText(item) || "查看详情"}</span>
                </button>
              </li>
            ))}
          </ul>
          {current && current.count > PAGE_SIZE && (
            <div className="safari-actions">
              <button disabled={!page} onClick={() => setPage(page - 1)}>上一页</button>
              <button disabled={(page + 1) * PAGE_SIZE >= current.count} onClick={() => setPage(page + 1)}>下一页</button>
            </div>
          )}
        </>
      )}
      {selected && selected.ownerId === ownerId && (
        <dialog ref={detail} onClose={() => setSelected(null)}>
          <form method="dialog"><button>返回归档</button></form>
          <h2>{itemTitle(selected)}</h2>
          <p>{itemText(selected)}</p>
          {!isArchivedUser(selected) && selected.media.map((media) => {
            const url = safeImageUrl(media.url);
            const poster = safeImageUrl(media.previewUrl);
            return media.type === "image"
              ? url && <img key={media.id} alt="归档图片" src={url} />
              : url
                ? <video key={media.id} controls playsInline src={url} poster={poster} preload="metadata" />
                : poster && <img key={media.id} alt="视频封面" src={poster} />;
          })}
          <a target="_blank" rel="noreferrer" href={`https://x.com/${encodeURIComponent(itemHandle(selected))}${
            isArchivedUser(selected) ? "" : `/status/${encodeURIComponent(selected.tweetId)}`
          }`}>在 X 中打开</a>
        </dialog>
      )}
    </main>
  );
}
