import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DetailPanel } from "../src/components/DetailPanel";
import type { ArchiveItem, ArchivedPost } from "../src/shared/types";

const post: ArchivedPost = {
  id: "owner:like:post",
  ownerId: "owner",
  category: "like",
  tweetId: "post",
  sortIndex: "1",
  authorId: "author",
  authorName: "演示作者",
  authorHandle: "author",
  authorAvatarUrl: "",
  authorVerified: false,
  text: "演示推文",
  createdAt: 1,
  archivedAt: 1,
  media: [],
  metrics: { likes: 1, replies: 0, reposts: 0, views: 0 },
};

describe("详情操作的撤回时间", () => {
  let container: HTMLDivElement;
  let root: Root;
  const remove = vi.fn<(item: ArchiveItem) => Promise<void>>().mockResolvedValue(undefined);
  const render = (item = post, open = true) => act(() => {
    root.render(
      <DetailPanel
        item={item}
        open={open}
        onClose={() => {}}
        onRemove={remove}
        onFilterByAuthor={() => {}}
      />,
    );
  });

  const click = (selector: string) =>
    act(() => container.querySelector<HTMLButtonElement>(selector)!.click());

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
    remove.mockClear();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    render();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("撤回后始终不提交取消点赞", async () => {
    click('[aria-label="取消点赞"]');
    expect(container.textContent).toContain("5 秒后提交");
    act(() => vi.advanceTimersByTime(2_000));
    expect(container.textContent).toContain("3 秒后提交");
    click(".remove-action__undo button");
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(remove).not.toHaveBeenCalled();
    expect(container.querySelector(".remove-action__undo")).toBeNull();
  });

  it("取消收藏满 5 秒后只提交一次", async () => {
    const bookmark = { ...post, id: "owner:bookmark:post", category: "bookmark" } as const;
    render(bookmark);
    click(".detail-action--remove");
    act(() => vi.advanceTimersByTime(4_999));
    expect(remove).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    expect(remove).toHaveBeenCalledExactlyOnceWith(bookmark);
  });

  it("关闭详情会取消尚未提交的操作", async () => {
    click('[aria-label="取消点赞"]');
    render(post, false);
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(remove).not.toHaveBeenCalled();
  });
});
