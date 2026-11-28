import { isSafariArchivePage, readXPage, type SafariArchivePage } from "../../src/safari/readXPage";

const extension = (globalThis as typeof globalThis & {
  browser?: typeof chrome;
}).browser ?? globalThis.chrome;

const isolatedWorld = globalThis as typeof globalThis & { xArchiveCaptureReady?: boolean };

if (!isolatedWorld.xArchiveCaptureReady && location.origin === "https://x.com") {
  isolatedWorld.xArchiveCaptureReady = true;
  let running: AbortController | undefined;

  async function syncPage(initial: SafariArchivePage, signal: AbortSignal) {
    const savedIds = new Set<string>();
    const runId = crypto.randomUUID();
    const { profile, category } = initial;
    const startUrl = location.href;
    let idleSteps = 0;
    let reason = "本轮已暂停，可在当前页面继续";
    try {
      for (let step = 0; step < 150; step++) {
        if (signal.aborted || document.hidden) {
          reason = "已暂停，可在当前页面继续";
          break;
        }
        const page = readXPage(document, location.href);
        if (startUrl !== location.href || !isSafariArchivePage(page) ||
          page.profile.id !== profile.id || page.category !== category) {
          reason = "账号或页面已变化，已停止";
          break;
        }
        const items = page.kind === "posts" ? page.posts : page.users;
        const newItems = items.filter((item) => !savedIds.has(item.id));
        if (newItems.length || step === 0) {
          const result = await extension.runtime.sendMessage({
            type: "safari:batch", runId, first: step === 0, page,
          });
          if (!result?.ok) {
            reason = "写入失败，请重试";
            break;
          }
          for (const item of newItems) savedIds.add(item.id);
          idleSteps = 0;
        } else if (++idleSteps === 8) {
          reason = "页面暂未载入更多内容";
          break;
        }
        if (signal.aborted || document.hidden) break;
        window.scrollBy({ top: Math.max(1, Math.floor(window.innerHeight * 0.72)), behavior: "instant" });
        await new Promise<void>((resolve) => window.setTimeout(resolve, 1_200));
      }
    } catch {
      reason = "同步中断，请在当前页面重试";
    } finally {
      try {
        await extension.runtime.sendMessage({
          type: "safari:finish", ownerId: profile.id, category, runId, reason,
        });
      } catch {
        // Previously acknowledged batches remain durable even if Safari closes the tab.
      }
    }
  }

  extension.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id && sender.id !== extension.runtime.id) return;
    if (message?.type === "safari:stop") {
      running?.abort();
      respond(!!running);
    }
    if (message?.type === "safari:read-page") {
      respond(readXPage(document, location.href));
    }
    if (message?.type === "safari:start") {
      const page = readXPage(document, location.href);
      if (running || !isSafariArchivePage(page)) {
        respond(false);
        return;
      }
      running = new AbortController();
      respond(true);
      void syncPage(page, running.signal).finally(() => { running = undefined; });
    }
  });
}
