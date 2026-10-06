# 移动端首页与会话页第二轮验收

后续已完成登录后的真实发送与会话验收，结果及新增修复见 [登录验收记录](../authenticated/README.md)。下文保留本阶段的样例验收范围。

本轮收敛到简洁的单列首页和全屏会话。首页输入框优先，移除移动端壁纸、大时钟、重复宣传和桌面窗口卡片；应用入口降为辅助。保留 iOS / Android 的圆角与控件差异。

会话输入框位置异常的根因是 `/session` 没有使用受限高度的 workspace 内容容器：通用页面规则使用 `height:auto` 和整屏 `min-height`，破坏嵌入窗口内的百分比高度链。现已使用 workspace 容器并补齐确定高度，消息列表负责滚动，输入区保持在剩余视口底部。顶部改为一层导航，应用切换放在标题栏，窗口关闭仍可在应用面板进行。历史抽屉支持遮罩、Escape、选择会话关闭，并在打开时隔离背景交互。

## 浏览器检查

通过 Chrome 操作真实首页、匿名会话页和外观设置。浏览器视口覆盖对多标签页的定位不可靠，因此最终使用固定尺寸 iframe 验收，各项尺寸均从 iframe 中的实际 DOM 测量确认，未将请求尺寸当成结果。

| 场景                         | 实测结果                                        |
| ---------------------------- | ----------------------------------------------- |
| iOS 首页 390 × 844           | 输入区 y=178..333，页面宽390，无横向溢出        |
| Android 首页 320 × 640       | 输入区 y=174..329，页面宽320，无横向溢出        |
| Android 长会话样例 320 × 640 | 消息内容高度3431，列表可独立滚动，输入区底部640 |
| Android 多行输入 390 × 400   | textarea高88，可内部滚动，输入区底部400         |
| Android 横屏样例 667 × 375   | 页面宽667，输入区底部375，模型菜单可见          |
| iOS 长会话样例 390 × 844     | 页面宽390，输入区底部844                        |
| iOS 大屏样例 430 × 932       | 页面宽430，输入区底部932                        |
| iOS 暗色真实匿名会话         | 输入框、历史抽屉、遮罩关闭及应用切换可操作      |

`*-sample.jpg` 是真实 SessionTimeline / AgentInputComposer 组件配合本地固定样例数据的截图，不是已登录用户会话。样例包含12条消息、标题、列表、表格、多行输入；不会请求或发送真实会话内容。真实会话验收因浏览器保存的登录信息失效而尚未完成，已请用户在独立标签页手动登录。没有测试真实 iOS / Android 软键盘；缩短视口的检查不能替代真机键盘测试。

截图：

- ios-home.jpg：最终首页
- ios-dark-home.jpg：暗色首页
- ios-conversation-sample.jpg：iOS 长会话样例
- android-conversation-sample-320.jpg：Android 窄屏长会话样例
- android-short-viewport-sample.jpg：短视口、多行输入
- android-landscape-sample.jpg：横屏会话样例
- ios-dark-history.jpg：暗色历史抽屉
- ios-dark-conversation-unauthenticated.jpg：真实匿名会话页

## 自动检查

7个测试文件共166项通过：DesktopHome、DesktopWorkspace、AppLayout、SessionPage、SessionLayout、AgentInputComposer、useMobileViewport。新增断言覆盖 session 路由使用 workspace 容器、移动端单层窗口导航、历史抽屉切换/关闭/断点转换。TypeScript、修改文件 ESLint、Vite 生产构建通过。测试环境的 getComputedStyle / Canvas 提示和构建大包提示为既有提示。

## 复跑布局样例

`fixture/` 保存本次使用的独立验收入口。将其中三个 `__mobile_*` 文件临时复制到 `src/client/`，启动现有 Vite 开发服务，然后打开 `/__mobile_review.html`。尺寸选择器设置的是 iframe 的真实布局视口。检查完成后移除这三个临时入口；它们未加入生产应用路由或构建入口。
