# 多标签与标准操作验收

2026-10-13，当前工作区；设计见 [统一文件工作区标签操作](../plans/2026-10-13-workspace-tab-operations-design.md)。

## 实现

- 会话右侧与文件系统复用同一标签组件、菜单和批量关闭规则。
- 保持一行标签。标签宽度有下限并受可视范围限制；滚动定位覆盖整个标签及关闭按钮。右侧原有按钮压缩为图标点击区，未增加工具行。
- 当前标签显示关闭入口，其他标签悬停或聚焦时显示。溢出文件列表收进现有菜单；较多标签时菜单自行滚动，长名称保留完整提示。
- 标准菜单提供新建、完整视图新建、打开文件、关闭当前、关闭右侧、关闭其他和关闭所有；右键菜单以被右键的标签为基准，不切换正文。无目标的关闭范围不显示。
- 关闭通过文件原有 guard。批量按顺序检查，遇到取消或保存中立即停止；已批准的标签一次移除，避免选中已删除的标签。重复请求不会堆叠确认框。关闭提示带文件名。
- 关闭非当前标签不切换当前文件；当前文件关闭后选择右邻或左邻，最后一个关闭时收起工作区。键盘方向键、Home/End 切换，Delete 关闭；关闭后焦点回到存活标签。
- 适配共享 EditorTabStrip / EditorActionBar；右侧宿主明确选择悬浮模式，不引入常驻操作行。悬浮操作默认不可见且不接收正文点击，从标签栏停留或键盘焦点进入后按需显示，修复透明命中区误触撤销的问题。

## 真实隔离验收

入口 `projects-browser.mjs --git --office`，独立 TEST schema `projects_browser_217afdf509d44c80`、cookie、附件目录及真实沙箱仓库。临时 Vite 5179 读取当前工作区，关闭自身 HMR 避免其他编辑干扰；日常服务配置不变。

- 打开文件列表、notes.md、second.md、Word、Excel、PPT、PDF、HTML，共八个标签。360 px 窄栏活动标签连同关闭按钮完整可见；菜单可从末尾跳回首个文件，没有新增工具行。
- 用真实右键菜单关闭 Word 右侧的 Excel、PPT、PDF、HTML；保留左侧及目标标签。
- notes.md 写入未保存内容，切到 second.md 后执行「关闭其他」。取消确认后四个标签仍在，切回 notes.md 能读到完整草稿。随后保存成功。
- second.md 再写入未保存内容，切到 Word 执行「关闭所有」。取消时已批准关闭的 notes.md 和文件列表移除，second.md 与 Word 保留；second.md 的草稿完整。
- 用 Delete 关闭 second.md，明确放弃修改后只剩 Word。
- 在完整视图中新建标签，关闭其他后只剩新标签，关闭所有后工作区收起并恢复对话。新建标签没有重复实体 ID。
- Git 真实树、条件保存、差异及历史回读前置验收通过（提交 `cbc0e8a`）；DOCX/XLSX/PPTX 保存导出再导入、PDF 与 HTML 的原有能力验收通过。

## 回归与证据

8 个相关测试文件先通过 100 项；补充后台标签右键目标回归后 SessionTabs 的 9 项通过，去重共 101 项。包含批量范围、取消中止、关闭并发去重、邻接选择、最后标签、草稿保留和现有 Office/项目保存保护。当前客户端 TypeScript、改动文件 ESLint 通过。

浏览器截图位于 `.local/session-tabs-review/`：`multitabs-menu.png`、`multitabs-context.png`、`multitabs-guard.png`；最终版为 `multitabs-operations-final.png`（360 px 下标准菜单）和 `multitabs-guard-final.png`（明确显示 notes.md 的关闭确认）。重开 notes.md 读到已保存的正文，放弃后的临时追加内容没有保留。

共享控件迁移后再次运行上述 8 个文件，101 项及 TypeScript 全部通过。最终浏览器确认操作浮层 `visibility: hidden`，第一行命中的是 `view-line`；写入 `Final tab baseline` 并保存，再追加 `discard-me`、放弃关闭、重新打开，只恢复保存基线。

结束时关闭临时浏览器、4321 API 和 5179 Vite；数据库确认临时 schema 已删除，附件/仓库目录及专用 Vite 缓存均清理。共享控件改动 ESLint、Prettier 与差异空白检查通过。
