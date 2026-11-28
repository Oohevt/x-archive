import { archiveDb, getSyncState, putSyncState } from "../../src/data/db";
import { extension } from "../../src/safari/browser";
import { saveSafariPage } from "../../src/safari/saveSafariPage";
import type { SafariArchivePage } from "../../src/safari/readXPage";

type SyncMessage =
  | { type: "safari:batch"; runId: string; first: boolean; page: SafariArchivePage }
  | { type: "safari:finish"; runId: string; ownerId: string; category: SafariArchivePage["category"]; reason: string };

async function applyMessage(message: SyncMessage) {
  if (message.type === "safari:batch") {
    return saveSafariPage(message.page, { id: message.runId, first: message.first });
  }
  await archiveDb.transaction("rw", archiveDb.syncStates, async () => {
    const state = await getSyncState(message.ownerId, message.category);
    if (state?.cursor === message.runId) {
      await putSyncState({ ...state, phase: "idle", cursor: "", errorMessage: message.reason });
    }
  });
}

extension.runtime.onMessage.addListener((message, sender, respond) => {
  const senderUrl = sender.url ?? sender.tab?.url;
  if ((sender.frameId !== undefined && sender.frameId !== 0) ||
    !sender.tab || !senderUrl?.startsWith("https://x.com/")) return;
  if (message?.type !== "safari:batch" && message?.type !== "safari:finish") return;
  void applyMessage(message as SyncMessage).then(
    (count) => respond({ ok: true, count }),
    () => respond({ ok: false }),
  );
  return true;
});
