# 桌面与 Web 页签激活态统一

按 2026-10-21 用户要求，页签及视图切换采用透明背景和下方居中的短直线，禁止圆角包裹底线、选中色块及描边。短线宽度上限 24px、高度 2px，极窄标签内自动收缩。键盘焦点仍有独立提示。

## 修改范围

- 扫描 `src/client` 的原生／共享按钮页签、Ant Tabs、Segmented、选项组、独立页签 CSS 与内联样式，并检查桌面和移动宿主是否另有前端页签实现。桌面与 Web 使用同一客户端源码。
- `components/basic/TabControls.css` 统一原生页签、共享按钮、Ant Tabs（含卡片及纵向布局）、协作视图切换与文档内容页签。移除共享按钮的圆角内阴影底线。
- 文件／会话工作区 `EditorTabStrip` 移除选中及悬停色块，保留关闭、未保存提示和拖放标记。
- `optionControls.css` 统一分段、筛选和按钮式单选组的短线，移至共享入口加载，使管理端同样可用。
- 收藏夹来源、企业资源类型、工作区分区、快照工作表和最近会话筛选接入选项组；移除收藏夹筛选的实心标签包裹。
- 清除登录、权限、办公页签及旧桌面／商店样式的重复底线和色块。动态界面 A2UI 在 Shadow DOM 中单独遵守相同规则，覆盖上游激活底边，避免双线。
- 规则写入根目录 `AGENTS.md`。

## 验证

- 客户端 TypeScript 检查通过。
- 6 个现有测试文件、63 项回归通过：SessionTabs、ProjectViews、OfficeWpsExperience、OfficeSnapshotPreview、CollaborationHomeContinuation、ConnectedEnterpriseCards。
- 隔离 Chromium 组件验收通过：浅／深色 × 1440／390px，每组检查 31 个控件，覆盖项目按钮、文件标签、真实 Ant Tabs／Segmented／Radio、OfficeRibbon、权限、登录和真实 A2UI 渲染器。检查透明底色、零边框／阴影／圆角、短线尺寸与唯一激活态，以及切换、禁用、办公键盘导航和文件关闭。已查看截图。
- 验收使用专用 TEST 数据库临时 schema、独立附件目录与 cookie，业务 API 被阻断；结束后全部清理。报告 `.local/tab-appearance-evidence/report.json` 为 `passed: true, cleaned: true`，截图位于同目录。本地执行入口保存在 `.local/tab-appearance-review.mjs`。
- 只读确认现有 Vite 进程工作目录为当前工作区 `src/client`，8080 返回工作区 Vite 页面与新 `TabControls.css`，均为 HTTP 200。没有更换运行配置或服务检出目录。

## 验收边界

- 全仓组件规范检查仍有 3 项失败：`ant-design-v6-baseline.test.mjs` 的原生 Select 检查，以及 `components-boundaries.test.mjs` 的两项组件边界检查。涉及已有 `SessionDocumentReferences` 原生选择框、其他页面原生控件及样式越界，未借本次页签调整扩展整改范围。
- 浏览器验证是当前工作区共享前端的组件集成验收，不是逐页完整业务验收、在线 Web 部署验收或 EXE／DMG 安装验收。本次未发布安装包或部署在线服务器。
