const CONNECT_MARKER = "x-archive-connect";

if (window.location.search.includes(CONNECT_MARKER)) {
  document.documentElement.dataset.xArchiveConnect = "true";
}

chrome.runtime.onMessage.addListener((message: unknown) => {
  if (
    typeof message === "object" &&
    message !== null &&
    "type" in message &&
    message.type === "x-archive:ping"
  ) {
    return Promise.resolve({ ready: true, url: window.location.href });
  }
  return undefined;
});
