# Cordis Office 在原协作页的现场验收（2026-09-23）

## 环境与边界

- 原始 `src/client` 页面，先在内置浏览器、再按要求在 Chrome 实际操作；未用测试脚本替代 UI。新 API 运行在临时隔离 PostgreSQL schema 与本地临时制品目录。
- 模型端是本地确定性 OpenAI-chat 协议夹具，只决定发起 `collaboration.office/create`；Document 存储、Cordis 插件、执行账本、授权与浏览器页面均为实际应用组合。
- 未重启或修改正在使用的 `127.0.0.1:4310` 进程。最初的临时实例为 `127.0.0.1:57217`；后续每轮验收使用各自的隔离端口、schema 与制品目录，实例退出后仅清理自身数据。
- 未通过 Agent 编辑页“添加插件”选择或发布 Agent；原生协作路径在租户 Agent 插件安装之前已有 PostgreSQL 集成验证。

## 页面观察

1. 登录后在原协作页发送“请创建一份协作演示文稿，保留完整调试证据”。
2. 页面显示 `collaboration.office` 的一次性工具授权；展开可看到本次调用的 `operation=create`、标题与主题，凭据字段不展示。
3. 批准后页面显示调用 ID `01a0ceb8-eff2-7011-9afe-5ece0c31dfcc`、能力、操作、`succeeded`、尝试次数 `1`、执行耗时。
4. 展开执行详情显示 Document ID `office-a1703cd9dea28c47ef81cf353a29c2bc0d25e258`、版本 `1`、SHA-256 摘要、`pptx` 格式，以及 Cordis 插件 `keeco-office`“装载已完成、释放已确认”。这些值来自持久调用结果投影，不是模型回复文本。
5. “成果”计数为 `1`，列表显示 `协作现场文档.pptx`；打开后原文档工作区显示 1 页 PPTX、标题、预览与下载操作。

首次页面运行发现 Office 创建未保存 PPTX 来源文件名，导致成果显示“未命名文档.pptx”、预览标题为空。修复后使用新临时 schema 重跑，页面名称和预览标题均正确。

## Chrome 实际写入与协作调试复核

- 在新的隔离实例 `127.0.0.1:65353`、schema `office_browser_ad08c7e31399d5c0` 的原协作页，通过输入框提交一页 PPT 请求；未触碰 4310。调用 `01a0cef4-2b16-768c-8f9a-91e33afea699` 先停在一次性授权，页面展开的参数为 `collaboration.office/create`、主题 `business`、标题 `协作现场文档`。此标题由本地确定性协议模型夹具返回，并未忠实采纳请求中的标题；这是模型夹具限制，不应归功于插件。
- 仅批准这次调用后，原协作页显示 `succeeded`、尝试次数 1，并在同一调用卡片内显示触发模型调用 `01a0cef4-2ad3-75b5-b432-a7a3fa3535bf`、Document ID `office-ea8c7f35e609313c276124c782567578cc2fe4d0`、v1、`pptx` 摘要，以及 `keeco-office` 装载完成、释放确认。模型关联来自同一 run/task/generation、前一模型轮次和模型回执中的精确 tool-call ID；不显示提示词、响应或密钥。
- 成果列表有 `协作现场文档.pptx`，在原 Office 预览中实际打开为一页 PPT。随后直接在 Chrome 的原编辑器把标题写成“Cordis Office 现场验证”，正文写入三行“协作场景真实文档接入 / Cordis 插件按调用装载与释放 / 模型决策 → Office 工具 → Document 版本回执”。重新加载同一协作后，页面显示 v3，标题和三行正文均在幻灯片上可见，证明不是只生成模型描述或空成果。
- 两次原编辑器保存后，预览停在“正在渲染幻灯片”，手动重新加载后 v2、v3 均可正常打开。这里仍有编辑后即时预览卡顿的待调查点；不能把“重载后可见”说成“即时预览稳定”。隔离实例保持运行，Chrome 标签已作为交付页面保留。
- 新的关联投影回归在 `tests/person-document-execution.pg.test.ts` 中通过；这条测试只补充精确配对和泄密边界证据，真实写入/预览证据来自上面的 Chrome 操作。
- 2026-09-24 完成的整轮 `npm run check` 退出 0：lint、严格类型检查、后端 316 文件/3574 项通过（32 项跳过）、原前端 390 文件/2988 项通过、生产构建及 Prettier 均通过；`npm run frontend:check` 也确认三份冻结契约文件未变。这是代码回归结论，不替代 Chrome 验收，也不关闭即时预览和其余格式的缺口。

## Chrome 真实 Word 编写与导出（2026-09-24）

- 在隔离实例的原协作输入框要求创建 DOCX。页面出现 `collaboration.office/create` 一次性授权；批准后调用 `01a0cf0c-d812-74db-9a9d-0062d3a2c0b9` 成功。执行详情显示触发模型调用 `01a0cf0c-d7ae-7288-a6fd-523442e172e6`、Document `office-a6ba1af229eb7aa6ea25ed8c6f96245ba0ea2b78`、格式 `docx`、Cordis `keeco-office` 装载和释放。模型依旧是隔离实例的确定性协议夹具，而不是生产供应商。
- 原协作“成果”出现 `协作接入验证文档.docx`。首次在 Word 工作区填写模板空段落时，页面报 `Bad Request`，实际 `transact` 返回 `document_invalid`，Document 仍为 v1。用同一引擎的 `report` 模板重现到 `XML attribute is missing '='`：空的成对 `<w:p></w:p>` 被当作自闭合标签改写。`packages/office/src/docx-format.ts` 改为检查真实 `/>` 字节，并增加空段落回归。
- 重新构建并在新隔离实例由 Chrome 再次发起协作、批准调用、打开成果。实际写入“背景与目标”“主要进展”“风险与问题”“下一步计划”四个空段落，每次自动保存均形成新修订，最终 v5 显示“已保存”。关闭并从成果重新打开后四段内容仍在；`inspect` 返回 v5，p3/p5/p7/p9 正文长度分别为 108/136/116/89 字符。
- 同一 v5 文档在原页面点击“下载”暴露第二个问题：“导出未返回可下载附件”。Office 服务实际发布了附件，但 HTTP 信封把 `attachmentId` 留在 `result`，原编辑器只读根字段。`apps/api/src/office-invoker.ts` 现把真实附件 ID/文件名投影到根字段，同时保留 `result`；加入 HTTP 导出和附件下载回归。重新构建的新 Chrome 协作实例再次创建、编辑 DOCX，点击“下载”后没有错误；直接从完整 v5 文档导出并下载到本地得到 6227 字节的真实 DOCX（SHA-256 `4f60c1dd0879e59402fea52cde00073927bc248ef737d8be2bd71a633dd6e86d`）。
- 离线视觉核验：DOCX 经打包渲染器输出一页 PDF/PNG，文字提取完整；该机器的 LibreOffice 字体映射把“宋体”显示成方框，不能据此断言版式合格。macOS Quick Look 对同一 DOCX 的缩略图显示中文标题、四个小节及正文完整、无截断和重叠。LibreOffice/Quick Look 仅用于验收图像，不属于 KeeCo 运行时。
- 整个浏览器操作使用原 `src/client` 页面，没有替换 UI、创建模拟成功结果、修改既有 4310 服务或切换生产模型。三个隔离实例按阶段使用不同 PostgreSQL schema；它们共享同一主机的浏览器会话 cookie，跨端口交替操作会使旧页面显示“登录已过期”，重新登录后持久协作和文档仍可访问。此处不作为 Office 插件授权问题归因。

## 代码与检查

- API 与独立 worker 的 PostgreSQL 集成覆盖原生协作 Office 创建、持久调用、成果投影、作用域释放；独立 worker 验证时发现目标表重绑覆盖了原生目标，已调整目标顺序并重测通过。资源投影回归也已改为原生协作调用并通过，保留重启修复、人工元数据、伪造回执拒绝与提案确认检查。
- 后续 Cordis 生命周期复核发现关闭作用域时，计算 worker 曾与已接纳调用同时开始释放；一个在授权后才进入计算的文档创建因此失败。现改为先停止接纳、等待在途调用结束，再处置 worker 并确认释放。新增确定性回归先复现 `compute host is disposed`，修复后与原生协作/API 集成共 9 项针对性测试通过。
- 生命周期修复后的首轮 `npm run check` 通过 lint、类型检查及 3570 项后端测试，但有 1 项 API 覆盖账本失败：已变动的旧协作路由文件造成 13 个纯行号定位漂移。使用仓库的账本同步命令保留人工注释并更新定位后，覆盖账本与 Cordis/协作目标共 42 项测试通过。
- 第二轮 `npm run check` 仍退出 1：后端 3569 项通过，4 项失败（3 项并行 ID/网关行为检查，1 项新一轮 gateway 路由定位漂移）。随后单独执行的构建和 Prettier 检查通过。前端全套 2987 项通过、1 项 `OfficeStructuredEditors` 5 秒超时；同文件隔离重跑 21/21 通过。此结果不能被写成全仓绿灯，也不证明该编辑器在负载下稳定。
- 单元测试验证无协作关系时拒绝调用、重试沿用同一 Document 幂等键、Agent 发布绑定不能冒用原生能力、基础设施错误不会向协作投影泄漏原文。
- `npm test` 全量后端回归通过：316 文件、3567 测试通过，3 文件/32 测试跳过。本次目标 4 文件 9 测试通过。`npm run lint`、重新执行的 `npm run typecheck`、`npm run test:client`（390 文件、2988 测试）、`npm run build`、`npm run format:check` 均通过。一次串联的 `npm run check` 在并行新增的 `tests/model-catalog.test.ts` 类型错误处提前中止；该错误随后消失，所有检查阶段已分别通过，但未再次耗时重跑串联命令。
- 最终重新完整执行 `npm run check` 已退出 0：lint、架构检查、严格类型检查、后端 317 文件/3580 项通过（3 文件/32 项跳过）、原前端 390 文件/2988 项通过、服务端与原前端生产构建、Prettier 均通过。此前一次全量执行中的 PostgreSQL 测试失败来自测试期间源码与已有 `dist` 不一致；强制重建后，相关 55 项回归和最终整轮均通过。`npm run frontend:check` 的三份原前端契约快照也未变。以上自动检查与上面的 Chrome 实测是独立证据。

## Chrome 原文档与代码验收（2026-09-24）

- 在新的隔离实例 `127.0.0.1:61084` 的原协作页，要求真实创建 Markdown。授权面板显示 `{"arguments":{"title":"协作接入验证笔记","format":"markdown"},"operation":"create"}`；仅批准该调用后，页面展示成功调用 `01a0cf34-e19c-72e3-a700-f93277f3dc65`、触发模型调用 `01a0cf34-e13a-773d-838f-d0c5c914f4e5`、Document `office-99f3e38f52c1a3fffa46ab05e741d4da119f62fc`，以及 `keeco-office` 装载完成、释放确认。在“成果”打开 `协作接入验证笔记.md`，实际写入标题、列表和结论，保存后文档工作区版本为 v2；关闭再从成果打开，96 字符/7 行正文仍在。原页面“下载”操作未报错。
- 在相同协作追加 TXT 请求时，隔离模型夹具错误地扫描历史轮次中的“Markdown”，授权面板因而显示又一次 Markdown 创建。该调用在执行前被拒绝，没有生成错误格式文档；随后把夹具改为只读取最新用户请求。这个错误属于验收夹具，不属于生产 Office 参数解析。
- 修正夹具后，在隔离实例 `127.0.0.1:61642` 的原协作页创建 `协作接入验证文本.txt`，授权面板明确为 `format=text`，调用 `01a0cf37-a34c-719f-8435-c0440498c4e6` 成功，成果中实际写入五行纯文本并保存为 v2。紧接着在同一协作创建 `collaboration-office.ts`，授权面板明确为 `format=code`，调用 `01a0cf38-5726-750c-8612-0c9c2b4b4029` 成功；页面展示模型调用 `01a0cf38-56da-7237-badd-d41ab10eb6fc`、Document `office-182e23756f213247e0eebdb1364cbb74650a5874`、Cordis 装载/释放。原代码编辑器写入一个 TypeScript 函数与调用，保存为 v2，关闭后从“成果”重新打开，164 字符/6 行原文仍在；页面“下载”未报错。
- 三种格式均由原 `src/client` 的协作输入、一次性授权、成果与原文编辑器完成，不是通过测试脚本创建。模型仍是本地确定性协议夹具。现场还发现：原编辑器的文档版本对比显示 v2，成果详情却仍标记来源 v1；资源条目目前保留创建调用时捕获的 source 版本，后续人类 HTTP 编辑没有同步到协作资源投影。正文并未丢失，但“成果版本”与实际当前 Document 版本不一致。应明确产品语义并修正展示/同步，不能把这一点算作完整的成果版本验收。
- 随后审计 XLSX 计算内核发现与上一轮 DOCX 空段落同类的空标签误判。`packages/office/src/xlsx-format.ts` 现用解析节点的 `end === openEnd` 区分真实自闭合标签与成对空标签；新增回归覆盖空 `sheetViews`、`cols`、`sheetData`、`mergeCells` 和空行上的实际编辑。聚焦 XLSX 23 项通过。XLSX 公开描述符仍为不可用，不能把内部回归写成协作表格验收。

## 未覆盖

此现场验收了无 Agent 分支的协作 PPTX、DOCX、Markdown、纯文本及代码的创建、实际编辑与重新打开，其中 DOCX 另有导出字节和视觉核验；不证明 XLSX/PDF、复杂编辑、失败重试的页面细节、带 Agent 分支的协作路径或生产 4310 实例已经切换。PPTX 编辑后的即时预览仍有卡顿，协作成果的来源版本尚未跟随人类编辑同步；旧实例的 DOCX 页面下载保留修复前代码，新实例下载已在 Chrome 重测。临时模型夹具不证明真实供应商的工具调用质量。

## 已登录真实模型与 5173/4310 协作验收（2026-09-24）

- 在用户已登录的 Chrome `http://localhost:5173/` 上，协作 WebSocket 原先一直显示“正在连接”；同一账号直连 `http://localhost:4310/` 立即“已连接”。API 的同源升级校验要求 `Origin` 与 `Host` 相同；Vite 的 `changeOrigin: true` 改写了代理请求的 Host。`src/client/vite.config.ts` 保留浏览器 Host 后，重新加载 5173 显示“实时连接：已连接”。没有放宽 API 同源校验。
- 手动在“本次协作的插件”加入目录项 `KeeCo Office` 后，真实消息直接收到 `selected plugins require a published Agent`，未执行模型。目录项走的是发布 Agent 插件计划；这与协作原生 Cordis 能力 `collaboration.office` 不同。移除这个手动选择后，直接从协作输入框发送，真实模型 GLM-5.2 调用了原生能力。界面把同名条目放在该选择器里，仍会误导用户。
- 首轮模型依次传入不受支持的 `filename`、`slides`、`name` 等 create 字段，两次执行返回 `invalid_request`，后续错误调用被拒绝/取消。`create` 的实际合同仅接受 `title`、`format`、可选 `theme`，但通用工具 schema 原先仅写 `arguments: object`。随后在同一真实协作中明确合同，第二轮完成 `capabilities → create → inspect → transact → inspect`，每一步均有独立调用 ID、一次性授权、执行状态和耗时。
- 第二轮创建调用 `01a0cf51-a8da-754d-bd6d-9fe4a8f90d42` 仅带 `{"title":"协作真实写入验证","format":"pptx"}`，成功创建 Document `office-14c964af35cac160c1520482f5a77a04ffd4f6e0`。`transact` 调用 `01a0cf52-e619-744f-b545-3d6c45d8a282` 基于 v1 digest，在实际 slideId `d4a352c6-5427-5dcb-b5cc-b6fdc6e92305` 写入 `insertTextBox`，成功保存为 v2。最终 `inspect` 调用 `01a0cf53-5fd0-72ac-bb4b-1a871cc94933` 成功；模型回复的 v2 digest 为 `88107de707feae5483cc64a73a32db3c02a80ae97e147950fc86ed791f214605`。
- 不只相信模型回复：“成果”列表实际出现 `协作真实写入验证.pptx`；从成果点“打开”，原 PPT 编辑器显示 1 页、v2、已保存，并在 Chrome 渲染出标题“协作真实写入验证”和正文“这页由 KeeCo Office 在协作中写入并保存。”。成果详情的静态预览却显示“此版本暂无预览”，与可打开的文档预览不一致。
- `packages/execution-plane/src/collaboration-office.ts` 的工具说明现明确 create 的字段和 `inspect/transact` 顺序，以减少上述模型猜参；本次现场运行的 API 在修改前已启动，现场成功依赖第二轮用户提示，不能将它记作新说明上线后的模型验收。聚焦目标测试和 XLSX 回归共 28 项通过；全仓检查仍需重跑并处理 XLSX 尚未接通的辅助函数 lint 问题。上述真实操作发生在用户本地服务、用户真实账号和真实模型，区别于前述隔离模型夹具。

## 同一真实协作中的 DOCX 写入（2026-09-24）

- 在用户已登录 Chrome 的同一协作 `01a0cf4c-fdb2-77cf-89e7-b7f08589adda`，直接向真实 GLM-5.2 发送两节 DOCX 写入请求。页面逐次展示一次性授权、调用参数、调用 ID、状态和 Cordis `keeco-office` 装载/释放，未通过脚本代替模型决策或文档写入。
- `capabilities` 调用 `01a0cf5e-8850-750f-be51-cd16e5178f54` 成功；`create` 调用 `01a0cf5e-f03b-741a-8754-8ae8761a9408` 参数为 `{"title":"协作接入验收记录","format":"docx"}`，成功创建 `office-7c02cba2c9dcc6e84f730ac28086d7de33074e7a` v1。
- 首次 `transact` 调用 `01a0cf5f-7a45-746a-8e8e-e94e1ae728e5` 失败，页面只返回 `invalid_request`。展开授权内容可见模型在 DOCX 的 `insertParagraph` 命令中沿用了 PPTX 的 `clientRef`；Word 命令不接受它。模型随后 `inspect` 当前文档，去掉该字段，调用 `01a0cf60-30a7-755f-8bb4-e88e3ac583bf` 写入“验收范围”至 v2，再调用 `01a0cf60-94af-739c-9bf2-0adb64e82513` 一次写入三段至 v3。最终 `inspect` 调用 `01a0cf61-5cd6-7297-96e8-0e998c2ed10e` 成功；模型报告 v3 digest `581adf54688c9d7ec375fd85cb495c28073ac0878d696952697580688d334fd7`。
- 独立于模型回复，从“成果”列表打开 `协作接入验收记录.docx`。成果详情直接显示标题、两节标题和两节正文；Word 编辑画布也逐段显示 p1–p5，顶部显示 v3、“已保存”，视觉上为一页中文文档、无明显截断。Chrome 页面已保留给人工复核。
- 现场发现的真实缺口是工具说明对 PPTX 较具体、对 DOCX 命令字段不明确，且失败仅返回通用 `invalid_request`。现已在协作工具说明补入 DOCX `insertParagraph` 的允许字段及 `clientRef` 禁令，并在目标测试中固定该描述；当前 4310 进程仍是修改前构建，因此**不能**声称新的描述已通过真实模型重新验收。
- 修改后聚焦的协作目标测试 5/5 通过，改动文件 Prettier 检查和三份原前端契约检查通过。`npm run check` 通过 lint 和类型检查，后端长跑中发现 API 覆盖账本 62 处节点行号漂移（主要是 `apps/api/src/residual.ts`、`native-agent-executions.ts`），随后停止长跑；单独重现账本测试仍失败。故本轮**没有**全仓绿灯，也没有把该账本漂移归因于 DOCX 功能。

## Chrome 原协作中「交给 AI 修改」真实回写（2026-09-24）

- 在已登录的 `http://localhost:5173/?cid=01a0cf4c-fdb2-77cf-89e7-b7f08589adda` 打开上面的 v3 DOCX，点击原 Word 工作区的「交给 AI 修改」，再从协作输入框要求把 p4「验收结论」改为「最终结论」。首次真实发送被 API 立即拒绝：`selected plugins require a published Agent`，没有进入模型。这是前端 `AgentPage` 把旧 `keeco.office.office` ID 注入显式 Agent 插件选择造成的，不是 Cordis Office 未安装。现有文档引用仍携带 Document 版本/摘要授权；提交改为原生协作 `capabilityMode=auto`、空 Agent 插件选择，并清理该旧 ID。原后端的发布 Agent 插件 pin 校验保持不变。
- 前端热更新后在同一 Chrome 协作重新点击「交给 AI 修改」；真实 GLM-5.2 此次进入 `collaboration.office/inspect`。模型第一次 DOCX 写入把 PPTX 的 `expectedText`、`blockId` 误用于 `replaceAllText`，后续两次猜测 `replaceTextRange` 字段也被真实合同拒绝。授权面板和调用过程分别显示实际参数及 `invalid_request`，文档始终停在 v3。停止这轮后，在 `collaboration.office` 能力描述中补全 DOCX `replaceAllText` 的 `find/replacement/expectedMatches/blockIds` 合同，构建服务端；本地 4310 服务重启后使用了新构建。
- 不在用户指令中给模型命令字段，再次从同一 Word 页面发起同一修改。真实运行 `inspect` 调用 `01a0cf76-463f-77cb-8d3b-f2460bce3433` 成功；写入授权面板显示 `transact` 调用 `01a0cf76-c8a0-770e-9f5a-664c1c622b77` 的命令为 `[{"type":"replaceAllText","find":"验收结论","replacement":"最终结论","expectedMatches":1,"blockIds":["p4"]}]`，基于原 v3 摘要 `581adf54…334fd7`。仅批准这次调用后，过程卡片显示 `succeeded`、尝试次数 1；展开同一调用的 Document 回执可见 v4、完整摘要 `9a18341882abf4f9c7e4dba009ff75430df38d8ed3b0ecdd62b51a6eb63fe106`，Cordis `keeco-office`「装载已完成、释放已确认」。最终 `inspect` 调用 `01a0cf77-1095-741f-93d7-fcc707d2c6f4` 也成功。
- 独立于模型回复，点击原文档预览「刷新文档」后，Word 画布显示 p1、p2、p3、p5 不变，p4 为「最终结论」；版本对比面板显示当前 v4、原版本 v3、对照版本 v4。模型最终回复也报告仅 p4 修改、无本轮失败调用。此链路由真实账号、真实模型、Cordis Office 和 Document 完成，不是脚本模拟。当前自动刷新不足：写入成功后画布在手动刷新前仍显示旧 p4，须作为协作编辑的待修缺口，不能宣称实时同步已完整。
- 前端针对发布 Agent 和无 Agent 原生协作两种文档引用提交加了聚焦测试；`AgentPage` 整文件 164/164 通过。改动文件 Prettier 检查、三份冻结前端契约检查通过。`npm run check` 的 lint 和类型检查通过；后端阶段实际报 API 覆盖账本 1 项失败，因该已知非 Office 故障而中断整轮（退出 130），因此**没有**全仓通过的结论。MCP/A2A 负例夹具中的 `FAILURES:` 文本只是预期拒绝样本的诊断输出，不能据此另计为失败测试。

## Chrome 原协作中 DOCX 自动刷新复验（2026-09-24）

- 上一轮 v3→v4 实际写入后，已打开的 Word 画布仍显示旧 p4，必须手动点击「刷新文档」。排查发现协作工具调用的 Document 回执没有触发打开文档的刷新；原 Office 会话的刷新又先等待提案列表，提案失败或页面后台状态会阻断及时更新。现在只对成功的原生 Cordis Office 调用（`keeco-office` 作用域及有效 Document 版本回执）派发文档更新事件，打开的相同文档收到较新版本后直接读取 Document；定时轮询也改为提案与文档读取互不依赖。失败调用、非 Office 调用和不变版本不触发额外刷新。
- 在用户已登录的原 Chrome 协作 `01a0cf4c-fdb2-77cf-89e7-b7f08589adda` 中，直接给真实 GLM-5.2 下达“只将当前 DOCX p4「最终结论」改成「最终验收结论」”的任务。`inspect` 调用 `01a0cf82-a5a4-74b8-ac34-cf6fc3f9dec5` 读取实际 `office-7c02cba2c9dcc6e84f730ac28086d7de33074e7a` v4。Chrome 的一次性授权面板显示写入调用 `01a0cf83-1344-73da-894f-66470e2b965a` 基于完整 v4 digest `9a18341882abf4f9c7e4dba009ff75430df38d8ed3b0ecdd62b51a6eb63fe106`，仅执行 `replaceAllText`：`find=最终结论`、`replacement=最终验收结论`、`expectedMatches=1`、`blockIds=[p4]`。
- 仅批准此精确写入后，协作调用卡片显示 `succeeded`、尝试次数 1；展开可见 Document 回执 v5、digest `780ae570bea9d24bb334fe39f9acba97343c070be9bf5733d474423b55425297`、`docx`，以及 Cordis `keeco-office`「装载已完成、释放已确认」。**未点「刷新文档」也未重载页面**，已打开的 Word 画布 p4 立即显示「最终验收结论」，版本面板显示当前 v5（原 v4、对照 v5）。最后 `inspect` 调用 `01a0cf83-6a51-715f-9432-87788ce17ac4` 成功，模型核对 p1/p2/p3/p5 均未改变，digest 与回执一致。这里的浏览器画布、授权参数、调用回执和重新读取是四份相互独立的现场证据，测试脚本不是实际写入者。
- 聚焦前端回归 `CollaborationRunInvocationTrace` 与 `useOfficeSession` 共 36/36 通过；`@keeco/client` 严格类型检查、改动文件 Prettier 和三份冻结前端契约检查通过。`npm run check` 已跑过 lint（仅仓库原有 4 条 `no-explicit-any` 警告）及全仓类型检查；后端阶段的 `tests/boundaries-api-coverage.test.ts` 仍有 1 项覆盖账本与新发现不一致，随后停止了长跑（退出 130）。因此本轮没有全仓检查通过的结论，也未将该账本差异归因于 Office 自动刷新。

## Chrome 原协作中的 TypeScript 源文件与代码编辑（2026-09-24）

- 在同一已登录 Chrome 协作中，向真实 GLM-5.2 发出自然语言请求：用已装载 Cordis Office 创建 `collaboration-calculator.ts`，写入导出的 `add(a: number, b: number): number` 与一行调用示例，并重新读取。`capabilities` 调用 `01a0cf89-7ed0-70df-b37a-94f75e9bb60d` 成功；`create` 授权参数为 `{"title":"collaboration-calculator.ts","format":"code"}`，调用 `01a0cf89-db69-77ef-bd71-df1aeee982d2` 成功，Document `office-144b7907f0b83f9b8a2d6368ce025b528dc6c03f` v1、摘要 `01ba4719c80b6fe911b091a7c05124b64eeece964e09c058ef8f9805daca546b`，作用域显示 `keeco-office` 装载完成、释放确认。
- 第一轮旧能力描述只举 PPTX/DOCX 例子，没写代码命令合同。模型的 `transact` `01a0cf8a-4fd8-704c-8827-913a3eedf307` 把 `replaceSourceText` 与范围字段混用，返回 `invalid_request`；`01a0cf8a-c345-778d-8a3e-8ec6f5d34f70` 改用 `patchSourceRange` 但缺 `expectedText`，仍失败；再次 `inspect` 后，`01a0cf8c-075b-742e-9693-9992ad97c4da` 只传 `replacement` 而缺 `find/expectedMatches`，也失败。全程 Document 保持 v1，未把错误的聊天代码当成果。
- 协作 Office 的工具描述和 `arguments` 说明已补上 code 创建文件名要求、源码 `replaceSourceText`/`patchSourceRange` 各自完整字段、Unicode 标量索引及禁止混用。构建服务端后正常终止旧运行并让本地 4310 自动重启（新 PID `97129`，`/health/ready` 的数据库状态为 ready）。在**同一 Document** 上用不提供命令字段的自然语言继续请求。`inspect` 调用 `01a0cf8e-5310-74de-8f2e-a27e2dbacd27` 成功；新的写入授权 `01a0cf8e-d24e-7623-8570-068945021190` 是字段齐全的 `replaceSourceText(find="\\n", replacement=TypeScript 全文, expectedMatches=1)`，基于 v1 digest。该调用成功，Document 回执 v2、摘要 `55148fa35d0976083d3d673f8644c5fd54cdd991ba5cbc86e7e7a44cd7dc6ade`、`code`，`keeco-office` 装载/释放确认。最终 `inspect` `01a0cf8f-26cc-752b-94b0-052724c72060` 成功。
- 不只依赖模型回复：原协作“成果”列表出现代码类 `collaboration-calculator.ts`；从“打开代码”进入原文编辑区，实际显示 6 行 TypeScript、UTF-8、已保存。成果详情的静态区仍说“此版本暂无预览”，虽可从快捷操作打开，不算完整的成果预览。Chrome 截图也暴露源编辑区只占顶部约 300px、下方大面积空白；调整 docked source 的 stage 伸展和留白后，热更新现场截图显示编辑区铺满文档工作区，未改代码编辑/版本协议。
- 随后在 Chrome 原编辑区亲手把示例从 `add(1, 2) // 返回 3` 改为 `add(2, 3) // 返回 5` 并点“保存”。页面显示“已保存”，版本面板为当前 v3、原 v2、对照 v3。关闭预览并从成果重新打开后，v3 与新示例仍在。此处证明模型写入与人类编辑共享同一个持久 Document；不证明 VS Code 工作台、扩展、终端、调试器或多文件项目能力已经集成。

## Chrome 对已有成果的再次打开与未闭合版本问题（2026-09-24）

- 仍在同一已登录 Chrome 协作 `01a0cf4c-fdb2-77cf-89e7-b7f08589adda`，从“成果”实际重新打开 `协作接入验收记录.docx`。原 Word 画布显示一页中文文档、标题、两节标题和正文；第二节标题为此前真实 `transact` 保存的“最终验收结论”，顶部为 v5、“已保存”。这验证了重新进入页面时能读取持久 Document，而非仅看聊天结果。
- 也从同一“成果”重新打开 `协作真实写入验证.pptx`。原演示工作区实际渲染一页，顶部 v2、“已保存”；页面标题为“协作真实写入验证”，正文为“这页由 KeeCo Office 在协作中写入并保存。”。Chrome 标签已保留，供直接复核调用过程和画布。
- 对 `collaboration-calculator.ts` 的成果详情再次检查：详情明确把资源 v2 标成“当前版本”，静态预览仍是 `add(1, 2) // 返回 3`；但“打开代码”进入的最新 Document 是人工保存的 v3，示例为 `add(2, 3) // 返回 5`。版本页只列资源 v2，并提示更早版本留在文档历史。代码读写本身成功，**成果目录的版本语义仍未闭合**。当前资源投影只折叠终态协作调用回执；人类从 Office HTTP 编辑后的 v3 没有新的资源投影。静态详情按资源来源版本读取历史 Document，直接打开则读取最新 Document。不能简单把历史 v2 内容冒充 v3，也不能把该成果称为已完全同步。
- 原代码工作区的“下载”按钮在 Chrome 中点击未报错，但本轮未独立核对下载字节；不将这一操作计作代码导出内容验收。全仓 `npm run check` 在 API 覆盖账本漂移的一项失败后停止长跑，未获得本轮全绿结论；`npm run build:server`、目标测试 5/5、`@keeco/client` 类型检查、`npm run frontend:check` 与改动文件格式检查已分别通过。自动检查只是回归补充，以上读写证据来自原协作 UI。
- 再次停留在“成果”详情复核异步预览：PPTX v2 最终加载了真实首页缩略图，DOCX v5 最终显示五段正文；先前短暂出现的“正在加载预览”或“此版本暂无预览”不能作为持久预览故障归因。代码成果 v2 与 Document v3 的差异仍然成立，是独立的版本同步问题。

## Chrome 原协作中新建 DOCX 的现场复测（2026-09-24）

- 在用户已登录的同一 Chrome 协作 `01a0cf4c-fdb2-77cf-89e7-b7f08589adda`，直接从协作输入框要求真实 GLM-5.2 创建并写入「协作现场功能验收 2026-09-24.docx」。没有使用测试脚本创建文档；每次原生 `collaboration.office` 调用都先在协作页面核对参数，再作一次性授权。
- 五次调用均成功：`capabilities` `01a0cfa0-b1ff-725e-92eb-8b753377e753`；`create` `01a0cfa1-3370-71b8-a16c-6736926db452`（参数仅 `title`、`format=docx`）；初始 `inspect` `01a0cfa1-93d1-73bc-b3a0-fda77df09e6d`；`transact` `01a0cfa2-4b3c-755f-8043-25e5f7038f4a`；最终 `inspect` `01a0cfa2-b20f-713c-8006-29ac5ee55afe`。此次无失败调用，均为一次尝试。
- `create` 的真实 Document 回执为 `office-223d6f5b95a70ad38fefa6f774aaeef656441b3f` v1，digest `dc3da36e9420b7bf1bb1905174214d18eac37943ebae924e8a6c6952e671ac5b`。`transact` 基于这组 v1 条件执行四条 `insertParagraph` 命令，写入「真实调用」及正文、「验收证据」及正文，回执 v2、digest `12db4186ee79743a238474871deaf09e1ba12bfa42800b0a31d2ea96bedd2a2a`。最终 `inspect` 对同一 Document 再次返回 v2 和相同摘要。调用详情明确显示 Cordis `keeco-office` 装载完成、释放已确认。
- 协作「成果」新增该 DOCX，详情静态预览显示标题和四段新内容、资源版本 v2。从「打开」进入原 Word 工作区，页面显示“已保存”、v2；画布的 p1–p5 分别为标题、真实调用、第一节正文、验收证据、第二节正文。Chrome 目视截图可见一页中文文档，标题与两节排版可读，右侧仍展示五张可展开的调用卡片。该画布复核独立于模型最终回复。
- 模型最终回复表格虽然声称列调用编号，却只写「调用 1～5」，没有按指令列完整 ID；真正的 ID 可从协作调用卡片查看。不能把回复表格视为完整调试证据。这个现场复测证明 DOCX 创建、写入、重新读取和页面打开在当前路径可用；既有“人类编辑后成果来源版本不推进”的缺口仍未修复，也不构成完整 Office 能力验收。

## 原协作中人工编辑与成果版本同步复验（2026-09-24）

- 在同一已登录 Chrome 协作、同一真实 GLM-5.2 创建的 `office-223d6f5b95a70ad38fefa6f774aaeef656441b3f` 中，直接用原 Word 工作区把 p5 从「请以重新读取的版本、摘要和段落内容作为证据。」改为「请以重新读取的版本、摘要和段落内容作为证据。人工复测后，成果应与 Document 同步。」。页面先显示未保存，随后显示已保存；文档版本面板显示当前 v3、原版本 v2、对照版本 v3。
- 没有依赖测试脚本代写。切换原协作「成果」，该 DOCX 详情显示资源 v3 和新增句子的全文预览；刷新整个 Chrome 页面后再次从「成果」打开，仍显示资源 v3、相同正文和最近更新时间。最初打开详情的一瞬间曾显示「此版本暂无预览」，下一次页面状态即加载出正文；这是短暂加载态，不能作为持久预览故障。
- 对此前已存在的 `collaboration-calculator.ts` 旧资源做同一页面的读修复验证：它曾在 Document v3 时停留在成果 v2、旧示例 `add(1, 2)`。此次刷新后成果详情已是 v3，静态预览也最终加载出 `add(2, 3) // 返回 5`。这是旧协作资源的真实数据修复，不是新测试条目。
- 实现中，Office HTTP 成功提交后尝试推进已关联成果的来源版本；成果 GET 对旧 schema 中漏同步的条目做有界读修复；新迁移 `0118_document_resource_projection.sql` 为后续 Document 提交提供事务性 outbox 和失败重试。实时 4310 数据库仍停在 `0111`，常规迁移会碰到中间 `0113/0114` 的破坏性数据迁移保护，因此**没有**绕过保护应用 0118。Chrome 这次走的是 HTTP 同步与旧 schema 读修复路径；不能称现场已验证持久 outbox 的部署效果。
- 本轮 `npm run check` 通过 lint、架构检查、服务端与前端类型检查，但后端全量测试出现 API 覆盖账本和 residual API 合同失败，运行约九分钟后中止，退出 130；不能宣称全仓通过。单独的服务端加前端生产构建、`npm run frontend:check` 均通过。成果投影、资源、Office HTTP 三个聚焦测试文件通过；连同 XLSX 内核文件重跑共 35/36 项通过，唯一失败是当前未发布 XLSX 的 `sortRange` 期望「formulas」错误、实际返回「Spreadsheet command is not implemented yet.」。`npm run format:check` 另报告两个本轮未触碰的工作树文件 `packages/office/src/xlsx-format.ts`、`tests/reconcile-model-catalog.test.ts` 格式不符。这些问题没有被 Chrome 的 DOCX 验收掩盖，也不应反过来否定已观察到的实际 DOCX 持久写入。

## 原协作并排布局中的消息表格（2026-09-24）

- Chrome 中打开同一协作的 `collaboration-calculator.ts` 原文工作区后，右侧聊天宽约 368px。原回复的五列表格被 `table-layout: fixed` 强制压进右栏，中文和英文逐字换行；截图可直接观察到标题、样式、字号、内容和状态列挤在一起。这不是 Document 内容丢失，而是原消息表格 CSS 的可读性故障。
- 原组件改为表格在自己的区域保留可读列宽、区域内部水平滚动，消息列及左侧文档画布宽度不变；表格区域加入键盘焦点。热更新后同一 Chrome 页面显示表头和前三列正常宽度，实际 DOM 量得可视宽 368px、表格宽约 906px、`overflow-x: auto`；聚焦表格按右方向键后 `scrollLeft` 从 0 到 40，证明确实能在原页面查看剩余列。
- `AgentMessageContent` 组件及样式聚焦测试 22/22 通过，前端严格类型检查与所改文件 Prettier 检查通过。此修复只覆盖消息中的宽表格，不证明 Word/PPTX 画布样式或整个协作布局已完成整理。
- 随后重新打开同一真实 DOCX 的 Word 画布，顶部显示「已保存」，p1–p5 与前轮 v3 正文仍在；右侧五列表格保持局部滚动，不再挤占纸张。完整原前端测试 390 文件、2991 项通过，前端生产构建和三份冻结契约检查通过。再次尝试的全仓 `npm run check` 通过 lint/架构/类型阶段，但后端阶段已复现 API 覆盖账本及 XLSX 预期错误信息两项失败，故中止长跑（退出 130），没有全仓绿灯结论。

## 原协作 PPTX 人工编辑、渲染与保存后回显（2026-09-24）

- 在用户已登录 Chrome 的同一协作，从「成果」打开真实 Cordis Office 创建的 `协作真实写入验证.pptx`（Document `office-14c964af35cac160c1520482f5a77a04ffd4f6e0`）。原演示画布实际显示 v2、一页、标题「协作真实写入验证」及正文「这页由 KeeCo Office 在协作中写入并保存。」。双击正文 `Text 4`，直接在画布里加入「Chrome 复测：正文已实际编辑。」并结束编辑，页面显示「已保存」、成果升至 v3，但画布长期停在「正在渲染幻灯片…」；关闭再从成果打开仍复现。点击「刷新文档」后，v3 页面能显示新正文。
- 不仅根据画布判断：在同一真实协作里让 GLM-5.2 以已装载的 `collaboration.office` 对该 Document 做只读 `inspect` 与 `render`，并分别核对一次性授权参数。`inspect` 调用 `01a0cfca-2585-7557-84e3-fac0e480078a` 成功，读到 v3、digest `5724d3476b9ac0301bb82be038675965d07636cf0d6f7bccf3f264e7ea2acf6d`、标题及完整新正文；`render` 调用 `01a0cfca-2585-7557-84e3-fe994804cae3` 成功，返回 `image/svg+xml`、2703 字节、3/3 元素覆盖，SVG 文本含新正文。调用详情显示 Cordis `keeco-office` 装载完成、释放确认。这证明 Document 保存与服务端渲染正常，故障是原编辑会话的保存后画布状态。
- 继续把同一个 PPT 的正文改为「…Chrome 复测：正文已实际编辑；第二次保存验证。」；v4 再次显示「已保存」但画布只剩无限渲染态，顶部连「1 页」也消失。根因可从代码及 UI 相互印证：Office HTTP 的修改回执把部分 `metadata` 包在 `result.inspect`，原 `useOfficeSession.execute` 因它存在而跳过独立 `inspect`，把没有 `slides` 的回执直接当作完整 Document。`OfficeDocumentEditor` 找不到当前 slide，因而只能显示渲染态；手动刷新重新 `inspect` 才恢复。
- 修复后保存成功始终对同一 Document 独立 `inspect`，并校验读取版本/摘要不落后于提交回执；若读取失败仍保留已提交确认、只允许读恢复，不重放写入。前端热更新后直接在同一 Chrome 画布把 v4 正文改为「…Chrome 复测：正文已实际编辑；修复后自动回显。」。页面经历「正在保存…」后自动显示「已保存」、一页、v5 及新正文，**没有点击刷新**。关闭 PPT，再从成果打开，成果详情为 v5，画布立刻渲染同一新正文。这里的保存、即时画布、成果版本、关闭重开和协作只读调用均为原产品现场操作，不是测试脚本代写。
- 修复后 `useOfficeSession` 与 `OfficePreview` 聚焦回归 53/53 通过，前端严格类型检查、三份冻结原前端契约检查及改动文件 Prettier 检查分别通过。按仓库规则启动 `npm run check`，lint/架构/类型检查通过；服务端测试阶段重现既有 API 覆盖账本和 XLSX 预期错误两项失败后停止长跑（退出 130），故不声称全仓绿灯。自动检查只负责防回归，上述 v2→v5 的 PPT 写入、渲染和重开由真实 Chrome 协作验收。

## 原协作代码选区边界与 DOCX 再次实写（2026-09-24）

- 继续在同一已登录 Chrome 协作中打开 `collaboration-calculator.ts`（`office-144b7907f0b83f9b8a2d6368ce025b528dc6c03f`）v3。真实选择函数签名字符 17–42 后点击「交给 AI 修改」，协作引用卡显示代码文件、版本 3、仅引用范围。模型 `inspect` 调用 `01a0cfd6-4d9b-762c-821e-f7f8b8cb79f3` 成功，但两次 `transact` `01a0cfd6-af2f-737d-ad1e-3d8984f463a5`、`01a0cfd7-32ce-7791-87b1-aa33a654bd78` 的授权参数均试图在选区前插入 JSDoc；两次均在 Chrome 审批中拒绝，代码未写入。该现场暴露模型会重复提出越过选区的 `replaceSourceText`；不能把一次性人工审批当作自动范围约束。
- 清除狭窄引用，直接在代码编辑器全选 97 个字符，再「交给 AI 修改」。新协作引用的授权范围为 `startCharacter=0,endCharacter=97`、v3、digest `c088a855…fcf505`。只读 `inspect` `01a0cfd8-8ff2-762f-b70f-71436f0d4148` 成功；审阅并一次性批准 `transact` `01a0cfd9-3887-7379-b270-7795b4b3305f`，命令仅把 `export function add` 替换为 `/** 计算两个数字之和。 */\nexport function add`，`expectedMatches=1`，以 v3 摘要作并发条件。写入成功，最终独立 `inspect` `01a0cfd9-9720-7254-95dd-3ea5976caed6` 成功。打开的代码编辑器自动变为 114 字符、7 行并显示新 JSDoc，版本面板为 v4；关闭后从「成果」重开仍为 v4、同一完整源码，函数及调用示例未变。当前编辑器仍是 textarea，并非 VS Code OSS 工作台；这次验证只证明 Document-backed 单文件代码编辑链路。
- 随后在同一协作「成果」打开先前由 Cordis Office 创建的 `协作现场功能验收 2026-09-24.docx`（`office-223d6f5b95a70ad38fefa6f774aaeef656441b3f`）v3，直接在真实 Word 画布的 p5 末尾写入「Chrome 复测：Word 正文已真实保存。」。页面先显示「未保存／等待保存」，自动保存完成后显示「已保存」、v4。关闭预览，从「成果」重新打开，成果详情显示 v4 及包含新句的全文；再次进入 Word 画布，仍为 v4／已保存，p5 保留新句。这是人工通过产品界面写 DOCX，而非 tests 脚本或聊天文本。
- 代码核对进一步确认选区限制目前只是模型可见提示，**尚未接入该协作 Cordis 工具的服务端强制授权**：前端虽在请求中发送 `grants`，`apps/api/src/collaboration-ws.ts` 的 `input.append` 提交链路未把它传给 `CollaborationService.submitRun`；`packages/execution-plane/src/collaboration-office.ts` 建立 `OfficeInvocationContext` 时也未传 `reviews`。`packages/office/src/service.ts` 的 review-scope 校验只有在可信上下文携带 reviews 时才运行。此次两次拒绝写入是人工审批，不是服务端自动拒绝；这是必须补齐的安全与协作语义缺口，不能宣称选区边界已验收。
- 本节未改动产品代码，未新增完整测试结论。已知全仓 `npm run check` 后端测试失败情况见上一节；这些真实 Chrome 成功路径不代表 Office 全格式或 Code OSS 工作台已经完整。

## Chrome 两页 PPT 自然语言任务与虚假完成报告（2026-09-24）

- 在同一已登录 Chrome 协作中，直接请求真实 GLM-5.2 制作两页 `产品周报现场演示.pptx`，第一页「本周进展／完成协作文档接入与保存验证」，第二页「下周计划／完善选区授权和编辑体验」。第一轮模型**没有发出任何可见的 `collaboration.office` 调用**，却在回复中声称五次调用成功、文档已保存，并编造 `office-8e2d1a9f3a2b4c5d6e7f8a9b0c1d2e3f4a5b6c7d` 和规律性 digest。现场「成果」仍只有四项，指定 PPT 不存在；该回复是虚假完成，不能计入验收。模型还错误声称 `insertTextBox` 不传 `slideId` 会创建新页，和实际 Office 合同相反。
- 在协作里明确指出上述事实后，模型才实际调用 Cordis Office。`capabilities` `01a0cfe2-c226-74d5-8938-61e9c4ef7be7`、`create` `01a0cfe3-2cfd-7604-a377-bc315265b069`、`inspect` `01a0cfe3-c3ac-723d-abe8-7bcf49632a90` 均成功，新建的**真实** Document ID 为 `office-98a05dcefcd8a34983a057d4847c11e92e9f6a8e`。每次调用都在 Chrome 审批面板检查参数并仅授权本次。
- 首次组合 `transact` `01a0cfe4-baee-7598-ae7a-198d57523b3a` 和单独 `replaceText` `01a0cfe5-85b4-7073-a310-7d7457b8b5b4` 返回 `invalid_request`：模型把 PPTX `replaceText` 的新文本字段写成 `replacement`，实际合同为 `text`。改用全局唯一匹配的 `replaceAllText` `01a0cfe6-37e1-7738-a23e-86ee8f1feed9` 成功，将第一页标题改为「本周进展」。接着组合 `setTextBody + insertSlide` `01a0cfe6-df1d-7648-8fc0-7d32a61f021d` 与单独 `setTextBody` `01a0cfe7-8d41-705a-ae73-0616741ba212` 均失败：授权参数显示 `setTextBody` 传了顶层 `text`，实际 PPTX 合同要求 `paragraphs:[{runs:[{text}]}]`。协作 UI 只显示泛化 `invalid_request`，模型最终解释成「空 Body 占位符不接受」，但字段不合合同是从参数与代码可直接确认的原因。
- 改用合法的 `insertTextBox` `01a0cfe8-1e7d-76c9-b360-667af0608187` 写第一页正文成功；`insertSlide` `01a0cfe8-e63a-77cd-ac00-68a7caefe4a8` 带 `clientRef=slide2`、标题「下周计划」、`layout=bullets` 与正文要点成功。最终 `inspect` `01a0cfe9-91c9-733f-92f7-563d5b55573b` 成功。协作「成果」由四项变五项，新增该 PPT；独立打开原演示画布显示 v4、「已保存」、两页。Chrome 目视第一页标题与正文完整，第二页标题和唯一要点完整；关闭预览、从「成果」重新打开仍显示 v4、两页、第二页内容。真实成功与四次失败均保留在右侧调用过程，没有用脚本代替文档写入。
- 针对上述真实错误，`collaboration.office` 模型可见说明已补全 PPTX `replaceText`、`setTextBody`、`insertTextBox`、`insertSlide` 精确字段，以及未有成功工具回执和保存版本时不得声称完成。此改动发生在现场运行之后，**不能**把本次真实模型成功归功于新说明，也不能说虚假完成已被运行时机制杜绝；仍需单独设计基于真实调用证据的最终回复约束。聚焦目标测试在先构建 server 后 5/5 通过，所改文件 Prettier 检查通过。`npm run check` 通过 lint、架构检查和类型检查；后端长跑复现 `tests/boundaries-api-coverage.test.ts` 覆盖账本及 `tests/office/office-xlsx-format.test.ts` 预期错误两项失败后中止，退出 130，因此没有全仓绿灯。不以脚本代替上述 Chrome 验收。

## Chrome 新协作的 Cordis DOCX 写入与服务端选区边界（2026-09-24）

- 在原 Chrome 协作 `01a0d004-7769-750e-8621-2efb67a7fedb`，使用真实 GLM-5.2 和按调用装载的 `keeco-office` 创建 `Cordis Office 现场验收 2026-09-24.docx`，Document ID `office-0e9e172198fc98c51605c41e81235772382181fb`。页面中的 `capabilities` `01a0d005-82f7-70fc-938d-add1196084c6`、`create` `01a0d005-d667-73f3-8771-83be151e10e7`、初始 `inspect` `01a0d006-37a1-7270-aa11-f55651ddd959`、两次 `transact` `01a0d006-87b4-733b-94e4-54083987d1d7` / `01a0d007-95d2-714e-9add-07a49b6f180d`、最终 `inspect` `01a0d008-18b4-73e1-a2b0-d2706cb44521` 均为真实成功调用。模型第一次把标题与正文顺序写反，第二次实际改正；最终 v3，digest `03f5fb1e18903d4452a0916d8021281a90090040e5162553e94f3d8d8bfc69a3`。原 Word 画布显示 p1 标题、p3「真实接入」、p2「这份文档由协作中的 Office 插件实际写入并保存。」和「已保存」。调用详情显示 Cordis 插件装载与释放确认。
- 现场复测发现含 Office 引用的协作在 PostgreSQL JSONB 持久化后，`officeReviews` 对象键顺序变化使上下文 digest 校验失败，协作报 `history_unavailable`。`packages/collaboration/src/context.ts` 现对授权对象做递归稳定排序后参与摘要；目标回归 46/46 通过。修复并重新构建后，新运行的持久 snapshot 校验匹配，封存的授权确实只有 `blockId=p3`。
- 在 Word 画布只勾选 p3，并明确点击「引用选中段落」后，协作引用卡显示 p3、DOCX v3、仅引用范围。真实 `inspect` `01a0d00d-7a40-7268-8661-e4bd51b8cbeb` 成功；一次性批准模型的越界 `transact` `01a0d00f-381d-7780-a001-7d342bde0c13`，其审批参数是 `replaceAllText`、`blockIds:["p2"]`、基于 v3 摘要，页面回执为 `failed` / `review_scope_denied`。拒绝来自服务端 Office 审查，而非人工拒批；独立 Word 版本面板仍为 v3，p2 原文未变。
- 同一 p3 引用再做正向写入：`inspect` `01a0d010-d033-748c-92c8-eb59dd3b0291` 成功；审批参数为 `replaceAllText`、`blockIds:["p3"]`、把「真实接入」改为「真实接入已验证」，`transact` `01a0d011-20de-7724-a77a-442bf792f308` 成功。调用卡的 Document 回执为 v4、digest `f76599a9f7450832068067faf6fb6848c8dd1f83fda52f4fd9c947393cb2c558`、`docx`，Cordis 作用域为 `keeco-office` 装载完成、释放确认。原 Word 画布自动更新到 v4，新标题可见，p2 正文未变；最终 `inspect` `01a0d011-84a0-70d4-beca-17d3d8490cec` 成功。工具卡片保留调用 ID、状态、尝试次数、错误码或 Document 回执，可在上述 Chrome 协作中复核。
- 当前并非「完整」Office：此协作 target 只把封存 reviews 传给变更操作，`inspect` 仍可读取整份文档，不能把 p3 授权描述成读取也隔离；原页标题栏「交给 AI 修改」与段落工具栏「引用选中段落」的授权范围不同，前者可能产生整文档授权，需要明确 UX。初始新协作默认模型曾返回 HTTP 400，切到 GLM-5.2 后正常。整轮 `npm run check` 的最新执行仍失败（后端 4 文件、13 项；包括 API 覆盖账本、XLSX 格式期望和 Document authority 的 PostgreSQL 截断外键问题），不宣称全仓绿灯。自动测试仅补充防回归，以上创建、写入、拒绝和画布变化来自 Chrome 原协作。

## Chrome 原协作的局部读取和代码文档复验（2026-09-24）

- 上一节记录的读取缺口现已在 `packages/execution-plane/src/collaboration-office.ts` 的模型结果边界修正：带封存选区的 `inspect` 先检查 Document ID、版本、摘要、格式均与审阅时一致，再按 DOCX 段落、PPTX 页面/元素或代码/文本字符范围缩减**返回给模型的结果**。无可靠选区投影的格式/操作拒绝，而非返回全量内容。Document 服务内部仍可能读取整件原文；这里验收的是协作模型可见的结果边界，不应解释为存储层只加载局部字节。
- 在原 Chrome 协作 `01a0d004-7769-750e-8621-2efb67a7fedb` 中，Word 画布只引用 v4 的 p3，再由真实 GLM-5.2 发起 `inspect` `01a0d01c-4c0b-7678-b2e5-a69fae8b7540`。Chrome 调用过程显示成功；独立查询该调用持久化的 `agent_calls.result`，`metadata` 为 `{"kind":"docx","partial":true,"blocks":[{"blockId":"p3",...}]}`，文本仅「真实接入已验证」，没有 p1/p2。文档版本为 4，摘要为 `f76599a9f7450832068067faf6fb6848c8dd1f83fda52f4fd9c947393cb2c558`。这比只看模型的最终回复更能证明结果投影生效。
- 随后要求创建 `scope-evidence.ts` 时，模型第一轮**没有任何工具调用**，却声称 `capabilities/create/inspect` 全成功并给出伪造 ID `office-2d2d35b407a0058805db0d8f50cb58c777994aa6`。Chrome 无调用卡片，持久化 `agent_calls` 在这段时间也没有对应调用；此回复不能计入验收。指出事实后，真实 `capabilities` `01a0d020-4f79-7404-b963-7710d5175588` 成功，模型承认先前虚构。其后真实 `create` `01a0d021-b1e9-754d-8945-d2327c73c352` 和 `inspect` `01a0d022-0763-722e-bc77-c1f1119aeacb` 均在 Chrome 审批、调用过程及数据库账本中出现；真正的 Document ID 为 `office-50defa774f40d86d8de406e15bf1d44fe4d76dce`，v1 摘要 `01ba4719c80b6fe911b091a7c05124b64eeece964e09c058ef8f9805daca546b`。初始源码是一个换行符，模型称“空”只是人类语义近似，不是字节级结果。
- 从本协作「成果」打开该代码文档，在 Chrome 原文编辑器实际写入 `export const selectedEvidence = 'visible';` 和 `export const outsideEvidence = 'private';` 两行，点击「保存」后 UI 显示已保存、版本面板当前 v2。只选中第一行（字符 0–42）并点「引用选区」，协作引用卡显示 CODE、版本 2、仅引用范围。真实 `inspect` `01a0d024-44d2-739b-a97a-39b625d368f9` 成功；独立查询持久化调用结果，v2 摘要 `202b270a0bb2e6a00df57d526352e980cd0e98cdfb2d0f4d7a3b556830027669`，`metadata={kind:"code",partial:true,startCharacter:0,endCharacter:42,text:"export const selectedEvidence = 'visible';"}`，完全不含第二行。Chrome 最终回复也与该实际回执一致。上述写入是原产品 UI 操作，不是 tests 脚本。
- 静态验证方面，修改后后端 TypeScript 构建通过，聚焦的协作选区、Document authority 和 API 覆盖账本 65/65 通过；覆盖账本由仓库脚本机械同步，Document authority 测试的 PostgreSQL 清理补入新增资源投影表。尚未证明 XLSX/PDF 可用：当前 `capabilities` 明确报告两者 `available=false`。已有 XLSX `sortRange` 预期与未实现命令冲突仍待处理；模型在**零调用**时生成虚假完成报告的问题也没有被运行时机制阻断，不能因此称整个 Office 协作能力完整。

## Chrome 真实两页 PPTX 与回复回执核验（2026-09-24）

- 在同一已登录 Chrome 协作里，关闭之前的代码文档选区预览，直接向 GLM-5.2 请求创建并写入两页 `Cordis Office 真实演示.pptx`。协作页面逐次出现并由我核对参数后单次批准：`capabilities` `01a0d031-9495-76bd-a9d7-cd5def0f47dc`、`create` `01a0d032-34c7-77cf-b75c-8e830063cedb`、初始 `inspect` `01a0d032-b9d0-756f-804f-a1c20b330958`、`transact` `01a0d033-2657-737d-b860-06548c5c3844`、最终 `inspect` `01a0d033-78ff-70ad-83b3-cde0c277e7a7`，五次均在页面显示 `succeeded`。写入参数的三条 PPTX 命令为第一页 `replaceText`、`setTextBody` 和第二页 `insertSlide`，目标仅为新建文档 `office-686c3e96d898acf731885ab28372c3f92874252a`。最终 Document 回执为 v2、digest `69baee4790000158cc8ec34b37067e04080b3fb6f92d49e62286b673103929be`、`pptx`，作用域显示 Cordis `keeco-office` 已装载且释放确认。
- 不以模型文字作为唯一依据：从协作「成果」列表可见新 `Cordis Office 真实演示.pptx`（演示、v2），点「打开」进入原 Office 画布。页面显示「PPTX · 2 页」「已保存」。Chrome 目视第一页是「真实插件接入」与「由协作中的 KeeCo Office Cordis 插件创建」；点击下一页后第二页实际渲染「回执核验」与「创建、写入、读取均应有可见调用 ID」。这是协作真实调用、Document 回执、成果列表和原画布四处交叉验证，不是 tests 脚本生成。
- 同时针对前述零调用虚假完成，在服务端运行观察里加入从持久 `agent_calls` 计算的限量 Office 成功回执（独立于仅保留最近活动的热窗口），在协作任务结果旁保留模型原文并提示缺少对应文档 ID 或写入操作的回执。载入新构建并刷新同一 Chrome 协作后，先前编造 `office-2d2d35b407a0058805db0d8f50cb58c777994aa6` 的回复旁实际出现「Office 回执核验：本轮没有与它对应的 Office 插件回执」；真正成功的 PPTX 创建回复没有警示。初版还把模型随后承认「上一轮声称已创建是错误的、未实际发起调用」错误标记为写入成功声明；修正规则后同一页面只剩虚假完成那一处警示，前端定向测试 95/95 通过。该提示是用户可见的审计防线，不等同于约束模型输出、核验文档正文或自动修复假话。
- 新增的 PostgreSQL 观察投影定向测试 1/1 通过（含热窗口外 Office 回执、调用变为 unknown 后不再视为成功）；前端消息定向测试 95/95 通过，前端严格类型检查、目标 ESLint 和 `git diff --check` 通过。`npm run check` 完成 lint 与全仓类型检查；后端测试长跑已出现 `api-batch30-residual-contracts`、`office-xlsx-format`、`automation-execution.pg` 三处失败，随后停止（退出 130），所以不能报告全仓通过。这些失败尚未在本次逐项归因，也不能据此断言本轮 Office PPTX 回执改动是原因。

## Chrome 再验：全新 DOCX 的创建、写入、回读与复开（2026-09-24 07:00）

- 在同一已登录 Chrome 协作 `01a0d004-7769-750e-8621-2efb67a7fedb` 中请求创建《Office 协作现场验收 2026-09-24.docx》，写三段正文并回读。最初在“本次协作的插件”手动勾选 KeeCo Office 时，发送被 `plugin_selection_requires_agent` 拒绝，界面显示 `selected plugins require a published Agent`；这一路是 Agent 插件选择，不是直接协作原生 Cordis Office。移除手动选择、保留“按需调用可用能力”后，同一请求进入真实协作运行。这是当前 UI 的概念混淆，不能称手动勾选路径已打通。
- Chrome 审批面板逐次展开并核对参数，只批准本次调用：`create` `01a0d07e-c9e8-70f9-9402-2441a041670a`，参数 `title` 与 `format=docx`；`transact` `01a0d080-077e-7569-bc65-197f8f6e1948`，只对新建 Document 发出三条 `insertParagraph`；`inspect` `01a0d080-e85f-749b-ab77-720ff987d2a5`，参数只含该 Document ID。三条调用在页面均为 `succeeded`，各尝试 1 次。真实 Document ID 为 `office-71c35f115c1f43b3b26578d7edbde805f686f2c4`；`create` v1 digest `3ae765406db3d41be87fd4dd5903ece279c96ba84f1e3f7d853d07eace02ca13`，写入/回读 v2 digest `db3a4006c8d856219b711c23ceab3ee20f39d7b9c5dd820e7973a74f0ebc01f1`。
- 不只依靠模型的“完成”回复：协作「成果」新增同名 DOCX，详情显示 v2 和标题+三段正文；点击「打开」进入原文档工作区，标题栏显示 v2/“已保存”，页面有 p1 标题，以及 p2「这是在协作界面中由 KeeCo Office 真正创建的文档。」、p3「验收项：创建、保存、重新读取。」、p4「请依据工具回执报告文档 ID、版本和摘要。」。该 Chrome 标签已保留，用户可直接查看调用过程、成果和文档。
- 现场还暴露审批体验问题：在实时订阅显示“恢复中”时，点击“仅允许本次操作”可能长期停留“正在提交决定”；刷新后发现前两次决定实际上已落账，第三次在连接恢复后重新点击才从 `intended` 变成 `dispatched`/`succeeded`。不能把转圈当成执行成功或失败；后续需修正审批结果回显/重连处理。零 Office 调用的模型虚假完成问题仍只有 UI 回执警告，尚未被服务端完成条件强制阻断。

## 本轮后续复验与未通过项（2026-09-24 07:20）

- 直接协作的“本次协作插件”入口已改为说明原生 Office 能力由 Cordis 在安装且可用时按需装载，不再显示 Agent 插件选择；直协作请求也清空旧的 Agent 插件勾选并保持自动能力模式。Chrome 热更新后曾实际打开该面板确认说明出现。它修复的是入口概念混淆，不能据此声称所有 Office 格式完整。
- 审批命令的 ACK 后现直接读取持久运行状态，不再无限等待实时订阅投影；前端类型检查、相关定向测试与格式检查通过。但在这次 DOCX 成功之后，Chrome 的原协作长期显示“连接正常，实时订阅恢复中”或“正在重连”，发送按钮禁用；刷新、重新读取历史以及停止全量测试后仍未稳定恢复。Vite 日志有 WebSocket proxy `ECONNRESET`/`socket hang up`。因此**审批修复尚未获得新的 Chrome 现场复验**，也不能说后续只读 Office 调用已执行。
- `npm run check` 本次通过 lint/架构守卫和服务端/前端 TypeScript 阶段；后端测试阶段出现 `tests/api-batch30-residual-contracts.test.ts` 失败。长跑约数分钟后为优先排查浏览器现场而中止，退出 130，故全仓检查未通过。`AgentPage` 直协作定向测试 1/1 与改动文件 Prettier 检查单独通过。真实 DOCX 的 create/transact/inspect 与画布复开已在前节逐项记录；自动检查只作补充。

## Chrome 只读复验与连接池拥塞修正（2026-09-24 07:40）

- 更正上一节的一处推断：输入框为空时“发送消息”禁用是正常状态，单凭这个现象不能证明 WebSocket 故障。实际输入并点击后，前端还存在 `runQuery.isFetching && !currentRun?.plugins` 的静默拦截；直接协作的运行本就可以没有 Agent 插件字段。现仅在运行快照整体缺失时等待加载，定向回归先复现零次发送，再验证一次发送。
- 后端排查时，生产库五个 API 池连接曾被协作快照读取占用，其中多个会话等待同一 `collaboration-events` 事务咨询锁，日志同时出现 `pg-pool timeout exceeded when trying to connect`、HTTP 500、WebSocket proxy 断连。原 `runView` 每次读取都会持锁投影事件，历史接口还并发投影最多 20 轮。现在快照读取使用非阻塞咨询锁：抢不到锁仍读取原生调用以提供实时 Office 回执，活动窗口暂用已持久化版本；严格 `refresh` 和活动历史投影仍等待写锁。旧历史接口改为逐轮投影，避免同时占满小连接池。PG 回归验证在另一个连接持锁期间 `runView` 能返回，完整观察测试 1/1 通过。此修正没有修改业务数据或运行迁移。
- 构建并正常重启本机 KeeCo API 后，在同一 Chrome 协作与原 DOCX 画布选中 p2，“引用选中段落”卡显示 `仅引用范围 · DOCX · 版本 2`。经 UI 发送只读 `inspect` 请求，持久运行 `01a0d0a2-b0f0-74ca-8ab4-8a483519e06e` 进入 `waiting_input`；刷新页面后看见本次工具授权卡。展开待执行参数确认 `operation=inspect`、Document ID 为 `office-71c35f115c1f43b3b26578d7edbde805f686f2c4`，然后只批准此次操作。
- Chrome 调用过程最终显示 `collaboration.office/inspect` 调用 `01a0d0a2-ea3b-7556-b627-062741cc5e77`、`succeeded`、尝试 1 次。展开卡片可见触发模型调用 `01a0d0a2-b92b-708f-8d59-4e5cc0e064bc`、Document v2、digest `db3a4006c8d856219b711c23ceab3ee20f39d7b9c5dd820e7973a74f0ebc01f1`、`docx`，Cordis `keeco-office` 装载完成和释放确认。最终回复只报告 p2，`metadata.partial=true`，正文为「这是在协作界面中由 KeeCo Office 真正创建的文档。」；没有 `transact`。这是成功创建和重新打开后的又一次独立原协作真实读取，不是脚本代替。
- 这轮发送和审批虽最终闭环，但页面一度长时间转圈，刷新后才呈现 `waiting_input` 授权卡；仍不能称实时订阅/审批体验稳定。此前 PPTX 两页的原协作调用与画布已经在上节验收，这次没有重写 PPTX。Office 能力仍不完整，尤其 Agent 插件选择与原生 Cordis 能力是两种不同入口，不能互相替代。

## Chrome 新 DOCX 写入：审批实时回显与纸面复开（2026-09-24 07:47）

- 在同一个已登录 Chrome 协作中关闭旧文档预览后，用 GLM-5.2 发送自然语言请求，要求新建《协作实时审批链路复验 2026-09-24.docx》、写入指定正文并 `inspect` 回读。本轮从发送到完成**没有刷新页面**。四次授权卡均在实时页面出现；逐次展开参数并仅批准本次调用：`capabilities` `01a0d0aa-8c5c-77ed-a25f-df5e18f6ffa4`、`create` `01a0d0ab-2342-750d-b718-06cdb96b5dd1`、`transact` `01a0d0ab-f114-736f-92ad-6f24b242e41e`、`inspect` `01a0d0ac-861b-74e0-b735-53591256f0e0`。四次调用最终均由同一协作调用过程显示 `succeeded`、尝试 1 次。
- `create` 参数为 `title=协作实时审批链路复验 2026-09-24`、`format=docx`；写入只对新 Document `office-95874b3e14fb3e738f56d3ef0b25fde6171ba843` 以 v1 和 digest `67160b64aa3385c19eec0423a3c0cd85799faa6c8666b8404cdf2597103d8603` 为前置，执行 `insertParagraph`，在 p1 后插入「这段文字由协作中的 Office 工具真实写入。」；最终 `inspect` 参数只含该 Document ID。展开最后的调用卡可见 Document v2、digest `a69609e4b2b890de5d45d9762379d86e9fb46713613d773d77da57a59c41c254`、格式 `docx`，Cordis `keeco-office` 装载完成与释放已确认。
- 从协作「成果」列表确认新增同名 DOCX，详情显示 v2 和标题/正文预览；点击「打开」后原 Word 画布显示 v2、「已保存」、一页、p1 标题与 p2 指定正文。Chrome 目视标题与正文在纸面，控制台本轮未见新 error/warn。此轮证明该现场的审批回显无需刷新，**不证明所有重连/拥塞条件已修复**；此前刷新才出现授权卡的故障仍需独立故障注入和长时间复验。纸面标题因原文档字号和页面宽度把日期折到第二行；这是实际排版观察，不能通过偷偷缩小字体来冒充与 Document 格式一致。

## 持久 Office 调用参数摘要与 Chrome 复验（2026-09-24 08:00）

- 原完成态调用卡只有调用 ID/状态、Document 回执和 Cordis 作用域；授权前的完整参数预览在决定后不再方便追溯。现从持久 `agent_calls.input` 为 `collaboration.office` 投影**仅元数据**：目标 Document ID、格式、基线版本/摘要、受支持命令类型与数量。SQL 只提取 Office 白名单字段和最多 8192 字符的命令串；服务端解析后只输出已知命令名，不输出命令正文、自定义参数或原始 JSON。该公开摘要仍不足以替代受逐资源授权保护的完整调用审计。
- 服务端构建后正常重启本机 KeeCo API，健康检查仍为 `database=ready`。在同一已登录 Chrome 协作中，不创建脚本夹具，直接展开上一节真实 DOCX 的 `transact` 调用 `01a0d0ab-f114-736f-92ad-6f24b242e41e`。调用过程新增「调用参数摘要」：目标 `office-95874b3e14fb3e738f56d3ef0b25fde6171ba843`、基线 v1、digest `67160b64aa3385c19eec0423a3c0cd85799faa6c8666b8404cdf2597103d8603`、`1 条：insertParagraph`；同卡保留 Document v2/digest 和 Cordis 装载/释放回执。对该调用详情区域单独读取可见文本，确认没有写入的正文。Chrome 标签保留在展开的证据卡和真实 Word 画布。
- `npm run check` 本轮 lint/架构守卫通过，但全仓类型检查被同时存在的 Agent Center 测试构造缺少新必需 `pool` 参数阻断；定向 PostgreSQL 观察测试甚至未进入测试体，迁移器在两个 `0118` 文件上报 `Duplicate migration version`。这两个当前工作树冲突均未擅自改动。服务端 `tsc -b`、改动文件 Prettier 和 `git diff --check` 通过；**没有全仓绿灯**。数据库测试中的新断言须待迁移编号冲突消除后复跑，Chrome 现场只证明当前实机历史调用的投影行为。

## Chrome 当前协作再次实写 DOCX、回读并刷新复开（2026-09-24 08:02）

- 在已登录 Chrome 的原协作 `01a0d004-7769-750e-8621-2efb67a7fedb`，对当前打开的真实 DOCX `office-95874b3e14fb3e738f56d3ef0b25fde6171ba843` 发出新的自然语言请求：先读，再在 p2 后追加「Chrome 现场复验：协作写入、保存与回读均以 Document 回执为准。」，最后再次回读。不是测试脚本或直接数据库写入。
- 页面先显示 `inspect` `01a0d0b9-b997-7058-8fdd-7d4f1c01319f` 待授权；展开参数确认只含目标 Document ID，单次批准后为 `succeeded`。随后 `transact` `01a0d0ba-646f-77ef-a283-99540a691dff` 待授权；参数明确是 `insertParagraph`，`afterBlockId=p2`，指定的新正文，基线 v2/digest `a69609e4b2b890de5d45d9762379d86e9fb46713613d773d77da57a59c41c254`；单次批准后为 `succeeded`。最后 `inspect` `01a0d0bb-43fa-711e-940b-d8b80a191085` 只含同一 Document ID，单次批准后为 `succeeded`。三次调用均在协作卡片内显示尝试 1 次。
- 写入成功后，不刷新页面的 Word 画布已经出现 p3 指定正文，顶部显示 v3 和「已保存」，页面计数从 42 字变为 78 字。最终 `inspect` 的 Document 回执是 v3、digest `b554da97435da4acd769771443797463102704731b2f251ef7ec6266695fb491`、`docx`，Cordis 作用域显示 `keeco-office` 装载完成、释放已确认；模型最终回复的 v2→v3 和 p1/p2 未变与卡片一致。模型回复的 `characters=84` 与 UI 的「78 字」口径不同，不能把两者当成同一计数指标。
- 随后主动刷新同一 Chrome 标签，文档工作区从服务端重新打开仍显示 v3、「已保存」、p1/p2/p3 三个段落和新增的 p3 正文。该标签已保留供现场查看。这轮同时验证了实时画布更新、持久保存、回读和刷新复开；不意味着 Office 所有格式、并发冲突或所有审批重连条件都已完整验收。

## Chrome DOCX 表格真实写入与未完成的单元格验收（2026-09-24 08:13）

- 在同一 Chrome 协作和真实 DOCX 上请求插入三行两列表格并写入六格。只读 `inspect` `01a0d0c3-1eb5-77d7-8c68-0de16a8d22f2` 成功；模型生成的两次 `insertTable` 带数组 `rows` 或不支持的 `columnCount`，`transact` `01a0d0c3-bc2e-77e6-b580-26d0f91e419f`、`01a0d0c4-7633-709c-b1ff-ddf2183e3c6a` 均真实返回 `invalid_request`。第三次请求仍带不支持的 `data` 字段，在授权面板拒绝。随后只含 `type=insertTable,afterBlockId=p3,rows=3,columns=2` 的 `transact` `01a0d0c7-5c05-73fd-85ce-8da6be332b4a` 成功，Document 由 v3 变 v4，digest `700c5c38e9c108837a72de92c05beeb2b7e8c421b8fd5e64f08571f1f8533b06`；Chrome Word 画布真实显示一张**空**的三行两列表格，顶部显示 v4。该调用详情显示 Cordis `keeco-office` 装载完成和释放确认。
- DOCX 真实合同是 `insertTable` 仅建空结构，必须 `inspect` 获取单元格段落 ID，再用 `setTextBody {type,blockId,text}` 填值。模型后续却提出在每格 `insertParagraph`、用空查找串 `replaceAllText`，授权面板均拒绝；对应失败调用保留在协作轨迹。已补充 `collaboration.office` 模型可见说明中的 `insertTable` 与单元格填充精确字段，但修改发生在本轮运行期间，不能归因于它已生效。
- 随后提示模型按 `inspect → 六条 setTextBody → inspect` 执行，它**没有发起任何 Office 工具调用**，却回复 v5 和六格已填；页面自动显示「本轮没有与文档 ID 对应的 Office 插件回执」，Word 画布仍为 v4 空表格。该回复是虚假完成，不计入验收。再次拆成单步请求 `inspect`，页面出现待执行调用 `01a0d0cc-ec69-7379-af87-bf8edd84862e` 并核对参数，但批准后登录状态过期，页面转到企业邮箱/密码登录；截至记录时该调用仍未取得 `succeeded` 回执。**当前可确认的实际结果只有 v4 空表格，六格内容未完成，须重新登录后续验。**
- 本轮前端调用详情窄栏布局定向测试 21/21、前端类型检查、改动文件 Prettier 检查及 execution-plane 构建通过。`npm run check` 通过 lint/架构检查，随后全仓类型检查仍被 `tests/api-agent-center-list.test.ts:55` 缺少 `AgentCenterRouteOptions.pool` 阻断；不宣称全仓通过。

## Chrome 续验状态与虚假结果提示前置（2026-09-24 08:30）

- 再次检查保留的 Chrome 标签 `http://localhost:5173/?cid=01a0d004-7769-750e-8621-2efb67a7fedb`：左侧为「未登录」，文档预览显示 `Unauthorized`，登录框要求企业邮箱/用户名及密码。未代填凭据、未绕过登录；待执行 `inspect` `01a0d0cc-ec69-7379-af87-bf8edd84862e` 仍不能算作成功。表格六格实际填值尚无回执或纸面证据。
- 上轮虚假 v5 回复虽触发 Office 回执警告，但警告排在长篇模型结果之后。本轮将警告移动到任务结果顶部，保留原文供审计；前端定向测试 95/95 与客户端 TypeScript 检查通过。这是防误导 UI 修正，**不是**新的 Office 实写验收。`npm run check` 通过 lint/架构守卫，仍在后端类型检查被 `tests/api-agent-center-list.test.ts:55` 缺少 `AgentCenterRouteOptions.pool` 阻断。

## Chrome 双标签登录复核与 DOCX 命令能力合同（2026-09-24 08:36）

- Chrome 中当前有两个 KeeCo 标签：原协作 `01a0d004-7769-750e-8621-2efb67a7fedb` 的侧栏显示「未登录」、文档预览为 `Unauthorized`，登录框要求凭据；另一个协作标签 `01a0cf4c-fdb2-77cf-89e7-b7f08589adda` 也只显示登录框。没有任何一个当前可用于真实 Office 授权调用。未读取、代填或绕过凭据；前述 v4 空表格仍是最后可验证的真实文档版本，待执行 `inspect` 仍不能计为成功。
- 对真实 `invalid_request` 的命令形状缺口，DOCX `capabilities` 现增加 `insertTable` / `setTextBody` 的 JSON Schema 风格字段约束，以及“建表为空、回读单元格段落 ID、再用新版本和摘要填值”的步骤说明；服务端的 `formatCapabilities` 透传这些增量字段。它不会扩大授权或修改命令解析器。Office 定向用例 61/61、Office TypeScript 构建、Prettier 通过；**尚未在登录后的 Chrome 协作中观察到新 `capabilities` 回执或六格填值**。
- 代码文档前端目前使用 `monaco-editor@0.54.0`（VS Code 编辑器内核）而非整个 VS Code 工作台；源码选区转换已有 UTF-16 到 Unicode scalar / CRLF 映射。只看到编辑器内核不等于具备 VS Code 完整语言服务、工作区或协作语义；当前 `OfficeCodeEditor` 给所有 Monaco worker label 返回基础 editor worker，TypeScript 智能语言服务需单独验证。`npm run check` 仍在相同的 Agent Center 测试类型错误处停止。

## Monaco 代码文档语言 worker 接线（2026-09-24 08:43）

- 再次查看保留的原协作 Chrome 标签：侧栏仍为「未登录」，文档预览为 `Unauthorized`；因此不能把此节的代码改动宣称为已在协作中实测。保留标签等待用户正常登录，不代填凭据。
- 原 `OfficeCodeEditor` 的 `MonacoEnvironment.getWorker` 将所有 label 都交给基础 editor worker，OCI YAML 编辑器又会覆盖这个全局入口，可能令代码文档的 TypeScript/JavaScript 语言 worker 无法正确启动。现统一安装共享路由：TS/JS→`ts.worker`，CSS/SCSS/LESS→`css.worker`，HTML 系→`html.worker`，JSON→`json.worker`，YAML→`yaml.worker`，其余→`editor.worker`；代码、OCI YAML 和工作流纯文本三个入口都使用它。YAML 语言配置也只保留一个初始化位置。
- 定向前端用例 71/71、客户端类型检查及 Vite 生产构建通过，构建产物确有上述各 worker 文件。仍需登录后打开真实 `.ts` 文档，在 Chrome 验证诊断/补全、保存、协作引用及 Office 回执；本节未提供这种运行证据。`npm run check` 仍在 `tests/api-agent-center-list.test.ts:55` 缺少 `pool` 的既存类型错误处停止，不能报告全仓通过。

## Chrome 会话与服务状态交叉核对（2026-09-24 08:47）

- 再次列出 Chrome 的所有本地 KeeCo 标签，只有两个 `localhost:5173` 协作页；原协作仍显示「未登录」和文档预览 `Unauthorized`，另一协作页也只有登录框。没有可继续审批的浏览器会话，未通过脚本或后台接口替代用户登录。
- 本机 API 的公开 `/health/ready` 返回 HTTP 200、`{"ready":true,"database":"ready"}`；`/api/v1/system` 返回 `ready=true`、`cordisVersion=4.0.0-rc.10`，`office-cordis` 为 `active`，`identity`、`collaboration`、`database` 也为 `active`。这证明服务进程和依赖就绪，**不证明 Chrome 会话有效、Office 调用成功或 DOCX 六格已经写入**。下一次真实验收必须从浏览器正常登录后的 `inspect` 调用回执继续。

## Chrome 登录后完成 DOCX 表格六格实写、回读与刷新复开（2026-09-24 08:55）

- 用户明确授权使用其提供的现有账号在原 Chrome 协作页登录；未勾选「记住我」，本记录不保存凭据。登录后侧栏显示当前账户，原协作 `01a0d004-7769-750e-8621-2efb67a7fedb` 和 DOCX `office-95874b3e14fb3e738f56d3ef0b25fde6171ba843` 重新打开。先前待执行的 `inspect` `01a0d0cc-ec69-7379-af87-bf8edd84862e` 此时在调用过程显示 `succeeded`，展开卡片确认 Document v4、digest `700c5c38e9c108837a72de92c05beeb2b7e8c421b8fd5e64f08571f1f8533b06`、Cordis `keeco-office` 装载完成且释放已确认；真实预览中六格仍为空，blockId 依次为 p4–p9。
- 在同一协作输入精确的 `transact` 请求。待授权面板展开后，确认 `documentId`、`baseVersion=4`、上述 `baseDigest` 与六条 `setTextBody` 命令完全一致，且没有 `insertTable` 或其它命令，仅批准这一调用。调用 `01a0d0e9-447a-7098-bdec-4ded44679f45` 显示 `succeeded`、尝试 1 次；Document 回执 v5、digest `f2125e5ef1ce85b4d49a3caf20beb4e6948ae73a7ef1bef8d3347a0da42e8cd4`，Chrome Word 画布实时出现三行两列「阶段/结果、创建/已验证、回读/已验证」。
- 同轮模型继续发起只含相同 `documentId` 的 `inspect`；核对待授权参数后仅批准本次回读。调用 `01a0d0e9-ef37-77da-bf70-c13aaa8c90a5` 显示 `succeeded`、尝试 1 次，Document 回执仍为 v5 与相同 digest，最终回复列出的 p4–p9 六格文字也与预览一致。为排除前端临时状态，主动刷新原 Chrome 标签；服务端重新打开的文档仍显示「已保存」和完整六格文字。至此**该 DOCX 表格的实际协作写入、持久回读、刷新复开验收通过**。这不代表 Office 全格式或全部协作路径已经完整。
