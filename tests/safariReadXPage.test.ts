import { describe, expect, it } from "vitest";
import { countCategoryItems, getSyncState, setActiveProfile } from "../src/data/db";
import { readXPage } from "../src/safari/readXPage";
import { saveSafariPage } from "../src/safari/saveSafariPage";

function xDocument(content: string, handle = "owner"): Document {
  return new DOMParser().parseFromString(`
    <a data-testid="AppTabBar_Profile_Link" href="https://x.com/${handle}">Profile</a>
    <aside><article data-testid="tweet">Suggested content</article></aside>
    <main data-testid="primaryColumn">${content}</main>`, "text/html");
}

const tweet = `
  <article data-testid="tweet">
    <div data-testid="User-Name"><a><span>测试作者</span></a></div>
    <a href="https://x.com/author/status/123"><time datetime="2026-11-29T00:00:00Z"></time></a>
    <div data-testid="tweetText">测试归档正文</div>
    <video src="blob:https://x.com/test" poster="https://pbs.twimg.com/preview.jpg"></video>
    <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/photo.jpg"></div>
  </article>`;

describe("Safari 页面归档", () => {
  it("从移动端头像按钮、展开的菜单和账号切换控件识别自己的账号", () => {
    const document = xDocument(tweet);
    document.querySelector('[data-testid="AppTabBar_Profile_Link"]')?.remove();
    document.body.insertAdjacentHTML("afterbegin", `
      <button data-testid="DashButton_ProfileIcon_Link">
        <div data-testid="UserAvatar-Container-Owner"><img alt="@owner"></div>
      </button>`);
    expect(readXPage(document, "https://x.com/owner/likes")).toMatchObject({
      kind: "posts", profile: { id: "x-handle:owner" },
    });
    document.body.firstElementChild?.remove();
    document.body.insertAdjacentHTML("afterbegin", `
      <nav><a aria-label="Profile" href="/owner">个人资料</a></nav>
      <button data-testid="SideNav_AccountSwitcher_Button"><span>@owner</span></button>`);
    expect(readXPage(document, "https://x.com/home")).toMatchObject({
      kind: "profile", profile: { id: "x-handle:owner" },
    });
    document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"] span')!.textContent = "@other";
    expect(readXPage(document, "https://x.com/i/bookmarks")).toEqual({ kind: "unavailable" });
  });

  it("只从当前登录账号的点赞页面读取条目，记录时长并忽略临时视频地址", () => {
    const document = xDocument(tweet);
    Object.defineProperty(document.querySelector("video"), "duration", { value: 600 });
    const page = readXPage(document, "https://x.com/owner/likes");
    expect(page).toMatchObject({
      kind: "posts",
      category: "like",
      profile: { id: "x-handle:owner" },
      posts: [{ tweetId: "123", text: "测试归档正文", media: [
        { type: "image", url: "https://pbs.twimg.com/photo.jpg" },
        { type: "video", url: "", durationMs: 600_000 },
      ] }],
    });
    expect(readXPage(document, "https://x.com/another/likes")).toMatchObject({ kind: "profile" });
    expect(readXPage(document, "https://example.com/owner/likes")).toEqual({ kind: "unavailable" });
  });

  it("书签和关注分别归到当前账号，缺少登录标识时拒绝读取", () => {
    expect(readXPage(xDocument(tweet, "Another"), "https://x.com/i/bookmarks")).toMatchObject({
      kind: "posts", category: "bookmark", posts: [{ ownerId: "x-handle:another" }],
    });
    const document = xDocument(`
      <button data-testid="UserCell">
        <a href="https://x.com/friend"><span>好友</span></a>
        <div data-testid="UserDescription">简介</div>
      </button>`);
    expect(readXPage(document, "https://x.com/owner/following")).toMatchObject({
      kind: "users", users: [{ handle: "friend", name: "好友", bio: "简介" }],
    });
    document.querySelector('[data-testid="AppTabBar_Profile_Link"]')?.remove();
    expect(readXPage(document, "https://x.com/owner/following")).toEqual({ kind: "unavailable" });
  });

  it("连续同步重复保存会去重，切换账号后旧批次无法续写", async () => {
    const page = readXPage(xDocument(tweet), "https://x.com/owner/likes");
    if (page.kind !== "posts") throw new Error("未读到测试批次");
    const ownerId = page.profile.id;
    await setActiveProfile(page.profile);
    await saveSafariPage(page, { id: "run-1", first: true });
    await saveSafariPage(page, { id: "run-1", first: false });
    await expect(saveSafariPage(page, { id: "other-tab", first: true })).rejects.toThrow();
    expect(await countCategoryItems(ownerId, "like")).toBe(1);
    expect(await getSyncState(ownerId, "like")).toMatchObject({
      phase: "syncing", cursor: "run-1", syncedCount: 1,
    });

    await setActiveProfile({ ...page.profile, id: "x-handle:other", handle: "other" });
    await expect(saveSafariPage(page, { id: "run-1", first: false })).rejects.toThrow();
    expect(await countCategoryItems("x-handle:other", "like")).toBe(0);
  });
});
