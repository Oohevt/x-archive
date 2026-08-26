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
- `429`：记录 rate-limit reset，停止当前同步。
- 解析不到 timeline：返回明确协议错误，不得写入“同步完成”。
- 每批写入必须幂等，主键包含 `ownerId + category + entityId`。
