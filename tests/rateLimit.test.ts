import { describe, expect, it } from "vitest";

import {
  MAX_PAGE_INTERVAL_MS,
  MIN_PAGE_INTERVAL_MS,
  pageIntervalMs,
  parseRateLimit,
} from "../src/x/rateLimit";

const NOW = 1_800_000_000_000;

function headers(values: Record<string, string>): Headers {
  return new Headers(values);
}

describe("parseRateLimit", () => {
  it("读取剩余配额、上限与恢复时间", () => {
    expect(
      parseRateLimit(
        headers({
          "x-rate-limit-remaining": "480",
          "x-rate-limit-limit": "500",
          "x-rate-limit-reset": String(NOW / 1000 + 900),
        }),
      ),
    ).toEqual({ remaining: 480, limit: 500, resetAt: NOW + 900_000 });
  });

  it("缺少必要头时返回 null，交给保守间隔", () => {
    expect(parseRateLimit(headers({}))).toBeNull();
    expect(
      parseRateLimit(headers({ "x-rate-limit-remaining": "10" })),
    ).toBeNull();
  });

  it("上限缺失时记为 0，不影响其余判断", () => {
    const snapshot = parseRateLimit(
      headers({
        "x-rate-limit-remaining": "10",
        "x-rate-limit-reset": String(NOW / 1000 + 60),
      }),
    );
    expect(snapshot?.limit).toBe(0);
  });
});

describe("pageIntervalMs", () => {
  it("没有配额信息时用保守间隔", () => {
    expect(pageIntervalMs(null, NOW)).toBe(1_000);
  });

  it("配额宽裕时全速翻页", () => {
    expect(
      pageIntervalMs(
        { remaining: 480, limit: 500, resetAt: NOW + 900_000 },
        NOW,
      ),
    ).toBe(MIN_PAGE_INTERVAL_MS);
  });

  it("配额接近耗尽时把剩余请求摊到窗口结束前", () => {
    // 还剩 60 次、600 秒，均摊每次 10 秒，但受单次上限约束。
    expect(
      pageIntervalMs({ remaining: 60, limit: 500, resetAt: NOW + 600_000 }, NOW),
    ).toBe(MAX_PAGE_INTERVAL_MS);
    // 还剩 100 次、200 秒，均摊 2 秒，在上下限之间。
    expect(
      pageIntervalMs({ remaining: 100, limit: 500, resetAt: NOW + 200_000 }, NOW),
    ).toBe(2_000);
  });

  it("窗口已过期时不再减速，配额即将刷新", () => {
    expect(
      pageIntervalMs({ remaining: 1, limit: 500, resetAt: NOW - 1 }, NOW),
    ).toBe(MIN_PAGE_INTERVAL_MS);
  });

  it("配额已耗尽时不空等，让 429 去处理", () => {
    expect(
      pageIntervalMs({ remaining: 0, limit: 500, resetAt: NOW + 600_000 }, NOW),
    ).toBe(MIN_PAGE_INTERVAL_MS);
  });

  it("X 未回报上限时按绝对剩余数判断宽裕与否", () => {
    expect(
      pageIntervalMs({ remaining: 200, limit: 0, resetAt: NOW + 600_000 }, NOW),
    ).toBe(MIN_PAGE_INTERVAL_MS);
    expect(
      pageIntervalMs({ remaining: 20, limit: 0, resetAt: NOW + 200_000 }, NOW),
    ).toBe(MAX_PAGE_INTERVAL_MS);
  });
});
