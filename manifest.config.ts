import { defineManifest } from "@crxjs/vite-plugin";

export default defineManifest({
  manifest_version: 3,
  name: "X Archive",
  description: "在本机查看和归档 X 书签、点赞与关注用户。",
  version: "0.1.0",
  minimum_chrome_version: "120",
  icons: {
    "16": "icon-16.png",
    "32": "icon-32.png",
    "48": "icon-48.png",
    "128": "icon-128.png",
  },
  action: {
    default_title: "打开 X Archive",
  },
  // 归档页同时声明为 options_ui，crxjs 才会在 vite dev 下处理并产出
  // index.html。只写在 build.rollupOptions.input 里的话，开发模式下
  // chrome.runtime.getURL("index.html") 会 404，热重载等于用不了。
  options_ui: {
    page: "index.html",
    open_in_tab: true,
  },
  background: {
    service_worker: "src/background/index.ts",
    type: "module",
  },
  content_scripts: [
    {
      matches: ["https://x.com/*"],
      js: ["src/content.ts"],
      run_at: "document_start",
    },
  ],
  permissions: [
    "storage",
    "tabs",
    "webRequest",
    "declarativeNetRequest",
    "declarativeNetRequestWithHostAccess",
  ],
  host_permissions: [
    "https://x.com/*",
    "https://api.x.com/*",
    "https://abs.twimg.com/*",
  ],
  declarative_net_request: {
    rule_resources: [
      {
        id: "x_origin_rules",
        enabled: true,
        path: "rules.json",
      },
    ],
  },
});
