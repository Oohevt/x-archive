# X Archive for iPhone Safari

## 本地编译和安装

1. 使用 Node.js 22 运行 `npm ci` 和 `npm run build:safari`。
2. 用 Xcode 27 打开 `safari/ios/X Archive/X Archive.xcodeproj`。在 App 和 Extension 两个目标的 Signing & Capabilities 选择自己的开发团队。
3. 将已信任的 iPhone 选为运行设备，启动 X Archive scheme。
4. 在 iPhone 的「设置 → App → Safari → 扩展」启用 X Archive。在 Safari 打开 x.com 并登录，在网页菜单打开 X Archive，根据提示允许访问当前 X 页面。
5. 点「连接 X」，再用扩展里的分类按钮打开自己的点赞、书签或关注。在对应页面打开扩展，点「连续同步当前分类」。关闭扩展小窗后留在当前标签页，扩展会逐屏保存。也可以点「保存当前页」只保存一批。
6. 点「查看归档」打开手机页面，可切换分类、搜索、按媒体类型和时长筛选，再点结果查看详情。

修改 Web 资源后，先重新运行 `npm run build:safari`，再从 Xcode 更新手机上的 App。Safari 构建输出到 `dist-safari`。

界面开发可运行 `npx vite --config vite.safari.config.ts --host 127.0.0.1`，在本机打开 `/archive.html?demo` 查看演示归档。

## 当前建设阶段

连续同步读取 X 网页逐屏载入的内容。切换标签页、锁屏或遇到没有新内容的页面时，可再次从该网页的浏览位置开始。每批独立保存，重复项按账号和项目 ID 去重。页面暂时没有加载新内容时，扩展显示暂停提示。视频时长来自 X 网页已加载的媒体。播放需要可用的视频地址，也可在详情里打开 X 原帖。

## 验收记录

| 检查项 | 当前结果 |
| --- | --- |
| iPhone 15 Pro Max，iOS 27.3 | 初版已签名安装并启动。真机 Safari 能显示归档页和未连接提示 |
| 连续同步构建 | 已签名并更新到同一台 iPhone，App 内已包含同步脚本及手机版账号识别修复 |
| 演示归档 | 在 iOS 27.2 模拟器的 Safari 验证列表渲染。在 430 CSS 像素的浏览器预览中验证时长选项、打开详情和返回列表 |
| 自动验证 | 209 个测试通过，含移动端账号识别、批次去重和账号隔离。Chrome 与 Safari 构建均通过 |
| 真实 X 数据 | 真机曾出现登录后无法识别账号。新版加入移动端头像及账号菜单识别，等待复测。随后验证首批真实归档、三个分类、断线恢复和播放 |

X 官方接口提供点赞、书签和关注的读取端点。使用官方接口需要在开发者控制台注册应用，并由用户通过 OAuth 授权。X 采用按量计费，实际额度和可用接口仍需在自己的开发者应用中确认。[X 用户授权](https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code) · [X API 定价](https://docs.x.com/x-api/getting-started/pricing)
