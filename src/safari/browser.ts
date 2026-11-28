export const extension = (globalThis as typeof globalThis & {
  browser?: typeof chrome;
}).browser ?? globalThis.chrome;

export function openSafariTab(url: string): Promise<chrome.tabs.Tab> {
  return extension.tabs.create({ url });
}
