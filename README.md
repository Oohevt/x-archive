# X Archive

X Archive 是一个本地优先的 Chrome 扩展，用来查看并归档当前 X 账号的书签、点赞和关注用户。

## 当前范围

- 首次全量同步书签、点赞和关注用户
- 后续增量同步
- IndexedDB 本地存储
- 紧凑列表、双栏内容预览与媒体画廊
- 单个活动账号；切换账号时不会混合数据

不包含统计仪表盘、AI 分类、文件夹、云同步、导出、删除、取消点赞或取消关注。

## 本地开发

```bash
npm install
npm run dev
```

普通 Vite 页面使用演示数据，用于界面调试。真实 X 会话和同步只能在已加载的扩展环境中运行。

## 构建与加载

```bash
npm run check
```

然后在 Chrome 中打开 `chrome://extensions`：

1. 打开“开发者模式”。
2. 选择“加载已解压的扩展程序”。
3. 选择本项目的 `dist` 目录。
4. 点击扩展图标打开 X Archive。
5. 点击“连接 X”，让扩展从当前已登录的 `x.com` 会话获取临时认证信息。
6. 首次同步中断后可以直接再次点击“同步”，扩展会从已保存的 cursor 继续。

## 数据与权限

- 归档内容只保存在扩展源的 IndexedDB 中。
- X 认证请求头只保存在 `chrome.storage.session`，浏览器退出后失效。
- 扩展不会保存 X 密码、Cookie 或支付信息。
- 权限范围限定为 `x.com`、`api.x.com` 和 X 官方静态资源域名 `abs.twimg.com`。

## 架构

```text
React 管理页
  ├─ Dexie / IndexedDB：posts、users、syncStates、settings
  └─ chrome.runtime 消息
       └─ MV3 service worker
            ├─ webRequest：捕获当前 X 会话的必要请求头
            ├─ X GraphQL：Bookmarks、Likes、Following
            └─ cursor 翻页、标准化、批量写入
```

X 的内部 GraphQL 查询 ID、Feature Flags 和交易签名算法可能变化，所有易变协议均集中在 `src/x` 中。
