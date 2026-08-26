import {
  FileText,
  Image,
  Images,
  LockKeyhole,
  Play,
  PlaySquare,
  RefreshCw,
} from "lucide-react";

import type {
  ArchiveCategory,
  ArchiveItem,
  ArchivedPost,
  ArchivedUser,
  ViewMode,
} from "../shared/types";
import { isArchivedUser } from "../shared/types";
import { Avatar } from "./Avatar";
import { formatCount, formatDate } from "./formatters";
import { safeImageUrl, sizedImageUrl } from "./safeImageUrl";

interface ArchiveListProps {
  category: ArchiveCategory;
  items: ArchiveItem[];
  currentPage: number;
  totalPages: number;
  hasPreviousPage: boolean;
  hasNextPage: boolean;
  selectedItem: ArchiveItem | null;
  viewMode: ViewMode;
  canBrowseLocally: boolean;
  connected: boolean;
  isExtension: boolean;
  isLoadingLocalArchive: boolean;
  isSyncing: boolean;
  onSelect: (item: ArchiveItem) => void;
  onPreviousPage: () => void;
  onNextPage: () => void;
  onConnect: () => void;
  onSync: () => void;
}

function PostKindIcon({ post }: { post: ArchivedPost }) {
  const firstMedia = post.media[0];
  if (!firstMedia) return <FileText size={20} strokeWidth={1.7} />;
  if (firstMedia.type === "video" || firstMedia.type === "gif") {
    return <PlaySquare size={20} strokeWidth={1.7} />;
  }
  return <Image size={20} strokeWidth={1.7} />;
}

function PostRow({
  post,
  selected,
  wide,
  onSelect,
}: {
  post: ArchivedPost;
  selected: boolean;
  wide: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className={`archive-row post-row${selected ? " is-selected" : ""}${wide ? " is-wide" : ""}`}
      onClick={onSelect}
      aria-pressed={selected}
    >
      <Avatar src={post.authorAvatarUrl} name={post.authorName} />
      <span className="archive-row__identity">
        <span className="archive-row__name-line">
          <strong>{post.authorName}</strong>
          {post.authorVerified ? <span className="verified-mark">✓</span> : null}
          <span>@{post.authorHandle}</span>
        </span>
        {!wide ? <span className="archive-row__text">{post.text}</span> : null}
      </span>
      {wide ? <span className="archive-row__text">{post.text}</span> : null}
      <time dateTime={new Date(post.createdAt).toISOString()}>
        {formatDate(post.createdAt)}
      </time>
      <span className="archive-row__kind" aria-hidden="true">
        <PostKindIcon post={post} />
      </span>
    </button>
  );
}

function UserRow({
  user,
  selected,
  wide,
  onSelect,
}: {
  user: ArchivedUser;
  selected: boolean;
  wide: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className={`archive-row user-row${selected ? " is-selected" : ""}${wide ? " is-wide" : ""}`}
      onClick={onSelect}
      aria-pressed={selected}
    >
      <Avatar src={user.avatarUrl} name={user.name} />
      <span className="archive-row__identity">
        <span className="archive-row__name-line">
          <strong>{user.name}</strong>
          {user.verified ? <span className="verified-mark">✓</span> : null}
          {user.protected ? <LockKeyhole size={14} /> : null}
          <span>@{user.handle}</span>
        </span>
        {!wide ? <span className="archive-row__text">{user.bio || "暂无简介"}</span> : null}
      </span>
      {wide ? <span className="archive-row__text">{user.bio || "暂无简介"}</span> : null}
      <span className="user-row__metric">
        <b>{formatCount(user.followersCount)}</b>
        <small>关注者</small>
      </span>
      <time dateTime={new Date(user.createdAt).toISOString()}>
        {formatDate(user.createdAt)}
      </time>
    </button>
  );
}

function GalleryPost({
  post,
  onSelect,
}: {
  post: ArchivedPost;
  onSelect: () => void;
}) {
  const firstMedia = post.media[0];
  const mediaSource = sizedImageUrl(firstMedia?.previewUrl, "small") ?? sizedImageUrl(firstMedia?.url, "small");
  const mediaLabel = firstMedia?.type === "video"
    ? "视频"
    : firstMedia?.type === "gif"
      ? "GIF"
      : "图片";

  return (
    <button
      type="button"
      className={`gallery-card gallery-card--post${mediaSource ? " has-media" : " is-text-only"}`}
      onClick={onSelect}
      aria-label={`查看 ${post.authorName} 的推文详情`}
    >
      <span className="gallery-card__visual">
        <span className="gallery-card__text">{post.text || "这条推文没有可预览的文字或媒体"}</span>
        {mediaSource ? (
          <img
            src={mediaSource}
            alt={post.text ? `${post.authorName} 的推文媒体：${post.text.slice(0, 80)}` : `${post.authorName} 的推文媒体`}
            width={firstMedia?.width || 1200}
            height={firstMedia?.height || 900}
            loading="lazy"
          decoding="async"
            referrerPolicy="no-referrer"
            onError={(event) => {
              event.currentTarget.hidden = true;
            }}
          />
        ) : null}
        {firstMedia?.type === "video" || firstMedia?.type === "gif" ? (
          <span className="gallery-card__play" aria-hidden="true">
            <Play size={20} fill="currentColor" />
          </span>
        ) : null}
        {post.media.length > 1 ? (
          <span className="gallery-card__count" aria-label={`${post.media.length} 个媒体`}>
            <Images size={15} /> {post.media.length}
          </span>
        ) : null}
        {firstMedia ? <span className="gallery-card__type">{mediaLabel}</span> : null}
      </span>
      <span className="gallery-card__meta">
        <Avatar src={post.authorAvatarUrl} name={post.authorName} size="sm" />
        <span>
          <strong>{post.authorName}</strong>
          <small>@{post.authorHandle}</small>
        </span>
        <time dateTime={new Date(post.createdAt).toISOString()}>{formatDate(post.createdAt)}</time>
      </span>
    </button>
  );
}

function GalleryUser({
  user,
  onSelect,
}: {
  user: ArchivedUser;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className="gallery-card gallery-card--user"
      onClick={onSelect}
      aria-label={`查看 ${user.name} 的用户详情`}
    >
      <span className="gallery-user__avatar">
        <Avatar src={user.avatarUrl} name={user.name} size="lg" />
      </span>
      <span className="gallery-user__identity">
        <strong>{user.name}</strong>
        <small>@{user.handle}</small>
      </span>
      <span className="gallery-user__metric">
        <b>{formatCount(user.followersCount)}</b>
        <small>关注者</small>
      </span>
      <span className="gallery-user__bio">{user.bio || "暂无简介"}</span>
    </button>
  );
}

function ArchivePager({
  currentPage,
  totalPages,
  hasPreviousPage,
  hasNextPage,
  onPreviousPage,
  onNextPage,
}: Pick<
  ArchiveListProps,
  | "currentPage"
  | "totalPages"
  | "hasPreviousPage"
  | "hasNextPage"
  | "onPreviousPage"
  | "onNextPage"
>) {
  if (totalPages <= 1) return null;
  return (
    <nav className="archive-pager" aria-label="归档分页">
      <button type="button" disabled={!hasPreviousPage} onClick={onPreviousPage}>
        上一页
      </button>
      <span>{currentPage} / {totalPages}</span>
      <button type="button" disabled={!hasNextPage} onClick={onNextPage}>
        下一页
      </button>
    </nav>
  );
}

export function ArchiveList({
  category,
  items,
  currentPage,
  totalPages,
  hasPreviousPage,
  hasNextPage,
  selectedItem,
  viewMode,
  canBrowseLocally,
  connected,
  isExtension,
  isLoadingLocalArchive,
  isSyncing,
  onSelect,
  onPreviousPage,
  onNextPage,
  onConnect,
  onSync,
}: ArchiveListProps) {
  if (isLoadingLocalArchive) {
    return (
      <section className="archive-list empty-region" aria-label="正在读取本地归档">
        <div className="empty-state">
          <span className="empty-state__icon">
            <RefreshCw className="is-spinning" size={24} />
          </span>
          <h2>正在读取本地归档</h2>
          <p>本地内容无需连接 X，读取完成后会直接显示。</p>
        </div>
      </section>
    );
  }

  if (!canBrowseLocally && isExtension) {
    return (
      <section className="archive-list empty-region" aria-label="连接 X">
        <div className="empty-state">
          <span className="empty-state__icon"><LockKeyhole size={24} /></span>
          <h2>连接你的 X 账号</h2>
          <p>登录信息只在当前浏览器会话中使用，归档内容保存在本机。</p>
          <button className="primary-button" type="button" onClick={onConnect}>
            连接 X
          </button>
        </div>
      </section>
    );
  }

  if (items.length === 0) {
    return (
      <section className="archive-list empty-region" aria-label="暂无归档">
        <div className="empty-state">
          <span className="empty-state__icon"><FileText size={24} /></span>
          <h2>这里还没有{category === "bookmark" ? "书签" : category === "like" ? "点赞" : "关注用户"}</h2>
          <p>首次同步会读取全部历史记录，完成后仅同步新增内容。</p>
          {isExtension ? (
            <button
              className="primary-button"
              type="button"
              disabled={isSyncing}
              onClick={connected ? onSync : onConnect}
            >
              {connected
                ? isSyncing
                  ? "同步中"
                  : "开始同步"
                : "重新连接 X"}
            </button>
          ) : null}
        </div>
      </section>
    );
  }

  if (viewMode === "gallery") {
    return (
      <section
        className="archive-list archive-list--wide archive-gallery"
        aria-label={category === "following" ? "关注用户画廊" : `${category === "bookmark" ? "书签" : "点赞"}画廊`}
      >
        <div className="archive-gallery__grid">
          {items.map((item) =>
            isArchivedUser(item) ? (
              <GalleryUser key={item.id} user={item} onSelect={() => onSelect(item)} />
            ) : (
              <GalleryPost key={item.id} post={item} onSelect={() => onSelect(item)} />
            ),
          )}
        </div>
        <ArchivePager
          currentPage={currentPage}
          totalPages={totalPages}
          hasPreviousPage={hasPreviousPage}
          hasNextPage={hasNextPage}
          onPreviousPage={onPreviousPage}
          onNextPage={onNextPage}
        />
      </section>
    );
  }

  const wide = viewMode === "list";
  return (
    <section
      className={`archive-list${wide ? " archive-list--wide" : ""}`}
      aria-label={category === "bookmark" ? "书签列表" : category === "like" ? "点赞列表" : "关注列表"}
    >
      {items.map((item) =>
        isArchivedUser(item) ? (
          <UserRow
            key={item.id}
            user={item}
            selected={selectedItem?.id === item.id}
            wide={wide}
            onSelect={() => onSelect(item)}
          />
        ) : (
          <PostRow
            key={item.id}
            post={item}
            selected={selectedItem?.id === item.id}
            wide={wide}
            onSelect={() => onSelect(item)}
          />
        ),
      )}
      <ArchivePager
        currentPage={currentPage}
        totalPages={totalPages}
        hasPreviousPage={hasPreviousPage}
        hasNextPage={hasNextPage}
        onPreviousPage={onPreviousPage}
        onNextPage={onNextPage}
      />
    </section>
  );
}
