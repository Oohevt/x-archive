# X 同步协议维护说明

X Archive 读取的是 X 网页当前使用的内部接口，不是稳定公开 API。所有易变项集中在 `src/x`，UI 和数据库不得直接依赖 GraphQL 响应结构。

## 当前读取操作

| 分类 | Operation | 分页变量 |
| --- | --- | --- |
| 书签 | `Bookmarks` | `cursor`, `count`, `includePromotedContent` |
| 点赞 | `Likes` | `userId`, `cursor`, `count` |
| 关注 | `Following` | `userId`, `cursor`, `count` |

Query ID 与 Feature Flags 由 `src/x/config.ts` 统一维护。发现 `404`、`400` 或空 timeline 时，先与当前 `x.com` 网页请求对比，不要在 UI 中增加兼容分支。

## 认证

扩展观察当前登录 X 页面发出的 GraphQL 请求，只提取：

- `Authorization`
- `x-csrf-token`
- `x-client-uuid`

它们只允许存入 `chrome.storage.session`，不得写入 IndexedDB、`chrome.storage.local`、控制台、错误对象或测试快照。

## Transaction ID

`x-client-transaction-id` 依赖当前 X 首页：

1. `twitter-site-verification` meta key。
2. `ondemand.s` chunk 中的 key byte indices。
3. `loading-x-anim` SVG frame。
4. 请求 method、pathname 和当前时间。

生成器应按会话缓存，认证失效或收到明确 transaction 错误时重新初始化。

## Timeline 解析

解析器递归查找 `instructions`，支持：

- `TimelineAddEntries`
- `TimelineAddToModule`
- `TimelineReplaceEntry`
- `TimelinePinEntry`

Tweet 从 `tweet_results.result` 解包；`TweetWithVisibilityResults` 继续取 `.tweet`。用户从 `user_results.result` 解包。底部分页 cursor 优先取 `TimelineTimelineCursor` 且 `cursorType === "Bottom"`，其次处理替换 cursor。

## 终止和错误

- `nextCursor` 为空或与当前 cursor 相同：正常结束。
- `401` 或 X 错误码 `353`：清除 session auth，要求重新连接。
- 错误码 `226`：X 判定为自动化程序。这是退避信号，凭据仍然有效，
  **不得清除会话**。它常伴 `403` 返回，只看状态码会误判为会话失效，
  因此必须先解析响应体再判定。
- `404` 且请求带真实 transaction 签名：视为签名过期，重建后重试一次；
  仍失败则按协议变更上报。身份探测路径用 `404` 依次尝试备用端点，
  不适用此规则，故不声明 `signed`。
- `429`：记录 rate-limit reset，停止当前同步，并在错误文案中给出还要等多久。
- 翻页间隔由 `x-rate-limit-remaining` 与 `x-rate-limit-reset` 决定：配额宽裕
  时取下限，接近耗尽时把剩余请求摊到窗口结束前。不要改回固定间隔——固定值
  对小归档是白等，对大归档又不够慢。
- 解析不到 timeline：返回明确协议错误，不得写入“同步完成”。
- 每批写入必须幂等，主键包含 `ownerId + category + entityId`。

## 参考实现

与 Twillot 的逐项比对结论见 `docs/reverse-engineering/README.md`，
包含 query id 差异、签名端点白名单和错误码处置对照。
