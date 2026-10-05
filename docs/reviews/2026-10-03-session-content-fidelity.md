# Session 内容真实性修复与联调

## 约束与源码依据

完整目标仍包括 Session 生命周期、技能/工具/插件、Office 文件、Markdown、增量显示、GenUI 图表/网页和 Canvas 产物，以及稳定流程。本记录只证明下面实际完成的内容，不代表完整目标验收完成。

用户指定参考顺序：Codex → DeepSeek Harness → ZCode → OpenClaw。展示内容必须来自真实模型返回、调用、加载记录或保存的产物；不得根据正文中的“准备执行”生成活动，也不得补写思考内容。

本轮先核对 Codex 固定版本 `c248f6d48b97eb4a2aa56147a0b11b7d763278b9` 的 `codex-rs/app-server-protocol/src/protocol/v2/item.rs`：`AgentMessage`、`Reasoning`、`FunctionCallOutput` 是不同内容类型，并有对应的文本增量通知。参考来源：<https://github.com/openai/codex/blob/c248f6d48b97eb4a2aa56147a0b11b7d763278b9/codex-rs/app-server-protocol/src/protocol/v2/item.rs>。下载副本保存在 `.local/session-fidelity-20261003/codex-item.rs`。

KeeCo 的 Harness 台账已有 `reasoning` / `text` 内容块，本次使用这些实际字段；没有声称 KeeCo 的 Session API 就是 Codex RPC。此前的通用结果组件来自 ZCode MCP renderer，将其套在模型正文上产生重复展示，本次按调用身份去重。

## 已修复

- API 从既有模型回执读取 reasoning，与 text 分开返回；只保存思考的完成回执也可投影。模型正文仍是后续上下文的文本来源，思考字段没有混入回答上下文。
- Legacy 与 Harness 两条实时执行路径均传递内容种类，思考与正文共用递增分片序号。大于 8192 字符的增量分片，客户端保持乱序缺口检测、去重和旧 attempt 隔离。
- 历史恢复同时覆盖 `agent_calls` 和 Harness correlations；恢复可重复执行，按原始调用时间排序，不复制正文到 Session 事件。
- 页面展示模型实际返回的思考，保留中间正文的 Markdown。只有存在相同 run/call 身份的消息时，才去除对应模型调用的重复结果卡片。无消息的失败调用仍保留。
- 被去重的模型调用仍贡献真实开始时间，耗时没有因隐藏一行而缩短。模型说“将搜索/创建报告”不会派生工具活动或产物。

## 真实运行证据

用户反馈会话 `01a0fd13-9898-7514-aa70-95e357935a93` 的数据库读取确认：两次模型调用分别保存 230、768 字符 reasoning；旅游请求对应调用返回 75 字符正文、0 个 toolCalls。模型调用输入实际包含 30 个工具定义，但模型没有发出工具调用。因此不能把“先搜集信息”当作已经执行搜索或已生成长图。

Chrome 联调账号没有该会话的访问权限，页面诚实拒绝访问。没有修改成员权限。页面验收使用其既有联调会话 `01a0fc7f-3acd-73e8-8405-11d3c9479c32`。

本轮新增真实模型运行：

- `01a0fd78-6f00-70f9-ad63-537d5934cbdc`：模型先产生 40 字符准备正文和 167 字符 reasoning，随后实际调用 text.normalize；批准后工具成功，再产生 452 字符正文和 1433 字符 reasoning。浏览器展开过程可见准备正文、实际加载记录和实际工具调用，最终表格显示 `faithful session`。没有重复的 model.generate 结果卡片。
- `01a0fd7d-b11f-77cf-989c-31c19db2d314`：纯文本请求。浏览器在运行中看到了可展开、持续增长的思考内容；结束后四段正文及 Markdown 表格保留。台账记录 2473 字符 reasoning、760 字符正文，没有工具调用。

API 在确认无进行中任务后加载修复。前端由当前工作目录的 Vite 提供。浏览器工具中已记录实际页面截图。

## 验证与剩余工作

定向回归覆盖：真实内容投影、reasoning-only 回执、旧历史恢复、PG 租户/会话/子任务边界、分片上限、乱序与 attempt 切换、去重、耗时、Markdown 正文及不从正文制造活动。日志位于 `.local/session-fidelity-20261003/`。

最终结果：后端 4 文件 23 项通过（包含 PostgreSQL），前端 5 文件 50 项通过。服务端构建、客户端类型检查、工具/测试类型检查及本次修改文件的 ESLint 通过。

整个客户端 lint 存在本轮之外的 5 个未使用导入错误及 4 个既有警告；本次变更文件的定向 lint 单独检查。不用局部检查结果代替整个应用完成。

尚需继续完成并用真实浏览器流程验证：默认模型遇到工具需求却只返回准备正文的原因、技能实际读取链、Office 创建/修改/打开/下载、产物元数据及预览、GenUI 标准协议和图表/网页组件、Canvas 产物、失败/取消/刷新恢复，以及各入口的一致体验。现有产物时间线只显示版本标识的实现不能视为完整交付。

## 产物链路续查

本轮复用已有 Document/Office 所有者和编辑器，没有引入新产物协议。发现统一 Session 的成功 Office 回执没有进入旧 collaboration 资源镜像，因此文件确实保存后仍不出现在产物列表。

- 新增 `PgSessionArtifacts`：从当前 Session 主线实际成功的原生 Office 写入/导出回执恢复产物关联。核对已封存执行绑定、能力版本、用户归属、文档版本和内容摘要；跳过失败调用、只读检查、子任务、错误摘要及已关联回执。关联仍走既有 Session 资源权限和可见性规则。当前覆盖 agent_calls 中的原生 session.office 回执，未声称其他插件或仅 Harness correlation 的所有格式都已覆盖。
- 资源元数据来自 document_revisions 的 source_name/format 或 artifacts 记录。下载继续校验固定版本摘要，现在保留实际文件名和媒体类型。新增元数据读接口沿用相同会话/资源权限。
- 产物面板显示真实名称、大小和格式；打开已有 Office 编辑器查看当前文档。固定版本下载与当前文档打开分开标识，打开期间新版本不会替换所选文档。
- 浏览器取消测试发现已取消调用仍显示旧 pending 审批按钮；改为终态优先，并补回归测试。实际页面已显示“已停止”。

浏览器真实新建会话：`01a0fd89-9be1-750f-9e0e-848f721c3a79`。自动模型选择返回 HTTP 400；切换到 qwen3.7-plus 后，成功创建 `office-13277a59d7b0e9ffe90c92432f862833f03710ea@v1`，文件名 `Session产物联调.docx`，4263 字节，摘要 `aaae71b8048630ac8cde4ce724560bc95ac072888323f9597f8955950faee627`。已从产物面板打开并看到 Office 编辑器的 DOCX v1 和实际初始标题。

后续 transact 带重复的 arguments.operation，真实返回 invalid_request；模型继续重复同一参数，已从浏览器中断此联调任务。未声称指定标题和正文写入完成，也未改写失败历史。该参数反馈及重试问题仍需修复。

下载接口的 PG 集成测试已验证固定字节、文件名、摘要和权限；真实浏览器触发了 macOS 保存窗口，但保存按钮不可用，下载完成事件超时，未取得落盘文件。已取消两次测试产生的保存窗口，故浏览器下载完成尚未验收。

本轮验证：后端资源/交付 2 文件 8 项通过，其中资源套件增加真实 PG + HTTP + 回执恢复测试后再次 4 项通过；前端产物、工具树、过程分组 3 文件 25 项通过。服务端构建、前端类型检查、工具/测试类型检查和修改文件定向 lint 通过。日志仍位于 `.local/session-fidelity-20261003/artifact-*`。API 在确认无活动运行后加载修复，PID 40264。GenUI、Canvas、更多文件格式、完整工具执行与失败恢复仍未完成验收，整体目标保持进行中。

## Office 写入和下载复验

定位到两层错误说明丢失：Office 参数校验只返回 `invalid_request`，执行循环又只把错误代码交给模型。新增限定于本地参数校验的 `OfficeArgumentError`，返回允许字段和 `operation` 应放在工具顶层的具体说明；未知字段名、字段值和基础设施异常信息不进入这条提示。工具定义也明确了现有 envelope 结构，没有自动删除或改写模型传入的错误字段。执行循环保留工具回执已有的错误说明，外部副作用不确定时仍终止执行。

源码依据为 Codex 固定版本 `c248f6d48b97eb4a2aa56147a0b11b7d763278b9` 的 `codex-rs/core/src/tools/router.rs`：参数解析错误通过 `FunctionCallError::RespondToModel` 返回模型。链接：<https://github.com/openai/codex/blob/c248f6d48b97eb4a2aa56147a0b11b7d763278b9/codex-rs/core/src/tools/router.rs>。

API 确认无活动运行后重载到 PID 48087。Chrome 从暂停状态继续同一测试会话，新运行 `01a0fda7-5a7c-72ea-bcc0-dd4782b7b87a` 实际完成 inspect → transact → inspect。transact 调用 `01a0fda7-a1af-744f-bff7-dbe4a09f6f21` 的参数不再包含重复的 operation，批准后保存 v2。随后从产物面板打开编辑器，实际显示标题“真实产物验证”和正文“这份文件用于验证会话产物的保存、预览和下载。”。

v2 实际大小 4399 字节，摘要 `d898100ac339d05d1371a6ae762d9acf442fd2fe92e5cc2811845f1444bb6bfd`。浏览器下载窗口在实际键入新文件名并离开输入框后启用保存按钮，成功保存为 `/Users/zhpeng/Downloads/Session-v2.docx`；Chrome 显示下载完成。独立读取落盘文件的 SHA-256 与回执一致，解包 `word/document.xml` 确认两段实际文字。因此本次 Word 的创建、修改、读取、预览和固定版本下载已获得真实流程证据。

界面同时修正了两个事实展示问题：未知工具直接显示真实工具及操作标识，避免全部折叠成“使用工具”；会话头部产物数量按 resourceId 去重，版本列表仍保留 v1/v2，浏览器已验证“产物 1”和 `session.office · inspect/transact`。

本轮验证：后端 2 文件 63 项通过，前端 3 文件 19 项通过；服务端构建、前端类型检查、工具/测试类型检查、修改文件 ESLint 和 diff 空白检查通过。日志为 `.local/session-fidelity-20261003/office-*`。自动模型 HTTP 400、其他格式及 GenUI/Canvas 全流程仍待验证，未将本次 Word 流程成功等同于整体目标完成。

## A2UI 标准消息与图表联调

发现现有 `surfaceComponentSchema` 是项目自定义格式，不能将其称为 A2UI 标准。旧 ChartComponent 的 bar/pie 仅有数据表，未真正绘图。保留历史消息兼容性，同时新增原始 A2UI v0.9 JSONL 的存储和渲染路径。

参考顺序核对：已读取的 Codex item 协议区分消息/调用/推理；DeepSeek Harness 仓库的 session surface 是执行记录。ZCode 树中有工作流产物与 chart preset。标准消息的具体接入依据选用 OpenClaw 固定版本 `f2715ed30db3396b5f3814c1d325467ad5e72664` 的 [a2ui-jsonl.ts](https://github.com/openclaw/openclaw/blob/f2715ed30db3396b5f3814c1d325467ad5e72664/extensions/canvas/src/a2ui-jsonl.ts) 和 [bootstrap-v0.9.js](https://github.com/openclaw/openclaw/blob/f2715ed30db3396b5f3814c1d325467ad5e72664/extensions/canvas/src/host/a2ui-app/bootstrap-v0.9.js)，并核对 [A2UI 官方 v0.9 规范](https://a2ui.org/specification/v0.9-a2ui/)。没有宣称四个项目都提供同一种 GenUI 实现。

- 使用官方 `@a2ui/web_core@0.12.0` 和 `@a2ui/lit@0.12.0` 的 v0.9 入口。服务端验证消息、catalog、组件属性及最终引用图；客户端使用官方 MessageProcessor 和 A2uiSurface，不自行重写协议渲染器。保留原始 JSONL 及顺序，拒绝不合法消息而非静默修正。当前标准路径是 A2UI v0.9 basic catalog，未宣称涵盖所有版本或任意自定义 catalog。
- 模型通过已有 `session.surface.publish` 发布，持久化沿用现有调用来源、会话可见性和动作令牌。A2UI 的事件名称仅映射已准入的 actionKey，真实 context 交给现有 owner。取消重复的外层动作按钮，防止空参数按钮与协议内按钮并列。
- 绑定数据草稿按用户、界面和协议原文隔离保存在 sessionStorage；刷新不重放动作。协议变化或换用户不会误用旧草稿。
- 旧 chart 格式改用已有 ECharts 绘制 line/bar/pie，并保留原始数值表；负值饼图明确不绘制。这里的 chart 仍是项目组件，不冒充 A2UI basic catalog 的标准 Chart。

真实浏览器继续使用会话 `01a0fd89-9be1-750f-9e0e-848f721c3a79`：

1. 首轮 `01a0fdb5-4a54-74ad-9d47-b83c9d43a311` 的模型产生不合法 JSONL，实际发布被拒绝，历史未改写。工具说明随后补充官方扁平组件列表、TextField 绑定、Button.child 及 updateDataModel 示例。
2. 新运行 `01a0fdbb-1435-77ec-baf5-f97781610193` 的调用 `01a0fdbb-6c9b-7318-a600-fa2c88cd6bba` 成功发布 `surface:01a0fdbb-1435-77ec-baf5-f97781610193:01a0fdbb-6c9b-7318-a600-fa2c88cd6bba`。浏览器实际看到“标准协议联调”、可编辑输入框、提交按钮，以及 x=1/2/3、y=2/5/3 的柱状图和饼图。
3. 输入草稿“A2UI按钮真实提交：请只回复‘收到’，不要调用工具。”（实际为中文双引号），刷新后仍保留。点击协议内按钮生成真实输入 `01a0fdbd-e8ce-7166-936f-e6efed73f210`，对应运行 `01a0fdbd-f25f-74ff-9579-23981025839a` 成功，模型回复“收到”。再次点击后数据库确认该内容仅一条输入，action 回执 accepted 指向同一输入。

前端 3 文件 16 项、后端 2 文件 15 项通过，服务端构建、前端/工具类型检查及定向 ESLint 通过。日志位于 `.local/session-fidelity-20261003/a2ui-*`。图表单测环境缺少 Canvas 文本度量，会输出 jsdom 提示；真实 Chrome 已显示 SVG 图形。API 当前 PID 54552。

未完成项明确保留：标准协议内的图表 catalog 扩展、网页/Canvas 产物、更多 Office 格式、技能实际读取链和整体生命周期。首轮在 API 重启及前端热更新期间出现审批显示延迟，刷新可恢复；后续同类调用实时更新正常，但根因尚未确证，不能据此声称同步全场景稳定。

## 已保存 HTML / Canvas 文件的真实预览

继续沿用 Document/Office 文件所有者、版本和下载权限。核对 ZCode 固定版本 `29628c9acdb81b703bbd4080c207a0e7ce5e276e` 的 [conversation-preview-artifacts.ts](https://github.com/zai-org/ZCode/blob/29628c9acdb81b703bbd4080c207a0e7ce5e276e/packages/shared/src/conversation-preview-artifacts.ts)：HTML 是由文件路径/类型识别的预览类别。未照搬其正文文件引用提取；本实现必须先有已授权文件版本事实。OpenClaw 的 canvas widget presenter 使用 hostedUrl 和节点呈现调用，与这里的浏览器文件预览不是同一运行环境，不声称实现了它的节点 RPC。

- Office 的既有 code 格式接受 `.html` / `.htm` / `.css`，仍由原文引擎保存和修改字节。工具定义说明创建后的文件为空，必须实际写入页面。没有新造网页发布工具。
- 产物面板新增“预览此版本”，从原有鉴权且校验摘要的 resource-content 读取固定版本。限制 2 MB，拒绝超量和无效编码，不截断网页继续执行；支持现有 UTF-8 / UTF-16 源文件。下载原始字节，源码编辑继续使用当前文档。
- HTML 在 `sandbox="allow-scripts"` 的无同源权限 iframe 内运行，前置 CSP 禁止外部资源、网络连接、子 frame、worker 和表单提交。源文件中的脚本与样式可运行，真实 JS 错误可显示。此处的 Canvas 是文件内的 HTML Canvas API，未冒充 A2UI 的标准 Chart 组件，也未添加跨域权限。
- 浏览器联调发现源码编辑器依赖默认 CDN 初始化失败；按已安装 `@monaco-editor/react` README 的 `loader.config({ monaco })` 使用本地包及已有 workers。同时修正百分比高度塌缩为 5px、文档弹窗未撑满的问题。源码视图现在可实际显示 HTML 高亮内容。

实际运行 `01a0fdcd-7dfd-7400-8bf8-cc19a7792769` 在既有联调会话内成功完成 create → inspect → transact → inspect。文件 `office-1090be0387b06e735ecd260c37dfd3b47d543c3e` / `Session-canvas.html`：v1 为 1 字节初始换行；v2 为 1875 字节，摘要 `f3b304578f20944919b73bd039b1870f7c2cca262e29c65042c9fd68fd18c3f4`。模型回执、数据库版本和预览文件一致。

浏览器从真实产物面板打开 v2，看到标题“Canvas 实际运行验证”和数据 2、5、3 的三根 Canvas 柱子；实际点击两次“加一”，计数从 0 变为 2。刷新后文件及版本保留，源码编辑器读取 1841 字符、56 行。截图 `.local/session-fidelity-20261003/html-canvas-browser.jpg`。没有将网页内部计数状态误称为已保存的文档修改；本次没有验收人工编辑后的新版本自动回流到 Session。

验证：后端 Office 10 项、前端产物/读取/原文/worker 17 项通过；服务端与前端构建、类型检查及修改文件 lint 通过。前端构建仍有大 chunk 提示，日志位于 `.local/session-fidelity-20261003/html-*`。整个目标继续进行：默认模型工具请求 HTTP 400、技能实际读取链、其他 Office 格式、标准图表 catalog、生命周期和刷新同步边界仍需逐项联调。

## 供应商真实错误与技能创建、读取联调

默认模型 HTTP 400 已通过一次受控真实请求定位：供应商返回结构化 `InvalidSubscription`，表示 Coding Plan 订阅无效或过期。适配器过去丢弃所有非 2xx 响应体，导致界面只有笼统 HTTP 400。现在仅在 400/403 且受限 JSON 错误代码精确匹配时返回固定说明；不转发供应商原文、账户标识或请求信息。未知、畸形、超量响应仍走原来的通用错误。未修改全局默认模型或订阅。新会话 `01a0fdde-226e-735e-94b7-3e835dd7ed05` 真实运行 `01a0fdde-280f-75a8-a67d-a56229f94bc6` 在浏览器显示了正确原因，截图 `provider-subscription-browser.jpg`。此供应商仍不可用；后续联调在该测试会话显式选择已有可用的 qwen3.7-plus。

Session 扩展菜单同时出现真实技能选择和硬编码提示词快捷项，后者容易被当作已安装技能。本轮在 Session 关闭共享 composer 的 quickCommands，保留真实技能目录入口。没有新增虚构的技能调用记录。

实际浏览器发现“新建技能”提交名称、描述和正文，但后端只处理旧的 key/name 字段。修复为使用现有 instruction-only import 相同的 v1 manifest 发布正文版本；自动 key 由作者、名称、描述和内容摘要确定，重复请求恢复同一技能。发布初始版本使用显式 null 前置条件，避免并发提交重复发布或覆盖后续版本。未知冲突仍拒绝。错误在创建表单中持续显示，成功后同时刷新技能管理与会话技能目录。

浏览器创建了专用测试技能 `Session 摘要真实性联调`，技能 ID `01a0fdec-72ac-73a9-8333-69c16351161f`，版本 `01a0fdec-730e-7058-ae45-b3571a0a8ee9`，内容摘要 `sha256:b32364db6a7d541330e9098380c9987ccc6dba683143f2f24651773edb87e54f`。详情显示保存正文和“可执行”，截图 `skill-created-browser.jpg`。

同一会话选择该技能后，运行 `01a0fdef-51ef-700b-94cc-bdf5fb1cad3a` 实际先调用 `skill.read` 列出本轮固定技能，再调用 `skills-admin.get_skill_revision` 读取正文，最终生成基于三条测试材料的 Markdown 表格。两次调用分别为 `01a0fdef-69bb-761d-82a8-83058efd1e0b` 和 `01a0fdef-7d1b-776b-9762-5d1170f501c6`。不是两次 skill.read；模型自主选择的实际路径原样保留。

追加定向验证运行 `01a0fdf0-cf11-770a-842b-27bc8b9c39c7`，调用 `01a0fdf0-e6db-7294-a02e-2855ce5f9f8b` 成功通过 `skill.read({revisionId})` 读取固定版本，工具回执包含相同 revisionId 和完整正文。浏览器展开后显示真实回执，末尾只显示模型返回的技能首行。截图 `skill-read-browser.jpg`。运行 binding 保存实际技能版本、manifest 与正文摘要；没有把模型声称读取当作调用成功的证据。

验证：供应商适配器及本地 HTTP 套件 50 项通过；技能创建/领域套件 16 项、API/优化回归 3 项通过；前端 composer/技能管理 18 项通过。服务端构建、前端与工具类型检查、修改文件定向 lint、diff 空白检查通过。日志在 `.local/session-fidelity-20261003/provider-*` 和 `skill-*`。确认没有活动运行后 API 重载到 PID 62901。

整体目标仍在进行。默认供应商订阅需要外部恢复；更多 Office 格式、标准图表 catalog、人工编辑版本回流和生命周期边界尚未完成真实浏览器验收。本轮技能联调通过不代表全部 Session 能力完成。

## Excel 真实创建、计算、人工修改和下载

本轮继续真实浏览器联调，取消上一轮摘要技能选择后，由模型在同一会话调用 `session.office`。

首轮运行 `01a0fdf3-ae10-7434-864f-8b94028552a2` 创建 `Session数据联调.xlsx`（documentId `office-b2a8964cf0509a65bbc8769525f04d74224f51d6`），写入 v2 后暴露两处问题：inspect 对所有工作簿硬编码 `sheetStructureEditable=false` / `engine_pending`，虽然引擎已有 renameSheet；公式解释器仅支持四则运算，SUM 被 deferred。模型如实报告未完成项，失败历史未修改。

修复内容：

- inspect 的结构能力改用写入路径已有的 workbookStructureSafety；支持的新建工作簿可重命名，含公式、保护、外部/命名引用等受限文件继续给出真实约束，没有放宽写入保护。
- 在现有确定性表达式解释器中支持 SUM 的同表有界范围、直接引用、数值表达式和嵌套 SUM。范围最多 5000 格，计算总引用次数及递归深度有界；文本和布尔引用不参与求和，循环、错误值、跨表或未知函数继续 deferred，不信任旧缓存。读取计算和写入缓存使用同一计算实现。语义核对 [Microsoft SUM 文档](https://support.microsoft.com/en-us/excel/functions/sum-function?nochrome=true)。没有宣称兼容任意 Excel 函数。
- Office 工具说明补充真实 renameSheet 参数和公式约束，提示在新表加入公式前重命名。
- 浏览器预览又发现 inlineStr 单元格 rawValue 为空时，编辑状态误把它当作文字，导致选中 A1 后“项目”看似消失。修正文字回退，同时保留数值原文及公式编辑逻辑。

复验运行 `01a0fdf9-5f89-72fa-a57c-c296db42c538` 创建 `Session数据复验.xlsx`，documentId `office-e13fc67ad28806a7c2af945f64b23063d67c986c`。模型实际 create → inspect → renameSheet transact → data/formula transact → inspect。v3 为 4155 字节，摘要 `910e88ff0e2417ccce601e25936606f6c6765ed3f79705f24c0fbc05de33c463`；工作表“验证数据”，A1:B4 为标题及甲/乙/丙对应 2/5/3，B5 保存 SUM(B2:B4)，值 10、calculation=calculated。浏览器从 Session 产物面板打开真实编辑器确认文字、工作表名和结果，截图 `xlsx-v3-browser.jpg`。

随后在编辑器实际将 B3 从 5 改为 7，自动保存生成 v4，公式结果变为 12，截图 `xlsx-v4-browser.jpg`。从编辑器下载当前版本，保存为 `/Users/zhpeng/Downloads/Session-xlsx-v4.xlsx`，4155 字节，SHA-256 `f23db91b4d61af0412b9c3051a8a2abe3fcb0898a45aff90f6fb17c38bc43b8e`，与 document_revisions v4 一致。解包实际下载字节确认 A1 文字、B3=7，以及 `<f>SUM(B2:B4)</f><v>12</v>`。

新发现的未完成项：人工编辑生成 v4 后，Session 产物列表仍只有 v1/v2/v3。`projectCommittedVersion` 只记录 supersedes 和失效提示，未建立新版本产物；`reconcileSessionDocumentVersions` 有真实版本来源，但目前同样只产生关系通知。需要补齐可靠、幂等且保留原受众/输入来源的版本传播，不能把人工编辑冒充模型调用。PPTX、PDF及整体生命周期验收也仍待继续。

验证：Excel 引擎/服务 28 项、前端结构化编辑器 27 项通过；服务端构建、前端/工具类型检查及定向 lint、diff 检查通过。日志 `.local/session-fidelity-20261003/xlsx-*`。API 确认无活动执行后重载到 PID 64659。整体目标保持进行中。

## 人工保存版本回流与插件回调接线

修复 SessionResources 的真实文档版本传播：校验作者权限与文档摘要后，沿用原产物受众及 sourceInputSeq 建立 successor artifact_delivery，并发布已有 resource.linked / artifact.available 事件。事件来源为 document、服务主体 document，未创建模型调用。按资源、受众及输入来源稳定去重；显式移除的 successor 不复活。投影 itemId 包含可见范围，防止不同受众相互覆盖。

后台修复现在同时检查 supersedes 与产物实际交付，能补齐已存在关系通知但缺产物的历史记录，也能恢复“successor link 已保存、artifact.available 尚未记录”的中断。前端对相同资源、版本和摘要的多份回执去重，历史版本顺序不被回填改变，摘要冲突不合并。

首次真实浏览器复验恢复了既有 v4，并人工把 B3=7 改成 8，生成 v5（合计 13）。发现仍等待约 54 秒的后台轮询。补齐 Office 普通人工 transact / undo / compose 的保存回调后再验，发现 Cordis OfficeHost 构造服务时漏传 onHumanVersionCommitted：这也是原确认回调在实际插件路径未接通的原因。现已传递该回调并用挂载插件的集成测试覆盖，回调失败不回滚已提交文档，持久化修复仍兜底。模型写入不会调用 human callback。没有验证失效事实时，新提示不再声称需要复核。

完整接线后再次人工把 B3 改为 10，保存 v7，B5=15；created_at 为 2026-10-02T19:27:19.322Z，artifact.available occurred_at 为 19:27:19.402Z，相差 80ms。浏览器不刷新即显示 v7，当前选择仍为之前打开的 v6。v7 摘要 dfc7489a2255892fb795b8ec620be92a8c517128b7b086b438a774a9a5a4765b。中间 v6 同样是真实保存，未改写或删除测试历史。

另从 Session 面板下载固定 v4，保存 /Users/zhpeng/Downloads/Session-pinned-v4.xlsx；SHA-256 为 f23db91b4d61af0412b9c3051a8a2abe3fcb0898a45aff90f6fb17c38bc43b8e，与原 v4 一致，不是当时最新 v5。

验证：Office 服务/XLSX/Session PG 共45项通过，Cordis 插件5项通过，前端 selector17项通过；构建、类型、定向 lint / format 通过。数据库事实见 version-propagation-facts.json，测试日志 version-propagation-tests.log。API 无活动运行时重载至 PID69050。整体目标仍进行中，PPTX/PDF、标准图表 catalog 及其他生命周期边界尚未全部完成真实验收。

刷新会话后 v1–v7 仍在，重新打开文档显示 XLSX v7、B3=10、B5=15。截图 version-v7-panel-browser.jpg 和 version-v7-workbook-browser.jpg 已保存并目视检查；v7 为 4156 字节。

## PPTX 真实联调、文件分组与读取恢复

真实模型运行 01a0fe19-2d07-7060-9b96-0c40a057e5da 使用 create → transact → inspect 三个成功工具调用，生成 Session演示复验.pptx，文档 office-f2c6f798bf2002184eca7a04e19f949e030ee9fe。没有声称模型调用过 capabilities；create 回执已提供页面和元素信息，模型据此写入。v2 为13527字节，摘要736a6c04195f1a67b6389e93cc79135dc5edbd7ea898f4c1d7988bf4bec54ce1。

浏览器实际打开两页：第一页“会话真实产物”及“内容来自实际保存的文件”；第二页“验证范围”和创建与保存/页面预览/固定版本下载三条要点。截图 pptx-slide1-browser.jpg / pptx-slide2-browser.jpg 已目视核对。双击第二页标题，人工改为“验证范围（人工复核）”，自动保存v3并回流会话。下载 /Users/zhpeng/Downloads/Session-pptx-v3.pptx 为13545字节，摘要01fe763ee63833f0ddd558eb6ea33d403025181e04e1e9a0f26e8e2d9bb23dcb，与保存版本一致；解包确认真实修改文字。随后通过产物面板选择v2下载 /Users/zhpeng/Downloads/Session-pptx-pinned-v2.pptx，摘要仍等于原v2，未被当前v3替代。事实文件 pptx-revisions.json。

产物面板之前平铺所有文件的v1/v2，无法分辨所属文件。现按resourceId分组，标题通过已有授权metadata读取真实文件名，失败保留真实资源标识。每组独立显示版本，只有选中版本展示操作，不自动切换正在打开的文档。浏览器核对三个真实文件分组，在Excel和PPTX的同名v2按钮之间切换，分别显示正确大小、类型和摘要。截图 artifact-groups-browser.jpg。

本轮出现外部数据库短暂连接失败，API记录 Runtime admission connection lost 并按已有保护逻辑退出，由launchd重启。没有绕过该保护。数据库恢复后，旧页面首次读取失败会停留错误页，需要手动重载。useSessionView现对读取的网络错误及408/429/5xx进行有上限的退避重试；权限/不存在不自动重试，切换会话及卸载取消重试，不重放提交。

实际在无活动agent_run时对API做一次正常重启，再刷新浏览器；没有点击重载或再次提交。访问日志显示该会话items读取于03:42:23和03:42:34返回500，03:42:47自动读取成功200；随后浏览器显示完整PPTX对话及v3产物，错误/加载提示消失。日志摘要 read-recovery-browser.json。此证据证明该次读取恢复，不代表所有生命周期边界完成。当前API PID71435。

验证：ArtifactPane与useSessionView共11项测试通过，前端类型检查和定向lint通过。完整目标保持进行中；PDF路径、标准协议内图表catalog和更多生命周期边界仍待验收。PDF代码已有只读引擎，但当前能力描述仍标记available=false，尚未宣称PDF编辑或创建完成。

## A2UI 图表目录扩展（代码验证完成，真实浏览器验收待登录）

按官方 [Authoring Custom Components](https://a2ui.org/guides/authoring-components/) 的 Chart API / 自定义目录机制接入。目录 ID 为 urn:keeco:a2ui:catalog:session:v1，保留 basic 组件并新增 Chart。它是 KeeCo 应用扩展，不是 A2UI basic catalog 自带组件；沿用官方示例的 type/title/chartData、label/value 字段，增加 bar/line，未实现 drillDown。模型工具说明明确说明来源与限制。

服务端与客户端共用 schema；通过官方 MessageProcessor 和 Lit controller 处理 v0.9 JSONL、组件拓扑及数据绑定，保存原始 JSONL。Chart 只接收最多1000条有限数值，支持实际数组或绝对路径绑定。服务端提交前同时验证最终绑定内容，客户端继续校验互动后的数据；错误数据不会转为0。负值饼图保留原始数值表并明确提示无法绘制。ECharts SVG只使用程序生成的配置，没有模型提供的HTML/JS/任意图表选项；卸载销毁图表与尺寸监听。依赖 zod-a2ui 为 npm:zod@3.25.76，与 @a2ui/web_core@0.12.0 的 Zod3 边界兼容，不降级项目其余Zod4契约。

验证：服务端协议/数据库共12项通过，前端A2UI共6项通过，含通过Slider修改绑定数据后原Chart实例更新、无动作重放、错误类型及负值、卸载清理、数据库重新实例化回读原JSONL。服务端构建、前端完整构建、类型与定向lint通过。jsdom ECharts字宽测量仍输出缺少Canvas getContext提示，SVG断言通过；前端构建仍有chunk体积提示。构建日志 a2ui-chart-client-build.log。

没有伪造真实模型调用：本轮浏览器刷新后发现原登录已经失效，停在KeeCo登录框。已请求用户在现有Chrome页面登录原联调账号，尚未发起本轮真实模型图表请求。不能将上述自动化测试称为浏览器验收成功。API无活动run时正常重启至PID74733；Vite新增包导出缓存通过正常配置重载恢复。联调页面已保留，登录恢复后继续实际模型publish、图形核对、刷新恢复。

PDF只检查了既有只读引擎和能力约束，未改代码、未宣称编辑/创建/完整预览可用。总目标仍未完成。

## 登录失效时的真实页面状态

浏览器仍停在未登录状态。发现Session没有发起读取时却显示“正在读取会话记录…”。SessionPage现根据既有Auth状态分别显示验证登录或登录入口；既有会话地址未加载前标题为“会话”，不再误标“新会话”。沿用AuthChallenge登录入口，不新增认证方式或自动重放提交。

新增身份切换验证：登出清空旧身份内容并中止事件流，未登录refresh不发起读取，重新登录后读取原会话，sendSessionInput不调用。useSessionView共7项测试通过，前端类型与定向lint通过。浏览器已确认未登录文案和登录按钮打开现有对话框，截图session-auth-state.jpg已目视检查。

重新打开登录框时页面已有填入凭据，提交一次收到密码错误；未读取或输出凭据，未再次尝试。原联调账号登录仍是实际模型图表、PDF与后续生命周期浏览器验证的阻塞点。目标未完成，保持进行中。

## 已登录后的实际图表联调与历史读取修复

用户提供登录授权后已成功登录，原登录阻塞解除。真实模型运行 `01a0ff6c-910e-7269-9582-31ca31713440` 调用 `session.surface.publish`，调用ID `01a0ff6d-1892-71d9-b346-5c704bb7a9aa`，实际批准后成功。保存原始 A2UI v0.9 JSONL，使用 KeeCo 自定义 Chart catalog，初始甲/乙/丙=2/5/3。浏览器操作 Slider 后甲=8，图形和表格同步。刷新后仍显示8/5/3，证据 `a2ui-chart-real-facts.json`、`a2ui-chart-restored-browser.jpg`。交互草稿是客户端状态，不冒充模型改写的初始数据。

刷新期间发现 items 持续500，安全分类日志确认 DATABASE_POOL_WAIT_TIMEOUT，池 max=5、idle=0，等待9–15。独立连接同时偶有TCP连接失败；没有用连接池问题否认真实网络故障。历史 hydration 对每条消息重新读取相同run/调用全集，并发整页；现抽出请求内缓存，相同run只读一次，现代回执存在时不再查询旧调用，最多两个读取worker。保留tenant/session归属和精确message/call身份校验，不跨请求缓存。读取错误仍报错，不用空正文掩盖。200条消息、并发上限、跨请求更新、授权/身份边界、错误传播及路由7项测试通过，服务端构建/工具类型/定向lint通过。

无活动run时重载API为PID19991；浏览器自动恢复，09:58:46 items返回200（699972字节），随后真实surface读取200。未重放模型请求。该证据说明本次读取恢复及图表草稿保留，不代表全部目标已经完成。

PDF联调上传两页测试文件后，发现上传/detail路由没有注入已有Office提取器，二进制附件一直pending，不能发送。正在修复实际composition接线。测试PDF是开发者准备的已知内容夹具，未声称由模型创建；PDF编辑/创建仍不支持。

## PDF 上传、资源身份与原文预览

已补齐附件路由的 Office 提取器接线。真实上传从持续pending变为ready，但首次发送仍被执行入口拒绝（input.rejected / attachment_relation_refused）：DocumentHostAttachments 的公开附件ID是调用方别名，资源绑定误当成底层 artifact UUID。现由已授权读取返回真实 artifactId，Session资源绑定使用该ID，再按既有所有者与摘要校验；没有放宽权限。首次被拒绝输入保留。

Session历史正文原先丢弃 attachmentVersionIds，输入框的放大按钮也未传onAttachmentPreview。现显示授权元数据中的真实附件名，并复用现有 OfficePreviewSurface。PDF格式只开启已存在的只读open/inspect/render/export；editable/creatable/composable继续false，服务仍拒绝创建和改写。浏览器真实打开两页，PDFjs校验下载的预览字节摘要后渲染，第1/2页内容与夹具一致。截图pdf-page1-browser.jpg、pdf-page2-browser.jpg。人类打开附件生成真实文档 office-cb57c022916a3bb366994ceb98c83d03446a718b v1，未伪装成模型生成产物。

浏览器实际下载到 /Users/zhpeng/Downloads/Session-PDF-downloaded.pdf，2464字节，SHA-256 c3739b22739e3f8853ef9d90b706f51c9647248c273c981c88df213c25710946，与上传夹具和持久化v1完全一致。pdf-revisions.json保存版本事实。

验证：API/提取/PDF测试23项（之后增加PDF只读open/render/拒绝写入测试，PDF7项通过），资源别名与所有者/摘要边界1项通过；Session时间线/输入框26项及附件入口2项通过；构建、前端/工具类型、定向lint通过。API无活动run时重载为PID25882。模型附件读取复验正在进行，不能将人类预览成功当成模型调用成功。

## PDF 模型读取与停止后的真实片段恢复

PDF模型读取运行 `01a0ff8b-ee28-765f-9fb3-760f3c32f2a3` 成功，仅有模型调用 `01a0ff8b-f28d-72cd-bfcc-49022748bced`，没有Office调用。回答正确报告2页、Alpha/Beta/Gamma=2/5/3、Total=10、第二页标题和最后一句；明确依据附件解析正文，未声称工具核验或浏览器预览。证据 `pdf-model-read-facts.json`。

随后真实中断运行 `01a0ff8d-858c-74cd-9458-2c3616c02c4a`，发现已显示正文在停止后丢失。原因是LocalTrustedTarget只向实时通道转发片段，provider取消异常产生的回执没有部分正文，两个RunStore也只在成功时保存output。修复为保存该次dispatch实际收到的text/reasoning，provider_cancelled保持canceled状态；failed/canceled模型回执可保存其真实部分内容，不执行不完整toolCalls，不接纳过期attempt的替代输出。原先丢失的旧记录没有补造。

API无活动运行时加载修复至PID31965。浏览器真实复验运行 `01a0ff97-964f-7439-ac53-856b5fb55d2f`、调用 `01a0ff97-9950-707c-9416-5598e77e8ef5`，中断后状态canceled，保存3358字符正文、274字符reasoning及partial=true。正文末尾停在“这不仅有助于”。显式刷新后同一正文仍在，并显示“已停止，以上为部分内容。”；截图 `stream-stopped-restored-browser.jpg` 已目视确认，数据库事实 `stream-cancel-real-facts.json`。这是取消回执保存验证，不代表进程崩溃时未提交片段也能恢复。

暂停时新输入按既有规则排队，点击继续后处理；随后再次继续并发送短请求，页面实际回复“继续会话正常”，记录见 `stream-resume-real-facts.json`。没有自动重放已取消的输入。

附件草稿另修复：上传成功立即保存实际服务器标识，pending解析状态不再因刷新丢失；提交仍只允许ready附件。输入框测试覆盖上传pending→禁止发送→卸载/恢复重新读取ready→实际提交同一引用，没有伪造ready状态。

验证：执行台账/流式37项、内容投影/数据库/读取路由16项通过；Session客户端23文件142项通过，含附件pending恢复；服务端和客户端构建、工具/客户端类型及定向lint通过。测试环境仍有jsdom Canvas/伪元素提示，客户端构建仍有大chunk提示。日志 `stream-cancel-*`、`pending-attachment-*`、`session-content-final.log`、`session-client-final*`。默认供应商订阅无效仍需供应商侧恢复，实际模型联调使用明确选择的qwen3.7-plus；没有静默更改全局默认模型。

## 分支创建与发送入口的真实断点

继续完整生命周期验证，浏览器从现有会话创建“Session 生命周期复验”，先返回500。生产安全日志错误码42703，源码和当前数据库结构确认：PgSessionStore.createFork及createGoal消耗草稿凭据时使用RETURNING draft_id，但表中真实列是id。新增带服务器实际草稿凭据的PG测试先复现两个失败，再修复两个SQL。测试覆盖同凭据重试不重复创建、拒绝事务回滚不消耗凭据。

API无活动run时重载到PID36214，页面恢复保留的原请求后成功建立 `session-fork:01a0ff9e-4266-7542-bd74-0f3113f46646`，context为空，来源边界225，两端各一条lineage事件（`fork-real-facts.json`）。但实际发送消息又被schema拒绝：该带前缀ID不符合既有productSessionIdSchema UUIDv7契约。此失败未作为完整分支成功签收；该测试分支已通过页面归档，原记录保留。

后续修复让SessionFork从tenant/actor/token对应草稿记录读取既有draftId，作为服务器预分配的UUIDv7会话身份。身份读取不代表凭据有效，消耗/到期检查仍在原事务内；重复创建仍核对来源边界、标题和上下文，不由客户端生成ID，不放宽消息接口格式。路由测试新增真实fork HTTP → session-inputs HTTP，PG覆盖凭据事务。3文件24项测试及服务端构建、工具类型、定向lint通过，日志 `fork-credential-*` / `fork-identity-*`。符合ID契约的新分支浏览器提问续行验证尚在进行。

## UUID 分支中的真实提问与回答续行

API加载UUID分支修复后，新分支 `01a0ffa8-2267-77ad-9350-4f38942fe67a` 可正常发送消息。真实运行 `01a0ffa8-b7a6-73ce-a0fe-32fa229cc5cf` 调用 `session.question`（调用 `01a0ffa8-cd84-703d-bba6-c53a6d3c7fc8`），批准后显示两个选项。未回答时刷新，原问题卡恢复；实际点击“绿色标记”，保存answer及唯一follow_up_input_id `01a0ffa9-b7fb-7394-a7b2-a9575e2d0fdc`。续行运行 `01a0ffa9-bb33-766d-bac9-49bb2826dc36` 实际回复“已收到：绿色标记”。证据 `question-continued-real-facts.json` / `question-continued-browser.jpg`，截图已目视确认。

此时完整Session后端回归47文件353项通过，日志 `session-lifecycle-regression.log`。这是该时点回归结果；下面补充投递修复另有定向验证。

## 补充输入的及时投递与消息类型

真实插件运行 `01a0ffac-9a01-7097-b45a-921296b5e7f7` 等待审批期间提交steer `01a0ffad-a403-7596-9c92-133c25b5ef82`，最终target_settled拒绝，原运行只输出Plugin FLOW。时间戳显示补充输入接受后约33秒任务结束，期间未记录adoptedSteers。该失败完整保留（`steer-failed-real-facts.json` / `steer-failed-browser.jpg`）。

根因：生产Session执行适配器对steer一律deferred，SessionService该分支未kick，默认执行轮询间隔为leaseTtlMs/2=60秒；且同一执行pump的dispatchAll会等待在途模型/工具完成，再推进SessionScheduler。不能依靠提高轮询频率保证在途补充及时到达。现API和worker把已有的按executionKind路由的SteerDeliveryPort同时交给提交适配器：持久接受后立即尝试原运行CAS/桥接投递，真实成功才记录runtime_received和input.delivered；未就绪仍保留deferred并kick，后台恢复及target_settled边界不变，没有创建第二个运行。

另修复input.delivery_deferred/input.delivered的投影映射：原先这两个事件把同一输入行的kind改为notice，界面显示字面notice并隐藏正文。现在保持user_message，沿用原接受事件的正文。没有补造历史模型内容。

验证：新增生产适配器在dispatchAll等待模型时立即投递、重复投递只保留一个adoption、不新增run；等待/已投递事件保持正文；deferred触发kick。新测试在旧构建上复现投影及kick失败，修复后5文件84项通过，含PG调度和运行服务测试。服务端构建、工具类型和定向lint通过，日志 `steer-regression.log`、`steer-build-server.log`、`steer-tools-types.log`、`steer-lint.log`。无活动run时重载API至PID47607。

实际复验运行 `01a0ffbb-4864-72fe-af78-8442c7643220` 使用已安装text-tools插件，真实规范化返回Verified STEER。审批等待期间提交补充 `01a0ffbc-6fc5-76ca-81b4-bdc6162c410a`，批准工具前已进入runtime_received，并在同一run.driver_state.adoptedSteers中留下原文。工具完成后的模型确实采用表格要求，但额外请求了session.surface.publish，违反测试中“不再调用其他工具”的要求；人工拒绝，调用 `01a0ffbc-ee3c-760e-ae92-636b99b5dfe9` 保持failed，没有发布surface。模型随后实际返回Markdown表格（规范化结果=Verified STEER）及“本轮补充已采用”，原run成功，steer最终processed。证据 `steer-adopted-real-facts.json`。不能把这次被拒绝的额外调用描述成成功GenUI产物。

最后显式刷新后，补充正文、Markdown表格和末行仍在；展开额外调用明确显示执行失败。截图 `steer-restored-browser.jpg` 已目视核对。原失败测试和被拒绝调用均保留，未替换为成功状态。此次验证覆盖上述链路，完整应用总目标继续保持进行中。

## 保留下一轮配置时直接补充当前任务

来源复核使用本地Codex源码 commit `859dbe27616c593238bad63be63e13a2d80579d9`：`codex-rs/app-server-protocol/src/protocol/v2/turn.rs:160` 的TurnSteerParams与`tui/src/app_server_session.rs:755`的turn_steer只传当前turn身份和输入，不重新选择执行模型/配置。KeeCo现有composer却因持久保留的插件、技能、知识库、执行机制或智能体选择而拒绝steer，迫使使用者先手动清空下一轮配置。现让纯文字补充沿用原任务配置，下一轮选择保留且不随steer发送；界面明确说明作用范围。附件/产物引用仍拒绝静默忽略，提示排入下一轮，并保留原文及引用。

真实浏览器没有清空text-tools选择，运行 `01a0ffc3-4950-7779-945c-fc2a623f8e52` 等待审批时接受steer `01a0ffc4-3493-739c-8179-be6a3a5e477c`，same-run adoptedSteers保存原文。实际插件调用 `01a0ffc3-6865-77f8-a193-733cc0e890bb` 成功返回Keep OPTIONS，模型最终正文为“Keep OPTIONS\n保留配置补充成功”，该运行只有一个工具调用。随后的真实下一轮 `01a0ffc5-52d0-772e-b06b-aab8e2dec7c4` 成功回复“下一轮正常。”，sealed binding仍包含原插件安装ID。证据 `steer-retained-options-real-facts.json` / `steer-retained-options-browser.jpg`。

验证先通过composer19项，再通过Session前端23文件144项、类型/构建/lint；随后生命周期入口修改后的全Session结果见下一节。日志 `steer-composer-*`、`steer-session-client.log`。

## 改名、归档恢复与关闭重开入口

现场会话菜单只有归档，没有改名或恢复；现有rename hook/API及PATCH archive:false后端已经存在。按Codex同commit的ThreadSetNameParams / ThreadUnarchiveParams（protocol/v2/thread.rs）补齐已有能力的UI。只有owner看到改名和归档/恢复；提交沿用expectedRevision，成功后刷新真实标题及历史列表。改名hook原先吞掉请求错误，现向编辑对话框传播，冲突时保留未保存草稿并读取最新状态。切换会话后的旧请求完成不会改写新会话的对话框状态或导航。

真实浏览器将测试会话 `01a0ffa8-2267-77ad-9350-4f38942fe67a` 从“Session 提问续行复验”改为“Session 生命周期验收”，页面标题和历史同步；归档后回到新会话入口，历史标记归档；重新打开时原正文可读、输入锁定、菜单提供恢复。恢复后同一ID为open，revision从0到3，输入恢复可用。关闭会话窗口回桌面，再从“最近工作”打开，名称与原正文仍在。

数据库前后核对6个Run、9条Input的ID与状态完全相同，没有因改名/归档/恢复生成模型任务。事实 `lifecycle-before-real-facts.json` / `lifecycle-after-real-facts.json`；截图 `lifecycle-archived-browser.jpg`、`lifecycle-restored-browser.jpg`。这些会话元数据修改未产生session_events行，记录依据sessions.revision和真实UI，不宣称存在并不存在的审计事件。

验证：新增页面改名、冲突草稿、归档、恢复、viewer入口边界及真实hook冲突传播，共6项；Session前端24文件150项全部通过。客户端类型、构建、修改文件lint及diff空白检查通过。日志 `lifecycle-session-client.log`、`lifecycle-ui-types.log`、`lifecycle-ui-build.log`、`lifecycle-ui-lint.log`。jsdom伪元素/Canvas提示与构建大chunk提示仍保留。此次只有前端改动，不需重启API。

总体目标继续进行：当前真实内容/Office/技能/GenUI/Canvas及默认会话主路径已有分别验证的证据；US14记录中已发布Agent/Workflow入口等跨入口闭环仍缺真实场景证据，不能由本轮默认Session成功替代。

## 已发布智能体目录接入与真实运行

发现会话输入框的“智能体”列表为空，而应用商店已有真实安装的 `batch46-agent-9ec38cb5`。根因是SessionComposerAdapter未向共享AgentInputComposer传递agents，也未处理选择回调。现复用市场/桌面已有useAaasAgents目录，选择或移除智能体更新当前会话的下一轮agentId，沿用服务器的发布解析与准入规则；切换智能体采用单一发布绑定，不增加自动多智能体调度。目录失败明确显示重试，不伪装为空目录。移除页面外重复选择条，使用共享composer的已选项。

真实会话 `01a0ffd1-c631-7513-b966-4c3e152d9a1b`：市场进入创建的运行 `01a0ffd1-ccf4-772c-83d7-683c95fd1f83` 因供应商Coding Plan无效失败，保留HTTP400原记录。修复后直接在同一会话选择该智能体，显式选择可用qwen3.7-plus，运行 `01a0ffd9-0639-7004-9818-1aee30df6749` 成功，模型调用 `01a0ffd9-0906-7584-baef-6df0e3d53873` 实际返回“17乘19等于323。”。两次sealed binding均为agent `01a0d327-a71c-71d7-8e38-91101ffbe4de`、release `01a0d327-b143-744c-86ca-f5f012c73bbc`、installation `01a0d327-b38c-74f2-9120-16039edd270a` v1；成功调用没有tool调用，不添加虚构活动。刷新后真实reasoning及正文均能重新显示，失败记录也仍在。

证据 `published-agent-real-facts.json`、`published-agent-browser.jpg`。验证Session前端24文件151项通过；新增目录选择→带agentId提交→取消后无agentId的回归后，composer20项通过（当前合计152项）。客户端类型、构建通过。该证据只覆盖已发布智能体纯问答与刷新恢复；发布智能体的工具/Office、等待/取消，以及Workflow真实入口仍未据此宣称全部完成。选择只在当前页面内保留，未新增跨刷新智能体草稿持久化。

## 工作流编辑器真实运行、正文与 Session 入口

通过浏览器创建 `Session 工作流联调`（workflow `01a0ffdd-8e2f-7179-9d79-368fe8cee311`），实际配置 Start → ModelCall → End，使用已有 qwen3.7-plus 模型，End 明确引用 model-call.response.text。首次运行 `01a0ffde-c3a4-745c-a4e0-0bcc7804589b` 约43秒后才被领取，随后没有模型调用，最终 budget_exhausted；失败记录保留。根因两处：API 的 registerWorkflowRoutes 未接入已有 workflowRuntime/wakeWorkflow；编辑器默认 Text 提示词不被 modelNodeTranscript 接受，prepare 抛错未转换为可结算失败。修复生产装配、允许真实字符串提示词，并在 poll 边界让不合法模型输入产生确定失败而非等待整个执行超时。

第一次修复后实际执行 `01a0ffe8-9f98-746c-821d-68a2fe9dc839` 在124毫秒内被领取，run `01a0ffe8-a257-739a-a7cc-9c7b2059f676` 的唯一模型调用 `01a0ffe8-aa76-759e-bd5a-1aa5bab956c6` 成功，返回23×29=667的Markdown表格。但调试面板仍显示Markdown源码。现以现有ReactMarkdown/remarkGfm渲染助手正文，不启用原始HTML；新增实际Session入口，详情API只向仍有active membership的用户返回真实run.session_id。权限撤销回归确保不泄露不可读Session入口。

浏览器继续发现工作流Session缺少用户原文。SessionWorkflowProjection现将持久化的debug/manual执行输入投影为history.user_message，不创建新的session_inputs、不重新派发；事件按executionId幂等。编辑器标准单字段{question:string}保留原文，其他载荷保留完整JSON，不猜测摘要。自动触发不会冒充用户输入。旧的已完成会话未人为回填；修复后新运行验证。

最终浏览器执行 `01a0fff5-4259-71fa-ba13-4738618c4344`，Session `01a0fff5-476f-735d-94cc-925620ff80fa`，run `01a0fff5-44d0-7282-ac90-23439fe759db`，真实模型调用 `01a0fff5-5005-709d-a311-5d00dd1ae50c`。126毫秒内领取，输出“计算结果如下”及41×43=1763表格；原问题、真实reasoning和正文刷新后保留，reasoning已在浏览器实际展开。此运行仅模型调用，没有工具或文件产物。

画布的Start/End属于纯图归约步骤，当前观察接口只有端口调用记录，缺少独立节点事实。不能从整轮成功补造各节点成功，缺失记录现显示“无节点执行记录”，不再推断“未运行”，也不把未知路径涂成已经过。完整纯节点执行事实仍是后续工作，不能称为已实现完整逐节点trace。

证据：`.local/session-fidelity-20261003/workflow-before-facts.json`、`workflow-after-facts.json`、`workflow-session-final-facts.json`、`workflow-debug-markdown-browser.jpg`、`workflow-session-restored-browser.jpg`。后端3文件23项通过（实际独立PG库，测试内模型provider是fixture，不能替代浏览器真实供应商证据）；前端DebugDrawer/展示模型/画布3文件73项通过。服务端和客户端构建、工具/客户端类型、定向lint、Prettier及diff空白检查通过。日志 `workflow-fix-*`、`workflow-debug-client-*`。jsdom伪元素提示、Fastify弃用提示和客户端大chunk提示保留。API空闲时重载，当前PID68035、端口4310；隔离4313未修改。

完整应用目标仍进行中：工作流Office、等待/审批/取消/恢复和发布智能体工具/Office链路尚缺对应真实浏览器闭环；上述纯问答不能替代这些验收。

## 工作流问答在 Session 中等待、刷新、回答与恢复

上一轮为明确进展，继续真实浏览器联调。原测试工作流通过画布连线插入Question及汇聚节点，形成Start→Question→Join→ModelCall→End；问题原文为“请输入‘继续’，收到回答后再计算。”。界面鼠标点击在变换后的画布上有时命中偏移，使用已有按钮的键盘Enter成功插入，未绕过页面修改数据库图结构。

首次问答Session `01a0fffb-493a-7288-a164-347fe6e0dd6d` 的run `01a0fffb-47d8-7012-a239-49e1f861a183` 确实停在持久wait，提交“继续”后原run成功。但待办UI没有显示API已有question/options，Session也没有问答入口。另模型原样收到“回答前等待确认”的用户提示，真实最终回复声称“无法暂停等待”，而后台实际wait已有约87秒等待记录；该矛盾回复原样保留，不改写成成功话术。证据 `workflow-wait-initial-facts.json`。

修复：WorkflowPendingActions渲染服务端实际问题、选项，不向普通用户显示内部wait哈希；会话复用这一组件和原执行问答/审批接口。workflowExecutionId来自服务器投影，加载详情必须确认真实sessionId匹配才请求观察/显示待办，分支携带父会话引用不会取得父会话操作入口。只读会话不提供决定动作。观察接口返回实际保存的answer，完成后显示问题及“已回答”原文。失败提供读取重试，终态停止轮询并补一次观察刷新。graph.sealed补充实际执行ID；历史手动输入投影已有该ID，因此前一轮会话也能读取真实回答，不造新输入/运行。问答/审批待办存在时，调试平台状态显示等待，不再一律“正在生成”或假定是授权审批。

浏览器最终Session `01a10001-6dbd-7076-b4f8-a4884687e641`：execution `01a10001-69fb-739b-8d63-1b1e9154f9d6`，唯一run `01a10001-6c60-730e-a17f-1ba6050700dc`。04:24:17.892Z保存wait；等待中从编辑器进入Session并刷新，问题和回答框恢复。04:24:53.030Z在Session提交“继续”，wait变为signalled/version2；04:24:53.468Z才创建唯一模型调用 `01a10001-ffdc-72b9-bf76-c0c82695a84f`，最终19×23=437表格。完成后再次刷新，原问题、实际回答及模型结果仍在。没有新增第二个run或伪造工具调用。

证据 `workflow-wait-restored-facts.json`、`workflow-session-waiting-browser.jpg`、`workflow-session-answered-browser.jpg`。Session/待办前端26文件160项通过；DebugDrawer/状态前端2文件17项通过；工作流执行/Session入口后端2文件21项通过。服务端构建、工具类型和首轮客户端类型/构建及lint通过，最终增量状态文案修改后重新执行客户端类型/构建/lint，日志 `workflow-wait-*`。API空闲时重载，目前PID76338、4310。

验收边界：证明了工作流Question的同run等待/回答及浏览器刷新恢复；没有证明服务器在等待中重启恢复、HumanApproval实际浏览器决定、Office工作流或全部纯图节点trace。Question目前是独立工作流待办区读取，不作为新的session.question执行或模型生成正文。配置的节点timeout和父run预算有各自边界，后续需检查有效截止时间展示。完整目标继续进行。

## 等待截止时间与 API 重启后原运行续行

实际问答节点配置3600秒，但工作流图总预算300秒、run预算1800秒；此前待办会显示一小时后的期限，实际最多只有五分钟。GraphExecutionPort.poll现传递驱动已经计算出的有效截止时间，WorkflowInteractionRuntime持久化wait时取节点期限、run期限和图期限中的最早值。不修改历史等待记录，也不延长原预算。

真实浏览器Session `01a10008-1510-7147-97d4-d8b4c2a4f86e`，run `01a10008-13d0-732c-a783-113f341c1c15`，04:31:31.792Z创建，待办截止时间04:36:31.792Z，UI显示12:36:31。确认唯一活动运行就是此等待run且没有模型/工具调用后，重启API（85536→85759）；刷新Session仍显示同一问题。提交“继续”后同一个wait变为signalled/version2，同一个run成功，唯一模型调用 `01a10009-3502-742f-97fe-f1ba6830fd5f` 返回29×31=899的Markdown表格。

证据 `workflow-restart-before.json`、`workflow-restart-after.json`、`workflow-restart-browser.jpg`。工作流交互/执行PG测试2文件22项、图驱动32项均通过，服务端构建、工具类型、定向lint通过，日志 `workflow-restart-*`。只证明无在途调用时API重启后的持久等待恢复，不代表断电、数据库故障或所有在途调用恢复已验收。

## Office 工作流配置中间状态修复

浏览器在原测试工作流的ModelCall与End之间插入DocumentOperation节点。切换到“可选扩展”会短暂显示后退回企业连接：切换产生的config没有pluginBindingId，无法通过严格图解析，草稿无法持久化。现沿用已有plugin-unresolved草稿占位值，允许保存配置中间状态；已有发布校验仍拒绝未选择插件，不把占位符当成真实授权。新增受控画布回归覆盖切换持久化以及未完成绑定仍显示校验问题。

画布51项测试通过。真实浏览器切换后已保存，并能打开扩展列表，实际显示“当前没有可用扩展”。当前工作流插件目录没有可绑定文档能力；运行端要求真实sealed插件绑定，不能填造连接、生成虚假调用或宣称Office文件已产生。测试草稿保留6节点6连线及两项未完成配置，尚未执行此文档节点。默认Session已验证的Office工具能力不能直接替代这条工作流链路。后续需通过现有目录与授权机制接入可用能力，或明确当前入口的支持范围。

完整应用目标保持进行中；Office工作流、HumanApproval真实决定、已发布智能体的工具/Office和完整纯节点trace等仍有未完成验收。

本轮文档配置修复的客户端类型、构建、定向lint与diff空白检查通过，日志 `workflow-office-mode-*`。构建保留依赖的direct eval及大chunk提示。未新增权限、插件安装或替代真实文件的占位产物。

## Office 目录映射与操作筛选修复（更正上一节判断）

上一节根据空下拉列表判断“没有可绑定文档能力”过早。继续检查真实代码和数据库：Office已有trusted/available的keeco-office 1.1.0包及enabled/active、未撤销安装 `01a0cda4-ab5a-762b-b6e9-e3487469f576`。存在两个独立显示问题：cordisExecutionView用keeco.office查找实际keeco-office投影；文档扩展选择器用企业连接预设create-document筛选实际插件操作（Office为create），在选择插件前就排除了不使用该预设名称的真实插件。

修复：目录映射引用已有OFFICE_PACKAGE_KEY常量；企业节点的可选扩展先展示真实可绑定插件，选中后仍从插件operations确定操作，不改写或伪造工具名。历史keeco.office元数据只保留旧记录显示兼容，不作为执行授权。测试改用真实包常量，并把FirstPartyOfficeCatalog实际生成的投影送入Cordis目录转换做贯通断言；未激活/无投影仍不可选。

确认agent_runs无活动运行后重载API（85759→89289）。浏览器重新加载后实际出现“KeeCo Office · office · 插件”，选择该安装及create，草稿已保存；没有安装新插件或扩展权限。文档节点输入通过真实页面填写为arguments对象，含title=工作流真实文档联调、format=docx。截图 `workflow-office-binding-browser.jpg`。

尚未运行：企业节点仍将DocumentRequest/EnterpriseActionResult作为固定契约，且前端把非create-document操作当作读取/更新、要求document_id。真实Office输入为arguments对象，其输出为Document版本信息；当前固定结构与该插件契约不兼容。图运行时对未声明字段做严格拒绝，不能通过增加无用document_id、绕过schema或伪造成功结果补过。下一步需要修复扩展节点的输入/输出契约与编辑器，不把目录可选计为Office工作流闭环。

画布51项、Office目录/投影后端5项通过；服务端构建、工具及客户端类型、客户端构建、定向lint与diff空白检查通过。日志 `workflow-office-catalog-*`、`workflow-office-projection-*`。完整目标保持active，本轮属于实际代码与浏览器证据进展。

## 插件节点请求契约与真实调试准入失败

扩展节点现在使用独立可编辑的请求数据结构及输出端口，企业连接仍沿用连接契约。请求结构必须是有效的对象schema；通过PluginRequest编号创建节点专用结构，编辑时不覆盖DocumentRequest或其他节点、状态、触发器及工作流接口引用的共享结构。输入表达式和既有授权保持原值。扩展节点校验不再套用企业连接的document_id要求；同时前端对象校验补上未声明字段拒绝，与后端闭合schema语义一致。

受控画布回归发现结构保存后本地表单仍持有旧schemaRef，紧接着修改输出可能写回旧引用；现在回调返回实际schemaRef并同步到表单。回归覆盖编辑请求结构后再编辑输出，最后保存的canonical document同时保留二者。51项画布测试加上资源绑定、校验，共3文件116项通过；客户端类型、构建、定向lint和diff空白检查通过。日志 `workflow-office-contract-tests.log`、`workflow-office-contract-types.log`、`workflow-office-contract-build.log`、`workflow-office-contract-lint.log`。jsdom伪元素提示和构建chunk提示保留。

实际浏览器将请求配置为arguments.title=工作流真实文档联调、arguments.format=docx，并保存专用PluginRequest1嵌套对象结构。输出选择插件实际字段format/Text。当前图标识符仅接受小写，因此尝试填写实际camelCase字段documentId会被解析拒绝；本轮没有修复该限制，也没有创建假的小写别名。配置截图 `workflow-office-contract-browser.jpg` 只证明配置已保存，不证明插件已执行。

两次真实调试execution分别为 `01a10027-e381-773a-8434-24a1ad2351a6`、`01a1002c-510e-7718-b495-8a74932a5f7e`，均绑定debug runtime revision `01a10027-dfda-72ed-970e-7bc72ef8d559`。两次均在准入阶段失败，failure_code为 `missing_service:plugin dependency keeco-office has no matching resolved revision; run refused`，agent_run_id为空；没有产生模型调用、工具调用、Session或Office文件。数据库事实及保存的节点/schema见 `workflow-office-contract-refusal-facts.json`。

后端已定位的未完成链路：WorkflowAgentPinAuthority.resolveDebug只返回workflowModelPins（plugins为空），debug runtime revision没有插件candidate/resolution摘要；工具prepare的workflow分支也只查询production runtime/revision/plugin resolutions。下一步需要把准确插件解析结果纳入不可变调试编译记录，并让准入和工具派发读取同一绑定；继续复用既有安装、版本、操作与撤销校验。尚未实现此后端修复，不绕过当前拒绝。完整目标继续active，本轮是配置修复与失败事实定位进展。

## 工作流插件调试绑定、真实 Office 执行与产物下载

补齐上一节的后端链路。调试前通过已有candidate及插件解析接口保存准确版本；编译确认candidate的租户、工作流、行为摘要与canonical spec均匹配当前快照，复用发布准入的plugin closure及provider gate。迁移0186为debug runtime revision添加candidate_id和plugin_resolution_digests，参与不可变摘要；无插件的历史摘要保持兼容。有插件却缺少绑定的旧调试记录仍拒绝执行。运行准入和工具prepare读取同一调试绑定，保留安装、版本、操作范围及撤销校验，没有发布工作流或扩大权限。确认无活动运行后，0186已应用到本地服务的keeco schema。

第一次准入通过后，execution `01a1003e-7066-768b-91db-e809bd5344c3`、run `01a1003e-74e4-74af-92a6-ffe3e2c99a32` 的真实模型调用成功，文档工具调用 `01a1003e-e440-757d-92ce-116eb171ca74` 仍失败：arguments.arguments is required。实际请求把单个request端口包在外层，未按插件请求契约解包。现只对扩展模式企业节点解包其准确声明的单对象输入端口；非对象或多端口明确拒绝，不改写业务字段。失败事实保存在 `workflow-debug-pins-envelope-failure.json`，该次没有文件。

修复后通过真实浏览器再次运行：execution `01a10041-8068-7179-ad98-1e4b2db7ea30`，run `01a10041-85b7-71fd-84a3-9d936c357163`，Session `01a10041-86e5-756c-9417-4a64b22a445b`。在Session回答“继续”后，同一个run的模型调用 `01a10041-c6d2-7099-97ce-2a8d96e35111` 返回37×41=1517的真实Markdown表格；工具调用 `01a10041-fbde-7035-9f07-c4e700c50be8` 使用plugin.keeco-office的create成功，生成 `office-d6f0ad42771742f4a7be8bb538091885b722b9c9` v1、工作流真实文档联调.docx。配置仅提供title与format，因此文档正文实际只有“工作流真实文档联调”，没有把模型表格写入文件；不宣称生成了完整报告。

随后发现Session仅显示工具回执而没有产物入口：既有产物投影只接受session.office。现同时接受真实plugin.keeco-office成功变更调用，检查sealed packageKey、installationId、实际operation授权、同根run、文件所有者及准确版本摘要。刷新上述Session后从已有调用恢复唯一artifact_delivery链接，sourceRef为该call ID；没有新建run、工具调用或文件版本。失败、读取、摘要不符、子run、越权操作仍不产生交付。

浏览器打开产物面板、预览DOCX并下载v1。系统保存对话框保存至证据目录的 `workflow-office-v1.docx`，实际4269字节，SHA-256为 `430cbc58064e3bb3d58dc736a3250f6ed1736c913628a8d564d1bd5b0c3bc0a2`，与工具回执及数据库版本一致；解压读取word/document.xml也只有上述标题。截图 `workflow-office-session-browser.jpg`、`workflow-office-preview-browser.jpg`；事实 `workflow-debug-office-real-facts.json`、`workflow-debug-office-resource-facts.json`、`workflow-office-download-facts.json`。证据均位于 `.local/session-fidelity-20261003/`。

验证：插件绑定相关后端4文件初轮39项通过，随后新增真实PG调试准入回归的runtime文件12项、单端口解包文件3项分别通过；前端调试及发布选择2文件22项通过；产物资源PG文件6项通过（含native/plugin两条路径、准确下载字节及权限边界）。服务端/客户端构建、工具/客户端类型、定向lint、Prettier及diff空白检查通过，日志前缀 `workflow-debug-pins-*`、`workflow-office-artifact-*`。测试使用隔离PG schema；API空闲时重载，当前PID16751，隔离4313未修改。

本轮证明工作流真实插件调用→Session产物→预览/下载闭环。输出端口camelCase标识符限制仍在；HumanApproval真实浏览器决定、已发布智能体工具/Office以及完整纯图节点trace仍未验收。完整目标保持进行中。

## 人工审批目录接入与当前验证边界

市场编辑器的成员查询被surface==='admin'条件关闭；原members-governance接口也只返回空占位列表。新增工作流专用approvers读取接口，仅允许已有agent.manage权限的调用者读取，返回同租户、active用户、linked成员、active账户且仍有agent.manage权限的真实审批人。响应只有id/email/displayName/status，不返回成员治理、用量或权限管理数据；提交审批继续走原有声明审批人及权限校验。市场和管理编辑器复用此查询，失败显示重试。独立PG schema回归覆盖跨租户、暂停用户、离开成员、停用账户、无权限成员及调用者权限撤销。

Session新增已保存审批状态展示，直接读取humanTasks.status/decisionCount，包含部分会签等待、通过、拒绝、超时和取消；不由run成功推断审批通过。实际浏览器已从空目录修复为可选当前真实用户，在原测试工作流模型与文档之间插入审批/汇聚节点并保存（8节点9连线）。execution `01a10056-95aa-70ac-8418-784d0ad65563`、run `01a10056-9a2a-7679-bdc4-faab1a01ccd9`、Session `01a10056-9b5a-720d-b8ad-ea82da37d89f`：回答“继续”后真实模型调用 `01a10056-e75d-71ac-95f6-3e1099b5bee4` 成功返回43×47=2021；随后HumanApproval pending，刷新后仍有审批入口。点击确认通过后查询仍为pending、decisions=[]，因此不能宣称通过成功。收到用户对内部标识展示的纠正后，优先处理该问题并在UI中断此测试；数据库确认run=canceled、HumanApproval=cancelled，只有一个model调用，没有tool调用或文件。

等待截图 `workflow-approval-waiting-browser.jpg`，事实 `workflow-approval-before-decision-facts.json`、`workflow-approval-cancelled-facts.json`。目录PG测试1项，画布/待办55项、Session审批历史10项通过；服务端构建、工具类型、客户端类型/构建、定向lint通过。日志 `workflow-approval-*`。API空闲时重载为PID23877。实际审批通过/拒绝仍需继续定位和验证，不记为已完成。

## 用户纠正：移除正常界面中的 ID、SHA 与原始工具标识

用户明确指出正文及侧栏暴露document:office-…、SHA和plugin.keeco-office不可接受。这是展示边界错误，不能以数据真实为理由把内部标识直接放到普通用户界面。已优先修正：

- 正文artifact_version现在显示从受权限控制的真实资源接口取得的文件名、可读版本和打开/下载操作；同一文件版本的resource.linked通知去重。右侧产物去掉哈希。名称不可读时用中性“文件”并显示读取错误，不再以resourceId/itemId兜底。未知版本标识只显示“所选版本”，不生成假的版本号。
- Office真实create显示“创建文档”，keeco-office显示产品名KeeCo Office；展开后显示文件名、格式、版本及已返回的统计信息，不直接展开含documentId/digest的JSON。未知工具无可读名称时显示“使用工具”，完整原始标识和回执仅在主动打开调用记录后可见。执行图封存的底层措辞改为“准备工作流”。未改写模型正文或思考内容。
- “继续修改”的引用标签通过原会话权限读取文件名，继续提交原始resourceId/versionRef；交付文件列表、关联通知、动态界面回退及无文件名的下载回退也不使用内部ID。审批待办用实际签署方式说明替换policy URI。
- 文件元数据异步载入改变高度时，处于底部的时间线继续跟随；用户已向上滚动时不强制移动。

浏览器回到截图所示Session `01a10041-86e5-756c-9417-4a64b22a445b`，检查正文、打开产物侧栏、展开创建文档、点击继续修改：显示真实“工作流真实文档联调.docx”和“版本1”，无document ID、SHA或plugin标识。对会话窗口可见文本检查返回internalIdentifiersVisible=false。引用联调草稿已清理，未发送模型请求、创建文件或修改原版本。截图 `session-friendly-files-browser.jpg`、`session-friendly-reference-browser.jpg`。

Session及共享待办26文件168项通过；随后新增Office展开与技术详情边界回归所在RunTree文件14项通过（当前该范围合计169项）；文件异步布局调整后时间线文件再验证。客户端类型/构建、定向lint、格式与diff空白检查通过。日志 `session-friendly-files-*`。保留原有jsdom Canvas/伪元素提示和构建依赖direct eval/大chunk提示。完整目标仍在进行，未把本次界面修复当作全部Session验收完成。

## 展示边界复查与审批协议修复

继续按用户纠正检查加载状态：人工审批节点已有审批人但通讯录尚未返回或读取失败时，Ant Design Select会把保存的用户ID作为标签。现在给无法解析的已选值提供明确的“正在读取审批人…”或“审批人信息不可用”标签；通讯录恢复后显示真实姓名/邮箱，保留原选中ID、不自动换人。回归覆盖加载、失败、恢复及悬浮标题中不出现内部ID。

更正“人工审批目录接入”一节的权限说明：真正的决定路由要求workspace.access，并校验节点声明的审批人；不是agent.manage。目录读取者仍须agent.manage，目录中候选审批人的资格检查已对齐workspace.access，未扩大决定路由权限。

定位到此前点击通过无效的原因：前端把任务标识等完整操作描述计算成decisionDigest，后端要求决定本身{approved}的摘要。事件信号同样需要{signalKey}的摘要。已对齐协议，幂等键仍绑定准确任务/等待版本；测试独立计算协议字节。提交错误现在保留在待办区，校验错误不直接显示底层摘要错误。新待办保存节点已有displayName并透传，用于会话中显示实际步骤名称，历史记录缺少名称时保持中性回退。

验证：客户端4文件69项通过，隔离PG 2文件12项通过；服务端构建、工具类型、客户端类型/构建、定向lint和diff空白检查通过。日志`approval-label-*`、`workflow-decision-names-server-tests.log`、`workflow-decision-server-build.log`、`workflow-decision-tools-types.log`。确认无活动运行后重载本地API为PID39762。当前尚未以新的真实运行复验审批通过/拒绝，因此不把协议测试计为浏览器审批闭环。

再次打开原截图对应的真实Office会话，展开创建文档及产物侧栏，普通可见文字检查internalIdentifiersVisible=false；点击“继续修改”显示真实文件名及“版本1”，随后移除引用并清空未发送草稿。未新增运行或改动产物内容。最新截图`session-friendly-files-recheck.png`。本次用户纠正对应的正常界面已修正；完整Session目标仍有前述验收项未完成。

## 真实会话审批通过和拒绝的浏览器闭环

上一轮属于有效进展：修改了展示及审批协议，完成回归和实际页面证据。本轮继续使用同一已保存工作流，在真实画布把审批步骤名称填写为“确认创建测试文档”，使用已有审批人和Office安装，没有增加权限。

通过分支：execution `01a10073-acd5-72f8-b0bf-58490aaca3d4`、run `01a10073-b0c0-721e-b67c-1617bdf593ab`、Session `01a10073-b200-7290-b4e8-bb21a7aa6cae`。在Session回答“继续”，模型实际返回47×53=2491。审批pending时数据库只有一个model调用、没有tool调用；刷新后仍显示准确步骤名称及审批按钮。浏览器点击通过并确认后，06:30:49.559Z存入approved=true决定，06:30:50.271Z才创建Office工具调用，06:30:52.028Z运行成功。实际文件`office-0e3610737b283eb4e0d0d03e25a5b0d109f40f2c` v1、工作流真实文档联调.docx，4269字节；仍是配置中的标题文档，未包含计算表格，不宣称完整报告。刷新后会话保留真实文件卡片及“确认创建测试文档：已通过”。事实`workflow-approval-real-before.json`、`workflow-approval-real-after.json`，截图`workflow-approval-approved-browser.png`。

拒绝分支：execution `01a10076-50f2-72c0-8be1-f7ebdb8c4821`、run `01a10076-53e3-7509-99a4-e7bd22843943`、Session `01a10076-54f2-72c8-998a-4bb91aa11d61`。模型实际返回41×59=2419，随后在会话中点击拒绝并确认。06:32:58.372Z保存approved=false，06:32:58.719Z运行failed；数据库只有model调用，没有文档工具调用，页面无产物按钮。刷新后保留已拒绝状态。将这种已保存拒绝且运行failed的组合显示为“审批已拒绝，工作流已停止”，其他运行失败仍保留原失败提示，不从失败推断拒绝。事实`workflow-approval-real-rejected.json`，截图`workflow-approval-rejected-browser.png`。

本轮UI回归12项通过，客户端类型/构建、定向lint、diff检查通过，日志`workflow-approval-stop-*`。原有依赖direct eval/大chunk提示保留。新增真实运行已终止，无活动运行需要中断。

访问地址限制：尝试在Chrome打开用户提供的100.88.137.67:8080地址时导航超时；curl独立TCP连接检查同样在8秒后超时。当前浏览器证据来自localhost:8080的本地运行服务，不能声称该远程地址已验证。代码检查还发现作者指纹、审批摘要及部分Office预览依赖Web Crypto；非localhost明文HTTP下是否可用需继续验证/处理。当前仍可在本地继续开发，不把网络问题作为整个目标阻塞。

待办仍包含完整纯图节点执行记录、已发布智能体工具/Office路径及上述实际访问地址条件；超时分支按当前保存图显式汇聚到后续文档节点，本轮验证的是人工通过/拒绝，不将其表述为所有超时都阻止文档执行。完整目标保持active。

## 普通 HTTP 环境的摘要兼容与 PDF 阅读复验

上一轮完成真实审批双分支验证，属于有效进展。本轮从实际代码确认：工作流/智能体草稿指纹、审批及事件提交、Office预览文件校验、工作组件操作摘要均直接调用crypto.subtle，在缺少该接口的环境会失败。添加共享SHA-256字节函数，优先使用原生Web Crypto，接口缺失时使用明确锁定的开源@noble/hashes 2.4.0；安装使用官方npm registry并禁用安装脚本。保持所有原有canonical编码、前缀、幂等键及后端校验，不跳过摘要验证；原生接口存在但调用报错时继续报错，不掩盖错误。

回归使用node:crypto独立计算预期值，覆盖空值、UTF-8、百万字节、buffer子视图，原生/无原生两种路径，原生错误传播；沿用后端canonical golden核验智能体指纹，并核验工作流协议字节。Office原生及无原生路径都覆盖6MiB SVG、真实PDF字节、长度不符及摘要篡改拒绝；审批/事件协议、工作组件内容变更和已有组件动作也通过。6文件75项通过，随后PDF交互11项通过；客户端类型/构建、定向lint、diff检查通过，日志`browser-sha-*`。构建仍有原有依赖direct eval/大chunk提示。代码改动仅在客户端，无数据库迁移或API重载。

浏览器刷新真实会话`01a0fdde-226e-735e-94b7-3e835dd7ed05`，打开以前上传的Session-PDF-verification.pdf，两页原文仍正常预览，实际读取2页且可翻页。将后台unsupported能力对应的英文解释转为中文，只读时工具栏称“PDF 阅读工具”；修改页面及文件内批注按钮仍禁用，没有声称新实现PDF编辑。截图`browser-sha-pdf-page1.png`、`browser-sha-pdf-page2.png`。该文件仍为开发者提供的测试夹具，没有新发模型请求或把预览动作当作模型调用。

边界：浏览器复验来自localhost，无Web Crypto路径目前由针对性协议/字节/接口回归证明；用户提供的100.88.137.67:8080此前真实连接超时，不能声称已经完成该地址的端到端验证。本轮没有修改网络、浏览器安全设置或认证权限。完整目标继续active，纯图节点记录、已发布智能体工具/Office及真实远程访问条件继续保留待办。

## 真实节点事件、恢复与 Session 步骤记录

上一目标轮只复查了已修正的展示，没有新增执行能力，本轮按 no-progress 复查后继续补执行记录。参考本地 Codex `859dbe27616c593238bad63be63e13a2d80579d9` 的 `codex-rs/app-server-protocol/src/protocol/event_mapping.rs` 中 ItemStarted / ItemCompleted 对真实开始、完成事件及时间的映射；没有把工作流静态节点列表当作执行历史。

GraphDriver 每次 advance / accept 返回该次实际产生的节点变化，包含准确路径和尝试身份；不在检查点中累积无限历史。GraphRunDriver 将它们放入原有 Run journal，与状态、调用意图共用 commitDriver 的版本/代际 CAS 事务，终态事件同时携带最后的变化。开始、结束、被选择的分支、汇聚、循环和等待节点现在都有实际记录；汇聚要等全部已激活分支到达，循环要等循环真正结束才完成。失败后使用默认值仍保留失败事实；重复或过期回执不产生新变化。

工作流观察接口分页读取固定 journal head，消除原先仅取前 200 项导致后续记录缺失的问题。节点名称和种类来自准确封存计划，执行事实只来自事件或旧调用回执。历史运行没有节点 journal 时仅保留原调用，不追补开始、汇聚或结束。未完成的节点随运行停止显示“执行已停止”，未知外部结果显示“结果待确认”，实际 timeout 路径显示“已超时”，不从整个工作流成功推断每一步成功。浏览器发现等待列表的 nodeRunId 误用待办 ID，已改为保存的 request_key；待办自己的操作 ID、权限与决定协议不变。

Session 的可展开步骤列表使用上述事实，显示可读名称和状态。真实正文、思考和文件仍使用原时间线数据。截图复查发现把记录放在输入区域会挤压正文，已将工作流记录和待办移入同一个可滚动时间线。画布节点悬浮提示去掉节点 ID，连线按钮及分支提示改用可读节点名称，实际连线身份不变。

真实浏览器运行：Session `01a1009b-cb6c-7523-a4a2-157e4cc2c364`，execution `01a1009b-c769-719b-bf6c-c72df9caed38`，run `01a1009b-ca12-71aa-ab43-559e49319a43`。初始仅记录开始完成及问答运行，没有提前显示模型或文件；回答“继续”后模型实际返回 43×61=2623，随后审批等待。修正等待关联时重载 API，同一运行恢复并显示准确等待状态；点击通过及确认后才出现 Office 调用，最终八个实际节点完成。journal 保存 10 项含节点变化的事件、16 个开始/完成变化，没有重复；模型和工具各一个真实调用。文件仍是原工作流配置创建的“工作流真实文档联调.docx”（4269 字节的标题文档），没有声称模型计算表格已写入文档。完成后再次重载、刷新，八项记录仍在。

事实文件 `graph-trace-real-facts.json`；截图 `graph-trace-approval-browser.png`、`graph-trace-completed-browser.png`、`graph-trace-friendly-canvas.png`。初始 `graph-trace-waiting-browser.png` 留存修复前“运行中”标签证据，不作为等待标签正确的证明。新会话普通可见文本检查 internalIdentifiersVisible=false；画布 title / aria-label 未发现原节点 ID。旧 Session `01a10041-86e5-756c-9417-4a64b22a445b` 仍只有模型、文档两项旧调用记录，没有追补其他步骤。

验证日志前缀 `graph-trace-*`：核心 reducer、内存及隔离 PG Run、观察投影及 runtime 四文件 68 项通过；交互/路由两文件 15 项通过，追加等待身份、超时分支、未知结果验证后相关两文件 15 项通过；Session 与状态展示两文件 23 项、画布 52 项、布局相关三文件 31 项通过（这些范围部分重叠，不相加重复计数）。服务端/客户端构建、两侧类型检查、定向 lint、Prettier 和 diff 检查通过。原有 jsdom 伪元素提示、依赖 direct eval 及大 chunk 提示保留。测试数据库使用独立随机 schema。运行完成且确认无活动 Run 后最后重载 API，当前 PID66773；隔离 4313 未改动。

本轮补齐节点记录机制并完成代表性真实工作流验证，不代表完整 Session 目标已全部验收。已发布智能体的工具/Office 路径、真实远程地址条件及完整需求逐项审计仍未完成；目标保持 active。

## 配置标签与会话普通视图复查

进一步去掉已选插件、技能标签的内部 ID 悬停提示，变量配置行也显示实际名称；已选插件使用显示名称，不附加组件键。Session 智能体名称未加载时显示中性提示，不回退到 agentId。旧版空图智能体的单一模型依赖现在能被编辑器正确读取；多个模型依赖或不匹配的非空图不猜测默认模型。实际测试草稿已保存 qwen3.7-plus 和 Office 绑定，尚未重新发布，也没有据此声称工具链已执行。

浏览器再次打开真实完成会话，普通执行项显示“创建文档”，正文保留 43×61=2623 表格，时间线与侧栏显示文件名、版本、大小及操作，没有资源 ID 或 SHA。截图 `friendly-session-final.png`。该证据来自 localhost:8080；远程地址验证仍未完成。五个定向测试文件 54 项通过，客户端类型检查、定向 lint、diff 检查通过，日志 `friendly-final-*`。

另发现现代已发布智能体仍存在明确的运行缺口：lifecycle-service 拒绝非空图 spec，Session 的已安装智能体执行入口仍走该校验。不能删除拒绝后静默忽略图，也不能用旧版空图智能体的成功替代完整验收。图智能体 Session 执行、已发布技能/工具/Office 路径继续保留在目标待办。

## 图智能体节点的多次调用基础

上一轮实际修改配置标签和旧版模型读取并通过回归，属于有效进展。本轮继续处理现代图智能体缺口。参考本地 Codex 同一提交的 `codex-rs/core/src/session/turn.rs`：模型请求与真实工具回执形成后续采样循环，模型需要 follow-up 时不能提前结束整轮。

在原 GraphRunDriver 增加可选 advance 接口；一个节点尝试可以按序产生多次 Call，仍使用原 Run/Call 账本、代际、版本 CAS、调用预算和派发权限。每个调用键从准确节点请求键及序号派生；模型路由检查同步校验序号与账本键，不能借序号换节点、模型或计划。没有引入平行账本或伪造的节点结果。

新增纯函数 nextAgentStepDecision，复用现有 defaultAgentDriver，从准确节点尝试的持久化回执重建模型/工具循环。助手正文、工具调用参数及回执均按实际记录保留；工具明确失败将真实 error 回传模型，unknown 终止节点，不重试副作用。重复工具调用 ID、断序或不匹配的回执拒绝继续。最终输出只能来自无后续工具调用的模型回执。

内存与隔离 PostgreSQL 验证实际 AgentStep 图夹具经过模型→工具→模型三个账本调用，工具执行一次，多个 worker 恢复不重发；节点只在最终回答后完成。另覆盖每次调用计入预算、unknown 停止、明确失败回传、回执关联校验及模型封存身份。四文件回归 74 项通过；补充失败回执与准确 transcript 断言后，核心两文件最终 53 项通过（范围重叠，不累计）。服务端构建、tools 类型检查、定向 lint 通过。日志前缀 `agent-step-*`。

本轮是运行内核基础，测试模型明确为 fixture，不是真实 provider / 浏览器验收。生产 WorkflowGraphExecutionPort 尚未接入 advance，也未放开 lifecycle/adapters 的已发布图智能体拒绝；没有重启 API。下一步必须接入封存节点工具集合、模型参数、技能指令及 Session 历史，再接通发布入口和真实 Office 浏览器链路。不能把这组测试当作现代已发布智能体已经可用。目标继续 active。

## 原截图展示边界再次复核

回到原截图对应的本机会话，展开“创建文档”与产物侧栏：显示真实文件名、版本、格式与已保存统计，普通正文及侧栏未出现资源 ID、SHA 或插件内部标识。截图 `friendly-original-session-verified.png`。没有发起模型请求或改写历史内容。

补齐 Office 回执缺少文件名时的回退：内部文档、资源和摘要字段仍只保留在显式调用记录中；回执里的真实正文、零值和 false 保留，不以泛化成功描述代替。四个展示相关测试文件 36 项通过，定向 ESLint 与 diff 空白检查通过。远程地址连接仍超时，本次浏览器证据仅来自 localhost:8080，不能据此声称远端验证完成。

## 用户再次指出技术标识后的修正

进一步移除普通会话内“查看调用记录”及工具标识入口，后台原始记录仍保留。Office 参数与返回值的文档、资源、摘要及块定位字段不再进入用户展示；正文中的同名字样不做字符串替换。修复了存在文件名时实际正文被文件统计覆盖的问题：Word 段落和已返回文本单独显示，保留工具返回的零值及 false。文档排版元数据不再作为正文 JSON 显示。

工具选择器使用已有操作标题，没有标题时显示操作序号，提交仍传准确操作标识。网页产物预览使用可读版本标签。发送失败对 API 拒绝给出可理解的提示，不直接展示原始错误码。

本机浏览器复核原截图会话，展开创建文档、调用详情及产物侧栏，确认文件名、真实正文和版本可见，普通界面没有原资源 ID、SHA 或插件标识。该历史文件只有标题，不将对话里的计算结果伪装为文件内容。截图 `friendly-session-final.png`。前端相关 6 文件 63 项通过；服务端构建及 graph binding 13 项通过。日志前缀 `friendly-followup-*`。远端地址本次连接仍超时，证据范围为 localhost。

## 已发布图智能体的真实 Word 链路与展示复验

接通现代已发布图智能体的 Session 入口后，使用浏览器发布、安装并选择“Session 文档助手验收”。发布图固定模型、Office 工具和摘要技能。会话中选择该智能体时，输入框已保存的模型及思考参数不再覆盖发布配置；空的参数对象不视为覆盖，非空未经封存的图参数仍拒绝。

真实执行发现 Office 工具说明仍宣称默认创建 PPTX，且 create 示例缺少格式。第一次 Word 请求实际创建了 PPTX，已停止并保留原失败历史。修正工具说明与输入 schema，使模型明确指定 docx/xlsx/pptx；说明 create 只创建初始文件，正文通过实际 compose/transact 写入后 inspect 核对，并给出与服务端实现一致的 Word compose 参数。没有增加工具操作或扩大权限。

真实会话 `01a100e8-9cfb-70e3-a0a9-800e270fe48a` 的第二次运行 `01a100ed-9960-7496-8c3b-ecbc7ea58b95` 已成功经过 capabilities、create、compose、inspect 和最终模型回复。实际文档“Session 已发布助手验收.docx”版本 2 为 4568 字节。直接读取持久化内容并用 DOCX 引擎解析，确认三段分别为“真实执行验收”“第一项：37 × 41 = 1517。”“第二项：文件内容已实际保存。”浏览器通过下载按钮保存的同名文件与独立读取的 `actual-published-agent.docx` 经 cmp 比较完全一致，证据位于 `.local/session-fidelity-20261003/`。

进一步移除补充消息中的运行编号；实际写入审批暴露出的 baseDigest 等字段也加入结构化详情隐藏范围。队列被实际运行接收后清除旧的“继续后处理”提示。历史模型最终正文仍自行写过内部文档编号，因此没有把“结构化展示已修正”扩大为所有模型文字均无编号；补充 Office 工具说明，要求普通回复使用文件名和可读版本，内部定位标识仅用于工具参数，技术诊断按用户明确要求提供。历史正文不做字符串篡改。

本轮定向测试：Office 执行、服务与图绑定三文件 56 项通过；审批展示、过程呈现、输入框三文件 41 项通过；图参数两侧回归分别 14 项和 20 项通过。范围存在重叠，不累计。服务端构建、客户端与 tools 类型检查、定向 lint 通过，日志前缀 `office-contract-*`、`office-approval-*`、`graph-controls-*`、`queue-copy-*`。

多标签调试期间发现后台会话持续占用事件流连接。现在页面隐藏时释放订阅，恢复可见时从原持久化游标继续，服务端执行不受影响。新增测试覆盖初始隐藏、显示、再次隐藏、恢复游标以及没有重新提交消息；useSessionView 九项测试、客户端类型检查、定向 lint 通过（`visibility-stream-*`）。调试连接中断期间的未入库发送未计为成功；随后恢复页面并再次明确点击发送，第三条输入才实际入库。

仍未完成的范围：图路径已把字节校验后的技能指令送入真实模型，但尚未投影对应技能加载事件；图路径的执行中补充消息与非空节点模型参数仍需补齐。远程地址没有验证成功。完整目标保持 active，不以本轮 Word 代表性链路代替全量验收。

第三轮真实读取运行 `01a10101-13d6-7501-8b8e-d8c0bb0cd17b` 已成功：model → inspect → model，共三个已完成调用。最终模型原文只包含文件名、三项核对内容和结论，没有文档 ID、SHA 或插件键；展开“查看文档”可见服务端返回的三段实际正文。证据 `published-word-readback-facts.json`、`published-word-readback-friendly.png`。该结果验证本次模型采样，不承诺所有未来模型输出绝不会提到内部字段。第三条输入只有一次实际入库，先前等待请求未产生重复执行。最后 API PID19482，4313 隔离服务未改动；远端地址再次连接超时。

## 已发布图智能体的技能加载事实与 Markdown 换行

上一轮完成真实 Word 读取、下载及后台订阅释放，属于有效进展。本轮对照本地 Codex `codex-rs/core/src/session/turn.rs` 的 `build_skill_injections` 与 SkillInstructions 上下文注入，补齐图路径缺失的技能加载记录。

AgentRunService 在校验技能字节并完成上下文组装后，只将实际保留在模型 instructions 中的技能 pin 写入该模型调用的 context.appliedSkills；普通循环与图节点共用这一逻辑。Session 从持久化模型调用读取这些事实，并与该运行封存的技能版本核对，之后使用已有 skill.applied 事件投影可读名称。配置列表本身、历史指令文字或工具参数均不能触发技能加载记录。事件沿用运行及技能版本的幂等键、准确调用时间和子任务父项，重放不重复；没有加载证据的历史运行不补造技能事件。技能名称无法获取时显示“载入技能”，不显示内部 ID。

实际浏览器选择已发布的“Session 文档助手验收”，发送给定材料的摘要请求。运行 `01a1010c-0642-71d8-95be-39d59546f766` succeeded；真实模型调用包含封存技能的 appliedSkills，Session 只保存一项 skill.applied。页面显示“加载技能 · Session 摘要真实性联调”，展开说明不含内部编号。模型实际返回事实/材料依据表，缺失项显示“材料未提供”。证据 `skill-adoption-real-facts.json`、`skill-adoption-real-browser.png`，均在 `.local/session-fidelity-20261003/`。

同时修正实际 Word 核对表格中 `<br>` 换行被丢弃的问题：抽取并复用原 AgentMessageContent 已有的 remarkLineBreakTags，在 Session Markdown 中把纯换行标签转为 Markdown break。代码片段不变，任意 HTML 仍保持不可执行，没有开启 raw HTML。

服务端构建、tools 与客户端类型检查、定向 lint 通过。技能投影、生产图节点上下文、Session 账本流三个测试文件 15 项通过；Session 与原消息 Markdown 两文件 24 项通过。日志 `skill-adoption-*` 与 `markdown-break-*`。测试明确使用夹具；上述浏览器运行另有真实 provider 证据。当前 API PID24653，重载前已确认没有活动运行。未改动隔离 4313 服务。

本轮补齐图技能加载事实；图路径执行中补充消息、非空节点模型参数以及完整目标逐项验收仍未完成，目标继续 active。

刷新同一浏览器页面后再次展开处理过程，技能加载项仍存在且没有重复，截图 `skill-adoption-after-reload.png`。实际旧 Word 核对回复中的三项 `<br>` 现在分三行显示，原回复内容未改写；浏览器目视证据 `markdown-break-real-browser.png`。

## 资源与技能详情中的编号遗漏

再次针对用户指出的界面边界检查，发现普通 Office 卡片以外，`session.resource.read/link` 的参数、返回值及活动目标仍可能显示资源编号，`skill.read` 会显示修订编号，技能升级确认直接输出候选、报告和修订编号。本轮在展示层移除这些内部定位字段；资料读取保留实际文本、版本和分页数字，技能读取保留实际指南或列表数量。正文中的 `documentId`、`sha256` 字样不做字符串替换。资料引用不再把整个账本对象显示为结果，实际状态及已有文件通知保持不变。底层回执、权限和调用参数不变。

五个前端测试文件 42 项通过，客户端类型检查、定向 ESLint 与 diff 检查通过。测试覆盖原始正文、零偏移、技能空列表以及升级决定跨会话恢复。浏览器打开截图对应的本机会话，展开创建文档、调用详情和产物侧栏，文件名、实际文档正文、版本与操作均可见；未显示资源 ID、SHA 或插件键。截图 `.local/session-fidelity-20261003/friendly-identifiers-recheck.png`。没有为此次展示修正重新运行模型，也没有改写历史回复。远端 `100.88.137.67:8080` 本次 10 秒连接超时，不能声称远端已验收。本轮只修改前端展示，不重载 API，也不代表其他执行能力已经完成。

## 图智能体执行中补充要求的接收、采样与恢复

上一轮展示边界修正属于有效进展，本轮继续接通图智能体执行中的补充消息。参考本地 Codex `codex-rs/core/src/session/turn.rs` 在下一次采样前读取 pending input 的实现。图驱动将补充内容与准确活动 AgentStep 的请求键一起保存，和驱动状态使用同一版本/代际 CAS。重复 inputId 和相同内容返回原接收事实，不重复追加；内容冲突拒绝。恢复新代际时，尚未完成节点的补充内容随请求键一起迁移。

节点通过已保存模型、工具回执重建上下文。补充消息不更改已发出的模型请求；收到原回答后保留原文，再发起包含补充内容的下一次模型请求。已完成工具回执继续复用。每次模型调用记录准确纳入的补充身份，回放校验内容与已接收记录一致；上下文组装若丢掉补充内容则明确失败，不能伪称模型已收到。API 与独立 worker 均将图运行补充投递给图执行服务。

Session 接收补充消息与模型实际处理分开：图路径只将当前代际、准确节点、成功模型调用及其实际 transcript 能证明的补充标为已处理。若仅投递成功，模型尚未处理运行就结束，收敛为未处理的拒绝状态，不能仅因运行结束就宣称处理成功。原有其他执行路径的事实协议保持兼容。

验证：内存与隔离 PostgreSQL 场景覆盖模型执行中并发补充、丢失 ACK 重放、恢复后只生成一次后续调用、已完成工具只执行一次、错代际/错节点不能充当采纳证据；生产节点测试覆盖实际模型上下文、篡改回执拒绝、上下文丢失补充拒绝；Session 测试覆盖取消前处理与未处理的不同收敛。首组四文件 62 项、检查点与账本三文件 25 项通过；补充两个边界用例后相关两文件 28 项通过（范围有重叠，不累加）。服务端构建、tools 类型检查、定向 lint、格式及 diff 检查通过，日志前缀 `graph-steer-*`。

真实浏览器会话 `01a100e8-9cfb-70e3-a0a9-800e270fe48a`：选择“Session 文档助手验收”，在生成 Word 核对长文时，通过“补充当前任务”要求改成三条简短建议。运行 `01a10127-145b-762b-bed2-dae686062fc7` succeeded，共两个真实模型调用，各一次尝试；原请求不含补充，第二个请求包含补充，最后返回三条建议及用户指定结尾。输入序号 5、6 均 processed；没有工具调用或新建文件，不能把建议描述当作实际文档操作。事实保存为 `graph-steer-real-facts.json`。刷新后消息及最终回复仍在，没有重复。浏览器同时暴露 Markdown 列表标记被全局 reset 隐藏，已在消息区域恢复有序编号和无序标记，原文不变；截图 `graph-steer-after-reload.png`。

API 在确认零活动运行后重载，当前 PID32457；隔离 4313 未改动。浏览器证据来自 localhost，远端条件仍未验证。当前补充投递要求唯一活动 AgentStep，多并行节点仍需明确路由；非空节点模型参数、模型正文面向普通用户的措辞及完整需求逐项验收仍待完成，目标保持 active。

### 红框中的内部标识：再次核对（18:05）

- 在原始“Session 工作流联调”会话展开文档调用及产物栏核对：显示实际文件名、版本、正文和文件操作，不显示资源编号、SHA 或插件调用键。
- 补齐 Office 原生操作的中文名称；调用摘要使用返回的文件名，避免把活动 target 中的定位字段作为用户标题；附件编号也归入内部定位字段。
- 移除仅含内部定位参数时的空“调用详情”，常用文档参数改用中文字段名。
- 正文与表格等独立内容共同返回时保留内容；布局、样式及可编辑状态不重新铺成一张诊断结果卡。原始调用记录保持不变。
- 5 个客户端测试文件、44 项测试通过；客户端类型检查及定向 lint 通过。截图保存在 `.local/session-fidelity-20261003/friendly-office-final-recheck.png`。
- 边界：其他历史会话的模型原文仍可能提到文档 ID，未改写历史模型答复。Office 工具说明已有面向用户时使用文件名的约束，但这不构成所有后续模型输出均合规的保证。远程地址 100.88.137.67:8080 连接超时，本次页面核对在本地进行。

## GenUI 表单隔离、状态恢复与实际提交复验

本轮按现有标准协议链路继续核对（此前已验证的 Chart 和 HTML Canvas 不重复称为新增实现）。A2UI 继续使用官方 MessageProcessor 与 Lit renderer，原始 JSONL 和调用记录保持不变。阅读了本地 OpenClaw 的 `extensions/canvas/src/a2ui-jsonl.ts`；没有扩展新的协议或声称 Canvas 节点 RPC 已实现。

先用回归测试复现三个失败，再修复：

- 同一个渲染器切换到不同界面或身份时，旧表单草稿会覆盖新界面的草稿。现在按查看者和界面重新建立状态，旧异步动作完成后也不触发新界面的刷新回调。
- 已受理动作可能被较晚到达的旧查询或父级旧属性覆盖为可提交。现在拒绝较旧的数据版本，按同一动作凭据保留已经确认的受理、拒绝和处理中状态。
- 普通表单只提交手工编辑过的字段，漏传界面上显示的初始值（包括数字 0）。现在发送显示的初始值与用户修改值。

A2UI 已受理、处理中、失效分别使用对应状态；已受理提示采用普通状态样式，不再显示成红色错误。受理只代表动作被接纳，普通按钮文案改为“已受理”，不据此声称后续模型工作完成。

真实浏览器又发现 `session.surface.publish` 调用详情直接展示 toolCallId、rawArguments 与 surfaceId。该调用现在显示原始请求的只读 A2UI 预览及实际操作名称/有效期，预览使用同一官方 renderer，不加载正式界面的用户草稿，也不能触发动作；记录中的定位字段不再作为结果卡片。协议渲染失败仍显示失败提示，原始异常留在诊断日志，不伪造界面内容。

实际证据：

- 会话 `01a0fdde-226e-735e-94b7-3e835dd7ed05` 的输入 13 请求表单；真实运行 `01a1013e-4c1c-7039-96f0-211a802a5c08` 成功调用发布工具，调用 `01a1013e-83fa-703d-bae9-55147b74fb01` 保存模型原始 JSONL。
- 浏览器把初始文本修改为“请只回复：表单刷新后提交成功。”，刷新后仍保留；点击协议内按钮创建实际输入 14（`01a10144-582e-73d7-bdea-201a55306ab3`）。动作回执 accepted 与该输入准确对应。
- 下游真实运行 `01a10144-678b-77e9-92ff-d0e1ab0d1a2a` 成功，实际模型回复“表单刷新后提交成功。”。重复点击及再次刷新后点击仅显示已有受理提示；数据库最终计数仍为 1 条对应输入，序号仍为 14。
- `genui-lifecycle-real-facts.json` 保存真实调用、原协议、输入、动作回执和重复计数；`genui-readonly-preview.png`、`genui-submit-restored.png` 保存已目视检查的本地真实页面。

验证：5 个客户端文件共 59 项通过，客户端类型检查、定向 lint 和 diff 空白检查通过。新增测试还覆盖过期后已有 accepted/pending 回执不重复提交，以及切换界面后迟到的操作结果。测试中的 Canvas 测量提示属于 jsdom 缺少 Canvas 实现；浏览器图形和表单使用实际 Chrome 渲染。日志为 `genui-lifecycle-*`。

边界：本轮未声称浏览器完成过期后操作测试（该边界由自动化测试覆盖），未补写历史模型答复，也未把只读请求预览冒充新的发布结果。非空图节点模型参数仍在运行端明确拒绝，完整应用的逐项验收及远程地址验证仍未完成，整体目标继续进行。

## 普通文件信息的展示复核（18:35）

针对用户红框再次打开原始工作流联调会话，展开创建文档、调用详情与产物侧栏，确认内部文档编号、SHA、插件调用键没有进入这些结构化展示，真实表格正文仍保留。发现名称和格式仍显示为 JSON，已将 Office 的简单字段改为名称／值列表；复杂内容维持完整展示，原始调用数据不变。

四个客户端测试文件共 43 项通过，客户端类型检查、定向 ESLint、Prettier 和 diff 检查通过。浏览器已确认文档输入使用定义列表，不再显示 JSON；截图 `friendly-user-boundary-current.png` 保存于本次证据目录。远程地址本次连接仍超时，验证范围为 localhost。没有新增模型调用、改写历史正文或声称远端已更新。

## 图节点模型参数与工作流发布插件解析（19:03）

上一轮文件信息展示修正及浏览器复核属于有效进展。本轮接通编辑器已有的节点模型参数，不新增虚构执行阶段。发布配置中的 ModelCall/AgentStep 参数随节点保存到执行绑定，调用时通过已校验的图请求身份选取对应节点参数，经 InvocationContext 到真实 provider 请求。调用输入自行携带的参数不能覆盖绑定。参数被修改，即使重新计算绑定摘要，也不能通过发布配置一致性校验；历史无参数绑定保持原形。

新增封闭的协议字段转换：OpenAI Chat / Ark Chat、Responses、Anthropic Messages、Gemini 使用各自协议字段。零采样值保留；负惩罚按千分值转换；topK=0 按原契约视为未设置；最大输出必须为正数。协议不支持的组合明确拒绝，不静默丢弃或改用别的模型。供应商具体模型仍可能进一步限制参数，不能把协议字段支持宣称为所有模型都支持。现有目录中的 reasoning/speed 参数配置继续使用原校验和编译机制。

参考现有 provider 边界，并核对官方接口：[OpenAI Responses](https://developers.openai.com/api/reference/cli/resources/responses/methods/create)、[OpenAI Chat Completions](https://platform.openai.com/docs/api-reference/chat/create)、[Anthropic Messages](https://platform.claude.com/docs/en/api/messages/create)、[Gemini GenerateContent](https://ai.google.dev/api/generate-content)。本地 Codex 的 API 模块未提供可以直接代替 KeeCo 多协议节点配置的实现，没有声称这些控制是 Codex 原生界面。

浏览器真实操作发现正式发布遗漏了候选插件版本解析，而试运行已有该步骤。发布现在先保存草稿、核对候选行为摘要，使用现有插件选择构建函数解析每个候选的准确插件版本，再进入校验和准入；准备期间草稿改变则停止。插件失效及缺少额外校验的错误给出可读说明，不直接显示内部错误码。

原测试工作流引用旧 Office 版本。浏览器重新选择当前已安装 Office 并恢复 create 操作，数据库确认文档名称/格式参数未改变。候选 `01a10167-e21f-728b-9a31-e51fceb5931c` 已有 1 条真实插件解析记录，结构校验 passed；正式准入仍 denied，原因为 `evidence_missing.safety`。没有创建正式发布，也没有把结构校验冒充 safety 校验。该额外校验要求及其可用执行路径需后续继续审查。

实际运行证据：浏览器在原工作流节点设置 temperatureMilli=250、maxOutputTokens=4096，并使用现有试运行提交“计算 43 乘 29，用 Markdown 表格回答”。Session `01a1016b-75c0-777e-834c-2d34d36a92c9` 对应运行 `01a1016b-7498-757e-a391-1ec13f95ab3d` succeeded，绑定保存准确参数。实际 qwen3.7-plus 返回表格 43×29=1247，工具调用列表为空；其后工作流按预先配置独立发起人工审批，批准后实际 Office create 成功。两次调用均 succeeded。文件“工作流真实文档联调.docx”只含原配置的测试标题，不能声称已写入计算表格。刷新 Session 后回复、审批和产物仍存在，界面没有资源编号、SHA 或插件调用键。事实 `node-parameters-real-facts.json`、已目视核对截图 `node-parameters-after-reload.png`。此处记录的是实际绑定与供应商回复；完整请求字段由下述本地 HTTP 测试观测，未对线上 TLS 请求做抓包。

验证：参数协议、图绑定、内存/隔离 PG 恢复与 HTTP 派发、生产 AgentStep 四文件 44 项通过；增强重新签名篡改用例后图绑定单文件 16 项再次通过（重叠）。既有动态参数与 provider HTTP/SSE 两文件 38 项通过。节点编辑、工作流发布组件和编排页面三文件最终 64 项通过。编排旧测试缺失 useWorkflowApprovers mock、仍期待插件内部键，已按现有接口与可读名称修正。服务端构建、tools/client 类型检查、定向 ESLint、Prettier 与 diff 检查通过。日志前缀 `node-parameters-*`、`workflow-publish-*`。

确认零活动运行后重载 API，当前 PID51841；隔离 4313 服务未改动。本轮浏览器证据仍为 localhost。完整目标继续进行：正式发布额外校验路径、并行 AgentStep 补充消息路由、完整需求逐项验收及远端验证仍未完成。

## GenUI 发布状态与按钮动作一致性（19:25）

上一轮只复核了用户指出的编号展示，未推进新执行能力。本轮先复现并修复两个发布缺口：A2UI 创建后删除所有 surface 仍返回发布成功；Button 的事件没有与服务端已准入动作对应。继续使用安装版本的官方 A2UI v0.9 MessageProcessor、ButtonApi 与最终组件模型，不自建组件协议。空的最终界面拒绝发布，最终保留的按钮事件必须匹配 actions[].actionKey；覆盖前的按钮与已删除界面不充当当前动作，模板按钮同样核对。标准 functionCall 本地操作不被误当成服务器事件。原始 JSONL、消息顺序和实际数据不改写。

历史中已存下的空白或不完整界面在客户端显示可读错误；所有 surface 的根组件与引用关系检查完后才加入页面，避免出现部分界面而无提示。有效协议替换后可恢复正常。参考官方 [A2UI v0.9 协议](https://github.com/a2ui-project/a2ui/blob/main/specification/v0_9/docs/a2ui_protocol.md) 对服务器 event 与本地 functionCall 的区分，并查看本地 OpenClaw extensions/canvas/src/a2ui-jsonl.ts；这是现有 Session 发布边界的修复，不宣称实现 OpenClaw Canvas RPC。

验证先后记录：隔离 PG 测试复现未准入事件仍发布；修正新增测试的语法后，单测复现最终空界面被接受。前端复现空白无提示，随后修正测试环境不支持的 DOM matcher。最终服务端协议、隔离 PG 发布恢复与既有动作处理三文件 23 项通过；前端 A2uiSurface/SurfaceRenderer 两文件 22 项通过。服务端构建、tools/client 类型检查、定向 lint、格式及 diff 检查通过。日志前缀 genui-admission-*；失败日志作为复现记录保留，最终通过以 server.log/client.log 为准。

浏览器真实链路：Session 01a0fdde-226e-735e-94b7-3e835dd7ed05 的输入 15 要求图表与表单。运行 01a1017c-5506-72b9-b1f0-58672506bcb1 succeeded；模型真实调用 session.surface.publish，调用 01a1017e-06a1-703e-87d4-9ed659150804 在浏览器批准后 succeeded。存下的原始协议是 A2UI v0.9，使用 KeeCo Chart 扩展目录；数据确为甲组 3、乙组 7，按钮事件为 session.input。没有把项目 Chart 扩展称为 A2UI 基础组件。

浏览器将输入改为“请只回复：图表表单刷新提交成功。”，刷新仍保留修改；点击协议内按钮生成输入 16，动作回执 accepted 与该输入相符。下游运行 01a10180-ee96-75f3-bb37-fa08ad8616c5 succeeded，真实回复“图表表单刷新提交成功。”。重复点击及再次刷新后点击只显示已有受理提示；最终数据库该文本的输入计数仍为 1。证据 genui-admission-real-facts.json，已目视检查的 genui-admission-after-reload.png 与 genui-admission-chart.png 位于本次 .local 证据目录。图表原始数据在浏览器展开确认是 3、7。反例拒绝由隔离测试验证，没有把测试夹具写入用户历史或伪装成模型调用。

同时追查上轮 workflow 的 safety 缺失来源：createInitialWorkflowSpec 无条件写入 requiredSuites:['safety']，而生命周期服务只有默认 spec-canonical 自动执行，其他套件是外部人工证据，项目没有 safety 执行器。新建模板改为使用现有服务默认的真实结构校验；保留既有工作流、导入配置及候选中显式声明的校验要求，没有补写通过记录、修改历史要求或声称旧工作流已经发布。模板/编排/发布组件三文件 70 项、现有生命周期与 API 发布两文件 19 项通过（workflow-default-validation*.log）。本轮未对新模板进行浏览器创建并正式发布验证；这一步仍待完成。

API 在确认无活动运行后重载，当前 PID67850；4313 隔离服务未改动。浏览器验证为 localhost，远端仍未验收。整体目标仍在进行：新建工作流正式发布的浏览器复验、并行 AgentStep 补充消息路由及全范围逐项验收未完成。本轮真实图表/表单成功不能代替整个 Session 应用验收。

## 正式发布版本进入真实 Session（19:56，续接记录）

浏览器创建“Session 正式发布联调”工作流，配置 Start → ModelCall → End；保存并执行实际结构校验、准入、正式发布。候选 01a10188-ee10-74bc-ad6c-04ec97fdcc5c 的 spec-canonical 校验 passed，准入 approved；发布 01a10188-f672-74ed-b018-4db7b3613f1f，生产运行版本 01a10188-f675-751c-99a6-2263691873f4。旧工作流显式 safety 要求没有修改。

现场发现发布成功后没有正式执行入口，已接通已有生产 execution API。版本列表返回该发布对应的运行版本，启动表单读取不可变 revision 的输入要求并核对身份和摘要；不使用当前草稿。提交前保存准确输入与 deliveryKey，丢失响应、刷新恢复及重试复用同一请求；只在读取到真实授权 Session 后导航。多入口恢复保持原入口；用户之间的未确认请求隔离；无法保存重试凭据时不提交；关闭面板后的迟到受理结果仍可恢复。未把工具配置列表当成实际执行。

浏览器从“运行此版本”输入“计算 31 乘 23，用 Markdown 表格回答。”，真实生产执行 01a1019c-81c0-707f-a479-94a9bede611c succeeded，运行 01a1019c-8514-743b-866e-0e4b5d8bf1e2 succeeded，Session 01a1019c-8611-7002-8af0-4af6e9aa9a81。准确使用上述发布运行版本；数据库只有一条该工作流执行。模型实际返回 31×23=713 的 Markdown 表格，toolCalls=[]。刷新后用户请求、表格和真实工作流节点记录仍在。

启动/发布组件两文件 12 项、生产 API 文件 6 项通过；客户端类型检查、服务端构建及定向 lint 通过。证据 workflow-launch-real-facts.json、已目视检查的 workflow-launch-after-reload.png，日志 workflow-launch-*。刷新丢失响应、重复点击、迟到受理等反例由组件测试覆盖，不声称浏览器模拟过网络丢包。

## 对照 Codex 开源工具与技能边界（20:08）

按用户最新要求核对本地官方 openai/codex checkout，提交 859dbe27616c593238bad63be63e13a2d80579d9，README/LICENSE 确认 Apache-2.0。明确检查：core-skills/src/injection.rs 读取成功的技能正文进入 SkillInjections.items，失败为 warnings；core/src/session/turn.rs 将技能正文转换为 SkillInstructions 上下文。tui/src/history_cell/mcp.rs 以实际 invocation、完成回执、content 和 error 展示工具调用。本轮依据公开 core/TUI 语义进行 React 适配，未声称获得或复制 Codex 桌面界面源码。

纠正 KeeCo 将准备元数据当作工具执行的展示：graph.sealed 和 plugin.applied/execution_binding 收据仍留在原始账本，但不显示为工具调用，也不计入活动数量；skill.applied/prompt_context 以已确认技能上下文信息显示，不包装成工具成功/结果，不计入工具调用数。真实 skill.read 调用继续保留。缺少技能展示名称时不使用内部 skillId 充当名称。移除工具正文上的统一“结果”标题，保留准确原文与复制/换行操作。

浏览器检查真实历史：生产模型会话 01a1019c-8611-7002-8af0-4af6e9aa9a81 不再凭图封存记录显示一项准备活动；文档会话 01a1016b-75c0-777e-834c-2d34d36a92c9 显示一项实际创建文档调用，正文和文件仍保留。技能会话 01a100e8-9cfb-70e3-a0a9-800e270fe48a 的两条真实 skill.applied 事件对应“技能已载入：Session 摘要真实性联调”，没有工具结果卡片。原历史模型正文中的 documentId/digest 等内容没有改写，不能把结构化字段清理声称为原模型文本已去除技术内容。

5 个客户端文件 55 项、服务端活动适配文件 5 项通过；服务端构建、客户端类型检查、定向 lint、Prettier 和 diff 检查通过。服务端测试首次使用旧构建产物失败，重新构建后最终通过；不是补写通过记录。证据 codex-skill-context-facts.json、已目视检查的 codex-skill-context-browser.png，日志 codex-tool-skill-*。确认无活动运行后重载 API，当前 PID3068；4313 未改动。验证为 localhost，远端未验收，整体目标仍在进行；并行 AgentStep 补充输入路由和全范围逐项审查仍待完成。

## 工作流补充消息的真实边界与发布跳转修复（20:46）

纠正上文“并行 AgentStep 补充路由待实现”的推断：当前公开定义语法中 Agent 只允许 Start、AgentStep、ArtifactExecution、Output、End；Workflow 的 Parallel 与 ModelCall 不包含 AgentStep。拓扑要求每个控制输出恰好连接一条边。因此当前单个 Agent 图没有并行 AgentStep，独立子任务属于各自运行；没有新增猜测性的并行消息路由。最初试图构造这种图的测试被真实定义解析器拒绝，相关实验改动已全部撤回。

实际问题是固定工作流运行时，界面允许选择“补充当前任务”，但工作流没有可采纳消息的智能体循环。现在根据加载并校验过的封存计划检查是否有 AgentStep；不支持时，提交前明确拒绝，输入文本保留，用户可改为下一轮。运行时与调度重试也记录明确的拒绝，不继续假装等待采纳。真实 AgentStep 的下一次采样仍支持原补充流程。判断依据是执行计划，不是名称、模型返回文本或界面配置。此处是 KeeCo 现有工作流的能力边界适配，未声称是 Codex 桌面源码或新标准协议。

浏览器还复现了发布启动后的弹窗遮挡：真实会话已创建，旧发布弹窗仍打开；点击弹窗会激活其所属的工作流窗口。现在仅在读取到真实 Session 后关闭发布弹窗，再导航；同一会话只执行一次交接，保留已有请求幂等与恢复机制。真实浏览器复验自动进入会话成功。

真实证据：

- 正式发布运行创建 Session 01a101c0-594d-7338-bdcd-5d947ae08753，实际模型调用 succeeded；模型正文包含 201 至 260 每个整数乘以 107 的 60 行表格，逐行算术核验通过。没有工具调用或额外产物。该次最初尝试补充时遇到前置配置校验错误，后续已将执行计划能力检查提前；不把最初失败声称为采纳。
- 使用既有问答工作流创建真实调试 Session 01a101c4-d757-77ce-86a1-b3c42ed74ec2，运行 01a101c4-d5df-71cf-beda-e7216f677e05 停在真实问答节点。浏览器发送“补充请求：只计算53乘47，保留原来的表格格式。”，明确显示无法在运行中接收补充，文本保留。没有创建 steer 输入，也没有模型收到或处理的假记录。
- 同一草稿改为下一轮，出现实际“队列 · 1”；随后通过浏览器撤回，数据库唯一 advance 输入为 withdrawn、claim=null。停止等待运行后，页面显示“工作流已取消”，运行 canceled，实际调用数 0。没有回答问答、通过审批或创建文档，未伪造任何后续执行。
- 原始事实保存于 workflow-steer-real-facts.json；已目视核对的浏览器证据为 workflow-steer-refusal-browser.png、workflow-steer-queued-browser.png、workflow-steer-stopped-browser.png。

验证：图执行/调度/交付三文件 62 项通过（含内存与 PostgreSQL 图执行）；交付与 PostgreSQL 调度两文件 6 项通过，其中交付两项与前述重复。提交与领域等四文件 49 项通过。发布启动、发布面板、时间线、提交提示四个客户端文件 30 项，以及输入框文件 20 项通过。最后补充的真实 AgentStep 支持能力断言单独重跑图执行测试。服务端构建、客户端类型检查、定向 ESLint、Prettier 与 diff 检查通过。日志 workflow-steer-* 保留实际结果。

API 当前 PID24327，最终数据库活动运行计数 0；隔离端口4313没有改动。本轮浏览器使用 localhost，远程地址仍未验收。整个 Session 的全范围逐项验收尚未完成，目标保持进行中。

## 新会话联合链路与执行正文分组（21:33）

继续核对官方 Codex 公开范围：本地官方仓库和官方 Harness 说明确认 core、CLI、TUI、App Server 与协议公开；未找到完整桌面前端源码。此次 React 展示依据真实事件和公开 core/TUI 语义适配，没有声称复制桌面源码。

浏览器联调发现并修复四处实际使用问题：模型搜索现在跨已加载供应商查找，清空搜索恢复当前供应商列表与错误状态；技能选择只显示真实名称，不拼接 authored 内部键；新会话首次输入受理后，在导航前保存准确的模型、技能和执行偏好，使下一轮及刷新保持选择，不复制已发送文本、附件或资源引用，也不覆盖目标会话已有偏好；Office 修改审批将实际 JSON 命令解析为可读操作与正文，段落定位编号只留在技术原始记录，未知内容和真实原文不改写。模型参数菜单不再显示配置 revision 摘要。

真实联合链路如下，均由浏览器提交、真实模型调用、实际审批及服务端记录验证：

- Session 01a101dc-1965-7148-a333-6e7ebcbb10e3，运行 01a101dc-21cf-75d9-90ab-d77198a390ba succeeded。实际文本规范化插件返回“产品团队 已完成会话联调。 文档团队 正在核对文件内容。”；两次实际 skill.read 分别读取技能列表与具体正文。模型返回四列表格，未提供日期确为“材料未提供”。刷新后中间正文、三项实际工具活动、技能上下文与表格保留。原始事实 skill-plugin-joint-facts.json，已目视截图 skill-plugin-joint-browser.png。首次创建会话预览曾提示缺失流片段，完成后保存回复恢复完整；不能声称首个流片段始终完整。
- Session 01a101e1-1e97-739e-95ff-556d79caf8bb，运行 01a101e1-26ea-7332-b9b0-c007ab3b3983 succeeded。实际 Office create、transact、inspect 后得到 Word 版本 2。浏览器下载“会话完整链路验收.docx”，4592 字节；独立读取 ZIP/XML，标题“材料核对”和三段正文全部准确，下载文件摘要匹配写入回执。摘要仅作验证，不展示给普通用户。事实 word-joint-facts.json，实际下载文件保存在证据目录。
- 同一 Session 的下一轮 01a101e6-07bc-7170-8188-db7284d5f7b7 succeeded，已保留首次选择的 qwen3.7-plus、工具与技能。实际创建、写入及读取“材料核对网页.html”版本 2，2221 字节；保存 HTML 2165 字符，CSS/JS 内联，无外部资源。浏览器实际网页预览按钮从 0 增至 1，已目视截图 html-joint-click-browser.png。
- 同轮实际 session.surface.publish 保存 A2UI v0.9 createSurface/updateComponents；使用 KeeCo Chart 扩展目录，数据产品团队 3、文档团队 7。数据库组件与实际调用输入深度一致，来源调用准确。浏览器实际条形图与“查看图表数据”表格均为 3、7，刷新恢复。事实 html-chart-joint-facts.json、已核对截图 chart-joint-browser.png。不把 Chart 扩展称为官方基础组件，也不把模型选择的图表标题当成额外材料事实。

最后检查联合会话发现产物/交互界面分隔会把准备性正文错放到最终答复区域，并重复显示整次运行用时。现按同一运行跨布局边界的最后真实调用/正文判断答复；准备性正文保留在对应处理过程，产物和图表顺序不变，完整运行用时只在最后实际活动处显示一次。上下文载入收据不充当后续调用，不更改原模型文本。浏览器刷新展开确认“文档创建成功。现在写入标题和正文。”及“写入成功…现在读取已保存版本核对。”均在处理过程内，最后核对表格独立；已目视截图 artifact-process-browser.png。

本轮日志位于 .local/session-fidelity-20261003，前缀 model-search、session-preference、office-command、joint-final、artifact-process。最终七文件 98 项通过（joint-final-regression.log），生产构建及其客户端类型检查通过（artifact-process-build.log），定向 ESLint、Prettier 与 diff 检查通过。首次分组测试夹具误写 artifact 而非实际 artifact_version，类型检查发现后已修正并重新验证；未修改生产协议。构建保留既有 lottie eval 与大包警告。

本轮未重启 API，PID24327；最终数据库活动运行为 0。远端 100.88.137.67:8080 实际连接 5 秒超时，未验收部署。浏览器证据均来自 localhost。供应商列表仍有共享网关名称不完整的既有元数据问题；完整格式覆盖、所有生命周期及全范围逐项验收未完成，目标继续进行。

## 首屏订阅、思考通道与真实正文增量（21:54）

上一轮首次受理后出现缺失流片段提示，源码确认客户端等完整 item hydration 完成才订阅。现改为详情确认权限后立即订阅，在首屏消息与文件读取期间缓冲真实 envelope，完成可见快照后按原顺序应用；已有已提交回复优先，不能用缓冲预览覆盖。缓冲最多 512 个 envelope，超过上限则重新读取事实，临时片段仍允许丢失，不补造文本。撤权取消未完成读取并丢弃缓冲；身份和会话改变仍隔离原回调。初始实时订阅可能从旧历史开始，客户端只忽略相同 policy 下已由实际 projection watermark 覆盖的事件，不能用更高的详情 eventHead 跳过投影落后事件；游标继续采用真实服务端 cursor。

另发现发布执行桥接的 sessionPreviewPort 转发遗漏 contentKind，已原样保留上游 reasoning/text 标记。原生 AgentRunService 转发原本已有该字段，不改变模型内容。查阅官方 Codex app-server request_processors/thread_processor.rs 的 thread/start 自动挂监听逻辑，及项目 Session 契约 §9 的先缓冲后应用、最终回执校正要求；此处是现有 KeeCo HTTP/SSE 的适配，未新增假执行事件或声称使用桌面源码。仍有明确边界：详情权限请求之前已错过的临时帧不会重放，进程崩溃也不能恢复未保存 token。

真实浏览器证据：新 Session 01a10201-34ee-713c-a1e0-e86688401a5b 首次使用 qwen3.7-plus 生成 301 至 400 每个整数乘以 109 的 Markdown 表格，运行 01a10201-382c-73cc-9481-aa49a91fedaf succeeded，仅一项模型调用、toolCalls=[]。保存的正文恰好 100 行，逐行算术核对通过，最后为“表格输出完毕”；供应商真实 reasoning 3945 字符。思考通道展开截图显示从计算到 328 附近增长至 352 附近，当时仍处理中。事实 initial-stream-real-facts.json，已目视截图 initial-stream-reasoning.png、initial-stream-partial-1.png。名称为 body-1/body-2 的早期记录分别是仍在思考与最终完整表格，不能当作表格正文中途增长证据。

为补足正文增量实操证据，同一 Session 再提交 120 条编号列表，运行 01a10205-5d90-776f-a213-4729a130f8fa succeeded。浏览器第一次记录实际正文 11 条完整内容，第二次为 32 条完整内容及未完成的第 33 条，两次均显示正在处理且没有结束语；最后得到全部 120 条及“增量正文验收完毕”。独立将中途可见完整前缀逐条与最终实际模型回执比较，一致；最终各行也与准确请求一致，没有工具调用。事实 body-increment-real-facts.json，AX/截图 body-increment-early、middle、late。已目视检查 middle 截图，不将用户要求的固定句子作为本地生成器或假模型输出：正文来自实际模型回执。

最终刷新浏览器后，100 行表格（加表头 101 行）、120 条正文及两条结束语完整恢复，没有正在处理或缺失片段提示。实际已目视截图 initial-stream-restored.png，原始 AX 同名 txt。证据仍全部来自 localhost，不声称远端部署或所有提供方流式路径已验收。

最终 Session 客户端 25 文件 201 项通过，覆盖首屏缓冲、思考/正文隔离、已提交回复优先、撤权取消、投影落后以及既有会话功能；事件路由与 wire 契约两文件 18 项通过，账本流式取消/失败与保存正文文件 3 项通过（受控提供方，不冒充浏览器实际取消或所有执行桥接路径实操）。前后端构建及类型检查、定向 ESLint、Prettier、diff 检查通过；日志 initial-stream-*。构建保留既有 lottie eval 与大包提示。确认活动运行 0 后重载 API，当前 PID52152；4313 隔离服务未改动，结束时活动运行仍为 0。

本轮完成这部分真实流式修复与验证，未把整个应用目标签收。下一步仍需基于当前源码和实际运行，逐项核对剩余 Office 格式、供应商元数据、多人权限与生命周期、技能获取完整链路及远端部署证据。


## Excel 与 PowerPoint 真实文件及审批目标核对（22:28）

沿现有 Office 工具、真实模型调用和浏览器审批完成核对，没有创建本地模拟产物。本轮补齐展示层的 Excel 工作表和 PowerPoint 元素、段落、幻灯片关联定位字段隐藏；实际文本、数字、公式、段落数组保留，原始技术回执不变。实际命令名称与常用字段映射为可读中文。审批目标文件名只通过同一会话里成功 Office 回执、准确 documentId 匹配取得，不从模型正文、失败回执、其他文件或其他会话猜测。浏览器实际验证待写入审批显示“编辑文档 · 会话演示验收.pptx · 等待回应”。

代码仅把 Office 的 code-only invalid_request 显示为“文档调用参数不符合工具要求。”，更具体的工具消息保持原文；没有断言回执未给出的具体失败原因。内部地址保留供实际调用和诊断使用，未改写模型原文。

实际证据均位于 .local/session-fidelity-20261003：

- Session 01a1020f-0c34-766d-895d-979003e3f45d，Excel 运行 01a1020f-12fe-775e-91fb-65eac99ad66e succeeded。真实 create、inspect、两次 transact（重命名及十二个单元格）与 inspect 得到版本3。浏览器预览工作表“数据核对”，下载4255字节文件；独立 ZIP/XML 核对全部12个单元格，四个公式与缓存值327、763、10、1090准确，摘要匹配实际保存回执。事实 xlsx-formats-real-facts.json；截图 xlsx-values-approval.png、xlsx-live-preview.png。表格格式功能仍有既有不可用提示，未声称所有样式操作验收。
- 同一会话 PowerPoint 运行 01a10215-db24-708c-8c20-25fadc96d4a8 succeeded。实际 create 生成一页；写入第一页后版本2。模型新增第二页时传入 titleAndBody，真实调用返回 invalid_request，该失败历史保留。模型随后使用仅标题的真实 insertSlide 成功，再 setTextBody 写入三项正文，保存版本4。inspect 回执明确两页。浏览器预览两页并分别目视核对；下载12014字节文件，独立读取两份幻灯片 XML，标题“会话真实产物”“核对范围”及所有指定正文完全准确，摘要匹配实际保存回执。事实 pptx-formats-real-facts.json，截图 pptx-live-preview.png、pptx-live-preview-page2.png。
- 从浏览器侧栏选择版本2并下载，实际9316字节，仅第一页及当时正文，摘要匹配版本2回执；证据文件“会话演示验收-v2.pptx”。未替换当前版本4。事实 oldVersionVerification 记录于同一 PPTX JSON。
- 刷新后 Excel 十二行核对表与 PowerPoint 最终核对表、真实思考入口、版本1至4均恢复，无运行中提示。展开实际失败过程及调用后，浏览器显示文件名、真实执行失败状态、可读参数错误说明。截图 office-formats-restored.png，AX同名文件。

未完成事项：实际模型的 PowerPoint 最终正文仍引用了两个截短 slideId 和包内 partName，虽然请求明确要求不输出编号。该段确实来自真实模型，未通过字符串替换改造成假原文，也没有声称所有编号展示已解决。后续需检查真实指令组装和工具指导，使最终回复遵守用户可读要求；本轮只证实结构化 Office 调用展示的定位字段隐藏。无公开桌面前端源码不构成添加任意产物或结果包装的依据。

验证：Session 客户端25文件205项通过，包含新加实际 Excel/PPTX 内容保留、同会话准确目标匹配与错误翻译检查；客户端生产构建、定向 ESLint、Prettier通过（日志 office-final-*）。本轮没有修改或重启服务端，远程地址仍未联调。完整 Session、技能、工具、插件、Office、GenUI、Canvas、多人及稳定流程的逐项验收继续进行，目标保持 active。

## Office 真实指导、跨轮回执和较早文件读取（23:00）

核对发现原生 session.office 描述缺少插件入口已有的用户可读回复指导，并未列出实际支持的 PPTX 布局。现在两条入口共享文件名、版本与内容说明的指导，布局列表直接来自 office-kernel 的 SLIDE_LAYOUTS；不增加 titleAndBody 等猜测别名。此处约束模型下一次真实回复，不改写此前已保存的模型正文。受控文件执行检查采用实际 bullets 布局，核对保存的两页及给定文字。

另一真实缺口是原生调用使用 agent_calls 账本，而跨轮 getCall 只查询 agent_call_correlations。已有 getMessage 支持账本回退，getCall 没有，导致后续模型看不到真正完成的 Office 工具回执。现在在没有对应 correlation 时读取同租户、同会话、非子运行的确切 call；只接受成功、失败、取消的实际终态。有 correlation 时继续以其审批和提交状态为准，不用账本绕过未完成 correlation。工具回执摘要保持上限，并额外保留成功 Office 回执中实际 documentId、文件名、版本、格式和摘要，避免大量预览元数据把文件名截断；API 的只读上下文路径也使用同一适配器。

为避免较早文件随最近二十个工具摘要退出上下文，从已有 Session 产物关联及资源权威 describe 读取授权元数据，提供有界 artifactReferences。定位信息供工具内部使用，不新增用户界面事件，不冒充工具结果或授予新权限。成员输出不能消费 owner-only 关联；历史起点、解除关联、当前输入及未来输入、资源版本权限继续检查。优先较新的实际关联，超出字符预算时记录真实省略数量；被撤销的会话访问拒绝上下文读取。

真实浏览器证据均来自 localhost、Session 01a1020f-0c34-766d-895d-979003e3f45d：

- 修复跨轮上下文之前，读取 PPTX 的运行 01a10230-2df4-7508-b55b-ace5e133cca6 无法取得正确定位，试图 open、错误 inspect 及 create。已通过实际界面拒绝导入并中断，不创建新文件，原始失败和取消历史保留。证据 office-readable-reply-before-facts.json。不能把这次尝试称为成功读取。
- 修复后运行 01a1023a-22d9-75c1-85d6-b1ac734c21d3 succeeded，只有一次实际 inspect、两次模型调用；读取“会话演示验收.pptx”第4版，两页标题和正文准确。最终输出与实际模型最后回执完全相同，不带内部文档编号、哈希、slideId 或包内路径。没有新建、导入或写入。证据 office-readable-reply-facts.json、office-readable-reply-browser.ax.txt、office-readable-reply-browser.png；截图已目视检查。
- 再次只提供较早的文件名，运行 01a10246-8a84-73ab-8d08-cf4c4f0592db succeeded。模型上下文实际包含 Excel 第3版和 PPTX 第4版的权威关联元数据；只调用一次 inspect，正确读取“会话表格验收.xlsx”、工作表“数据核对”。全部12个单元格逐项与实际读取回执核对一致，四个公式结果327、763、10、1090均有 calculated 状态。最终输出与真实最后模型回执一致，不带内部编号或哈希；未修改、新建或导入文件。证据 office-older-artifact-read-facts.json、office-older-artifact-read-browser.ax.txt、office-older-artifact-read-browser.png；截图已目视检查。这次验证指定 A1:C4，未把局部 inspect 冒充全工作簿覆盖。

定向服务端构建、ESLint、Prettier通过。指导及实际文件执行两文件14项通过；跨轮账本、上下文、Office相关五文件34项通过；受理两文件19项通过；新增产物上下文与问题继续、技能预读、steer、子运行及实际 PG 文档执行六文件34项通过。计数属于各次独立检查，包含重叠用例，不相加冒充独立总数。日志 office-guidance-*、office-context-*、office-resource-context-*。确认活动运行0后重载本地 API，最终 PID78934，/health/ready 确认数据库就绪，复验结束活动运行0。远端地址没有在本轮验收，完整应用目标仍 active。

源码依据：官方公开清单 https://learn.chatgpt.com/docs/open-source 列出 CLI、SDK、App Server、Skills 等，没有列出完整桌面前端；App Server 的公开协议 https://learn.chatgpt.com/docs/app-server 可用于核对真实事件和工具调用。未发现公开完整桌面前端源码，不能将此次 KeeCo 适配称作复用桌面源码。两次回复合规成功不等于保证所有模型未来均不会输出技术字段；此前原始不合规正文仍保留。


## GenUI 本地绑定、终态错误和 Canvas 固定版本（23:43）

本轮继续真实浏览器联调，证据在 .local/session-fidelity-20261003。先前真实 GenUI 运行 01a1024e-97ff-779f-a6f2-ce8372eb2603 在模型响应120秒后超时，只有部分思考，没有工具调用或新界面。发现时间线对重复 aggregate agent_message 的过滤同时吞掉了旧版 run.settled 失败通知。现在失败/取消终态保留在过程折叠外，确切 provider_timeout 显示可读超时说明，未知错误仍保留实际消息；部分思考与中断状态不改写。浏览器已复验超时说明，截图 genui-timeout-fixed.png。

GenUI 工具描述从当前安装的官方 basicCatalog 读取组件名称，明确真实 Slider 字段和同一数组数据绑定，未增加猜测组件、step 或 onChange。Chart 仍是 KeeCo 已有扩展组件，不冒充官方目录内置组件。运行 01a1025a-bb0a-738f-8859-4b0da5138153 succeeded，实际 session.surface.publish JSONL 初始化产品团队3、文档团队7。浏览器增量操作把滑块调到5，图表同步为5、7，刷新后仍恢复5、7。数据库读取确认发布组件与调用原参数完全一致、原始数据仍3、7、dataRevision0、动作列表空、surface_action_executions 为0。事实 genui-local-binding-real-facts.json，AX与已目视截图 genui-local-binding-five.png。该次实际最终回复仍含 /rows、min/max/value 技术字段，原文保留；已加强后续工具回复指导，但尚无新的真实发布证明所有后续回复遵守此指导，不将其宣称为问题完全解决。

Canvas 编辑运行 01a1025e-faa9-7148-9709-4e4b46475abf succeeded。真实 inspect 读取材料核对网页.html 第2版，随后两个 replaceSourceText 放入同一次 transact 被实际引擎拒绝，失败历史保留。模型恢复为两次单独 transact，分别依据实际回执的第2、3版修改，保存第4版，最后再次 inspect。独立源文本比对确认仅按钮文字“增加一次”→“增加两次”与 count++;→count += 2; 两处变化，其余正文、样式、团队3/7、计数初始0完全相同，没有新建、导入、发布其他界面。最终两句回复与实际最后模型回执一致，无内部编号或哈希。事实 canvas-version-edit-real-facts.json。

浏览器实际固定版本预览验证：第4版0→2、第2版仍0→1，截图 canvas-version-four-click.png 与 canvas-version-two-click.png 均已目视；刷新后的第4版重新以0初始化，真实失败和成功调用、最新最终回复、GenUI试算5/7恢复。AX为 canvas-genui-restored、canvas-version-four-restored、canvas-real-history，最后历史截图已目视。预览点击不被冒充文件写入或服务端动作。

根据实际 TextFormatEngine.apply 限制，Office 插件与原生入口共享 SOURCE_EDIT_GUIDANCE，说明一次仅一个精确替换，或1至100个同一已读取源版本上的范围补丁；单处替换连续操作必须使用每次新回执的版本与摘要。未改变引擎契约或增加替换别名。

客户端共享 Office 工作区及路由查询参数已有同时发生的改动，本轮测试适配真实接口，并核对可用工作区打开同一文档、固定HTML预览，以及新会话保留面板查询参数。Session 客户端最新26文件212项通过，定向GenUI服务端4文件21项、动作2文件18项通过；最终A2UI及实际PG动作2文件17项通过，各轮用例重叠不相加。Office源编辑及执行相关4文件30项通过。前后端构建、定向ESLint、Prettier与diff检查通过；既有客户端大包/lottie提示保留。日志 genui-binding-*、canvas-source-guide-*。

确认活动运行0后重载本地API，同一时刻有另一启动进程88400已取得运行权；本次重复进程88401被 runtime_owner_present 拒绝，未绕过运行权锁。实际4310监听PID88400，health/ready确认数据库就绪。随后原用户Session出现另一活动运行01a1026c-0380-76cd-85cb-25dad3fa3d70，本轮未中断或再次重载；4313隔离服务未改动。浏览器证据仅来自localhost，远端部署仍未验收。完整技能获取/安装/升级与会话消费、多人权限生命周期、供应商元数据及其余全应用验收继续，目标保持active。


## 技能入口、登录边界与真实版本读取（2026-10-04）

在实际桌面应用商店中补上已有的技能目录、发现、已安装入口。技能详情的“在会话中使用”现在带入确切技能与版本选择，不再只复制含内部键的提示词。普通卡片和详情去除激活键、版本编号标识的复制入口与安装回执定位字段；缺少对应本地技能或版本时显示不可使用，不把远端安装记录当成可用技能。

浏览器发现两处入口缺陷：桌面嵌套数据路由中的相对查询导航会返回桌面，改为使用当前实际 pathname；原生 /api/v1/skills/hub 路径漏接统一会话认证，导致有效 Cookie 无法形成 sessionPrincipal 并错误触发登录失效。已把 /api/v1/skills 纳入原有保护前缀，不改变认证与授权权限。来源未配置的明确 404 仅在来源列表界面显示“尚未配置任何技能来源”；其他错误仍展示真实失败。

新会话无产物引用时，artifactPrefill?.sessionId 与空 sessionId 相等，导致技能和提示词预填被空引用覆盖。已要求实际引用存在后再判断所属会话。输入区显示已选择技能的真实名称并可移除；显示选择不代表读取、载入或执行。移除会清除原有选择存储，后续受理不再携带技能；固定版本选择仍由服务端重新验证。

本轮真实浏览器运行使用已有 qwen3.7-plus：Session 01a1028d-3378-735c-843c-1aec158ea7f0，Run 01a1028d-38bb-7472-9a6b-6a769a525d77 succeeded。封存技能版本 01a0fdec-730e-7058-ae45-b3571a0a8ee9 与技能详情实际 latestRevisionId 一致。真实账本包含成功的 skill.read 和 skills-admin.get_skill_revision 两次调用，最终模型正文按给定材料返回四行 Markdown 表格及材料依据。刷新后表格、技能选择和实际活动记录保留；没有把未配置的远程技能来源说成已安装。

展开实际版本读取又发现默认结果区展示完整 revision JSON，包括内部编号与摘要。仅对真实 skills-admin.get_skill_revision 结果提取回执中实际存在的 instructionTemplate；正文逐字保留，即使正文谈及 id 或 sha256，也不做字符串删除。没有指令正文时只展示回执实际提供的版本与撤销事实。原始执行回执与技术展示模型保持原值，未改写模型回复、存储结果或工具身份。普通活动行明确为“读取技能版本”。

证据位于 .local/session-fidelity-20261003/：skill-launch-real-facts.json、skill-hub-discover-unconfigured.dom.txt/.png、skill-detail-friendly.dom.txt/.png、skill-selected-in-session.dom.txt/.png、skill-launch-real-result.dom.txt/.png、skill-launch-refreshed.dom.txt/.png、skill-revision-readable.dom.txt/.png。截图已目视检查。前次误以未配置命名的截图实际是登录失效，已改名 skill-hub-login-expired-before，不以错误截图证明来源状态。

实际配置尚无 Skill Hub 来源，匿名访问 linkee.ac.cn 在 TLS 建连阶段失败；本轮没有添加猜测来源、绕过 TLS、制造远程包或宣称远程获取/安装/升级完成。完整应用目标仍 active。确认没有活动 Run 后通过现有 launchagent 重载 API，实际监听 PID 98283，/health/ready 确认数据库就绪；远端地址不属于本轮验证证据。

最终当前工作区验证：客户端相关34文件326项通过；接口认证与 Skill Hub 路由两文件23项通过；API构建、客户端生产构建、定向 ESLint 与 Prettier 检查通过。共享工作区在验证期间同步修改时间线和产物组件，曾出现22项时间线失败、随后5项产物失败及构建不匹配；未覆盖这些改动，待其更新后以最后日志 skill-final-workspace-tests.log 和 skill-final-client-build.log 为准，保留此前失败日志。

## 本地技能记录、固定版本与恢复显示（2026-10-04）

继续按执行交接的 US-SH09、SH14、SH16 检查实际获取后链路。发现组合根在来源列表为空时同时禁用了本地 acquisition 服务，导致已安装、历史和使用事实接口错误返回来源未配置。删除这一远程来源前置条件，本地服务仍由现有 SkillService、发布服务和 PgSkillHubStore 组成；远程 clientFor 在来源为空时继续返回 null，来源与查询接口保持明确拒绝。未新增远程来源、安装回执或使用事实到实际用户数据库。

安装列表原先只检查技能 active 和存在 revisionId，未读取安装时的实际版本。现在从同租户 SkillService 读取确切版本并核对所属技能，返回真实 ready/needs_resolution 与 revoked；普通界面不展示定位编号或哈希，撤销版本明确标为“版本已撤销”并禁用使用，缺失、不匹配或未就绪版本也不可使用。仅吞掉明确的 skill_not_found/revision_not_found；数据库故障原样失败，不伪装成技能缺失。发现页的可使用安装索引同样检查确切版本，按来源隔离，并保留最新有效安装，不被旧安装覆盖。

新版本发布不自动替换旧选择，也不意味着旧选择失效。输入区仅对已知失效的技能或同版本撤销/未就绪提示重新选择；目录版本变化时如实提示有新版本，本轮保留原固定版本，提交时仍由既有受理权限验证。普通详情抽屉删除 Manifest 哈希与内部操作/依赖定位元数据，展示授权资产 API 返回的实际指令正文；v1 内联正文直接呈现，正文中的 id/sha256 字样不删改。该抽屉验证来自组件测试，实际桌面入口仍使用已有独立详情页。

新增 tests/api-skill-hub-local.pg.test.ts 使用一次性 schema 和临时资产目录，实际 buildApp 与 Cookie 认证组合根验证：无配置来源时来源接口明确 404，而已安装、本地历史及使用事实可读取；升级后旧安装 pin 不变，撤销后返回真实状态。安装回执为明确的受控测试夹具，不是远程安装证据；测试结束关闭应用并删除该隔离 schema。真实用户数据库安装记录仍为空，浏览器“已安装”从 Skill hub acquisition is unavailable 恢复为符合实际的空状态，未编造安装成功。

已有真实技能 Session 01a1028d-3378-735c-843c-1aec158ea7f0 重载后恢复模型原始英文思考、两次实际技能调用、工具返回的指令正文与四行最终 Markdown 表格；本轮未发起新模型运行或改写原回执。共享前端同步修改曾出现 parallel 未定义的渲染异常，当前源文件补齐后重新加载成功，并以最终浏览器状态核对。证据：skill-installed-no-source-before/after.dom.txt/.png、skill-local-restored-process.dom.txt/.png、skill-local-restored-reasoning.dom.txt/.png，截图已目视检查。

用户最初的 100.88.137.67:8080 地址本轮出现浏览器连接超时；同编号在本机入口显示无权访问，不能声称原远程会话已复核成功。过程记录分别保存在 original-address-timeout.dom.txt 和 original-session-local-access.dom.txt。期间一次新建数据库连接也短暂超时，随后按实际 API 配置重新连接确认无活动 Run，才用既有 launchagent 重载；/health/ready 最后确认就绪。远程获取、安装、升级以及全部应用验收仍未签收，完整目标 active。

最终验证：后端七文件166项通过（skill-local-delivery-api-tests.log，包含实际隔离 PostgreSQL 组合根与受理/固定版本权限检查）；客户端 Session、技能与桌面回归29文件299项通过（skill-local-session-regression-tests.log），四文件86项检查是其子集，不累加。当前 API 构建及客户端生产构建通过（skill-local-delivery-server-build.log、skill-local-current-client-build.log）；定向 ESLint、Prettier 检查通过。保留首次旧接口预期失败以及共享前端中间构建/渲染失败记录，不将中间失败冒充最终通过。
