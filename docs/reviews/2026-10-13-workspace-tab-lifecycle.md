# 工作区标签排序、编辑标记与关闭恢复

## 交互与实现

- 沿用共享 WorkspaceTabs / EditorTabStrip，拖动标签标题排序，显示落点线；拖至标签条边缘自动横向滚动。Alt+Shift+左右方向键也可排序。原标签 key、编辑器实例、当前选择保持不变。
- FileEditingProvider 按编辑器实例汇总，FileEditingTab 将现有编辑状态关联到所属标签；没有新增草稿存储或独立编辑器。Markdown、Office、项目文件沿用原有保存与关闭保护。后台标签仍显示未保存圆点，悬停可关闭，竖向列表同时显示“未保存”。
- 关闭成功后才记录资源描述与相邻标签顺序，最多保留当前作用域最近 30 个关闭入口。右键菜单、现有标签菜单、Ctrl/Cmd+Shift+T 可重开；全部关闭后仍可使用会话顶部原有菜单。文件应用也支持快捷键和文件浏览区右键恢复。
- 恢复读取权威文件内容，不保存或复活已放弃的草稿；切换会话清空关闭历史。Office 先走现有打开流程，再恢复位置，处理文档打开 effect 提前插入的情况。
- 横向标签条禁止纵向溢出，取消滚动条占位；溢出时原有菜单按钮变为竖向更多图标，菜单上方按顺序展示所有标签。没有新增常驻按钮或工具栏。

## 自动化验证

2026-10-13 当前工作区：10 个测试文件，109 项通过；前端 TypeScript 检查通过。

覆盖资源去重、排序保持编辑实例、后台编辑状态汇总、菜单未保存标记、关闭保护、批量关闭中断、最近关闭历史上限、作用域清理、关闭全部后连续恢复顺序、Office 打开与恢复位置竞争。

日志：`/tmp/tabs-extend-tests-final.log`、`/tmp/tabs-extend-types-final.log`。

## 真实隔离验收

使用 `scripts/acceptance/projects-browser.mjs --git --office`。独立 TEST schema `projects_browser_f9e28cef7d368dc6`，独立附件、cookie、仓库目录 `keeco-projects-browser-1VUOpM`。临时 Vite 5179 读取当前工作区，API 4321；日常 8080/4310/5173 未切换。

- API 前置验收：真实 Git 文件树、读取、CAS 保存及冲突、暂存/未暂存差异、指定路径提交与历史；DOCX/XLSX/PPTX 保存与导出回读、PDF 真实字节和只读拒绝、HTML 源码保存及共享文件目录。
- 浏览器在 360px 右栏打开 10 个标签（文件入口、两个 Markdown、DOCX、XLSX、PPTX、PDF、HTML、项目源码、Git）。竖向列表可切换遮蔽标签，未新增行。实测标签条 clientHeight=scrollHeight=40，overflow-y=hidden。
- 实际指针拖动 second.md 到 notes.md 前；最终修正版再次拖动 notes.md 到文件入口前，当前选择和编辑器保留。键盘在完整视图移动 PDF，再关闭并重开，恢复原位置。
- Markdown 保存基线后追加未保存文字：切换保留标记；取消关闭保留全文；放弃并关闭后重开仅回读 Saved baseline，不恢复放弃内容。
- DOCX 段落、XLSX A1、PPTX 备注分别编辑，竖向列表同时展示三个后台未保存状态；逐个保存后标记清除。
- PDF 显示真实第 1 页，关闭后快捷键重开；Git 显示真实 unstaged diff，关闭后快捷键重开；HTML 通过共享文档源码编辑器打开。本轮未声称重新执行 HTML 浏览器渲染编辑全流程，其前次验收见 Office/workbench 报告。
- 全部关闭后，右栏消失，顶部原有菜单提供重开；连续恢复文件入口和 Markdown，位置正确。

截图：`.local/session-tabs-review/tabs-extended-overflow.png`。

结束清理已核验：临时 schema 不存在，附件/仓库目录已删除，4321/5179 服务已退出，独立 Vite 缓存与浏览器标签已关闭。
