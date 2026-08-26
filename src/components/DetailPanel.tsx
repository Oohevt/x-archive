import { useEffect, useRef, useState } from "react";
import {
  BarChart3,
  CalendarDays,
  ExternalLink,
  Heart,
  Image as ImageIcon,
  MapPin,
  MessageCircle,
  Loader2,
  Repeat2,
  Trash2,
  UserRoundPlus,
  UsersRound,
  X,
} from "lucide-react";

import type {
  ArchiveItem,
  ArchivedPost,
  ArchivedUser,
  MediaItem,
} from "../shared/types";
import { isArchivedUser } from "../shared/types";
import { removeActionCopy } from "./removeAction";
import { Avatar } from "./Avatar";
import { formatCount, formatDate } from "./formatters";
import { safeImageUrl } from "./safeImageUrl";

interface DetailPanelProps {
  item: ArchiveItem | null;
  open: boolean;
  onClose: () => void;
  onRemove: (item: ArchiveItem) => Promise<void>;
}

/**
 * 取消收藏/点赞/关注。这些操作会改动用户真实的 X 账号且无法撤销，
 * 因此先点开确认再执行，而不是一击生效。
 */
function RemoveAction({
  item,
  onRemove,
}: {
  item: ArchiveItem;
  onRemove: (item: ArchiveItem) => Promise<void>;
}) {
  const copy = removeActionCopy(item.category);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 切换到另一条内容时收起确认态，避免误触上一条留下的确认按钮。
  useEffect(() => {
    setConfirming(false);
    setError(null);
  }, [item.id]);

  if (pending) {
    return (
      <p className="remove-action remove-action--pending" role="status">
        <Loader2 size={18} className="remove-action__spinner" />
        {copy.pending}…
      </p>
    );
  }

  if (!confirming) {
    return (
      <div className="remove-action">
        <button
          className="remove-action__trigger"
          type="button"
          onClick={() => setConfirming(true)}
        >
          <Trash2 size={18} />
          {copy.label}
        </button>
        {error ? (
          <p className="remove-action__error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="remove-action remove-action--confirming">
      <span className="remove-action__question">{copy.confirm}</span>
      <span className="remove-action__hint">此操作会同步到 X，无法撤销。</span>
      <div className="remove-action__buttons">
        <button
          className="remove-action__confirm"
          type="button"
          onClick={() => {
            setPending(true);
            setError(null);
            void onRemove(item)
              .catch((reason: unknown) => {
                setError(
                  reason instanceof Error
                    ? reason.message
                    : `${copy.label}失败，请重试。`,
                );
              })
              .finally(() => {
                setPending(false);
                setConfirming(false);
              });
          }}
        >
          {copy.label}
        </button>
        <button
          className="remove-action__cancel"
          type="button"
          onClick={() => setConfirming(false)}
        >
          返回
        </button>
      </div>
    </div>
  );
}

function MediaTile({ media }: { media: MediaItem }) {
  const source = safeImageUrl(media.previewUrl) ?? safeImageUrl(media.url);
  return (
    <div className={`media-tile media-tile--${media.type}`}>
      <span className="media-tile__fallback" aria-hidden="true">
        <ImageIcon size={30} strokeWidth={1.5} />
      </span>
      {source ? (
        <img
          src={source}
          alt="推文媒体"
          width={media.width || 1200}
          height={media.height || 675}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={(event) => {
            event.currentTarget.hidden = true;
          }}
        />
      ) : null}
      {media.type !== "image" ? (
        <span className="media-tile__play" aria-hidden="true">▶</span>
      ) : null}
    </div>
  );
}

function TweetDetail({
  post,
  onRemove,
}: {
  post: ArchivedPost;
  onRemove: (item: ArchiveItem) => Promise<void>;
}) {
  const isLike = post.category === "like";
  const [unliking, setUnliking] = useState(false);
  const [unlikeError, setUnlikeError] = useState<string | null>(null);
  useEffect(() => setUnlikeError(null), [post.id]);

  // 互动数是同步那一刻抓下来的快照，之后不会自动变化。
  const metricsTitle = `互动数为 ${formatDate(post.archivedAt)} 同步时的快照`;

  return (
    <article className="tweet-detail">
      <header className="detail-author">
        <Avatar src={post.authorAvatarUrl} name={post.authorName} size="lg" />
        <div>
          <h2>
            {post.authorName}
            {post.authorVerified ? <span className="verified-mark">✓</span> : null}
          </h2>
          <p>@{post.authorHandle} · {formatDate(post.createdAt)}</p>
        </div>
      </header>

      <p className="tweet-detail__text">{post.text}</p>

      {post.media.length > 0 ? (
        <div className={`media-grid media-grid--${Math.min(post.media.length, 4)}`}>
          {post.media.slice(0, 4).map((media) => (
            <MediaTile key={media.id} media={media} />
          ))}
        </div>
      ) : null}

      {post.quotedPost ? (
        <div className="quoted-post">
          <strong>{post.quotedPost.authorName}</strong>
          <span>@{post.quotedPost.authorHandle}</span>
          <p>{post.quotedPost.text}</p>
        </div>
      ) : null}

      <div className="metric-strip" aria-label="推文互动数据" title={metricsTitle}>
        <span><MessageCircle /><i>回复</i><b>{formatCount(post.metrics.replies)}</b></span>
        <span><Repeat2 /><i>转发</i><b>{formatCount(post.metrics.reposts)}</b></span>
        {isLike ? (
          <button
            className="metric-strip__like"
            type="button"
            disabled={unliking}
            onClick={() => {
              setUnliking(true);
              setUnlikeError(null);
              void onRemove(post)
                .catch((reason: unknown) => {
                  setUnlikeError(
                    reason instanceof Error ? reason.message : "取消点赞失败，请重试。",
                  );
                })
                .finally(() => setUnliking(false));
            }}
            aria-pressed
            aria-label="取消点赞"
            title="你赞过这条推文，点击取消点赞"
          >
            {unliking ? (
              <Loader2 className="is-spinning" />
            ) : (
              <Heart fill="currentColor" />
            )}
            <i>点赞</i>
            <b>{formatCount(post.metrics.likes)}</b>
          </button>
        ) : (
          <span><Heart /><i>点赞</i><b>{formatCount(post.metrics.likes)}</b></span>
        )}
        <span><BarChart3 /><i>浏览</i><b>{formatCount(post.metrics.views)}</b></span>
      </div>

      <a
        className="external-link"
        href={`https://x.com/${encodeURIComponent(post.authorHandle)}/status/${encodeURIComponent(post.tweetId)}`}
        target="_blank"
        rel="noreferrer"
      >
        <ExternalLink size={20} />
        在 X 中打开
      </a>
      {unlikeError ? (
        <p className="remove-action__error" role="alert">
          {unlikeError}
        </p>
      ) : null}
      {isLike ? null : <RemoveAction item={post} onRemove={onRemove} />}
    </article>
  );
}

function UserDetail({
  user,
  onRemove,
}: {
  user: ArchivedUser;
  onRemove: (item: ArchiveItem) => Promise<void>;
}) {
  const bannerSource = safeImageUrl(user.bannerUrl);
  return (
    <article className="user-detail">
      {bannerSource ? (
        <div className="profile-banner">
          <img
            src={bannerSource}
            alt=""
            width={1200}
            height={400}
            referrerPolicy="no-referrer"
            onError={(event) => {
              event.currentTarget.hidden = true;
            }}
          />
        </div>
      ) : null}

      <header className="profile-heading">
        <Avatar src={user.avatarUrl} name={user.name} size="lg" />
        <div>
          <h2>
            {user.name}
            {user.verified ? <span className="verified-mark">✓</span> : null}
          </h2>
          <p>@{user.handle}</p>
        </div>
      </header>

      <p className="profile-bio">{user.bio || "暂无简介"}</p>

      <div className="profile-meta">
        {user.location ? <span><MapPin size={17} />{user.location}</span> : null}
        <span><CalendarDays size={17} />{formatDate(user.createdAt)} 加入</span>
      </div>

      <div className="profile-stats" aria-label="账号数据">
        <span><UsersRound /><b>{formatCount(user.followersCount)}</b><i>关注者</i></span>
        <span><UserRoundPlus /><b>{formatCount(user.followingCount)}</b><i>正在关注</i></span>
        <span><MessageCircle /><b>{formatCount(user.postsCount)}</b><i>帖子</i></span>
        <span><Heart /><b>{formatCount(user.likesCount)}</b><i>点赞</i></span>
      </div>

      <a
        className="external-link"
        href={`https://x.com/${encodeURIComponent(user.handle)}`}
        target="_blank"
        rel="noreferrer"
      >
        <ExternalLink size={20} />
        在 X 中打开
      </a>
      <RemoveAction item={user} onRemove={onRemove} />
    </article>
  );
}

export function DetailPanel({
  item,
  open,
  onClose,
  onRemove,
}: DetailPanelProps) {
  const panelRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const [isNarrow, setIsNarrow] = useState(() =>
    window.matchMedia("(max-width: 900px)").matches,
  );

  useEffect(() => {
    const mediaQuery = window.matchMedia("(max-width: 900px)");
    const update = () => setIsNarrow(mediaQuery.matches);
    update();
    mediaQuery.addEventListener("change", update);
    return () => mediaQuery.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!isNarrow || !open) return;
    const previousFocus = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const frame = window.requestAnimationFrame(() => closeButtonRef.current?.focus());
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;

      const focusable = Array.from(
        panelRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      ).filter((element) => !element.hidden);
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("keydown", handleKeyDown);
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [isNarrow, onClose, open]);

  const mobileHidden = isNarrow && !open;
  return (
    <aside
      ref={panelRef}
      className={`detail-panel${open ? " is-mobile-open" : ""}`}
      aria-label="内容预览"
      aria-hidden={mobileHidden || undefined}
      aria-modal={isNarrow && open ? true : undefined}
      inert={mobileHidden}
      role={isNarrow ? "dialog" : undefined}
    >
      <button
        ref={closeButtonRef}
        className="detail-panel__close"
        type="button"
        onClick={onClose}
        aria-label="关闭预览"
      >
        <X size={22} />
      </button>
      {item ? (
        isArchivedUser(item) ? (
          <UserDetail user={item} onRemove={onRemove} />
        ) : (
          <TweetDetail post={item} onRemove={onRemove} />
        )
      ) : (
        <div className="detail-empty">
          <ImageIcon size={30} />
          <p>选择一条内容查看详情</p>
        </div>
      )}
    </aside>
  );
}
