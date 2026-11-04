# 页签激活线与文字等宽

按 2026-10-22 用户要求，替代 2026-10-21 的固定 24px 短线规则。激活线跟随可见标签文字，保留 2px 直线、透明底色、键盘焦点及原有点击区域；图标和关闭按钮不计入文字横线。只有图标的视图切换保留紧凑指示线。

## 扫描与修改

扫描 `src/client` 以及桌面／移动宿主的页签语义、激活选择器、伪元素、固定 24px 宽度及内阴影。固定短线集中在共享 `TabControls.css`、`optionControls.css` 和动态界面的 `a2ui-controls.css`。桌面宿主没有另一套页签前端。

- 共享 Tab 覆盖原生／共享按钮、协作视图、Ant Tabs（普通、卡片和纵向）、资源文档标签；文字装饰随字体、语言及标签长度变化。
- 共享选项组覆盖 Segmented、按钮式 Radio、商店分类／筛选、工作表和视图切换。大字号时为 Segmented 的文字线预留空间。
- 文件／会话的 `EditorTabStrip` 在标签文字容器内绘制横线，覆盖省略号后的完整可见范围，关闭按钮、文件图标和拖放标记保持独立。
- A2UI 的 Shadow DOM 使用相同文字等宽规则。
- 更新根目录 `AGENTS.md` 的现行约定；此前验收记录保留为历史。

## 验证与边界

- 客户端 TypeScript 检查通过。
- 4 个现有测试文件共 37 项通过：EditorTabStrip、SessionTabs、OfficeWpsExperience、OfficeSnapshotPreview。
- 隔离 Chromium 组件检查覆盖 1440／390px、浅／深色、14／18px 字号、长文件名、图标与关闭按钮、普通／卡片／纵向 Ant Tabs、Segmented、Radio、办公标签、资源文档及真实 A2UI 渲染器；验证切换、关闭及办公键盘导航，并查看截图。
- 本次是纯前端组件检查：使用独立临时 Vite 目录和浏览器上下文，阻断业务 API，不连接数据库、不创建业务实体、不使用日常 cookie 或附件。结束关闭浏览器和临时服务，删除临时目录。脚本为 `.local/tab-text-width-review.mjs`，证据在 `.local/tab-text-width-evidence/`，报告要求 `passed=true`、`cleaned=true`。
- 只读确认 5173 的服务工作目录为当前工作区 `src/client`，且返回最新共享样式。8080 当前未监听，因此未完成该入口的运行验证。没有修改本地运行配置。
- 本次没有逐页业务流程、在线 Web 部署或 EXE／DMG 安装验收；没有发布。
