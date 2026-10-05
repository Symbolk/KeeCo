# 移动端双样式调试 — 2026-10-04

## 已修复

- 手机宽度使用移动端偏好；恢复宽屏后保留原电脑端偏好。真实 iOS/Android 设备在横屏及平板尺寸仍沿用移动端风格。
- 修复后置桌面 CSS 将手机首页滚动容器设为 `overflow: hidden` 的问题，首页可滑到底部；为底栏和安全区保留空间。
- iOS 消息输入独占一行，操作按钮不再压住文字；主要触控目标达到 44px，输入文字为 16px。
- 移动端资源卡片单列；取消应用商店卡片的块方向尺寸包含，恢复内容高度。
- 恢复手机搜索入口；修复窄屏应用切换栏嵌套图标被隐藏；返回首页后不再覆盖首页顶栏。
- 修复全部应用搜索遗漏文件、设置等工作应用的问题，并验证搜索结果可打开；修复移动端切回桌面后搜索和账户入口未重新挂载的问题。
- 手机应用窗口、最大化后切回窄屏、横屏及安全区使用统一几何规则。
- 模型和权限面板挂到 document.body，在移动端限制为屏幕内可滚动面板。权限说明允许换行。
- 附件/知识库/执行机制等扩展菜单在移动端使用 portal，避免被玻璃卡片和应用窗口裁切；触摸可展开子菜单，登录模态框优先显示。
- 暗色时钟、输入卡片、启动器和搜索面板使用暗色背景及文字。
- VisualViewport 变化同步工作区高度及浮层键盘间距，忽略原生双指缩放；退出移动布局后清理变量。

## 验证

- 浏览器：Codex 内置浏览器，本地 Vite `http://127.0.0.1:5173`。
- iOS、Android 均检查 320×568、360×800、390×844、430×932、744×390；文档和首页容器未出现横向溢出。
- 实际操作：首页输入、搜索、文件入口、设置外观切换、应用切换/返回/关闭、全部应用、模型展开、权限菜单、扩展菜单、首页滑到底部。
- 覆盖明亮模式和 iOS 暗色模式；截图见同目录。
- 6 个相关测试文件、139 项测试通过：DesktopHome、DesktopWorkspace、ApplicationsWindow、AgentInputComposer、appearance preferences、VisualViewport。
- 改动 TS/TSX 文件 ESLint 通过。
- 客户端 TypeScript 检查通过。首次检查遇到 timelinePresentation.ts 的已有错误，最终重跑时该错误已消失；本次未修改该文件。
- Vite 生产打包通过，保留项目已有的大包及 lottie eval 提示。

## 验证边界

浏览器未登录，文件/会话的真实数据、发送消息、上传附件和有权限的业务页未做端到端验证。此次没有创建业务数据或发送消息。

手机尺寸通过浏览器视口模拟；iOS/Android 设备识别、键盘 VisualViewport 和退出清理有自动化测试，但未连接真实手机验证 Safari/Android 软键盘、刘海安全区和原生文件选择器。

## 截图

- [Android 首页](android-home.jpg)
- [iOS 首页](ios-home.jpg)
- [Android 320px 扩展菜单](android-extensions-320.jpg)
- [Android 320px 权限菜单](android-permission-320.jpg)
- [Android 首页滑到底部](android-scroll-bottom.jpg)
- [iOS 暗色输入区](ios-dark-composer.jpg)
- [iOS 横屏模型面板](ios-landscape-model.jpg)
