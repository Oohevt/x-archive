import { useEffect, useLayoutEffect, useRef, useState } from "react";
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
import { reduceListboxKey } from "./listboxNavigation";
import { removeActionCopy } from "./removeAction";
import { Avatar } from "./Avatar";
import { formatCount, formatDate } from "./formatters";
import { safeImageUrl, sizedImageUrl } from "./safeImageUrl";

interface DetailPanelProps {
  item: ArchiveItem | null;
  open: boolean;
  onClose: () => void;
  onRemove: (item: ArchiveItem) => Promise<void>;
  onFilterByAuthor: (author: { id: string; name: string }) => void;
}

const REMOVE_DELAY_SECONDS = 5;

function useUndoableRemove(
  item: ArchiveItem,
  onRemove: DetailPanelProps["onRemove"],
) {
  const label = removeActionCopy(item.category).label;
  const timer = useRef<number | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useLayoutEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);

  function undo() {
    if (timer.current === null) return;
    window.clearTimeout(timer.current);
    timer.current = null;
    setSecondsLeft(null);
  }

  function schedule() {
    if (timer.current !== null || sending) return;
    setError(null);
    setSecondsLeft(REMOVE_DELAY_SECONDS);
    const deadline = Date.now() + REMOVE_DELAY_SECONDS * 1_000;

    function tick() {
      const remaining = deadline - Date.now();
      if (remaining > 0) {
        setSecondsLeft(Math.ceil(remaining / 1_000));
        timer.current = window.setTimeout(tick, Math.min(remaining, 1_000));
        return;
      }

      timer.current = null;
      setSecondsLeft(null);
      setSending(true);
      void onRemove(item)
        .catch((reason: unknown) => {
          setError(reason instanceof Error ? reason.message : `${label}失败，请重试。`);
        })
        .finally(() => setSending(false));
    }

    timer.current = window.setTimeout(tick, 1_000);
  }

  return { label, secondsLeft, sending, error, schedule, undo };
}

function RemoveFeedback({
  action,
}: {
  action: ReturnType<typeof useUndoableRemove>;
}) {
  return (
    <>
      {action.secondsLeft !== null ? (
        <div className="remove-action__undo">
          <span role="status">{action.label}将在 {action.secondsLeft} 秒后提交到 X</span>
          <button type="button" onClick={action.undo} title={`撤回${action.label}操作`}>
            撤回
          </button>
        </div>
      ) : null}
      {action.error ? (
        <p className="remove-action__error" role="alert">{action.error}</p>
      ) : null}
    </>
  );
}

function RemoveAction({
  item,
  onRemove,
}: {
  item: ArchiveItem;
  onRemove: DetailPanelProps["onRemove"];
}) {
  const copy = removeActionCopy(item.category);
  const action = useUndoableRemove(item, onRemove);

  return (
    <>
      <button
        className="detail-action detail-action--remove"
        type="button"
        disabled={action.sending || action.secondsLeft !== null}
        onClick={action.schedule}
        title={`${copy.label}，${REMOVE_DELAY_SECONDS} 秒内可撤回`}
      >
        {action.sending ? (
          <Loader2 size={20} className="is-spinning" />
        ) : (
          <Trash2 size={20} />
        )}
        {action.sending ? copy.pending : copy.label}
      </button>
      <RemoveFeedback action={action} />
    </>
  );
}

/**
 * 视频与 GIF 在归档时已存下最高码率的 MP4 直链，这里直接播放。
 *
 * 卸载时必须清空 src 并 load()：仅 pause() 不会中止已经开始的下载，
 * 在双栏预览里连点几条推文就会有多个视频在后台继续拉流。
 */
function VideoTile({ media }: { media: MediaItem }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const variants = media.variants ?? [];
  const [variantIndex, setVariantIndex] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuState = { open: menuOpen, activeIndex: variantIndex };
  const menuStateRef = useRef(menuState);
  menuStateRef.current = menuState;

  const source = safeImageUrl(variants[variantIndex]?.url ?? media.url);
  const poster = sizedImageUrl(media.previewUrl, "medium");
  // GIF 在 X 上就是无声循环自动播放的 mp4，保持一致；真正的视频交给用户
  // 决定何时播放——预览面板会随选中项切换，自动播放只会吵。
  const isGif = media.type === "gif";

  useEffect(() => setVariantIndex(0), [media.id]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const container = videoRef.current?.parentElement;
      if (!container?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [menuOpen]);

  useEffect(() => {
    const element = videoRef.current;
    if (!element || !source) return;

    /*
     * 清理会抹掉 src，而 React 认为值没变就不会重新写入，于是效果重跑后
     * 播放器停在空源上一直转圈。切换两条视频推文时同样会踩到：React 先
     * 提交新 src，随后才执行上一次效果的清理，正好把刚写进去的抹掉。
     * 因此每次运行都重新确认一遍，让两种情况都能自愈。
     */
    const sourceElement = element.querySelector("source");
    let restore: (() => void) | undefined;
    if (sourceElement && sourceElement.getAttribute("src") !== source) {
      // 换清晰度时保住进度与播放状态，否则每切一次都跳回开头。
      const resumeAt = element.currentTime;
      const wasPlaying = !element.paused && !element.ended;
      sourceElement.setAttribute("src", source);
      element.load();
      if (resumeAt > 0) {
        restore = () => {
          element.currentTime = resumeAt;
          if (wasPlaying) void element.play().catch(() => undefined);
        };
        element.addEventListener("loadedmetadata", restore, { once: true });
      }
    }

    return () => {
      if (restore) {
        element.removeEventListener("loadedmetadata", restore);
      }
      element.pause();
      element.removeAttribute("src");
      for (const child of element.querySelectorAll("source")) {
        child.removeAttribute("src");
      }
      // 仅 pause() 不会中止已开始的下载，必须清空源后 load() 才真正停下。
      element.load();
    };
  }, [source]);

  if (!source) return null;

  return (
    <>
      <video
        ref={videoRef}
        className="media-tile__video"
        poster={poster}
        controls={!isGif}
        autoPlay={isGif}
        muted={isGif}
        loop={isGif}
        playsInline
        preload="metadata"
        width={media.width || 1200}
        height={media.height || 675}
        aria-label={isGif ? "推文 GIF" : "推文视频"}
      >
        <source src={source} type="video/mp4" />
      </video>

      {/* 只有一档时不显示菜单——没有可选项的选择器只是噪声。 */}
      {variants.length > 1 && !isGif ? (
        <div className={`quality-picker${menuOpen ? " is-open" : ""}`}>
          <button
            type="button"
            className="quality-picker__trigger"
            aria-haspopup="listbox"
            aria-expanded={menuOpen}
            aria-label={`视频画质，当前 ${variants[variantIndex].label}`}
            title={`切换视频画质 · ${variants[variantIndex].resolution ?? variants[variantIndex].label}`}
            onClick={() => setMenuOpen((previous) => !previous)}
            onKeyDown={(event) => {
              const action = reduceListboxKey(
                menuStateRef.current,
                event.key,
                variants.length,
              );
              if (action.preventDefault) event.preventDefault();
              menuStateRef.current = action.next;
              setMenuOpen(action.next.open);
              setVariantIndex(action.next.activeIndex);
            }}
          >
            {variants[variantIndex].label}
          </button>
          {menuOpen ? (
            <ul className="quality-picker__menu" role="listbox">
              {variants.map((variant, index) => (
                <li
                  key={variant.url}
                  role="option"
                  aria-selected={index === variantIndex}
                  className={`quality-picker__option${
                    index === variantIndex ? " is-active" : ""
                  }`}
                  // 竖屏视频的短边标签会掩盖真实尺寸，悬停可见完整分辨率。
                  title={variant.resolution}
                  onPointerDown={(event) => {
                    event.preventDefault();
                    setVariantIndex(index);
                    setMenuOpen(false);
                  }}
                >
                  {variant.label}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function MediaTile({ media }: { media: MediaItem }) {
  const source = sizedImageUrl(media.previewUrl, "medium") ?? sizedImageUrl(media.url, "medium");

  if (media.type !== "image") {
    return (
      <div className={`media-tile media-tile--${media.type}`}>
        <VideoTile key={media.id} media={media} />
      </div>
    );
  }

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
          decoding="async"
          referrerPolicy="no-referrer"
          onError={(event) => {
            event.currentTarget.hidden = true;
          }}
        />
      ) : null}
    </div>
  );
}

function TweetDetail({
  post,
  onRemove,
  onFilterByAuthor,
}: {
  post: ArchivedPost;
  onRemove: (item: ArchiveItem) => Promise<void>;
  onFilterByAuthor: (author: { id: string; name: string }) => void;
}) {
  const isLike = post.category === "like";
  const unlike = useUndoableRemove(post, onRemove);

  // 互动数是同步那一刻抓下来的快照，之后不会自动变化。
  const metricsTitle = `互动数为 ${formatDate(post.archivedAt)} 同步时的快照`;

  return (
    <article className="tweet-detail">
      <header className="detail-author">
        <Avatar src={post.authorAvatarUrl} name={post.authorName} size="lg" />
        <div>
          <h2>
            <button
              className="author-filter-link"
              type="button"
              onClick={() =>
                onFilterByAuthor({ id: post.authorId, name: post.authorName })
              }
              title={`只看 ${post.authorName} 的内容`}
            >
              {post.authorName}
            </button>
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
        <span title={`回复数 · ${metricsTitle}`}><MessageCircle /><i>回复</i><b>{formatCount(post.metrics.replies)}</b></span>
        <span title={`转发数 · ${metricsTitle}`}><Repeat2 /><i>转发</i><b>{formatCount(post.metrics.reposts)}</b></span>
        {isLike ? (
          <button
            className="metric-strip__like"
            type="button"
            disabled={unlike.sending || unlike.secondsLeft !== null}
            onClick={unlike.schedule}
            aria-pressed
            aria-label="取消点赞"
            title={`取消点赞，${REMOVE_DELAY_SECONDS} 秒内可撤回`}
          >
            {unlike.sending ? (
              <Loader2 className="is-spinning" />
            ) : (
              <Heart fill="currentColor" />
            )}
            <i>点赞</i>
            <b>{formatCount(post.metrics.likes)}</b>
          </button>
        ) : (
          <span title={`点赞数 · ${metricsTitle}`}><Heart /><i>点赞</i><b>{formatCount(post.metrics.likes)}</b></span>
        )}
        <span title={`浏览量 · ${metricsTitle}`}><BarChart3 /><i>浏览</i><b>{formatCount(post.metrics.views)}</b></span>
      </div>

      <div className="detail-actions">
        <a
          className="detail-action"
          href={`https://x.com/${encodeURIComponent(post.authorHandle)}/status/${encodeURIComponent(post.tweetId)}`}
          target="_blank"
          rel="noreferrer"
          title="在新标签页打开 X 原页面"
        >
          <ExternalLink size={20} />
          在 X 中打开
        </a>
        {isLike ? null : <RemoveAction item={post} onRemove={onRemove} />}
      </div>
      {isLike ? <RemoveFeedback action={unlike} /> : null}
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
  const bannerSource = sizedImageUrl(user.bannerUrl, "medium");
  return (
    <article className="user-detail">
      {bannerSource ? (
        <div className="profile-banner">
          <img
            src={bannerSource}
            alt=""
            width={1200}
            height={400}
            loading="lazy"
            decoding="async"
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

      <div className="detail-actions">
        <a
          className="detail-action"
          href={`https://x.com/${encodeURIComponent(user.handle)}`}
          target="_blank"
          rel="noreferrer"
          title="在新标签页打开 X 原页面"
        >
          <ExternalLink size={20} />
          在 X 中打开
        </a>
        <RemoveAction item={user} onRemove={onRemove} />
      </div>
    </article>
  );
}

export function DetailPanel({
  item,
  open,
  onClose,
  onRemove,
  onFilterByAuthor,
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
        title="关闭预览"
      >
        <X size={22} />
      </button>
      {item ? (
        isArchivedUser(item) ? (
          <UserDetail key={`${item.id}:${open}`} user={item} onRemove={onRemove} />
        ) : (
          <TweetDetail
            key={`${item.id}:${open}`}
            post={item}
            onRemove={onRemove}
            onFilterByAuthor={onFilterByAuthor}
          />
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
