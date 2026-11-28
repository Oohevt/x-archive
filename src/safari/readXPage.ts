import type { AccountProfile, ArchivedPost, ArchivedUser, MediaItem } from "../shared/types";

export type SafariPage =
  | { kind: "unavailable" }
  | { kind: "profile"; profile: AccountProfile }
  | { kind: "posts"; profile: AccountProfile; category: "like" | "bookmark"; posts: ArchivedPost[] }
  | { kind: "users"; profile: AccountProfile; category: "following"; users: ArchivedUser[] };

function handleFromProfileLink(link: HTMLAnchorElement | null): string | undefined {
  const href = link?.getAttribute("href");
  if (!href) return;
  try {
    const url = new URL(href, "https://x.com");
    if (url.origin === "https://x.com") {
      return url.pathname.match(/^\/([a-z\d_]{1,15})\/?$/i)?.[1];
    }
  } catch {
    return;
  }
}

const OWN_PROFILE_CONTROL = [
  '[data-testid="AppTabBar_Profile_Link"]',
  '[data-testid="DashButton_ProfileIcon_Link"]',
  '[data-testid="SideNav_AccountSwitcher_Button"]',
  'header [aria-label="Profile summary"]',
  'header [aria-label="个人资料摘要"]',
  'nav a[aria-label="Profile"][href]',
  'nav a[aria-label="个人资料"][href]',
].join(", ");

function handleFromOwnProfile(document: Document): string | undefined {
  const handles = new Set<string>();
  for (const control of document.querySelectorAll(OWN_PROFILE_CONTROL)) {
    const link = control.matches("a[href]")
      ? control as HTMLAnchorElement
      : control.querySelector<HTMLAnchorElement>("a[href]");
    const handle = handleFromProfileLink(link);
    if (handle) handles.add(handle.toLowerCase());

    const identityElements = [control, ...control.querySelectorAll(
      '[data-testid^="UserAvatar-Container-"], [aria-label], img[alt], span',
    )];
    for (const element of identityElements) {
      const avatar = element.getAttribute("data-testid")
        ?.match(/^UserAvatar-Container-([a-z\d_]{1,15})$/i)?.[1];
      if (avatar) handles.add(avatar.toLowerCase());
      for (const value of [
        element.getAttribute("aria-label"),
        element.getAttribute("alt"),
        element.matches("span") ? element.textContent : null,
      ]) {
        const account = value?.trim().match(/^@([a-z\d_]{1,15})$/i)?.[1];
        if (account) handles.add(account.toLowerCase());
      }
    }
  }
  if (handles.size === 1) return handles.values().next().value;
}

function textOf(node: Element, selector: string): string {
  return node.querySelector(selector)?.textContent?.trim() ?? "";
}

function cdnUrl(url: string | undefined, host: string): string {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" && parsed.hostname === host &&
      !parsed.username && !parsed.password && !parsed.port) {
      return parsed.href;
    }
  } catch {
    return "";
  }
  return "";
}

function readMedia(article: HTMLElement, tweetId: string): MediaItem[] {
  const images = Array.from(article.querySelectorAll<HTMLImageElement>(
    '[data-testid="tweetPhoto"] img',
  )).filter((image) => !image.closest('[data-testid="videoPlayer"], [role="link"]'));

  const media: MediaItem[] = images.flatMap((image, index) => {
    const url = cdnUrl(image.currentSrc || image.src, "pbs.twimg.com");
    return url ? [{ id: `${tweetId}-image-${index}`, type: "image", url }] : [];
  });

  for (const [index, video] of Array.from(article.querySelectorAll("video")).entries()) {
    if (video.closest('[role="link"]')) continue;
    const url = cdnUrl(video.currentSrc || video.src, "video.twimg.com");
    const previewUrl = cdnUrl(video.poster, "pbs.twimg.com");
    const durationMs = Number.isFinite(video.duration) && video.duration > 0
      ? Math.round(video.duration * 1_000)
      : undefined;
    media.push({ id: `${tweetId}-video-${index}`, type: "video", url, previewUrl, durationMs });
  }

  return media;
}

function readPosts(
  column: Element, ownerId: string, category: "like" | "bookmark", now: number,
): ArchivedPost[] {
  return Array.from(column.querySelectorAll<HTMLElement>('article[data-testid="tweet"]'))
    .flatMap((article) => {
      const time = article.querySelector<HTMLTimeElement>("time");
      const permalink = time?.closest("a");
      const match = permalink?.pathname.match(/^\/([a-z\d_]{1,15})\/status\/(\d+)\/?$/i);
      if (!match || !time) return [];

      const [, authorHandle, tweetId] = match;
      const text = textOf(article, '[data-testid="tweetText"]');
      const media = readMedia(article, tweetId);
      if (!text && !media.length) return [];
      return [{
        id: `${ownerId}:${category}:${tweetId}`,
        ownerId,
        category,
        tweetId,
        sortIndex: tweetId.padStart(24, "0"),
        authorId: authorHandle.toLowerCase(),
        authorName: textOf(article, '[data-testid="User-Name"] a span') || authorHandle,
        authorHandle,
        authorAvatarUrl: cdnUrl(article.querySelector<HTMLImageElement>(
          '[data-testid^="UserAvatar-Container"] img',
        )?.src, "pbs.twimg.com"),
        authorVerified: !!article.querySelector('[data-testid="icon-verified"]'),
        text,
        createdAt: Date.parse(time.dateTime) || 0,
        archivedAt: now,
        media,
        metrics: { replies: 0, reposts: 0, likes: 0, views: 0 },
      }];
    });
}

function readUsers(column: Element, ownerId: string, now: number): ArchivedUser[] {
  return Array.from(column.querySelectorAll('[data-testid="UserCell"]')).flatMap((cell) => {
    const links = Array.from(cell.querySelectorAll<HTMLAnchorElement>("a[href]"));
    const profileLink = links.find((link) => handleFromProfileLink(link));
    const handle = handleFromProfileLink(profileLink ?? null);
    if (!handle) return [];
    const userId = handle.toLowerCase();
    return [{
      id: `${ownerId}:following:${userId}`,
      ownerId,
      category: "following",
      userId,
      sortIndex: `${now}`,
      handle,
      name: links.find((link) => handleFromProfileLink(link) === handle &&
        link.textContent?.trim() && !link.textContent.trim().startsWith("@")
      )?.textContent?.trim() || handle,
      avatarUrl: cdnUrl(cell.querySelector<HTMLImageElement>("img")?.src, "pbs.twimg.com"),
      bio: textOf(cell, '[data-testid="UserDescription"]'),
      createdAt: 0,
      archivedAt: now,
      followersCount: 0,
      followingCount: 0,
      postsCount: 0,
      likesCount: 0,
      verified: !!cell.querySelector('[data-testid="icon-verified"]'),
      protected: false,
    }];
  });
}

export function readXPage(document: Document, url: string, now = Date.now()): SafariPage {
  const page = new URL(url);
  if (page.origin !== "https://x.com") return { kind: "unavailable" };

  const handle = handleFromOwnProfile(document);
  if (!handle) return { kind: "unavailable" };

  const profile = { id: `x-handle:${handle.toLowerCase()}`, name: handle, handle, avatarUrl: "" };
  const column = document.querySelector('[data-testid="primaryColumn"]');
  const path = page.pathname.replace(/\/$/, "").toLowerCase();
  const ownPath = `/${handle.toLowerCase()}`;

  if (column && path === `${ownPath}/following`) {
    return { kind: "users", profile, category: "following", users: readUsers(column, profile.id, now) };
  }
  if (column && (path === "/i/bookmarks" || path === `${ownPath}/likes`)) {
    const category = path === "/i/bookmarks" ? "bookmark" : "like";
    return { kind: "posts", profile, category, posts: readPosts(column, profile.id, category, now) };
  }
  return { kind: "profile", profile };
}

export type SafariArchivePage = Extract<SafariPage, { kind: "posts" | "users" }>;

export function isSafariArchivePage(page: SafariPage): page is SafariArchivePage {
  return page.kind === "posts" || page.kind === "users";
}
