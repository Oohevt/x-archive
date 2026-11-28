import type { MediaItem } from "../shared/types";

const TRUSTED_IMAGE_HOSTS = new Set([
  "abs.twimg.com",
  "pbs.twimg.com",
  "video.twimg.com",
]);

if (import.meta.env.DEV) {
  TRUSTED_IMAGE_HOSTS.add("images.unsplash.com");
  TRUSTED_IMAGE_HOSTS.add("i.pravatar.cc");
  // 演示模式的悬停预览需要真实可播的视频源。
  TRUSTED_IMAGE_HOSTS.add("test-videos.co.uk");
}

export function safeImageUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      (url.port && url.port !== "443") ||
      !TRUSTED_IMAGE_HOSTS.has(url.hostname.toLowerCase())
    ) {
      return undefined;
    }
    return url.toString();
  } catch {
    return undefined;
  }
}

/**
 * X 图床按需裁剪：同一张图可以用 name 参数取不同尺寸。列表缩略图此前直接
 * 拉原图，最大可到 4096px，塞进几百像素的格子里——白费带宽，解码还占主线程。
 *
 * 只改写 pbs.twimg.com，其余原样返回；URL 已带 name 时不覆盖。
 */
export type TwitterImageSize = "thumb" | "small" | "medium" | "large";

export function sizedImageUrl(
  value: string | undefined,
  size: TwitterImageSize,
): string | undefined {
  const safe = safeImageUrl(value);
  if (!safe) return safe;
  const url = new URL(safe);
  if (url.hostname.toLowerCase() !== "pbs.twimg.com") return safe;
  if (url.searchParams.has("name")) return safe;
  url.searchParams.set("name", size);
  return url.toString();
}

/**
 * 悬停预览选最低码率的 mp4（variants 已按码率降序）：预览追求秒开，
 * 画质让位，详情面板里才看高清。旧记录没有 variants 时退回主源。
 */
export function previewVideoUrl(
  media: Pick<MediaItem, "url" | "variants"> | undefined,
): string | undefined {
  if (!media) return undefined;
  const variants = media.variants ?? [];
  const cheapest =
    variants.length > 0 ? variants[variants.length - 1] : undefined;
  return safeImageUrl(cheapest?.url ?? media.url);
}
