import type {
  ExtensionRequest,
  ExtensionResponse,
} from "../shared/messages";
import {
  beginAuthentication,
  beginBackgroundAuthentication,
  captureRequestHeaders,
  clearAuthentication,
  configureSessionStorage,
  getAuthenticationStatus,
} from "./auth";
import { removeArchivedItem } from "./mutations";
import {
  readSyncState,
  registerAppPort,
  resumeInterruptedSyncs,
  startSync,
} from "./sync";

const REQUEST_TYPES = new Set<ExtensionRequest["type"]>([
  "auth:get-status",
  "auth:begin",
  "auth:auto-connect",
  "auth:clear",
  "sync:start",
  "sync:get-state",
  "app:open",
  "item:remove",
]);

function isExtensionRequest(value: unknown): value is ExtensionRequest {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    typeof value.type === "string" &&
    REQUEST_TYPES.has(value.type as ExtensionRequest["type"])
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : "扩展后台操作失败，请重试。";
}

async function openApplication(): Promise<void> {
  const url = chrome.runtime.getURL("index.html");
  const tabs = await chrome.tabs.query({ url });
  const existing = tabs.find((tab) => tab.id !== undefined);
  if (existing?.id !== undefined) {
    await chrome.tabs.update(existing.id, { active: true });
    if (existing.windowId !== undefined) {
      await chrome.windows.update(existing.windowId, { focused: true });
    }
    return;
  }
  await chrome.tabs.create({ url, active: true });
}

async function handleRequest(
  request: ExtensionRequest,
): Promise<ExtensionResponse> {
  try {
    switch (request.type) {
      case "auth:get-status": {
        const status = await getAuthenticationStatus();
        // Browser restart clears storage.session. A persisted checkpoint may
        // therefore be resumable only after the user reconnects and the UI
        // asks for status again.
        if (status.connected) void resumeInterruptedSyncs();
        return { ok: true, data: status };
      }
      case "auth:begin":
        await beginAuthentication();
        return { ok: true, data: undefined };
      case "auth:auto-connect":
        return { ok: true, data: await beginBackgroundAuthentication() };
      case "auth:clear":
        await clearAuthentication();
        return { ok: true, data: undefined };
      case "sync:start":
        return {
          ok: true,
          data: await startSync(request.category, request.full),
        };
      case "sync:get-state":
        return { ok: true, data: await readSyncState(request.category) };
      case "app:open":
        await openApplication();
        return { ok: true, data: undefined };
      case "item:remove":
        await removeArchivedItem(request.category, request.entityId, request.ownerId);
        return { ok: true, data: undefined };
    }
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

chrome.action.onClicked.addListener(() => {
  void openApplication();
});

chrome.runtime.onInstalled.addListener(() => {
  void configureSessionStorage();
});

chrome.runtime.onStartup.addListener(() => {
  void configureSessionStorage()
    .then(() => resumeInterruptedSyncs())
    .catch(() => undefined);
});

void configureSessionStorage()
  .then(() => resumeInterruptedSyncs())
  .catch(() => undefined);

chrome.webRequest.onSendHeaders.addListener(
  (details) => {
    void captureRequestHeaders(details);
  },
  {
    urls: [
      "https://x.com/i/api/graphql/*",
      "https://api.x.com/graphql/*",
    ],
  },
  ["requestHeaders", "extraHeaders"],
);

chrome.runtime.onConnect.addListener(registerAppPort);

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  if (!isExtensionRequest(message)) return false;
  void handleRequest(message).then(sendResponse);
  return true;
});
