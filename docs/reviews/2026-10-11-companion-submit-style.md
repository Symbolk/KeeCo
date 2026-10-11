# 交心 GenUI 提交按钮补修

之前只修改了选项按钮，遗漏标准 GenUI 的 primary 提交按钮。本次在共享 `a2ui-controls.css` 覆盖 primary：去掉实色底块，使用主题色文字；保留 44px 点击高度、禁用状态、轻微悬停反馈和键盘焦点。已保存的历史卡片自动使用新样式，无需重新生成或清除历史。

本次只有上述 CSS 的发布源文件变化，不修改模型、记忆和会话逻辑。`npm run build:client` 通过。隔离数据库、附件与 cookie 的浏览器验收使用此前真实模型卡片的回放，不将样式验收声称为新的真实模型测试。

实际渲染验证：空白时“告诉你”禁用；填写后启用，两种状态计算背景色均为透明，按钮高度 44px；Tab 焦点显示 2px 轮廓。桌面 1280×720 与手机 390×844 均无紫色实底、无布局溢出。临时 schema `companion_browser_c520ef4731db8ea1` 已由脚本清理。

![桌面](assets/2026-10-11-companion-text-submit-desktop.png)

![手机](assets/2026-10-11-companion-text-submit-mobile.png)

测试环境已发布 `keeco:companion-20261011-v6` / `independent-execution-808f15fbb95c`，容器 healthy、公网 ready。4542 项镜像构建产物摘要通过；公网入口、会话页、实际承载 GenUI CSS 的 InteractionDock 模块与全部 CSS 共 68 项资源摘要一致。依赖与数据库迁移未变，可恢复备份位于远端 `/var/tmp/keeco-companion-20261011-v6-backup`。线上资源核对记录 `.local/companion-submit-public-verification.json`。本地仍使用当前工作区开发服务。
