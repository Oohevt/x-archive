import { useLiveQuery } from "dexie-react-hooks";
import { useState } from "react";
import {
  countCategoryItems, getActiveProfile, getSyncState, setActiveProfile,
} from "../data/db";
import type { AccountProfile, ArchiveCategory } from "../shared/types";
import { extension, openSafariTab } from "./browser";
import type { SafariPage } from "./readXPage";
import { saveSafariPage } from "./saveSafariPage";
import { SAFARI_CATEGORY_LABELS } from "./labels";

async function prepareActiveTab(): Promise<number> {
  const [tab] = await extension.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined || !tab.url?.startsWith("https://x.com/")) {
    throw new Error("请在 Safari 打开 x.com 并登录，再从该页面打开扩展。");
  }

  try {
    await extension.scripting.executeScript({ target: { tabId: tab.id }, files: ["capture.js"] });
    return tab.id;
  } catch {
    throw new Error("请在 Safari 的扩展菜单中允许 X Archive 访问 x.com，再重试。");
  }
}

function categoryUrl(profile: AccountProfile, category: ArchiveCategory): string {
  if (category === "bookmark") return "https://x.com/i/bookmarks";
  const section = category === "like" ? "likes" : "following";
  return `https://x.com/${encodeURIComponent(profile.handle)}/${section}`;
}

export function SafariPopup() {
  const profile = useLiveQuery(getActiveProfile);
  const states = useLiveQuery(async () => {
    if (!profile) return [];
    return Promise.all((["like", "bookmark", "following"] as const)
      .map((category) => getSyncState(profile.id, category)));
  }, [profile]);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);

  async function read(action: "connect" | "save" | "start" | "stop") {
    setPending(true);
    setMessage("");
    try {
      const tabId = await prepareActiveTab();
      if (action === "stop") {
        const stopped = await extension.tabs.sendMessage(tabId, { type: "safari:stop" });
        setMessage(stopped ? "已请求停止。已保存的归档可继续查看。" : "此标签页当前没有正在运行的同步。");
        return;
      }
      const page = await extension.tabs.sendMessage(tabId, { type: "safari:read-page" }) as SafariPage | undefined;
      if (!page) throw new Error("扩展未收到 X 页面的响应。请刷新当前页面后再试。");
      if (page.kind === "unavailable") {
        throw new Error("还没从页面读到账号。若已登录，请先点 X 页面左上角的头像打开侧栏，再试「连接 X」。");
      }

      if (action === "connect") {
        await setActiveProfile(page.profile);
        setMessage(`已连接 @${page.profile.handle}`);
        return;
      }
      if (page.kind === "profile") {
        throw new Error("请先打开自己的点赞、书签或关注页面。");
      }
      if (action === "start") {
        if (profile?.id !== page.profile.id) await setActiveProfile(page.profile);
        const started = await extension.tabs.sendMessage(tabId, { type: "safari:start" });
        if (!started) throw new Error("暂时无法开始同步。请确认页面已加载，或查看同步进度。");
        setMessage("同步已启动。关闭扩展小窗，留在当前 X 标签页。");
        return;
      }
      const count = await saveSafariPage(page);
      if (!count) {
        setMessage("当前画面暂无可读取的条目。请等页面加载或滚动后再试。");
        return;
      }
      const total = await countCategoryItems(page.profile.id, page.category);
      setMessage(`本次保存 ${count} 条${SAFARI_CATEGORY_LABELS[page.category]}，该分类已归档 ${total} 条。`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "读取失败，请重试。");
    } finally {
      setPending(false);
    }
  }

  async function open(url: string) {
    try {
      await openSafariTab(url);
    } catch {
      setMessage("Safari 未能打开页面，请重试。");
    }
  }

  return (
    <main className="safari-popup">
      <h1>X Archive</h1>
      <p className="safari-muted">{profile ? `归档账号 @${profile.handle}` : "先在 Safari 登录 X，再连接账号。"}</p>
      <div className="safari-actions">
        <button disabled={pending} onClick={() => void read("connect")}>连接 X</button>
        <button disabled={pending} onClick={() => void read("save")}>保存当前页</button>
      </div>
      <div className="safari-actions">
        <button disabled={pending} onClick={() => void read("start")}>连续同步当前分类</button>
        <button disabled={pending} onClick={() => void read("stop")}>停止同步</button>
      </div>
      <p className="safari-muted">连续同步会逐屏滚动当前 X 页面。恢复时，从页面当前的浏览位置继续。</p>
      {states?.some(Boolean) && (
        <ul className="safari-progress">
          {states.map((state) => state && state.ownerId === profile?.id && (
            <li key={state.category}>
              {SAFARI_CATEGORY_LABELS[state.category]} · 已归档 {state.syncedCount} 条
              {state.phase === "syncing" ? " · 正在读取或等待恢复" : ""}
              {state.errorMessage ? ` · ${state.errorMessage}` : ""}
            </li>
          ))}
        </ul>
      )}
      {profile && (
        <div className="safari-actions">
          {(["like", "bookmark", "following"] as const).map((category) => (
            <button key={category} disabled={pending} onClick={() => void open(categoryUrl(profile, category))}>
              {SAFARI_CATEGORY_LABELS[category]}
            </button>
          ))}
        </div>
      )}
      <button className="safari-primary" disabled={pending} onClick={() => void open(extension.runtime.getURL("archive.html"))}>
        查看归档
      </button>
      <p role="status">{pending ? "正在读取…" : message}</p>
    </main>
  );
}
