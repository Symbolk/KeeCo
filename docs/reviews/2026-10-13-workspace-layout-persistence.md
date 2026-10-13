# 会话工作区布局恢复验收

## 实现

共享 useWorkspaceTabs 增加可选持久化，通过版本化、白名单化的资源描述保存标签顺序、选中项、完整视图和分栏比例。账号、会话隔离；有会话 ID 时，打开文件的查询参数不另建布局。文件应用采用同一机制，账号隔离。分栏宽度仍由共享 useDocumentSplit 根据当前视口限制。

统一布局存在时，禁用 Office 原有单文件自动恢复，按选中 Office 标签调用原有打开接口。选中源码、收起工作区、关闭所有标签时都不被旧 Office 记录覆盖。首次无统一记录时允许沿用旧单文件记忆。

未保存文本没有写入布局存储；不另建编辑/预览或草稿系统。现有保存、导航确认和 beforeunload 保护继续生效；FileEditingProvider 补上聚合的浏览器离开保护，覆盖后台标签及保存中状态。明确放弃后重新打开读取已保存内容。不是跨设备同步或浏览器崩溃草稿恢复。

## 自动化

10 个文件 115 项测试通过，前端 TypeScript 检查通过。包括跨挂载、会话/账号隔离、空/收起布局、混合资源排序、视图和宽度、异常缓存/不可用存储、临时新标签 key 冲突、后台 dirty/busy beforeunload 阻止、现有 Office/源码保存与关闭保护。

日志 `/tmp/tabs-persist-tests-final.log`、`/tmp/tabs-persist-types-final.log`。

## 真实隔离浏览器

运行 `scripts/acceptance/projects-browser.mjs --git --office`，独立 TEST schema `projects_browser_0de80bd909d32d03`、独立附件/仓库目录 `keeco-projects-browser-JcLMZo`、独立 cookie。API 4321，独立 Vite 5179 读取当前工作区代码；未切换日常服务。Git 与 Office/PDF/HTML API 前置验收通过。

1. 打开文件入口、notes.md、Word 和项目 main.ts，排序为“文件、notes.md、main.ts、Word”，选中源码，设置右栏 384px；刷新后顺序、源码选中、正文与 384px 都恢复。
2. 改选 Word 后刷新，Word 正文和选中恢复，顺序不变；完整视图刷新后仍完整，退出完整视图恢复 384px。
3. 编辑 Word 后点击新会话，出现文件名明确的未保存确认；取消后仍在原会话、草稿全文保留。切换到 notes.md 后，再离开同样能保护后台 Word 草稿。
4. 保存后进入新会话入口，独立创建新标签并设置 440px；返回原会话恢复四个原标签、Word 选中和 384px；再次进入新会话入口恢复其新标签和 440px。
5. 原会话关闭全部后刷新，右侧保持关闭，没有复活旧 Office 文件。

浏览器原生刷新确认是否显示受宿主处理；本轮不把自动化 reload 调用视作原生确认弹框验收。刷新保护的取消事件断言由共享状态自动化测试验证；实际导航确认及取消草稿保留由浏览器验证。

截图：`.local/session-tabs-review/persist-restored-layout.png`、`persist-background-guard.png`。

清理已核验：独立 schema、附件与仓库目录已删除，临时 API/Vite 服务已停止，临时缓存和浏览器标签已清理。
