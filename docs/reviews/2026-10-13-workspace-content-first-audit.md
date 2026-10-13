# 右侧工作区内容优先复核

2026-10-13，基于当前工作区源码。未增加文件存储、预览应用或独立编辑会话。

## 本轮收敛

- 文件列表：紧凑工作区不再重复显示根目录标题、项目数量及常驻工具行。子目录仍保留路径导航；视图、刷新及现有文件操作按需悬浮。只读目录不再列出不支持的写操作。
- 文本与网页：继续使用现有 Monaco 编辑器及文件所有者；长文件分段导航悬浮，不占正文高度。无法编辑的项目二进制文件不再挂出保存、撤销、重做。HTML 渲染仍只承载文件本身，源码和渲染共用草稿与保存链路。
- Office / PDF：鼠标进入正文、聚焦段落或单元格不再同时展开所有工具。仅靠近对应浮层、键盘聚焦或展开控件时显示；触屏保留可操作入口。Word 段落引用、PPT 导航方式与引用操作也统一悬浮。文档生成完成后移除重复标题和进度卡，大纲编辑保留在浮层；未完成的真实进度仍展示。
- 保存提醒：有未保存修改时仅显示编辑操作，不连带展开刷新、下载等文件工具。
- Git：不显示空的暂存分组；干净仓库与提交历史不预留文件树列。差异、历史、刷新仍走已有项目工作区接口。

## 验证

- 9 个相关测试文件的 114 项回归通过；随后补充完成/生成中文档两种状态并复跑 OfficePreview，43 项通过。去重共 116 项。
- 当前客户端 TypeScript、改动组件 ESLint、Prettier 与差异空白检查通过。
- 隔离入口：`TMPDIR="$PWD/.local/project-runtime" node scripts/acceptance/projects-browser.mjs --git --office`。使用独立 TEST 数据库的 `projects_browser_9a8eea7635137ad6`、专用 cookie、临时附件及真实沙箱 Git 仓库。
- Git 接口验收：真实树、读取、条件保存及冲突、暂存/未暂存差异、显式路径提交与历史回读、保留其他暂存文件通过。验收提交为 `a31012a`。
- Office 接口验收：DOCX/XLSX/PPTX 创建、保存、重开、导出再导入通过；PDF 真实字节、只读修改拒绝、HTML 保存及共享文件目录通过。PDF 未假装具备文件编辑能力。
- 浏览器：Word 正文聚焦、Excel 单元格聚焦、PDF 页面点击时对应工具浮层透明度为 0；操作可经键盘聚焦使用。Word/Excel 修改保存；PPT 备注撤销/重做及未保存关闭取消；PDF 翻到第 2 页、切至 Excel 后切回仍为第 2 页，阅读区无 iframe；HTML 草稿渲染、关闭保护、保存及重载回读；项目源码保存后 Git 差异显示新内容，历史包含真实提交且不保留树列。分栏宽度可调整至 520。
- 完成生成文档的进度卡收敛由组件回归覆盖；本轮浏览器 Office 样本为直接创建/导入文件，不将其算作生成文档实测。
- 首次 Git 启动因系统临时目录不在 Docker 共享范围内退出；改用文档约定的共享临时根目录后通过，未绕过沙箱或改动日常运行配置。
- 验收结束关闭临时浏览器标签和 4321 服务，确认临时 schema、附件/仓库目录均已删除。日常 8080 / 4310 / 5173 服务继续使用当前工作区。

## 页面截图

截图保存在 `.local/session-tabs-review/`：`workspace-audit-files.png`、`workspace-audit-word.png`、`workspace-audit-excel.png`、`workspace-audit-ppt.png`、`workspace-audit-pdf.png`、`workspace-audit-html.png`、`workspace-audit-git-diff.png`、`workspace-audit-git-history.png`。
