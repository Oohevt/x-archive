# X Archive

X Archive 是一个本地优先的 Chrome 扩展，用来查看并归档当前 X 账号的书签、点赞和关注用户。

## 当前范围

- 首次全量同步书签、点赞和关注用户
- 后续增量同步
- IndexedDB 本地存储
- 紧凑列表、双栏内容预览与媒体画廊
- 详情面板内播放视频与 GIF，可切换清晰度（归档时存下全部 MP4 变体）
- 归档内搜索：空格分隔任一命中、`"短语"`、`+必须`、`-排除`、`前缀*`
- 按发布时间（本周/上周/本月/上月）与按作者筛选，条件可逐条取消
- 单个活动账号；切换账号时不会混合数据

不包含统计仪表盘、AI 分类、文件夹、云同步、导出、删除、取消点赞或取消关注。

## 本地开发

```bash
npm install
npm run dev
```

`npm run dev` 会持续把扩展写入 `dist` 并开启热重载：改动源码后扩展自动重新加载，
不需要回到 `chrome://extensions` 手动点刷新。首次仍需按下节步骤加载一次 `dist`。

归档页同时声明为 `options_ui`，crxjs 才会在开发模式下产出 `index.html`；
只写在 `build.rollupOptions.input` 里的话，开发模式点扩展图标会 404。

## 构建与加载

```bash
npm run check
```

发布用的构建走上面这条命令；日常开发用 `npm run dev` 即可。
然后在 Chrome 中打开 `chrome://extensions`：

1. 打开“开发者模式”。
2. 选择“加载已解压的扩展程序”。
3. 选择本项目的 `dist` 目录。
4. 点击扩展图标打开 X Archive。
5. 打开归档页后会自动尝试连接并同步：扩展在后台短暂开一个 `x.com` 标签页
   捕获认证信息，随后自动关闭。距上次同步不足 5 分钟则跳过。
   浏览器未登录 x.com 时静默失败，此时点击“连接 X”手动完成。
6. 首次同步中断后可以直接再次点击“同步”，扩展会从已保存的 cursor 继续。

## 数据与权限

- 归档内容只保存在扩展源的 IndexedDB 中。
- X 认证请求头只保存在 `chrome.storage.session`，浏览器退出后失效。
- 扩展不会保存 X 密码、Cookie 或支付信息。
- 取消收藏、取消点赞、取消关注会直接改动 X 账号，且 X 侧无法撤销。三者均一击生效，与 x.com 的行为一致，并在 X 返回成功之后才删除本地归档。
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

归档记录的字段结构由 `ARCHIVE_SCHEMA_REVISION` 标记。解析结果新增字段时递增它，已存记录会在下次同步时全量重放补齐。
