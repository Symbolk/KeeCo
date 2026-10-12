# 会话右侧卡片布局修复

产物卡片原先绝对定位在消息区上方，展开后会遮挡消息及输入框。现在产物与变更、收藏夹统一占用独立侧栏，消息区和输入框在剩余空间内居中。卡片按可用宽度在 300–400px 之间调整；会话可用宽度不超过 760px 时改为上下排列，卡片最多占 45% 高度并独立滚动。关闭卡片后恢复全部会话空间。

文档预览仍在独立的文档与会话容器内分栏，ResizeObserver 测量的是扣除卡片后的实际宽度。

## 验证

- 客户端 TypeScript 和 SessionPage ESLint 通过。
- SessionPage、SessionChangesCard、useDocumentSplit 共 29 项现有测试通过。
- 浏览器使用 `conversational-creators.mjs --browser --personal-only`，独立 TEST 数据库临时 schema、附件和 cookie，模型为确定性协议替身。退出后确认 `cleaned:true`。
- 1920px：侧栏 400px；消息区右边界与卡片左边界均为 1504px；输入框右边界为 1344px。
- 1200px：侧栏 300px；消息区右边界与卡片左边界均为 884px；输入框右边界为 856px。
- 1000px、左侧历史展开：剩余宽度 720px，卡片在上、消息在下；关闭后会话恢复完整高度。
- 390px：卡片底部与消息顶部均为约 423px；输入框完整位于下方。测试后恢复浏览器默认尺寸。
- 收藏夹与产物面板切换后仍只保留一个侧栏，隐藏的产物卡片不占空间。

截图仅含隔离环境合成数据：

![桌面布局](assets/2026-10-12-sidecard-desktop.jpg)
![手机布局](assets/2026-10-12-sidecard-mobile.jpg)

## 发布范围

基于当前线上 `keeco:authoring-language-20261012` 的已发布源码，仅覆盖 `SessionPage.tsx` 与 `session.css`；构建清单确认恰好两个源文件变化。发布脚本沿用健康检查、无活动任务检查和失败回滚流程。

已部署镜像 `keeco:sidecard-layout-20261012`，release 为 `independent-execution-d67912610211`。镜像内独立数据库的创建器自动优化/问答、暂停恢复、优化器三组流程通过（32 / 6 / 92 次确定性模型调用），临时 schema、数据库容器和网络已清理。

公网 readiness 与前端主包、SessionPage 包的 SHA-256 均匹配已部署镜像，未登录 API 仍返回 401。原会话只读刷新后保留 8 项产物，1920px 下消息右边界为 1504px、侧栏左边界为 1504px、输入框右边界为 1344px，确认没有遮挡。实际用户会话截图仅保存于本地 `.local/sidecard-layout-20261012/production-session.jpg`。
