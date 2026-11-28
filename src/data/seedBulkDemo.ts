import type { ArchivedPost } from "../shared/types";
import { archiveDb } from "./db";

/**
 * 演示模式的批量数据：一次生成数百条点赞/书签（含视频、GIF、图片、文字
 * 四类卡片），让翻页器、跳页与悬停预览在 Vite 演示页里有真实的量级可看。
 *
 * 仅开发构建生效，且必须由 URL 显式请求（?seed-bulk）。生成是确定性的：
 * 同一批 id 反复 bulkPut 幂等，刷新页面不会堆出重复数据。
 *
 * 视频源用 test-videos.co.uk 的公开测试视频（域名在 DEV 白名单内）。真实
 * 归档的 X 视频走 video.twimg.com，但该 CDN 会拒绝 localhost referer，
 * 演示页放不出来，故此处不使用。
 */

const VIDEO_BBB_720_HI =
  "https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/720/Big_Buck_Bunny_720_10s_2MB.mp4";
const VIDEO_BBB_720_LO =
  "https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/720/Big_Buck_Bunny_720_10s_1MB.mp4";
const VIDEO_BBB_360 =
  "https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/360/Big_Buck_Bunny_360_10s_1MB.mp4";
const VIDEO_SINTEL =
  "https://test-videos.co.uk/vids/sintel/mp4/h264/720/Sintel_720_10s_1MB.mp4";
const VIDEO_JELLYFISH =
  "https://test-videos.co.uk/vids/jellyfish/mp4/h264/720/Jellyfish_720_10s_1MB.mp4";

const POSTERS = [
  "https://images.unsplash.com/photo-1559028012-481c04fa702d?auto=format&fit=crop&w=640&q=70",
  "https://images.unsplash.com/photo-1462331940025-496dfbfc7564?auto=format&fit=crop&w=640&q=70",
  "https://images.unsplash.com/photo-1518770660439-4636190af475?auto=format&fit=crop&w=640&q=70",
  "https://images.unsplash.com/photo-1557682250-33bd709cbe85?auto=format&fit=crop&w=640&q=70",
];

/** 动效卡片（视频/GIF）所在的下标，刻意落在每一页的开头附近。 */
const MOTION_INDEXES: readonly number[] = [0, 7, 100, 150, 200, 249];
// 2 竖屏视频 / 4 横屏视频 / 3 GIF，与下方 makeMedia 的 kind 对应。
const MOTION_KINDS: Record<number, 2 | 3 | 4> = { 0: 2, 7: 4, 100: 3, 150: 2, 200: 4, 249: 3 };

export const BULK_DEMO_COUNTS = { like: 250, bookmark: 120 } as const;

export function generateBulkPosts(
  category: "bookmark" | "like",
  count: number,
  now = Date.now(),
): ArchivedPost[] {
  function makeMedia(kind: number, index: number): ArchivedPost["media"] {
    if (kind === 0) return [];
    if (kind === 1) {
      const poster = POSTERS[index % POSTERS.length];
      return [{ id: `m-${index}`, type: "image", url: poster, previewUrl: poster, width: 1200, height: 800 }];
    }
    if (kind === 2) {
      return [{
        id: `m-${index}`,
        type: "video",
        url: VIDEO_BBB_720_HI,
        previewUrl: POSTERS[index % POSTERS.length],
        width: 1280,
        height: 720,
        durationMs: 10_000,
        variants: [
          { url: VIDEO_BBB_720_HI, bitrate: 1_660_000, label: "720p", resolution: "1280×720" },
          { url: VIDEO_BBB_720_LO, bitrate: 830_000, label: "480p", resolution: "1280×720" },
        ],
      }];
    }
    if (kind === 4) {
      return [{
        id: `m-${index}`,
        type: "video",
        url: VIDEO_SINTEL,
        previewUrl: POSTERS[(index + 1) % POSTERS.length],
        width: 1280,
        height: 720,
        durationMs: 10_000,
      }];
    }
    return [{
      id: `m-${index}`,
      type: "gif",
      url: index % 2 === 0 ? VIDEO_BBB_360 : VIDEO_JELLYFISH,
      previewUrl: POSTERS[(index + 2) % POSTERS.length],
      width: 640,
      height: 360,
    }];
  }

  const posts: ArchivedPost[] = [];
  for (let index = 0; index < count; index += 1) {
    const kind = MOTION_INDEXES.includes(index)
      ? MOTION_KINDS[index]
      : index % 3 === 0
        ? 0
        : 1;
    const labels = {
      0: "文字",
      1: "图片",
      2: "悬停视频·可切画质",
      3: "悬停GIF",
      4: "悬停视频",
    } as const;
    const names = ["设计手记", "太空速报", "城市漫游", "代码与茶", "胶片日记"];
    const tweetId = `${category}-bulk-${index}`;
    posts.push({
      id: `demo-owner:${category}:${tweetId}`,
      ownerId: "demo-owner",
      category,
      tweetId,
      sortIndex: `19700000000000${String(99999 - index).padStart(5, "0")}`,
      createdAt: now - index * 3_600_000,
      archivedAt: now,
      authorId: `author-${index % 9}`,
      authorName: names[index % names.length],
      authorHandle: `demo${index % 9}`,
      authorAvatarUrl: `https://i.pravatar.cc/160?img=${(index % 8) + 1}`,
      authorVerified: index % 7 === 0,
      text: `${labels[kind as 0 | 1 | 2 | 3 | 4]}测试 #${index} · ${category === "like" ? "点赞" : "书签"}批量数据`,
      language: "zh",
      media: makeMedia(kind, index),
      metrics: {
        replies: index % 40,
        reposts: index % 25,
        likes: (index * 3) % 900,
        views: (index * 137) % 90_000,
      },
    });
  }
  return posts;
}

export async function seedBulkDemoIfRequested(
  search: string = typeof location === "undefined" ? "" : location.search,
): Promise<boolean> {
  if (!import.meta.env.DEV) return false;
  if (!new URLSearchParams(search).has("seed-bulk")) return false;
  const posts = [
    ...generateBulkPosts("like", BULK_DEMO_COUNTS.like),
    ...generateBulkPosts("bookmark", BULK_DEMO_COUNTS.bookmark),
  ];
  await archiveDb.posts.bulkPut(posts);
  return true;
}
