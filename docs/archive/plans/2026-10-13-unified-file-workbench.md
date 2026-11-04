# 统一文件工作区

右侧是会话的工作区。标签标识正在工作的文件或工具，内容区域直接承载编辑器、媒体阅读器、网页渲染或 Git 差异；文件浏览器负责查找和管理文件，不再在列表里嵌套文件详情页。

## 现有能力与权威来源

| 能力                                 | 现有实现                                                   | 接入原则                                                     |
| ------------------------------------ | ---------------------------------------------------------- | ------------------------------------------------------------ |
| 个人文件目录与操作                   | PersonalFilesBrowser / FileSystemExplorer；`/api/v1/files` | 复用目录、文件操作、授权与服务端实体 ID                      |
| Word / Excel / PowerPoint / PDF 文档 | OfficeDocumentEditor / useOfficeSession；Office 服务       | 复用编辑、保存、版本校验、批注、助手修改建议                 |
| Markdown / 文本 / 代码               | OfficeSourceEditor / OfficeCodeEditor（本地 Monaco）       | 整个标签内容区就是编辑器；保留查找、选择、撤销和保存         |
| 附件、PDF、媒体                      | FileVisualPreview / FileMediaPreview；授权附件接口         | 共享阅读器与 blob 生命周期，不复制上传或存储体系             |
| HTML                                 | HtmlArtifactFrame                                          | 仅网页内容使用隔离渲染；禁止把整个文件应用嵌入 iframe        |
| 历史产物                             | ArtifactPane；Session resource/versionRef                  | 保留不可变版本身份，不能偷偷切换到当前可编辑文档             |
| 项目文件                             | PgProjectFiles；`/projects/:id/files`                      | 路径由项目所有者授权；读取全部分页且固定版本后才允许全文保存 |
| Git                                  | ProjectWorkspaceManager；workspace/status、diff、log       | 展示真实状态、暂存与未暂存差异；未配置服务时说明不可用       |

## 实施边界

- 统一标签外壳和文件打开协议。个人文件、会话附件、项目目录都把打开请求交给宿主；已有页面和会话复用相同内容组件。
- 标签身份包含资源所有者：个人文档/附件 ID、项目 ID + 路径、产物 ID + 固定版本。标签 key 是 UI 标识，不是新增数据实体。
- 标签切换保留已挂载内容；未保存修改、保存中和冲突不能因关闭、路由跳转或外部更新丢失。Office 沿用已有草稿和修改建议协议，不另建保存 API。
- 项目编辑复用 Monaco，写入沿用 expectedVersion；冲突保留本地文本，不能覆盖服务端版本。二进制项目文件接口仅提供元数据，不能伪装已支持二进制编辑。
- 标签栏只处理标签；必要文件操作在内容区浮现。移除重复名称、表单边框和无实际作用的状态占位。
- Git 能力不等于会话产物变更；保留两者区别。此次不新增提交、推送、终端执行等额外授权操作。

## 验证

覆盖资源去重、切换保留、关闭保护、分页一致版本、保存冲突，以及 Office/附件/HTML 路由。浏览器使用独立测试 schema、附件目录、cookie，并清理。验收不写日常库；使用当前工作区源码。

## 本轮落地与证据

- `workspace/WorkspaceTabs` 与 `useWorkspaceTabs` 成为文件应用和会话的共同标签宿主；原会话导出保留兼容入口。文件应用打开文档使用同一编辑标签，浏览目录的窗口工具栏在编辑时退出。
- Markdown 目录摘要不再绕过 OfficeSourceEditor；Office 文档在标签切换时保留各自编辑实例，只有当前文档向会话发布选择和修改建议。路由、关闭标签和关闭应用窗口均保留未保存保护。
- 项目文件树接现有 PgProjectFiles API；全文编辑复用 Monaco，分段读取固定版本，保存使用 expectedVersion。HTML 可在同标签切换源码与隔离渲染。
- Git 标签接真实状态、暂存/未暂存差异和历史 API；不写 Git 提交。项目二进制接口目前只提供元数据，保持真实能力边界。
- 客户端类型检查、相关文件 lint、100 项定向测试通过。隔离浏览器验证代码与 Markdown 保存回读、跨文档切换保留、HTML 渲染、文件应用复用和关闭窗口保护。
- 首轮只验证了 Git 不可用提示；后续已补齐真实 Git 仓库的文件树、Monaco 保存回读、暂存/未暂存差异、受控 API 提交和浏览器历史验收，并修复共享挂载首次读取及保存后 Git 标签更新问题。证据见 Git 工作区真实仓库验收（历史文档已清理：`2026-10-13-git-workbench-acceptance.md`）。
- 验收 schema `projects_browser_8f5edb4b6209a321` 已清理，服务和临时页面已关闭。截图：`.local/session-tabs-review/unified-workbench-code.png`。
- Office/PDF/HTML 已补齐真实接口与浏览器验收，修复 HTML 附件编辑路由、渲染脚本被主应用 CSP 拦截和关闭后缓存草稿未放弃的问题。PDF 按现有只读能力验收。详见 Office、PDF 与网页文件工作区真实验收（历史文档已清理：`2026-10-13-office-workbench-acceptance.md`）。
