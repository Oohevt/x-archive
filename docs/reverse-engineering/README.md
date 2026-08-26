# Twillot 逆向记录

X Archive 的协议实现参考了 Twillot（Chrome 扩展 v11.0.8 + twillot.com 网页包）。
本目录保存那次比对的结论，避免下次协议失效时从零重扒。

原始产物（`twillot.crx`、pretty 过的网页包 chunk）留在本机 `/private/tmp`，
重启即失效，**不入版本库** —— 它们是第三方商业软件的编译产物。这里只记录
可复现的事实与结论。

## 架构差异（最关键）

| | Twillot | X Archive |
| --- | --- | --- |
| 协议逻辑位置 | twillot.com 网页包 | 扩展自身 `src/x` |
| 扩展体积 | ~150 KB，仅四件事 | 全量 |
| 接口失效后修复 | 改网页发版，立即生效 | 需过 Chrome 商店审核 |

Twillot 扩展只负责：抓 X 请求头、代理 fetch、下载文件、开标签页。

X Archive 是纯本地扩展，无法照搬这套热更新。接受这个差距，代价是
协议失效时用户必须等扩展更新。

## Query ID：同样硬编码，无动态发现

Twillot 在网页包里维护一张 34 项的常量表，没有远程配置接口
（`apix.twillot.com` 只做用户数据同步）。和 `src/x/config.ts` 做法一致。

比对结果（2026-08-26，对 Twillot 已知最新一批 chunk）：

| 用途 | Twillot | X Archive | 一致 |
| --- | --- | --- | --- |
| Bookmarks | `tUVliYsHyxrQIT4HXUWNdA` | 同 | 是 |
| Likes | `Ov0pT_9__tQmK-XIzOf7pQ` | 同 | 是 |
| Following | `UEMg7scHEoC_FsYmXhkRkQ` | 同（已于 2026-08-26 换用） | 是 |
| UserByScreenName | `jUKA--0QkqGIFhmfRZdWrQ` | `L_eCyvUxu-QprwFaWK0Wyg` | **否** |

Following 原本是 `qGZZDF3mp91q7X22s3HxpA`，在 Twillot 任何版本中都不存在。
而同一操作的 32 项 features 与 4 个 variables 都逐项照抄自 Twillot，
只有 query id 是孤值 —— 据此换用 Twillot 在售版本的值。**仍未在登录态
下验证**，若同步关注仍报 404，说明两个值都已过期。

UserByScreenName 同属来源不明，但它只是身份识别链的第三顺位兜底
（verify_credentials → account/settings → UserByScreenName），
前两步正常时不会触发，故暂未改动。

匿名请求 `https://x.com/` 只返回空壳，既无前端 bundle 引用也无
`twitter-site-verification` key，因此真值只能在已登录会话下核对。

## Transaction ID：算法一致

Twillot 与 `src/x/transaction.ts` 逐字相同：`ondemand.s` 正则、
`twitter-site-verification` meta key、`loading-x-anim` SVG frame、
`ADDITIONAL_RANDOM_NUMBER = 3`、`KEYWORD = "obfiowerehiring"`。

差异在使用策略：

- **按端点决定是否签名。** 默认 GET 直接发 `x-client-transaction-id: ""`。
  实测需要真签名的：Bookmarks、Likes、Following、Followers 及全部 POST；
  `GET_FOLDER_TWEETS` 不需要。这是试出来的清单，不是规律。
- **404 即视为签名过期。** 带签名的请求收到 404 时，Twillot 丢弃缓存的
  ClientTransaction 实例重建并重试一次。注意：`Invalid txid` 是它自己
  合成的标签，不是 X 返回的文本，真实判据只有状态码 404。

X Archive 已采纳后者，见 `authenticatedJsonRequest` 的 `signed` 选项。
身份探测路径故意用 404 依次尝试备用端点，因此不声明 `signed`。

## 错误码处置

| 码 | 含义 | 处置 |
| --- | --- | --- |
| 401 / 353 | 会话失效 | 清除 session auth，要求重新连接 |
| 226 | 判定为自动化程序 | **退避等待，凭据仍有效，不可清除会话** |
| 429 | 频率受限 | 记录 reset，停止本次同步 |
| 404（带签名） | 签名过期 | 重建签名重试一次 |

226 最容易误处理：它常伴 HTTP 403 返回，只看状态码会误判成会话失效，
诱导用户反复重连 —— 越连越可疑。必须先解析响应体再判定。

## 其他可借鉴项（尚未采纳）

- Twillot 通过 `getPageContent` 消息让网页侧取 x.com HTML，X Archive
  直接在 service worker 里 fetch，无需这层代理。
- Likes 即使全量同步也按每批 20 条请求，见 `syncPageSize` 的注释。
