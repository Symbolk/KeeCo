# Office 重复审批调查

## 统一文档任务授权（2026-10-31，进行中）

用户原话：“那就统一修好，Excel 和其他文档都覆盖，不要再一个格式一个格式补了。同一任务同一份文档授权一次就够，超出范围再问，并用真实模型把完整流程验收通过。”截图沿用下节原路径。本轮不再添加逐格式审批补丁：操作范围从 Office 自有格式能力目录统一派生，覆盖所有已支持格式；同一任务每份文档独立保存范围，包含创建/导入、已有文档编辑、连续修改、检查和私有导出。另一文档、外部写入导致范围失效、撤销、严格模式与强制策略仍需确认。实际资源授权和 Office 选区约束不被任务批准替代。

验收：隔离 SQLite/PostgreSQL 的多格式、两份文档来回编辑、持久化、续行、撤销和越界回归；真实模型完成 Word/Excel/PPT/Markdown/文本/代码及 PDF 支持操作，验证实际产物、后台调用和计量，记录每份文档的批准次数；共享浏览器桌面/窄屏确认与结果，当前工作区服务核验。PDF 不伪造不支持的新建或正文编辑。项目文件工具有独立授权所有者，本轮不把 Office 授权扩成任意文件系统写入。日常数据不写入测试内容、不改模型/授权配置、不提交发布。

### 统一实现与当前验收进度

- 已抽取 Office 自有格式能力目录及任务操作派生契约，统一覆盖 pptx/docx/xlsx/pdf/markdown/text/code；新格式的实际创建、编排、事务与生成能力从同一目录派生，不再在权限层维护逐格式补丁。扩展名别名也复用同一来源，导入 `.ts` 等代码不误识别成普通文本。
- v2 范围绑定首次 create/open 的真实回执，或用户明确批准的已有文档版本/摘要。每次修改仍检查所有者、可信任务续行、完整版本链、策略/能力变化和撤销；审批后外部改写及原附件变化使原决定失效。模板发布、发送、共享、覆盖外部文件和人工审阅确认不在范围内。v1 PPT/Word 保持原含义，不自动扩大。
- 修复同一任务的多文档授权相互覆盖：PostgreSQL 新迁移 `0340_document_task_resources.sql`、SQLite 新迁移 7 增加资源键；创建/导入按原调用区分，已有文档按权威 documentId 区分，通用工具委托仍使用空资源键。SQLite 验证从真实旧迁移升级时保留既有委托，以及物理关闭重开后保留六份独立范围、并发重复批准幂等、只撤销指定文档。共享授权列表展示实际七类格式。
- 最新权限三文件 **224 项通过**（`/tmp/keeco-office-unified-tests3.log`），包含真实迁移后的隔离 PostgreSQL、SQLite 与权限逻辑，无 PG 跳过；增加历史迁移保存断言后 SQLite 单文件再次通过（`/tmp/keeco-office-unified-migration.log`）。Office 实际格式/服务五文件 **97 项通过**（`/tmp/keeco-office-unified-engines1.log`）。共享前端授权页 **29 项**、InteractionDock **18 项**通过（`/tmp/keeco-office-unified-client2.log`、`client3.log`）；这些都不代表真实模型已验收。
- 新真实验收入口 `--all-document-task-scopes`：七份文档、Word 创建后阻塞提问及受信续行、多份文档往返修改、逐份检查/导出，严格要求总授权 7 次且每份至少两次成功写入；检查 Excel 公式及重新读取计算值 75/67.5、PDF 原始内容流与页数不变且批注修改、其余文本标记、私有下载及匿名 401、模型计量和页面错误。修正原 Word 入口未记录非 PPT 提问源 Run 的验收统计缺口。
- 实际启动 `.local/office-unified-real-1/report.json` 为 **passed=false / cleaned=true**，报 `OUTBOUND_SECRETS_UNAVAILABLE (unseal:host_control_handshake_unavailable)`；尚未发出模型请求，不能因报告的 realModel 配置标签称为真实调用通过。验收连接读取已适配新 owner 列与显式旧连接只读兼容，仍验证迁移版本/校验和，只允许宿主 vault.status/list/get，不提取、复制或绕过凭据。
- 隔离完整宿主启动还发现并行身份迁移的 `local_owner_migration_cascading_child:session_meeting_sources`（`/tmp/keeco-office-unified-sqlite1.log`）；未修改该迁移来绕过保护。日常 8080 仍为 502，桌面宿主密钥通道未恢复。其他会话正在完成客户端所有者升级及用户授权的数据清理，本轮不接管其工作、不恢复旧运行环境。
- 全仓 `npm run check` 在其他文件的 **227 errors / 5 warnings** 处停止（`/tmp/keeco-office-unified-check.log`）；整仓工具类型检查仍有并行身份升级错误。本轮涉及文件定向 ESLint、客户端类型检查和差异空白检查通过（`/tmp/keeco-office-unified-lint-final.log`、`/tmp/keeco-office-unified-client-types.log`）；后端构建仍被并行身份迁移的 authoring-interaction、project-repositories、repository-clones 等错误阻断，不宣称全仓通过。

最终定向复核：额外补齐同一附件重新打开的路径，只有原成功导入回执对应的同一附件/文档、未变化的摘要与连续版本可以沿用；重新打开的真实返回结果还要匹配当前文档头，不能把另一文档借此返回。新增七格式重开/换附件/外部写入/错误返回结果回归。三份权限测试最终 **231/231 通过**（`/tmp/keeco-office-unified-reopen-tests2.log`），没有 PG 跳过；加上格式服务97项，共328项后端回归。追加文件定向 ESLint 通过（`/tmp/keeco-office-unified-reopen-lint.log`）。工具类型检查仍被其他文件阻断，最后检查没有本轮文件诊断。没有提交、发布或修改日常授权/模型配置。

未完成：宿主及已授权模型连接恢复后，实际完成七种格式真实模型浏览器流程并核对报告/文件/计量；核验当前工作区日常服务生效。整体任务仍未验收完成。

## Word 重复授权续修（2026-10-30）

用户原话：“权限的问题还是没有解决，我创建一个文档，弄了一堆的权限授权”“每写一次都要授权，我都烦死了”。截图 `/var/folders/7_/zbsy7vr55r36w6nf9cc1k0ym0000gn/T/codex-clipboard-d37cd6a4-fd92-4778-8efb-329bc31d17d4.png` 显示 Word 创建后 compose 再次待授权。代码确认现有任务范围仅识别 pptx。

本轮目标：将新 Word 制作接入现有任务授权，首次批准后分段编写、修改、检查、预览和会话附件导出不重复授权；范围按格式、真实创建回执、文档和连续版本绑定，保留严格模式、撤销、外部写入、另一文档及受信续行边界。旧 PPT 范围不升级为跨格式授权。不更改日常授权/数据/模型配置，不自动追授截图中已有文档权限，不提交发布。

验收目标：隔离 SQLite/PostgreSQL 权限回归；通过真实模型和共享浏览器创建 Word、至少三次分段写入、检查并导出，实际工具授权一次；截图覆盖桌面与窄屏，核对产物正文与匿名访问拒绝；记录完整检查及未验证项。

### 本轮代码和验证状态

- 已将 docx 接入同一任务授权，按格式选择创建、编写、事务修改、撤销编辑、检查、预览和私有附件导出。Word 不要求 PPT 的生成能力；旧的无 format 授权仍只代表 PPT，不自动扩大。
- 补齐当前任务已创建 Word 的恢复入口：从成功创建回执和完整版本链生成“继续编辑这份文档”的明确任务范围，仍须用户主动选择“允许本任务”；不会把以前的单次授权自动升级。范围保存 documentId 与原始创建 callId，当前批准的写入 callId 继续独立记录。仅覆盖当前 Run 创建的草稿；已有范围的受信问答续行沿用原规则，非当前 Run 创建且尚无范围的文档不自动提供此恢复入口。
- 写入后的权限复核仍只接纳当前 in-flight 调用的受信结果，防止回执未落账时误触发重复授权；撤销仍阻止原批准调用重放。普通外部/上传文档、另一个文档、外部修改、严格模式、强制策略及无关新消息不能借用范围。
- 第一轮相关后端 83 项通过；补充恢复入口后，最新五文件运行 90 项通过、1 项失败。通过项含新 Word/PPT 的隔离 SQLite 权限与实际迁移 PostgreSQL 事务。失败是同时推进的本机所有者升级使旧 `personal-local-approval-projection` 测试在启动时报 `local_owner_host_key_required`，还未进入本轮授权逻辑；不能据此宣称整个本机宿主回归通过。日志 `/tmp/keeco-word-task-tests-final.log`。共享授权 UI 两文件 48 项通过（`/tmp/keeco-word-task-client.log`），不等同浏览器端到端。
- 真实模型入口新增 `--word-task-scope`：创建后提问并续行、至少三次 compose、检查、导出 DOCX 并核对三个章节、总授权恰好一次及匿名下载 401。实际尝试 `.local/word-task-scope-real-1/report.json` 为 `passed=false, cleaned=true`，在只读现有身份库的校验阶段报 `acceptance_identity_schema_mismatch`，未发出模型调用。未修改该库、迁移校验或模型授权来绕过阻塞，也没有用模拟模型替代。
- 定向 ESLint 通过。全仓 `npm run check` 在其他文件的 ESLint 214 errors/5 warnings 处停止（`/tmp/keeco-word-task-check.log`）。后端/工具类型检查被正在变化的本机 ownerId/accountId 及 peer 入口阻塞，没有本轮修改文件的类型诊断；不声称构建整体通过。最新本机 8080 仍为 502，不能声称运行中的客户端已生效。

未完成：待本机身份升级及服务恢复后，以真实模型完成 Word 一次授权与已有草稿恢复路径的浏览器验收，核验当前工作区服务实际生效。截图对应会话及日常数据未修改，没有提交或发布。本轮是代码修正和权限回归完成，真实使用闭环尚未完成。

## 用户要求与范围

用户原话：“另外，我感觉我们的权限设计有点太细致了，现在没创建更改一页都需要授权，可以看看如何处理”。

本次检查现有授权/确认链路、原生 Office 调用及实际验收记录，给出处理建议；不修改授权策略、日常授权数据或用户默认模式。截图背景沿用 `/Users/zhpeng/.codex/attachments/4139a83f-053f-48ee-8554-bf931d47dce7/codex-clipboard-eef56aff-a779-42e2-b0d9-575f46b5221d.png`。验收本次调查：实际调用能与代码判定对应，区分已存在规则、实现遗漏和建议；不能把建议写成已完成能力。

## 已确认事实

1. `.local/office-generation-real-2/report.json` 的四页真实模型任务有 9 次 Office 审批：create、startgeneration、updateoutline、4 次 generatepage、inspect、export。
2. `session-approval-policy.ts` 的 OFFICE_TOOLS 只识别 session.office、collaboration.office、plugin.keeco-office。`office/tools.ts` 已使用独立 office.* 原生工具，native-tool-bridge 的执行绑定 capability 也为 office.*。真实账本 executionPin 已核对。现有新建/读取及本会话文档免重复确认规则因而不覆盖这些原生调用。
3. 对现有策略直接执行不涉及模型的逻辑检查，createdInSession=true 时，create/startgeneration/generatepage/inspect/export 的旧调用全部返回 session-owned，原生调用全部返回 null。这证明规则兼容问题，不代表真实模型授权验收已修复。
4. SQLite 和 PostgreSQL 的 createdInSession 查询仅纳入 create/transact/compose/undo 的成功回执，并要求匹配最新版本与 digest；未纳入 startgeneration/updateoutline/generatepage。即使补上工具名兼容，生成操作推进文档版本后，来源识别仍会断开。查询也应保留真实创建起点和未被外部修改打断的版本链，不能把“最近被智能体编辑过”直接等同于“智能体新建草稿”。
5. capability-permissions-core 的任务授权按 runId、executorKey、capability 保存；harness/approval-core 在通过能力授权后仍独立检查具体操作确认。PersistentPermissionAction 明确提示后续仍按执行权限确认，且 accountAuthorized 时不显示任务授权按钮。因此现有“本任务允许”并不等于对一份文档的完整制作授权，也不能泛化为跨续行全部允许。

## 建议的目标路径（尚未实施）

- 常用“帮我批准”模式下，用户要求制作一份新 PPT，首次缺少必要能力授权时确认范围；此任务中新建的该文档，其大纲、逐页生成、修改、检查、预览及生成会话内下载附件连续执行。已经具备所需授权时，不增加一次形式性确认。
- 对已有或上传文档，绑定用户明确选择的文档及编辑范围；不能仅因出现在同一会话就免审。覆盖原文件、超出选择范围、共享/发送到外部、改变访问权限等实际扩大后果的操作单独确认。
- 面向用户按“这份文档、本任务、允许哪些操作”表达范围；后端仍逐次检查主体、文档归属、版本、插件生效状态和资源/企业策略，授权可撤销并保留审计。免弹窗不等于免鉴权。
- 优先复用现有 Session、审批与能力授权权威。明确任务续行的授权继承与停止/撤销边界，不能直接把短生命周期 runId 当作用户的一整项任务，也不能按任意同会话无限继承。
- 保留用户明确选择逐次确认的严格模式及强制确认策略；不以将全局切到 full_access 解决这个局部问题，也不把“以后都允许”改成默认选择。

## 实施和验收顺序建议

1. 修正正式注册的原生 Office 调用与旧操作信封的统一解析，并覆盖新建文档完整生成版本链。
2. 贯通具体文档/任务范围的批准与后续消费，让能力授权和操作确认对用户合并成一次有清晰范围的决定。
3. 回归覆盖新文档零/一次首次确认、既有文档授权范围、另一文档不继承、跨轮合法续行、外部修改后重新确认、撤销/策略变更、严格模式、重启恢复及 SQLite/PostgreSQL 一致性。
4. 使用独立 SQLite/附件/cookie 与真实模型重跑完整 PPT 流程，记录实际弹窗次数及被拒绝的越界操作；不能以策略单测推断实际减少次数。

本次只完成调查，未修改上述实现和授权数据。

## 设计任务（用户继续要求）

用户原话：“可以很好的设计一下这里”。在既有调查基础上细化完整方案，更新当前有效的授权与审批设计及索引。验收标准：明确默认路径、审批卡片、任务/资源范围、续行与结束、文档来源和版本、撤销/过期/并发、能力授权与操作确认的一次决定、落地模块及真实模型验收矩阵；区分目标设计与已有能力。不做权限实现、日常配置改动、数据库迁移、发布或提交。

设计选型：按任务和明确资源范围确认；逐调用与整会话放行作为比较方案，不采用工具名白名单或扩大到全部智能体。使用 brainstorming、product-first-frontend 技能；既有需求已经足以完成本次设计，不增加逐段确认阻断。

进度：设计中，当前有效依据为 docs/plans/2026-10-29-permission-approval-unification-design.md，新增修订将标明尚未实施。

### 设计已交付

已将方案写入当前有效的 `docs/plans/2026-10-29-permission-approval-unification-design.md` 第 13 节并更新索引。推荐按任务和明确资源范围确认，比较了逐调用和整会话放行；包含三种权限模式、PPT/既有文档/发送卡片、首次创建名额与真实文档 ID 绑定、受信续行、结束/撤销/绝对期限、版本链、并发去重、两层决定原子保存、旧授权不自动升级、分块实施与验收矩阵。24 小时上限标为本次建议默认值，不是已实施配置。

交付为设计文档，无运行代码/权限配置/日常授权数据改动；未执行新的模型调用或声称新方案验收通过。原始 9 次审批记录作为基线，零/一次是后续真实模型验收目标。

## 实施任务（2026-10-30）

用户原话：“可以，按这个设计直接实施，先把 PPT 的任务范围授权打通，不要每页都问。补上权限边界、撤销和跨轮续行的回归测试，再用真实模型验证完整生成流程，确认实际只需零次或一次授权。”

本次按已批准第 13 节实施新 PPT 的任务范围授权。保留严格模式、强制策略、真实资源权限、执行者及可信续行边界；不扩大到整个会话、所有文档或外部发送，不更改日常模型/授权配置，不提交或发布。验收包含权限越界、撤销、跨轮续行和持久化回归，以及隔离环境真实模型完整 PPT 生成，记录实际授权次数。

进度：实现开始，正在接入现有能力授权和审批事务；前序设计/调查不作为已实现证据。

### 实施进度（进行中）

- 在既有 `capability_task_delegations.scope` 增加带版本的 Office 任务范围（不迁移/扩大旧授权）；由现有 `remember(taskOnly)` 审批事务原子保存，范围内能力委托与操作确认共用该决定。原生工具匹配、创建原始回执、连续版本与摘要、相同执行者、Session 受信问题续行、策略/设置/合同摘要、严格模式和撤销均逐次检查。
- 增加共享卡片“允许本任务”和真实范围/期限展示，能力已授权仍能确认范围；现有授权页显示及撤销 PPT 任务范围。原始单次审批记录保留；撤销后旧审批重放不能恢复范围。
- 逻辑回归 `tests/office-task-permission.test.ts` 当前 16 项通过；既有 native policy 29 项通过。真实迁移后的 PostgreSQL 与 personal-local SQLite 审批事务回归均通过（继续增加并发重复提交检查）。前端两文件 41 项通过。它们是权限/持久化/UI 回归，不代表模型调用验证。
- 真实验收 1（`.local/office-task-scope-real-1`）发现审批源 ID 和账本 `tool:` ID 的匹配遗漏，已修正并将回归改为真实 ID 形式。原始失败记录保留，隔离目录已清理。
- 真实验收 2（`.local/office-task-scope-real-2`）已确认创建后提问、续行回读和 inspect 没有第二次 Office 授权，但 DeepSeek-V4-Flash 生成大纲时连续 provider_invalid_response，最终 120 秒超时，完整流程失败。Office 授权 1 次，前置项目文件读取另有 2 次；不作为总计一次通过证据。原始失败/调用/授权/文档头记录已保留，隔离目录已清理。
- 正在运行验收 3：`--ppt-task-scope`，真实已授权 GLM-5.2，十页 PPT。验收输入直接提供合成材料，不需要文件读取权限；严格断言整个流程总授权为 1、只创建 1 份文档、10 次 generatepage、跨轮续行及真实导出附件匿名不可访问。仅隔离模型条目输出上限设为 8192，未更改日常模型。目录 `.local/office-task-scope-real-3`，日志 `/tmp/keeco-office-task-real3.log`。
- `npm run check` 在工作区既有 ESLint 错误处停止（218 errors, 5 warnings，日志 `/tmp/keeco-office-task-check.log`）；客户端类型检查通过。工具/测试类型检查仍有其他并行任务错误及本次几个待修的类型标注，不声称全仓通过。

### 继续修正与回归

- 真实验收 3 已失败并清理：GLM-5.2 混用原生 `office.*` 与 `session.office`，暴露操作信封没有共用范围/版本链；另有一次模型同时给模板模式传 layout，被现有正确校验拒绝后模型纠正。不能把这轮算作一次授权通过。
- 已统一受信注册的 Office 信封与原生操作解析、授权摘要及成功回执链；包含真实 `tool:` 账本 ID。范围创建记录仍规范存于既有 office.create 任务行，不以信封整个工具授予任意操作。已移除“同会话最近成功写入即免操作确认”的旧生产查询；明确选区编辑仍沿用原精确授权，严格模式不被文档豁免覆盖。
- PostgreSQL 3 个并发重复决定曾暴露连接池耗尽：持锁事务再申请连接读取权限。已改用当前事务连接执行同一权限检查，回归确认并发返回同一授权、撤销后旧决定重放不恢复权限。
- 当前 6 文件 58 项后端定向回归通过，无跳过，含真实迁移后的隔离 PostgreSQL 和 SQLite，另含物理关闭/重新打开 SQLite、权限边界、受信续行、另一执行者/委派、强制确认及混用信封。日志 `/tmp/keeco-office-task-regressions-final.log`。
- 真实验收 4 正在进行，GLM-5.2，`.local/office-task-scope-real-4`，日志 `/tmp/keeco-office-task-real4.log`。须检查最终结果、授权次数、十页文件和计量，尚未通过。

### 写入后复核的真实故障

验收 4（GLM-5.2）再次失败并已清理：首次 `office.startgeneration` 已将文档写为 v2，NativeAgentTools 返回前第二次 `assertCall` 早于成功回执落账，连续版本检查误判 v2 无来源，返回 `capability_permission_denied`；随后无法恢复链路，导致重复申请。这是新范围与既有前后两次权限复核之间的时序缺口，不能用“审批次数减少”掩盖。

已增加仅受信执行所有者使用的完成结果参数：NativeAgentTools 在原有后置复核中传入当前真实结果；范围校验只允许匹配当前 run/call、in-flight 账本意图、Office 变更操作、同一 documentId/format 的结果补充当前一步，仍验证完整前序版本、当前文档头、策略/身份/撤销。其他调用不能借用未结算结果；回执仍由原账本正常结算，不在权限层伪造。新增真实工具所有者（无模型）的前后置回归：正常写入返回成功；执行期间撤销仍拒绝返回。21 项范围回归通过，日志 `/tmp/keeco-office-task-postflight2.log`。

验收 5 正在运行（GLM-5.2、十页、跨轮、总授权 1 的严格断言），目录 `.local/office-task-scope-real-5`，日志 `/tmp/keeco-office-task-real5.log`，独立宿主目录临时 `keeco-real-session-control-qyzRdd`。还需最终报告、产物检查、定向测试和文档收尾；不得声明完整通过。

### 验收统计纠正

验收 5 已完成实际十页生成、持久化完成状态及导出，原始及续行工具均成功，整个流程仅 1 次授权。但验收脚本在最后只用续行 Run 统计 create，遗漏原始 Run，断言 0 !== 1 失败；随后已清理。这轮还记录了两次模型网关解密阶段 `host_control_handshake_unavailable`，随后恢复，不算所有请求成功。保留原报告，不追改为通过。脚本已改为同时保存/核对原始与续行账本，保留总授权 1、单一创建、十页、计量及所有模型请求成功的严格断言；重新运行验收 6 `.local/office-task-scope-real-6`，尚待结果。

后端当前 7 文件 70 项定向回归通过（`/tmp/keeco-office-task-final-backend.log`），前端 3 文件 47 项通过（`/tmp/keeco-office-task-client-final.log`）。前述“客户端类型检查通过”曾误读未完成日志；当时 InteractionDock 测试有两处不支持的 exact 选项，现有工作区已修正，再次运行 `/tmp/keeco-office-task-client-types-final.log` 通过。本次权限相关服务与测试的定向 ESLint 通过；工具/测试整体类型仍有连接、桌面文件夹及 Mac Store 等其他模块错误，未宣称全仓通过。

### 撤销边界最终复核

增加执行前独立检查：原创建调用的任务确认被撤销、到期或策略失效时，即便当前账号另外拥有通用能力授权，也不能由 `allows` 短路恢复该创建决定。回归先确认通用能力确实可用，再撤销任务确认，断言原创建被拒绝。当前范围回归 22 项；最后重新构建后端成功，7 个相关后端文件合计 71 项通过（`/tmp/keeco-office-task-backend-verified.log` 的 32 项加 `/tmp/keeco-office-task-policy-verified.log` 的 39 项），没有 PG 跳过。前端 41+6 共 47 项再次通过；定向 ESLint、客户端类型检查及样式令牌守卫通过。

再次执行全仓 `npm run check`，仍在其他文件 ESLint 213 errors、5 warnings 处停止（`/tmp/keeco-office-task-check-final.log`），没有把部分检查当作全仓通过，也未扩大本次工作去批量修复其他模块。日常授权、模型配置和数据未更改。

### 真实生成页数缺口

验收 6 只出现 1 次任务授权，26 次真实模型请求全部成功，但暴露生成服务的实际缺陷：第 10 页使用 end 版式且传入 3 段正文，底层标准化自动拆成 3 张幻灯片，而 generatepage 只记录其中第 1 张完成，实际文稿成为 12 页。模型 inspect 发现后试图删除/重新生成修复，额外使用 transact 和第 11 次 generatepage，违反本验收的固定十页逐页流程，因此报告失败且已清理。另有一次 capabilities 多传 documentId，被校验拒绝后模型移除字段重试；失败原样保留。

已在 generatepage 的计算后、任何事务提交前验证实际新页恰好 1 张；若排版器展开多页，返回明确“未保存、精简正文、同 pageIndex 重试”的错误，不推进版本/摘要/完成页数，也不遗留额外页面。新增首次生成与已完成页重生成两种失败/重试回归，确认原内容保持、纠正后恰好一页。没有禁用普通 compose 的自动分页功能。验收 7 `.local/office-task-scope-real-7` 正在使用修正后的构建验证完整十页流程。

## 本期交付结果

新 PPT 的任务范围授权已完成。真实验收 7 报告 `passed=true, cleaned=true, isolated=true, realModel=true`，实际模型 GLM-5.2；24 次真实网关请求全部成功，24 份计量回执，浏览器 `pageErrors=[]`。首次选择“允许本任务”后，跨轮读取原问题结果、启动大纲、纠正为 newTheme/tech、十次成功逐页生成、检查及导出均未增加授权：整个流程总授权 **1 次**，只创建 **1 份** PPT。语言提问和最终交付确认独立记录，不计作工具授权，也未声称整个任务只有一次交互。

实际导出文件 76,799 字节、恰好 10 页，内含已完成的十页生成状态；登录下载 200、匿名下载 401。保存 `release-review.pptx`、原始与续行的 `task-tool-calls.json`、`report.json`、十页 SVG 与 `pptx-pages.png`。逐页渲染全部模型元素，`unsupportedVisuals` 为空，十页人工查看无可见截断。粗略 `diagnoseLayout` 有 9 个文本宽度告警，原样保存在 `render-verification.json`；不能将该启发式检查写成零告警，也不代表已在 PowerPoint 应用完成保真验收。

真实失败与恢复没有隐藏：模型一次调用不存在的 `agent_cap_helper_query1` 被拒绝后改用正确工具；第十页的四段结束语会展开成四张，修复后的服务拒绝且未保存，模型自行合并正文后重试同页成功。最终仍只有一次制作授权、十张实际幻灯片，没有 compose/transact 补页或删页兜底。原始失败在 `failed-tool-calls.json`，前六轮失败报告保留。

最终定向验证：权限/账本 71 项、Office 服务 56 项，共 **127 项后端回归**通过；**47 项前端回归**通过。后端构建、客户端类型、涉及文件 ESLint/Prettier、样式令牌守卫及差异空白检查通过。全仓 `npm run check` 仍被其他文件 213 个 ESLint 错误、5 个警告阻断；工具/测试整体类型检查亦有其他连接/桌面/Mac Store 模块错误，未宣称全仓通过。日常服务仍由当前工作区 `scripts/dev.ts` 管理，宿主运行当前工作区 `apps/api/dist/local-entry.js`，没有切换快照或更改日常模型、授权及业务数据。

本期只证明新 PPT 的一次授权流程。零次确认、已有/上传文档的局部范围、其他工具、其他模型、在线 Web 和安装包不在本次真实端到端验收结论内；严格模式和强制策略保留，不因本次结果放宽。授权设计与索引已同步当前实现边界。没有提交或发布。
