import { describe, expect, it } from "vitest";

import {
  previewVideoUrl,
  safeImageUrl,
  sizedImageUrl,
} from "../src/components/safeImageUrl";

describe("sizedImageUrl", () => {
  it("为 X 图床补上尺寸参数，避免缩略图拉原图", () => {
    expect(
      sizedImageUrl("https://pbs.twimg.com/media/abc.jpg", "small"),
    ).toBe("https://pbs.twimg.com/media/abc.jpg?name=small");
  });

  it("已指定尺寸时不覆盖调用方的选择", () => {
    expect(
      sizedImageUrl("https://pbs.twimg.com/media/abc.jpg?name=orig", "small"),
    ).toBe("https://pbs.twimg.com/media/abc.jpg?name=orig");
  });

  it("保留原有查询参数", () => {
    expect(
      sizedImageUrl("https://pbs.twimg.com/media/abc?format=jpg", "medium"),
    ).toBe("https://pbs.twimg.com/media/abc?format=jpg&name=medium");
  });

  it("非图床域名原样返回，尺寸参数对它们没有意义", () => {
    expect(
      sizedImageUrl("https://abs.twimg.com/x.png", "small"),
    ).toBe("https://abs.twimg.com/x.png");
  });

  it("继承 safeImageUrl 的域名与协议限制", () => {
    expect(sizedImageUrl("https://evil.example.com/a.jpg", "small")).toBeUndefined();
    expect(sizedImageUrl("http://pbs.twimg.com/a.jpg", "small")).toBeUndefined();
    expect(sizedImageUrl(undefined, "small")).toBeUndefined();
  });

  it("不改变 safeImageUrl 本身的行为", () => {
    expect(safeImageUrl("https://pbs.twimg.com/media/abc.jpg")).toBe(
      "https://pbs.twimg.com/media/abc.jpg",
    );
  });
});

describe("previewVideoUrl", () => {
  it("选最低码率的变体，悬停预览追求秒开", () => {
    // variants 按码率降序，末位即最低档。
    expect(
      previewVideoUrl({
        url: "https://video.twimg.com/tweet-video/high.mp4",
        variants: [
          {
            url: "https://video.twimg.com/tweet-video/high.mp4",
            bitrate: 2_176_000,
            label: "720p",
          },
          {
            url: "https://video.twimg.com/tweet-video/low.mp4",
            bitrate: 320_000,
            label: "240p",
          },
        ],
      }),
    ).toBe("https://video.twimg.com/tweet-video/low.mp4");
  });

  it("旧记录没有变体时退回主源", () => {
    expect(
      previewVideoUrl({ url: "https://video.twimg.com/tweet-video/single.mp4" }),
    ).toBe("https://video.twimg.com/tweet-video/single.mp4");
  });

  it("非受信域名与缺失媒体不可用", () => {
    expect(previewVideoUrl(undefined)).toBeUndefined();
    expect(previewVideoUrl({ url: "https://evil.example.com/a.mp4" })).toBeUndefined();
  });
});
