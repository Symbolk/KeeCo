# KeeCo 智能体向外提供服务与交互页面：设计记录

## 原始需求

用户原话：“现在开始，你这条路设计另外一条路径，一个由KeeCo设计的智能体如何借助A2A或者ACP对外提供交互页面和提供服务？”

设计图路径：未提供。

## 范围与验收标准

- 设计 KeeCo 原生智能体向外提供能力的路径，区分外部智能体接入 KeeCo 的既有方向。
- 说明 A2A、Agent Client Protocol（ACP）、托管页面与结构化交互各自承担的职责、适用范围及降级行为。
- 查验代码与测试，明确已有入口、复用点和缺口，不将源码存在视为真实服务验收通过。
- 复用 Session、执行账本、模型网关、AgentGrant、应用权限及商店版本安装权威；说明主体、数据、授权、费用与撤销边界。
- 提供发布者、访问者、外部调用者的完整路径，给出分阶段验收条件。

不做范围：本轮不实现或公开部署服务、不操作日常业务数据、不自动上传本地智能体或资料、不扩大为云端执行外部智能体、不修改其他并行工作、不运行模拟模型验收。

## 进度

- 已读取 architecture-designer、brainstorming、product-first-frontend 技能及当前设计索引。
- 已核对 A2A 服务端、ACP CLI、统一 Session 投影和 A2UI/surface 基础。A2A 当前只接收文本；ACP CLI 为 `agent: null`，无 DB 时不满足持久服务要求；Web A2A 装配依赖 PG，不代表 SQLite 宿主已支持。
- 已查阅 A2A、ACP、A2UI 官方文档；ACP 按仓库实际依赖指 Agent Client Protocol。
- 已完成[设计草案](../plans/2026-10-31-agent-outbound-service-design.md)并登记索引：同一服务的页面/A2A/ACP 入口、版本安装权威、外部 UI 动作、身份资源预算、部署和分块验收。
- 已复核本机所有者、个人优先、无自动云端转发、外部应用权限、版本策略及真实模型验收边界。
- 待评审：首个运行宿主、试点智能体与客户端、费用承担方式、是否需要匿名体验。上述选项未确认不影响草案评审，不实施对应外部发布。
- 待实施与验收：设计第 10 节 A–E 各块；本轮没有实施业务代码。

## 验证状态

本轮为设计工作。尚未运行构建、协议互操作、浏览器或真实模型验收；不作实现完成声明。

## 第二轮：权责与证据链

用户原话：“superpowers 你好好的设计一下看看，可能我觉得还少权限的部分，我们说谁开发，谁授权，谁开放都需要有据可依”。

已确认的产品决定：安装别人开发的智能体后，允许安装者使用自己的资源对外提供服务，但“须有明确的对外服务许可或有效委托”。开发者、权利方、授权者、开放者可以不同，不能从安装或开发关系自动推导其他权限。

补充验收：逐项回答开发来源如何证明、授权者为何有权授权、开放者为何有权开放、授权给谁/做什么/用哪些资源/向谁披露、费用由谁承担、何时复核与撤销、事后如何重建当时的依据；至少覆盖个人一人多角色与多人分工两个例子。

技能状态：本机未找到完整 superpowers 包；已读取其官方 using-superpowers 与 brainstorming 文档，沿用本仓库 docs/plans 路径，结合已安装的 architecture-designer、security-auditor 与 product-first-frontend。未安装依赖或工具。

设计检查清单：

- [x] 重读原草案、设计索引与用户新增要求。
- [x] 澄清开发者与开放者能否分离，记录用户决定。
- [x] 核对 IAM、应用授权、智能体生命周期与运行准入的实际权威及缺口。
- [x] 比较权限模型，补齐角色/动作/资源/证据/状态与复核规则。
- [x] 明确调用者资源与服务方资源两种执行委托，设计上保留发起人权限上限；尚未执行运行验证。
- [x] 补齐更新、撤销、委托、公开披露与不可抵赖边界及验收案例。
- [x] 更新原设计与索引，通过独立设计复核并修正缺口。

### 独立设计复核

依据用户调用的 superpowers brainstorming 的 builder check，派独立审阅者只读复核。第一轮提出两项重要缺口：发布/许可资格的初始信任根，以及“仅允许摘要披露”如何真正强制执行。

已修订：第 7.2 节明确本域受信创建事务与来源治理的信任根，区分系统归属与知识产权证明；第 7.7 节明确受限原文不进入直接对外输出任务，内部候选须经有披露权者批准具体产物后才可对外供给；第 7.6 节明确每个 Run 固定 initiator，不在单 Run 内混合身份。第二次复核认为两项问题已回答，无本轮必须补充的实质缺口，可据此制定实施计划。

复核属于设计充分性检查，不是安全审计通过、协议兼容通过或真实模型验收。首期信任根、固定 Run 委托与受限摘要处理是本轮提出的具体取舍，尚未获得用户整体确认。文档格式与本地引用另行检查；未运行业务测试。

本轮仍只设计，不实施或启用服务，不因设计流程自动提交工作区其他改动。

## 第三轮：实施计划

用户原话：“可以，按这个设计拆一下实施计划，先把权限和证据链这块做完整，再接对外服务，复用现有体系，不要再建一套。”

该回复确认上一轮设计作为本次实施计划依据。顺序固定为：先完成权限与证据链的领域实现、实际执行约束及隔离验收，再接对外服务；不得以协议或页面先跑通替代前置门禁，不新建身份、授权、版本安装、任务或审计权威。

本轮交付实施计划，明确任务依赖、目标文件、接口衔接、迁移、失败与撤权测试、分块验收及未完成项；不提前实施业务代码或启用外部入口。无新增设计图。首个部署目标与试点作为服务阶段执行前的参数，不妨碍权限阶段的完整计划。

- [x] 核对最新代码的既有权威和测试入口。
- [x] 编写权限/证据前置阶段与对外服务后续阶段的[实施计划](../plans/2026-10-31-agent-permission-evidence-implementation.md)。
- [x] 检查设计覆盖、接口衔接、迁移及验收门禁，更新设计状态与索引。

计划分为 A1–A9 权限/证据阶段和 B1–B5 服务阶段。A9 通过前不接外部入口；来源、许可和开放决定放回智能体领域，授权判定沿用 ctx.authorization，操作授权、审批、预算、Session 与执行账本复用当前权威。未将 AgentGrant 或商店目标设计假定为已完成模块。

按 writing-plans 自检修正：明确 A 阶段真实模型验收只经内部受控任务/原资源接口完成；启用接口同时返回授权决定与实际生命周期状态，避免 allow 被误报为已开放；现有路由和前端 API 文件给出准确落点。设计覆盖矩阵和五类失败边界均映射到任务测试。

本轮没有实施业务代码、执行迁移或运行模型/业务测试；所有任务仍未完成。仅进行文档格式、文件/引用与覆盖检查。下一块是 A1。

## 第四轮：执行 A1–A9

用户原话：“可以，按计划开始实施，从 A1 做起，先把 A1–A9 权限和证据链完整做完并验收，再接对外服务。复用现有体系，保留其他正在进行的改动，每完成一块更新记录。可以使用superpowers来进行整个研发过程的核心决策”。

已开始 A1：重读现有授权端口、审计适配器及测试。沿用现有 `authorization_decisions`，在原决定中加入安全依据引用；拒绝、审计故障、历史兼容和跨归属读取均纳入验收。当前目标文件包含其他工作的未提交或未跟踪内容，所有修改在现状上追加，不整体提交这些文件。

A1–A9 尚未完成；不接入 B 阶段外部入口，不使用日常数据验收，不将逻辑测试等同真实模型验收。

### A1：基础实现与隔离验收通过

在原 `Decision` 上增加版本化 `AuthorizationEvidence` / `AuthorizationBasisRef` 严格契约；新证据引用 UUID v7 记录、不可变修订、内容摘要和确切请求范围摘要。验证结构不代表证明权限，当前资格仍由领域评估器判断。端口只接受评估器返回的证据；`evidenceRequired` 是受信注册策略，旧动作受控兼容，不能让请求或模型选择是否校验证据。

原端口现在拒绝缺少必需依据、请求/策略摘要不匹配、未知字段和不一致修订摘要；证据决定必须持久审计，审计失败或超时不放行。原委托交集保留两侧依据，审计等待后复核依据是否变更。请求、决定和诊断读取得到隔离快照，防止异步等待期间对象变更影响历史事实。

原 `authorization_decisions` 增加白名单 payload 字段，无新增表、无修改已执行迁移；原 SQLite / PG adapter 增加双归属键限定的 `readDecision`，拒绝决定保留适用策略。旧记录标记 `legacy-incomplete`，不补造证据。新记录标记 `recorded` 只说明结构化依据已记载，不表示当前仍有权限或整条链已完成领域核验。SQLite statement 和 PG 事务客户端支持原领域提交；已验证事务失败同时回滚领域变更与审计。实际业务 writer 接入继续在 A2–A7 完成，单独 allow 或审计写入不是业务完成回执。

验证：

- 实施前 `npm test -- tests/authorization-port.test.ts`：17 通过、2 失败，失败为缺证据仍 allow，确认原有行为缺口；存储测试在实施过程中补齐，未声称所有用例均先失败。
- 实施后 `npm test -- tests/authorization-port.test.ts tests/authorization-evidence.test.ts tests/authorization-evidence.pg.test.ts tests/connection-audit.test.ts tests/connection-audit.pg.test.ts tests/connector-authorization.test.ts tests/connections-management-authorization.test.ts`：7 文件、121 项通过，无跳过。包含实际 SQLite 重开、PG 独立临时 schema、双归属隔离、事务回滚、拒绝留证、秘密哨兵、摘要冲突、超时、审计等待期间变更及对象隔离。
- `npm test` 前置服务端构建、`npx tsc -p tsconfig.tools.json --noEmit`、本次源码与测试文件 ESLint 均通过。`scripts/check-boundaries.mjs` 通过（保留原有 loader YAML 基线提示），未修改或放宽边界基线。
- SQLite 临时目录、PG 临时 schema 在测试后清理。未触碰日常业务数据、未运行模型调用；此结果只证明 A1 授权/存储逻辑，不证明 A9 真实模型和全链路验收。
- 未创建 Git 提交：现有授权契约、端口、审计及测试在本轮开始时已是共享未跟踪文件，index.ts 也含其他改动，整体提交会包含其他工作；所有原内容保留。

### 下一块 A2

已核对 `AgentAuthoringService.createAgent`、`AgentPlatformStore`、内存/SQLite/PG 实现与 HTTP 创建入口。创建、初始草稿、编辑文档已原子提交；初始归属应加入该事务。SQLite 复用现有 agent-platform checkpoint，PG 复用原领域表与追加迁移。现有 `actor` / `createdBy` 不是可直接升级的许可证明，后续必须接受信主体和来源事实，保留旧记录缺证据状态。A2 尚未修改业务代码或完成验收。

未完成：A2–A9 领域事实、许可/委托/资金/开放资格、执行和披露约束、管理装配、真实模型验收与全量检查；B1–B5 不得提前接入。

### A2 第一块：受信直接创建的原子来源记录

上一 goal turn 分类为 progress：A1 已改变代码并取得隔离验收证据。本轮继续使用 executing-plans / Code，保留并行改动，未创建新的授权服务、目录或运行环境。

已完成：

- 新增智能体领域 `creation-evidence.ts`，记录创建证据 ID、agent / 初始 draft ID、归属 scope、受信 accountId 或本机 ownerId、设备引用、初始草稿摘要和安全内容摘要。`origin=trusted-create` 只证明本域创建事实，不声称原创、外部来源可信、已获服务许可或当前仍有权限。引用已存在的历史 accountId 时沿用 `@keeco/ids` 的显式旧引用兼容读取，不分配替代账号。
- `AgentAuthoringService.createAgent` 用与业务输入分离的第二参数接受宿主主体，拒绝范围不匹配和未获本轮支持的 service / agent-run 主体；请求体作者、主体及许可字段不建立权利。现有 HTTP 创建入口在 Web 与本机装配中读取统一主体服务的请求结果，缺少必需身份则拒绝，未添加外部服务入口。
- 在原 `AgentPlatformStore.createAgent` 原子写入智能体、草稿、编辑文档及创建记录。内存/SQLite 复用原平台 state，SQLite checkpoint schema 4 防止旧 reader 写回时丢失新 map；PG 使用同一事务和新增迁移 `0355_agent_creation_evidence.sql`。旧 checkpoint 保留所有旧资源、不补造创建证据；旧创建的受信重试也不会升级旧记录。
- 根记录严格验证归属、草稿/编辑文档关联和摘要，读取不将损坏记录当作缺失。后续编辑不重写创建证据。重试先核验原 actor 和权威主体；并发相同幂等键由存储保证只提交一次，服务端在已提交事实基础上安全重放。
- 原生命周期 PG 测试会直接清空共享测试表，本轮改为独立临时 schema 并清理；同时按当前 `asset-localization.ts` 的字符串正文契约更新一个旧名称结构断言，没有改动领域行为来迎合旧测试。

验证证据：

- 实施前新增 2 项行为失败：不匹配主体仍创建，以及没有权威创建记录；后续新增并发测试实际复现同键生成 2 个智能体。修复后均通过。
- 最终命令：`npm test -- tests/agent-publication-permission.test.ts tests/agent-publication-permission.pg.test.ts tests/agent-platform-lifecycle.test.ts tests/agent-creation-host-isolated.test.ts tests/authorization-port.test.ts tests/authorization-evidence.test.ts tests/authorization-evidence.pg.test.ts tests/connection-audit.test.ts tests/connection-audit.pg.test.ts tests/connector-authorization.test.ts tests/connections-management-authorization.test.ts`：11 文件、150 项通过，无跳过。
- 新增用例覆盖真实 SQLite 重开和旧格式升级、真实 PG 创建记录写入失败导致四类记录共同回滚、实际本机宿主 HTTP 身份装配、未认证请求 401、未建立本地账号、主体/租户隔离、历史引用保留、重复与并发创建，以及原 A1 授权回归。本机宿主测试启用现有 admissionRuns 装配，没有配置或调用模型。
- 服务端构建、`npx tsc -p tsconfig.tools.json --noEmit`、目标文件 ESLint、架构边界检查通过；边界检查保留既有 loader YAML 基线提示，未放宽基线。使用独立 SQLite 根、附件目录、cookie 及 PG schema，测试结束已清理；没有向日常库写测试数据。

A2 仍未完成：创建记录不是服务许可。下一块需接入 `packages/plugins/src/builtin/agents/tools.ts` 的原生创作工具，以及 `packages/plugins/src/builtin/authoring/agent-creator/src/domain.ts` / `packages/execution-plane/src/creator-platform.ts` 的 Creator 路径。这些入口当前只有经过旧 gate 的 actor 或 CreatorActor，不可凭字符串直接补造 account/owner 证明；须消费已有运行准入、委托和宿主身份事实，保留原本的执行归属。随后继续构建/导入/派生的来源传递、受信来源权威适配、明确服务许可与原授权端口的资格评估、更新/撤销和 SQLite/PG 验收。当前 A2 复选项保持未完成，A3–A9 和 B 阶段尚未完成/接入。

本轮未整体提交：原平台 store、内存/SQLite/PG 适配器及宿主装配包含其他未提交改动，未覆盖或回退。全量 `npm run check` 与 A9 真实模型验收尚未执行，不作整体完成声明。

### 实施计划状态校对

按用户“先把权限和证据链这块做完整，再接对外服务，复用现有体系”的要求复核实施顺序。保留 A1–A9 → B1–B5 的硬门禁，将 A2 细分为受信直接创建、原生工具创建、Creator 创建、来源传递和服务许可五个可独立验收子块。

修正计划末尾仍写“全部未实施”的过期状态，与已记录的 A1 和 A2.1 验收一致。工作区已有原生工具创建取证的未完成改动，A2.2 标为实施中，未标验收通过；Creator 的持久恢复身份与实际副作用提交栅栏仍分别属于后续 A2.3 和 A6。不得把来源证明当作服务许可，也不得把派发取证当作副作用提交时的权限保证。

本次只修改计划与过程记录，保留工作区业务改动；不执行迁移、模型调用或启用对外服务。后续按原有目标继续完成 A2–A9，逐块更新实际验证结果。

### A2.2：原生创作工具的运行证据

上一 goal turn 只校对计划，按持续实施目标计为 no progress；本轮已继续修改并验证业务路径。继续按 executing-plans / Code 执行，保留其他智能体工作，没有整体提交共享文件。

实现与边界：

- 在原创建证据契约增加 schema 2，记录既有 Run、委托、调用、attempt、代际、封存绑定及原始参数摘要；直接创建的 schema 1 保持可读。原生调用标识是协议关联值，显式区分 `native-tool` 与使用实体 UUID v7 的 `ledger-tool`；不改写既有调用标识，不把调用标识当新实体 ID。
- `agent-authoring.create` 必须由宿主提供实际派发取证读取器。无读取器、仅自报 callId、错主体/归属、错调用或写入栅栏、失效身份、过期派发、已取消 Run 均不能建立创建证明。参数经过原工具 schema 校验，规范化后的实际参数与原派发语义一致，证据仍保留原始派发摘要；调用 schema、能力版本及副作用类型也须匹配。
- 取证复用 `RunStore.readNativeToolDispatch` / 原 call、attempt、`isDispatchCurrent`，不新增派发库。身份恢复从原封存绑定与当前身份权威读取；提取原 `connector-run-authority.ts` 内的同源读取函数为 `createRunPrincipalReader`，原外部调用评估器也继续使用该函数的同一内部来源。纯身份读取不注册评估器、不授予操作权限、不依赖外部应用凭据。
- API 与 worker 的原生创作工具已接入读取器，仍沿用原 actor gate、资源权限及原创建事务；工具派发传递真实 attempt/native 引用。未为了本机接入另建工具运行环境：本机当前创作入口仍走待处理的 Creator 路径。
- 读取器在异步身份检查后重读实际派发/调用内容；`AgentAuthoringService` 在处理和持久化前复核，重试保留原创建根；捕获输入/主体快照，避免等待期间对象变化。证据不保存会话凭据、writer fence 或原始草稿正文。
- 这些检查证明来源，尚不是 A6 的副作用提交原子权限栅栏，也不是对外服务许可。A8/A9 仍须验证完整宿主装配及真实模型链路，不能从这里的逻辑验收推断已完成。

验证：

- 真实 SQLite 派发测试首先复现原生 callId 被误当 UUID 的失败；旧派发 fixture 起初因缺少原系统的人工批准无法领取，已通过原 `decideApproval` 补足批准，没有绕过门禁。后续故障注入复现身份等待期间旧调用参数变化仍返回证据，修复后拒绝。
- 最终命令：`npm test -- tests/agent-creation-provenance.test.ts tests/agent-creation-provenance.pg.test.ts tests/agent-publication-permission.test.ts tests/agent-publication-permission.pg.test.ts tests/agent-platform-lifecycle.test.ts tests/agent-creation-host-isolated.test.ts tests/plugins-builtin-modules.test.ts tests/native-agent-tools.test.ts tests/native-connector-dispatch.test.ts tests/native-connector-dispatch.pg.test.ts tests/authorization-port.test.ts tests/authorization-evidence.test.ts tests/authorization-evidence.pg.test.ts tests/connector-run-authority.test.ts tests/connector-run-authority.pg.test.ts`：15 文件、282 项通过，无跳过；包含原主体恢复与委托评估回归。
- 新增 21 项 SQLite/工具行为与 1 项 PG 跨连接用例，覆盖双派发路径、规范化摘要、本机真实 owner 来源、伪造引用、错误 schema/副作用、等待期间失效/篡改、提交前复核、取消后重试、不可变根及关闭重开。PG 使用正式迁移及独立临时 schema；SQLite 用临时数据目录；清理完成，未触碰日常数据。
- 服务端构建、目标文件 ESLint、架构边界检查通过，保留既有 loader YAML 基线提示。全仓 `tsconfig.tools.json` 检查只剩 `tests/office/office-host-follow.test.ts:14/17/20` 的 3 项缺少参数错误；没有修改该并行测试或放宽类型规则。本次测试范围使用继承原配置的临时配置（含原 Fastify 类型增强）单独检查通过，临时配置已清理。
- 未运行模型调用或全量 `npm run check`，不声称 A9 已验收。没有新增迁移；schema 2 使用 A2.1 原证据存储和事务。

下一块 A2.3 已定位：`CreatorService.create` 将 actor 写入持久 job，`locked` 会更新 `modelOrigin`，`actorOf(job)` 在后续保存时恢复 actor；`createCreatorAgentDomain.save` 仍仅传 actor 字符串创建 Agent。需从原受信入口和已准入调用建立持久的创建来源，复用原 Creator job 保存，恢复时另行复核当前资格；不得把旧 `modelOrigin` 当持续有效派发，也不得持久化整个含凭据的 Principal。HTTP、原生工具、个人本机与 Web/worker 均须覆盖，保持旧 job 缺证据，不静默补造。之后继续 A2.4/A2.5、A3–A9；B 阶段保持关闭。

### A2.3：持久来源、真人命令受理与智能体创建衔接

本块继续原实施目标，已改变业务代码并获得隔离验证证据，属于 progress。继续按 executing-plans / Code 推进；没有新建授权、任务或运行权威，没有整体提交或覆盖其他工作。

实现与边界：

- 在原 `CreatorJob` / `session_creations` body 保存严格的创建来源记录，引用原 job、Session、真人输入或准入调用，以及 account/local-owner、设备和摘要。来源由单独的宿主参数传入，不接受模型内容或 actor 扩展字段建立证明；actor 持久化改用白名单，不保存完整 Principal 或凭据。
- 原内存、SQLite、PG Creator store 在创建、重试、读取、取消和检查点验证范围及摘要，禁止通过检查点增补、删除、改写来源；旧任务保持缺证据，同幂等键不能改换创建主体，内存实现同时拒绝覆盖已有主键。历史来源与当前 `authorize` 分开；恢复和后续动作仍走原授权。
- `creatorInputCreationContext` 消费 Session 已持久受理的真人输入和封存身份；API/worker 复用原 `runActorActive`，本机复用原本机所有者检查。该路径只记录安全引用，不把认证会话 ID 或本机秘密写进来源。`creatorModelJob` 从含完整输出的模型投影中移除来源证明。
- `createCreatorAgentOriginReader` 读取原任务及已落库 draft intent，核对来源摘要、Session、代际、操作、正文、prepared 上下文与依赖；在当前授权等待返回后再读取任务。`createCreatorAgentDomain.save` 经原 `AgentAuthoringService.createAgent` 和原创建事务保存 schema 3 来源引用，关联原创建证据、job、Session 与操作摘要；schema 1/2 保持可读，未增加表或迁移。
- 取消恢复只核对已经提交的结果，不授予写权限；恢复上下文不能用于新建 Agent。智能体已经落库、任务回执丢失时，原 Creator 恢复逻辑能找回同一结果并保留原来源。编辑既有智能体不会重写原创建根，派生/修改来源仍留待 A2.4。
- 此处的来源复核不是 A6 原子副作用权限栅栏，也不证明服务许可、模型行为或整体宿主装配完成。

验证：

- 首个故障测试复现损坏 Creator 来源仍能持久化；智能体衔接测试先复现已有可信 Creator 来源却得到 `null` Agent 创建证据，修复后通过。后续故障注入覆盖提交成功后丢失回执与取消。
- 最终命令：`npm test -- tests/creator-creation-evidence.test.ts tests/creator-creation-evidence.pg.test.ts tests/sqlite-creator-store.test.ts tests/creator-store-isolated.pg.test.ts tests/creator-agent-domain.test.ts tests/creator-model-projection.test.ts tests/conversational-creators.test.ts tests/session-creators.test.ts tests/agent-publication-permission.test.ts tests/agent-publication-permission.pg.test.ts tests/agent-creation-provenance.test.ts tests/agent-creation-provenance.pg.test.ts`：12 文件、116 项通过，无跳过。
- 覆盖实际 SQLite 创建、关闭重开及真实本机 owner 权威（不创建账号），PG 正式迁移/独立临时 schema/跨连接读取/事务失败回滚，错误主体与 Session、旧记录不补证据、恶意字段不持久化、模型投影去除证明、授权等待期间写入意图变化、撤权、取消和只读恢复。所有临时数据目录和 schema 清理完成，没有写日常库。
- 服务端构建、目标文件 ESLint、架构边界检查通过，保留既有 loader YAML 基线提示。全仓工具类型检查仍受到 `tests/office/office-host-follow.test.ts:14/17/20` 三项并行参数错误影响；本次新增测试的三项类型错误已修复。继承原工具配置、包含所需 Fastify 增强的定向类型检查通过，临时配置已清理；不把局部通过宣称全仓检查通过。
- 未运行真实模型调用、完整宿主交互或全量 `npm run check`。既有逻辑测试的确定性执行 fixture 只验证持久化与权限路径，不作为真实模型验收证据。

未完成与下一块：A2.3 的 `createCreatorNativeTools` / `_create` 直接建任务入口仍需接入原 RunStore 实际 native/ledger 派发及当前身份，不能从旧 `modelOrigin` 推断授权，也不能在重试时给旧 job 补根。当前真人命令受理已有根的任务保留该来源；原生直接新建没有来源时保持缺证据。随后完成 A2.4/A2.5、A3–A9，B 阶段继续关闭。

### A2.3：原生直接创建与本机宿主恢复验证

本块已完成代码及隔离验收，属于 progress。沿用 executing-plans / Code 和用户持续实施授权；保留共享工作区改动，没有整体提交。A2.3 创建来源逻辑完成，整体 A2、A8/A9 尚未完成。

实现与边界：

- 从 A2.2 的读取器提取 `tool-creation-provenance.ts`，Agent 创建与 Creator 创建共用原 RunStore、封存绑定、当前主体和实际派发核验。没有新增授权库或派发库。Creator `_create` 在缺少受信读取器或派发引用时拒绝，在异步身份检查前快照实际参数，旧任务重试不补根。
- 本机、API、worker 的原生 Creator 工具均装配该读取器。worker 已随并行重构迁至 `packages/execution-plane/src/worker.ts`，本次接入当前入口，未恢复旧入口。本机使用原所有者权威，不创建账号、不依赖外部应用凭据；`modelOrigin` 继续只承担既有用途，不作为持久授权依据。
- 原 `RunStore.revalidateSessionRun` 增加可选的确切 Session 预期值，SQLite/PG 使用原持久绑定核对，内存缺少 Session 权威时拒绝。PG 的公开 RunRecord 不暴露内部 Session 绑定，读取器没有从可变输入或不存在的字段推断真实绑定；异步身份等待后再次核验。
- 完整本机宿主暴露了 A2.2 的协议关联假设：原生工具回调的 runtime call ID 与账本 `tool:` call ID 表示不同，native attempt ID 也不是实体 UUID。读取器核对原有映射并保存账本原值；Agent/Creator 证据严格区分 native 的不透明 call/attempt 关联与 legacy ledger 的 UUID 实体引用，没有改写账本 ID、分配替代 ID 或修改已应用迁移。
- 仍复用原 Creator job 与 Agent 创建事务。可信来源、Session 成员状态、派发代际/期限、参数/schema/能力版本与原 actor gate 都需成立；来源校验不替代 A6 副作用原子授权，不产生服务许可。未装配可信创建上下文的旧 MCP 私有草稿保持缺证据，不因此获得开放资格；没有接入新对外服务。

验证证据：

- 新增 SQLite/PG 运行派发、真实 Session 绑定与 Creator→Agent 链路测试，覆盖 native/legacy、缺读取器、错参数/Session/命令/派发、撤权/取消/过期、旧任务不补证据、对象变更和身份等待期间绑定变化。PG 首次失败暴露了读取内部 Session 事实的错误假设，改为扩展原权威校验入口后通过。
- 本机宿主自动化用例覆盖 `/skill-creator`、`/business-system` 及不带斜杠命令的原生工具直接创建；均在独立 SQLite 根、附件与 cookie 中完成保存及重启恢复，核对来源根不变。旧 fixture 按当前权限 API 的可授权项确认，并改读当前本机身份返回的 `scope.userId`，没有放宽生产权限或恢复旧账号字段。
- 最终命令：`npm test -- tests/creator-native-provenance.test.ts tests/creator-native-provenance.pg.test.ts tests/creator-creation-evidence.test.ts tests/creator-creation-evidence.pg.test.ts tests/creator-agent-domain.test.ts tests/creator-model-projection.test.ts tests/conversational-creators.test.ts tests/session-creators.test.ts tests/agent-creation-provenance.test.ts tests/agent-creation-provenance.pg.test.ts tests/agent-publication-permission.test.ts tests/agent-publication-permission.pg.test.ts tests/session-dispatch-authorization.pg.test.ts tests/connector-run-authority.test.ts tests/connector-run-authority.pg.test.ts tests/native-agent-tools.test.ts tests/plugins-builtin-modules.test.ts tests/local-creator-harness.test.ts`：18 文件、239 项通过，无跳过；前置服务端构建通过。所有临时目录及 PG schema 清理完成，未写日常数据。
- 本次目标源码/测试 ESLint、继承原配置的定向测试类型检查和架构边界检查通过；临时类型配置已清理，未放宽规则，保留原 loader YAML 基线提示。此前全仓工具类型检查受到并行办公模块错误影响（`office-host-follow.test.ts` 参数以及当时 `docx-format.ts` 字段），本轮不宣称全仓检查已通过。并行 app-store 文件曾有短暂语法错误，后续由其工作恢复，最终服务端构建已通过，没有改写该文件。
- 首个缺读取器 fixture 起初因缺少必需输入字段失败，补正时门禁已实现，因此不将其记作有效的实施前行为失败证据；真实宿主关联标识错误及 PG Session 绑定错误均是实际失败后修复。
- 本轮完整宿主用例是自动化协议/权限/持久化测试，使用确定性模型适配；未调用真实模型，不能作为 A9 模型行为验收，也未运行全量 `npm run check`。API/worker 代码装配与局部逻辑验证不等于多宿主完整运行验收。

下一块 A2.4：已定位原 `construction-sources.ts` 的转换摘要与 `construction-service.ts` 的来源/构建写入；这些摘要目前只说明内容一致性，不能直接升级成发行方或许可权证明。继续在原 construction、构建、发行与安装事实中保留创建根及已知上游，缺证据保持不可开放，随后完成 A2.5、A3–A9。B1–B5 继续关闭。

### A2.4 开始：草稿来源保留与候选版本传递

上一 goal turn 完成 A2.3 验收及权威记录更新，分类为 progress。本轮继续原目标，未缩小 A1–A9 的范围。核对原存储发现：普通草稿保存没有来源字段，construction 导入直接替换草稿；后续原生构建无法从草稿证明已知上游。先在原草稿事务记录创建根和实际 construction 输入引用，普通编辑只能保留，导入只追加；随后在原候选版本/发行关系中固定这些依据。旧草稿不补完整历史，内容摘要不等于来源信任。A2.4、A2.5 及后续阶段保持未完成，B 阶段不接入。

### A2.4 第一块：原草稿事务保留来源

实现与边界：

- 原 `AgentDraftRecord` 增加严格的 `sourceEvidence`：绑定本域 agent/draft、当前版本/摘要、既有创建根及实际 construction 输入的安全引用。创建根仍由 A2.1–A2.3 的原领域记录拥有，不复制主体/凭据、不新建来源数据库。`history=recorded` 只说明这段草稿历史被记录，不代表原创、上游可信或允许对外服务；没有可信创建根时保持 `creation=null`。
- `createAgent` 同一事务保存根引用；原 `saveDraft` / `saveDraftWithAgent` 校验并保留来源。省略字段不能删除历史，指定另一份来源不能改写原根。普通编辑与受控文本格式迁移同步绑定新版本/摘要；读取得到不一致版本、摘要或来源时拒绝，原生构建也不能跳过这一检查。
- 原 construction 转换保存草稿时传入 run/fence 引用，存储从原 run/input 读取事实，核对归属、操作者、当前阶段、代际、原草稿版本和源字节摘要；PG 在原草稿事务持有行锁，SQLite 在原 checkpoint 事务完成。非 native 输入追加已知上游，改名、编辑或后续 native construction 不删除引用；取消或过期代际不能写入。内存/SQLite 不再允许覆盖已经存在的 construction input/run，与 PG 原主键限制对齐。
- 新增迁移 `0360_agent_draft_source_evidence.sql`，只给原 `agent_drafts` 增加 JSONB 字段与对象检查，旧值为 NULL；没有改已执行迁移。SQLite checkpoint 写入 schema 5，继续读取 1–4，旧 reader 不得覆盖新来源。旧草稿保持缺历史；之后导入只能建立 `legacy-incomplete`，即使另有创建根也不补造丢失历史。
- 来源记录与草稿一起提交；PG 异步等待前捕获输入快照。损坏来源或记录容量不合法属于确定的无效输出，construction 拒绝完成，不以持久化暂时不可用无限重试。后续候选版本绑定、跨智能体派生、来源治理和服务资格尚未完成，本块不能作为开放服务依据。

验证：

- 实施前在内存及真实 SQLite 复现草稿没有来源绑定的行为失败；SQLite fixture 最初调用参数错误已按原接口修正，再确认真实失败。之后新增 PG 旧 writer 用例复现只改版本仍可读，补版本/摘要绑定后拒绝。过程中修正测试 fixture 的 avatar 格式、持久读模型比较及快照引用复制，没有放宽生产约束来通过测试。
- 本次来源测试共 19 项，覆盖原创建事务、真实 template/git 导入、编辑和 native 后继、未证明创建者、源输入不可覆盖、伪造/跨 scope/取消/代际失效、SQLite 关闭重开、历史记录不补证据、PG 跨连接、源写入失败导致草稿和身份更新一起回滚、旧 writer 漂移拒绝。
- 回归命令：`npm test -- tests/agent-source-evidence.test.ts tests/agent-source-evidence.pg.test.ts tests/agent-publication-permission.test.ts tests/agent-publication-permission.pg.test.ts tests/agent-platform-construction.test.ts tests/native-agent-build.test.ts tests/native-construction.test.ts tests/agent-creation-provenance.test.ts tests/agent-creation-provenance.pg.test.ts tests/creator-agent-domain.test.ts tests/creator-creation-evidence.test.ts tests/creator-creation-evidence.pg.test.ts tests/creator-native-provenance.test.ts tests/creator-native-provenance.pg.test.ts tests/asset-i18n-roundtrip.test.ts`：15 文件、160 项通过，无跳过。均使用独立 SQLite/PG schema，结束清理，未触碰日常数据。
- 最后将来源结构错误统一归类为无效输出后，重跑 `npm test -- tests/agent-source-evidence.test.ts tests/agent-source-evidence.pg.test.ts tests/agent-platform-construction.test.ts`：3 文件、45 项通过，无跳过。
- 服务端构建、目标文件 ESLint、定向测试类型检查和架构边界检查通过；保留原 loader YAML 基线提示。未运行全量 `npm run check` 或真实模型验收，未声称 A9 通过。共享文件保留其他修改，没有整体提交。

下一块继续 A2.4：将不可变草稿来源绑定到候选版本的实际构建事务，再沿原 revision/release/installation 引用核验。相同内容不能合并不同来源，历史候选不得用当前草稿补证据；同时补跨智能体派生与原来源治理的适配。A2.5、A3–A9 保持未完成，B1–B5 保持关闭。

### A2.4 第二块：候选来源与原发行、安装引用

本块继续原目标，属于 progress，未将 A2.4 或权限阶段整体标为完成。沿用 executing-plans / Code，保留共享工作区修改，没有整体提交。

实现与边界：

- 在原候选记录保存严格的来源快照，绑定 agent/draft、构建时的草稿版本和摘要、编译器及行为摘要、创建根、实际 construction 输入和工作流绑定。原生构建在原构建事务固定来源；通用候选创建在原草稿锁及预期版本下写入，拒绝伪造来源、旧版本及与草稿不符的行为。内存候选主键不再允许覆盖，与 PG 原主键一致。
- 新候选的 v2 authority digest 包含来源摘要，相同构建字节而来源不同不再合并成一个候选；原 artifact 字节仍可按原规则复用。旧候选/未跟踪历史草稿保持缺证据，v1 摘要及旧编译器输出不变，不从当前草稿补造过去。新版含来源写入不能静默降级；无来源旧记录采用原明确列集保存，不以捕获缺列异常切换语义。
- 原准入校验核对新摘要，原 revision/release/installation 继续引用同一个候选摘要；没有新增版本、发行或安装权威。实际准入、个人发行和安装测试证明后续草稿编辑不改变已安装版本来源，原撤销门禁仍生效。
- readCandidateSourceChain 从原候选及原创建/construction 记录解析依据，核对 scope、身份引用和原输入字节摘要；摘要自洽但原创建记录缺失仍拒绝。该读取只说明历史事实，不授予当前访问权限、来源信任或服务许可；未暴露新的公开 API。
- 新增迁移 0361_agent_candidate_source_evidence.sql，仅扩展原候选 JSONB 字段，历史 NULL 不补值；SQLite checkpoint 写入 schema 6，继续读取旧 schema。没有改已执行迁移、另建证据库或接入外部服务。

验证：

- 实施前测试实际复现新候选没有来源、相同字节经 template 导入后仍复用旧候选的行为失败。新来源套件 18 项覆盖内存/真实 SQLite/PG、源引用解析、相同字节不同来源、错误/陈旧来源提交、不可变主键、旧候选不补历史、真实准入发行安装关系、SQLite 关闭重开、PG 跨连接和构建事务注入失败后全量回滚。
- 回归命令：`npm test -- tests/agent-candidate-source.test.ts tests/agent-candidate-source.pg.test.ts tests/agent-source-evidence.test.ts tests/agent-source-evidence.pg.test.ts tests/agent-publication-permission.test.ts tests/agent-publication-permission.pg.test.ts tests/native-agent-build.test.ts tests/native-construction.test.ts tests/native-graph-build.test.ts tests/agent-platform-construction.test.ts tests/agent-platform-lifecycle.test.ts tests/agent-admission-proof.test.ts tests/agent-admission-commit.test.ts tests/creator-agent-domain.test.ts tests/creator-native-provenance.test.ts tests/creator-native-provenance.pg.test.ts`：16 文件、200 项中 199 项通过，1 项旧迁移 fixture 失败，无跳过。
- 该失败为 pre-0097 表没有 avatar_ref，测试却使用现代创建 writer；改用既有 historicalAgentStore 写历史表结构，未放宽生产适配器。之后 `npm test -- tests/agent-admission-commit.test.ts` 的 18 项全部通过。较早扩大回归时，同样修正 native graph 历史 fixture，并为其现有 API 测试使用标准 boundedTestDatabase 事务超时配置；最终上述大回归中 native graph 全部通过。没有将修复后的单套重跑表述为整套重新运行。
- 服务端构建、目标文件 ESLint、定向测试类型检查及架构边界检查通过。临时类型配置首次漏掉 app-core.ts 的 FastifyRequest.localActor 原类型增强，补入后通过，未改生产类型或放宽规则；临时配置清理完成。边界检查保留原 loader YAML 基线提示。
- 全部数据库测试使用独立 SQLite 数据目录或 PG 临时 schema 并清理，未写日常库。未运行真实模型调用或全量 `npm run check`，不声称 A8/A9 或服务开放已完成。

下一块：继续 A2.4 的跨智能体派生及来源治理。当前共享工作区已出现 packages/app-store/src/sources.ts、admission.ts、原 AppStoreCatalog.getSource 等来源端口，应按当前实际 writer 核验其适用范围，再做适配；目录来源记录和扫描准入不能直接当对外服务许可。不得恢复旧来源 writer 或新建通用品类信任表。之后继续 A2.5、A3–A9，B1–B5 保持关闭。

### A2.4 第三块：原创建事务保留同域派生依据

上一 goal turn 完成候选来源验收及记录更新，分类为 progress。本轮继续用户要求的 A1–A9 完整实施与验收，没有缩小目标；本块仍是 A2.4 的部分交付。未启用对外服务，未创建另一套授权、版本或安装体系，保留共享工作区其他修改。

实现与边界：

- 原 AgentAuthoringService.createAgent 支持明确的上游候选引用；创建幂等摘要同时绑定内容和上游，重试不能移除或改换来源。派生者建立自己的创建根，不复制或转移原创建者的根及权限。宿主须提供原资源授权的适配，并在创建和重试时检查；缺主体、缺适配、错 scope、错摘要或撤权时拒绝。当前正式宿主尚未启用此适配，留待 A3/A8 纳入原授权评估与证据；这些布尔门禁不是 A6 原子权限栅栏或完整授权审计。
- 原内存/SQLite/PG 创建事务解析原候选并保存 agent/candidate/digest 引用。PG 在同一事务持有上游候选共享锁；SQLite 使用原 checkpoint。没有新表或迁移，原 JSON 字段保存增量；checkpoint 写入 schema 7，继续读取旧版，旧 reader 不能改写新结构。普通编辑、后续导入及候选构建均保留派生引用。
- readCandidateSourceChain 沿原不可变候选解析多级上游及原创建/construction 证据，限制 32 层、128 个节点，检查循环、错误智能体引用/摘要和缺失记录；创建前拒绝超过边界的派生。历史上游缺来源仍返回缺证据，不能因为下游创建根完整就补造原历史。当前只支持同一权威、同一 tenant 范围的显式候选引用；跨本机/云端权威来源未被假设为可直接读取。
- 原 HTTP 创建入口透传并校验 sourceCandidate，不会丢弃显式来源后创建新根；来源资格不可用返回 403，格式/依据错误明确拒绝。请求体不能替换宿主主体。原生工具严格 schema 尚未增加派生参数，Creator 来源传播及全宿主接入不能从这个域测试推断完成。
- 当前并行商店实现已使用 AgentAppStoreSource 和原 readCandidateSourceChain。本块在其原来源判定处补一项拒绝：含派生上游但尚无上游发布权核验时不能当作本域独立原创来源准入。没有新增信任表、扫描器或商店权限；目录准入、发布权及对外服务许可仍是不同依据。普通粘贴内容不能凭相同字节推断来源或法定权利，当前保证限定为已记录/显式引用的来源。

验证：

- 第一个测试在实现前实际复现原 createAgent 忽略已知上游，来源只有新创建根。新套件共 20 项，覆盖内存/SQLite/PG、不同创建者、多级引用、后继编辑与 template 导入、缺适配/撤权/跨 scope/错摘要、幂等改源、输入在授权等待期间变化、原根消失、32 层边界、SQLite 重开、PG 创建事务回滚及跨连接读取、HTTP 主体与参数处理、准入成功不能代替上游发布权。
- 首轮新增共享用例中，两项失败来自测试写法：内存原 saveDraft 同步抛错未包进 Promise、PG 持久读模型与创建返回值的既有 i18n 投影不同。改为捕获实际拒绝并比较权威读取值，没有放宽生产语义。定向类型检查发现故障注入修改 ReadonlyMap，改为构造新的测试 Map 再 restore；不更改存储接口。
- 最终回归命令：`npm test -- tests/agent-derivation-source.test.ts tests/agent-derivation-source.pg.test.ts tests/agent-derivation-route.test.ts tests/agent-derivation-publication.test.ts tests/agent-candidate-source.test.ts tests/agent-candidate-source.pg.test.ts tests/agent-source-evidence.test.ts tests/agent-source-evidence.pg.test.ts tests/agent-publication-permission.test.ts tests/agent-publication-permission.pg.test.ts tests/agent-platform.test.ts tests/agent-platform-construction.test.ts tests/creator-agent-domain.test.ts tests/creator-native-provenance.test.ts tests/creator-native-provenance.pg.test.ts tests/app-store-agent-source.sqlite.test.ts tests/app-store-agent-source.pg.test.ts`：17 文件、180 项全部通过，无跳过。
- ReadonlyMap 测试修正后再跑 `npm test -- tests/agent-derivation-source.test.ts`：12 项通过。服务端构建、目标源码/测试 ESLint、继承原配置的定向测试类型检查及架构边界检查通过，保留原 loader YAML 基线提示。测试使用独立 SQLite 目录和 PG 临时 schema 并清理，未写日常数据。未运行全量 npm run check 或真实模型调用，不声称 A9 完成。

下一块继续 A2.4：消费当前目录来源权威并区分已核验来源、外部/缺失来源和派生上游许可；跨权威引用、Creator/工具来源传播与正式宿主装配仍须明确落点，不能留作默认放行。之后完成 A2.5 服务许可及 A3–A9，B1–B5 继续关闭。

### A2.5 第一块：原智能体领域的个人许可与审计依据

上一 goal turn 完成同域派生代码、隔离验收与记录更新，分类为 progress。本轮继续原 A1–A9 目标；A2.4 来源治理需要消费确切许可事实，因此先落实 A2.5 本域许可闭环，再补上游/跨权威适配。两块都没有标为整体完成。继续使用 executing-plans / Code，未覆盖并行修改、提交整个工作区或启用 B 阶段。

实现与边界：

- 新增同领域 service-license.ts，原 AgentPlatformStore 保存不可变许可与撤销记录。许可绑定原智能体、确切候选/创建根、发行许可者、完整条件、命令摘要与授权决定；表达固定版本或明确的全部版本、指定主体或全部已认证主体、browser/A2A/ACP 服务形式、指定或任意宿主、起止时间与转授限制。没有新增通用 Grant 数据库、安装库、执行循环或凭据库。
- publication-permission.ts 实现 ResourceEvaluator，注册到原 ctx.authorization 的资源类型，而非独立授权引擎。个人根须同时满足原身份/资源权威解析出的当前所有者、受信创建根、原生构建与存活的准入证明；普通编辑/管理员权限、作者字符串及企业雇员身份不能升级为许可权。导入、派生和缺少依赖权利依据的版本保持拒绝。正式宿主尚未注册该评估器，当前隔离装配验证不等于产品已启用。
- 使用资格独立判定受领人、当前身份、版本、宿主、服务形式、期限和撤销。明确广泛许可可供不同账号使用，不要求按每个安装重复批准；全部版本许可仍逐候选检查来源，后续导入未知上游不会被原许可覆盖。资格 allow 不授予模型额度、文件、应用、部署或披露权限，不启动服务。转授条件已保存，但有限子许可/企业代表资格仍待 A3 及后续许可链实施，不能把字段当作功能已验收。
- 原 AuthorizationRequest 增加非权威的 licenseUse 目标坐标；原请求摘要在该字段存在时才加入它，保留无该字段的旧摘要。许可正文、命令摘要、完整请求摘要和原持久审计必须一致；记录只保存安全主体/设备引用，不保存 cookie 或会话凭据。拒绝在有已知依据时保留相关许可/创建根及策略引用。
- 迁移 0362_agent_service_licenses.sql 只新增智能体领域的许可/撤销事实，不回填旧安装或发布记录。PG 在原事务核验来源及原审计记录，利用唯一键保证幂等；SQLite 在原 checkpoint 写入，schema 升至 8 并保留旧版读取。撤销不覆盖原许可，重复授予/撤销和原请求重放不复活已撤销许可。
- 原授权端口先持久记录“该操作获准”，领域许可/撤销记录表示实际提交；二者引用一致。许可写入失败时允许决定可作为尝试历史保留，不能冒充已提交回执。本块尚未完成许可原子更新、最终变更回执与审计的事务衔接，也不是 A6 的身份/授权撤销代际提交栅栏；后续必须补齐，不能凭本轮逻辑验收放行服务。

验证与适用边界：

- 故障注入实际复现：修改许可范围、重算正文摘要但复用原审计决定时，原写入实现仍接受。修复后重新核对命令与原完整请求摘要；进一步连同命令/证据摘要一起伪造，SQLite/PG 仍因不匹配原持久审计而拒绝。没有用一张自洽摘要当授权事实。
- 共享 SQLite/PG 用例覆盖广泛许可给不同主体、受众/宿主/服务形式/版本/期限的独立边界、并发重试、永久撤销、全部版本后导入未知来源、重开/跨连接、伪造许可方、企业权利未解析、身份停用与审计失败。实际 SqliteLocalOwnerStore 用例完成本机所有者的授予/使用资格/撤销，核对未创建任何账号；不需要管理员。
- 首次 SQLite 恢复测试错误地在关闭旧句柄后继续使用原 service，已调整为在重开前完成该操作。真实本机测试将错误的 get 调用改为原 current 方法，并按既有历史空账号表检查零记录，不假设表必须不存在。新增故障测试遗漏 await 的异步断言已补齐，未修改产品行为来迎合 fixture。
- 主要回归命令：`npm test -- tests/agent-service-license.test.ts tests/agent-service-license.pg.test.ts tests/agent-service-license-local-owner.test.ts tests/agent-publication-permission.test.ts tests/agent-publication-permission.pg.test.ts tests/agent-source-evidence.test.ts tests/agent-source-evidence.pg.test.ts tests/agent-candidate-source.test.ts tests/agent-candidate-source.pg.test.ts tests/agent-derivation-source.test.ts tests/agent-derivation-source.pg.test.ts tests/authorization-port.test.ts tests/authorization-evidence.test.ts tests/authorization-evidence.pg.test.ts`：14 文件、113 项全部通过，无跳过。
- 补入 PG 写入故障注入后，`npm test -- tests/agent-service-license.pg.test.ts`：8 项全部通过，无跳过。许可/撤销插入失败不会产生部分领域记录，移除故障后同请求可恢复；原 allow 只记录当时授权，不宣称领域提交成功。新许可套件合计 16 项，不能把单套重跑算作整个 14 文件重新运行。
- 服务端构建、目标文件 ESLint、继承原配置的定向测试类型检查、架构边界检查通过；保留原 loader YAML 基线提示。全部测试使用临时 SQLite 目录/PG schema 并清理，未写日常数据。未运行全量 npm run check、真实模型或浏览器验收，A8/A9 未完成。

下一块：完成 A2.5 许可更新/收窄、来源和有限委托的依据解析及领域提交回执；继续 A2.4 的上游/跨权威来源适配、Creator/工具传播，并在 A3/A8 接入正式授权与宿主。当前企业代表与上游权利缺证据仍拒绝；不得将这些未实现路径当作最终方案或缩小原目标。A3–A9 与 B1–B5 的门禁顺序保持不变。

### 实施计划交付摘要复核

按用户“先把权限和证据链这块做完整，再接对外服务，复用现有体系”的要求，在原实施计划第 3 节补充 A1–A9 的问题、交付、验收门槛与原权威映射，并串联开发来源、服务许可、资源/预算授权、开放决定、执行及实际回执。B1–B5 仍受 A9 完整验收门禁约束，不新增平行计划或权限体系。

核对当前代码后，将 A2 的早期函数名改为实际 `AgentPublicationPermissionEvaluator`/`AgentServiceLicenseService` 契约，避免后续实施重复创建入口。保留既有完成记录，明确当前续接 A2.4/A2.5、有限委托在 A3、正式装配在 A8，不将部分许可逻辑验收视为 A2 或 A9 已完成。

本次摘要复核只修改文档；没有修改业务代码、启用服务或执行模型调用。检查文档引用及差异，不新增测试通过声明。索引已将原设计和实施计划列为当前依据，继续使用相同条目。

### A2.5 第二块：许可原子更新、收窄与提交回执

上一轮更新原实施计划与当前接口依据，分类为 progress。本轮继续原 A1–A9 目标，使用 executing-plans / Code；未缩小范围、提交共享工作区或启用 B 阶段。A2.4/A2.5 仍为部分完成。

实现与边界：

- 原 `AgentServiceLicenseService.issue` 接受显式 `supersedes`，绑定旧许可 ID/摘要、确切新候选、条件和幂等命令；通过原授权端口的 `agent.service-license.replace` 动作核验当前个人许可权。新许可不可变，旧许可保留原文，撤销记录引用新许可及同一个审计决定，二者共同表示实际提交。替换可以收窄，扩大或换版本同样需要对新命令重新授权；没有从旧许可自动继承新的许可权。
- 原 `AgentPlatformStore.replaceServiceLicense` 在内存临界段、SQLite checkpoint 或 PG 单事务内同时提交新许可与旧许可撤销。PG 与原撤销入口锁同一旧许可；竞争替代只有一个成功，其他新许可不能留下。相同命令重试返回原结果，旧许可已撤销后新命令不能继续替代；新许可后来撤销后，历史重放也不复活它。
- 普通授予/撤销写入口拒绝替代元数据，不能拆成两次写绕过原子提交。候选、创建根、scope、许可者、双方摘要及决定证据必须一致；许可内容和完整请求摘要都要匹配原持久审计。原 `AuthorizationRequest`/摘要增加可选替代目标，未携带该字段的旧摘要保持不变。SQLite checkpoint 升为 schema 9，仍读取 1–8；复用 PG 现有许可/撤销 JSON 记录，没有新增数据库或修改已应用迁移。
- 使用或继续替换替代许可时，核验前一许可及其撤销回执，缺失/不匹配不能放行，并将该回执纳入本次依据。直接撤销仍可进行，不要求用缺损回执阻止收回权限。旧授权决定与实际提交继续区分；失败尝试的 allow 可以留存，但不意味着替代已成功。
- 本块是个人许可领域的原子变更与提交依据，不是 A6 身份/所有权撤销代际栅栏；当前正式宿主注册、有限转授、企业代表及上游/跨权威许可仍未完成，不能用测试装配代替产品验收。

验证：

- 实施前的真实失败：显式替代请求被旧 issue 忽略，写了新许可却没有撤销旧许可。修复过程中再通过缺失旧撤销回执的读取故障复现新许可仍 allow，补成对回执核验后拒绝。两次均为行为失败，不是导入或类型错误。
- 许可套件共 30 项，覆盖收窄后旧许可不可用、新版固定许可、重开/跨连接、相同请求并发与不同命令竞争、批准后提交前撤销、已撤销后继不复活、错误旧摘要/许可者、等待中输入变更、绕过原子入口、伪造双方摘要及原审计不匹配、后来导入未知上游拒绝、本机所有者无账号闭环。
- PG 在插入新许可后注入旧许可撤销写失败，跨连接确认两项领域变更均回滚；SQLite 在 checkpoint 最终提交注入失败，确认两项均不可见且旧许可仍有效。移除故障后同一请求可恢复，隔离目录与 PG schema 在 finally 中清理。
- 最终命令：`npm test -- tests/agent-service-license.test.ts tests/agent-service-license.pg.test.ts tests/agent-service-license-local-owner.test.ts tests/agent-publication-permission.test.ts tests/agent-publication-permission.pg.test.ts tests/authorization-port.test.ts tests/authorization-evidence.test.ts tests/authorization-evidence.pg.test.ts`：8 文件、74 项全部通过，无跳过；服务端构建通过。此前 3 文件 27 项和 8 文件 72 项为中间结果，不冒充最终范围。
- 目标源码/测试 ESLint、继承原工具配置的定向类型检查、架构边界检查通过，临时类型配置清理；保留原 loader YAML 基线提示。首次服务端构建遇到并行办公模块的 paintBrand 导出尚未同步，后续该模块变化后构建恢复；本轮没有修改办公模块。编写 SQLite fixture 时的重复闭合括号在运行前修正，不记作产品失败证据。
- 没有真实模型调用、浏览器验收或全量 `npm run check`；本块不声明 A8/A9 或整个权限阶段通过，没有触碰日常数据或对外开放服务。

下一块：继续 A2.4/A2.5 的来源治理与上游/跨权威许可，补 Creator/原生工具来源传播，并推进 A3 授予资格和不可放大的委托。原许可的当前个人根与缺证据拒绝是本阶段边界，不能据此省略最终企业及委托能力。A1–A9 完整验收前，B1–B5 保持关闭。

### A2.4 第四块：原生工具与 Creator 的来源传递

继续原权限与证据链目标，保留并行修改；使用原智能体服务、Creator 任务和 Run 派发事实，没有新建权限体系或开放服务。按用户要求同步原实施计划与索引，A2.4/A2.5 仍为部分完成。

实现与边界：

- 原生创建工具及 Creator 严格输入增加原领域的 sourceCandidate 引用，传递到原 createAgent；Creator 的 job.input、产物和草稿共同保留来源，后续编辑不能移除或替换上游。显式来源与既有 target 编辑冲突时拒绝，不能将编辑变成一次新原创创建。
- 原工具取证按实际派发冻结的 schema 摘要选择当前或确切旧 schema；旧任务可继续，但不能往旧 schema 注入新来源参数。参数快照、实际派发、主体、代际和运行状态校验继续生效，没有一般性降级路径。
- Creator 可由原宿主提供当前 Principal，原任务历史创建者只作来源依据。当前主体必须匹配原创建主体及 scope，本机所有者还须匹配设备；完整主体交给来源授权适配，不剥离 agent-run 限制。缺当前主体或来源授权适配时拒绝，主体证明不写入 job。
- 异步来源授权与来源链读取后，重新检查实际派发/任务状态以及当前 Creator 主体。已提交但回执中断的恢复读取原草稿并核对来源；不要求为已经完成的写入重新授予创建权，也不凭缺损草稿补造来源。
- 这仍是原域的来源传播与准入复核。正式宿主的当前主体/来源授权装配、A3 可审计授予资格与有限委托、A6 原子撤权提交栅栏尚未完成；布尔授权适配不能当作最终授权证据。没有修改持久来源权威、增加迁移或启用外部入口。

验证：

- 实施前分别复现原生工具与 Creator 严格 schema 拒绝显式来源；随后用实际存储/账本复现授权等待期间取消原生任务（含历史派发路径）或切换 Creator 主体仍新建草稿。修复后这些路径均拒绝且不增加智能体记录。
- 新增 SQLite/PG 共用行为用例覆盖确切来源、篡改/遗漏来源、撤销、主体变化、旧 schema 注入、来源不可变、目标编辑冲突、缺原创建根、提交后恢复、缺损来源拒绝、SQLite 重开及 PG 跨连接读取。使用隔离临时目录/正式迁移的私有 schema，结束清理，未写日常数据；没有调用或模拟模型。
- 最终回归：`npm test -- tests/agent-derivation-entrypoints.test.ts tests/agent-derivation-entrypoints.pg.test.ts tests/agent-derivation-source.test.ts tests/agent-derivation-source.pg.test.ts tests/agent-creation-provenance.test.ts tests/agent-creation-provenance.pg.test.ts tests/creator-creation-evidence.test.ts tests/creator-creation-evidence.pg.test.ts tests/creator-agent-domain.test.ts tests/creator-native-provenance.test.ts tests/creator-native-provenance.pg.test.ts tests/native-agent-tools.test.ts tests/plugins-builtin-modules.test.ts tests/conversational-creators.test.ts tests/session-creators.test.ts`：15 文件 216 项全部通过，无跳过，服务端构建通过。
- 目标源码/测试 ESLint、继承原工具配置的定向测试类型检查通过，临时类型配置已清理。架构边界检查在本块前段通过；最后竞态修复后没有重跑该检查，不扩大验证范围。中间测试修正包括 readonly fixture 的构造和错误 code/message 断言；并行办公模块的短暂构建错误未通过修改无关源码处理。
- 未运行全量 `npm run check`、真实模型或浏览器验收。A8/A9 未完成，不能将 216 项逻辑回归作为整个权限阶段的放行依据。

下一块：继续来源治理与上游/跨权威许可，并落实 A3 当前授予资格和有限委托，复用当前权威及授权端口。A8 完成正式宿主装配，A9 关闭全部验收缺口后才进入 B1–B5。

### A3 第一块：原服务许可领域的有限转授

上一 goal turn 完成来源传播回归和权威文档更新，分类为 progress。本轮沿用 executing-plans / Code，继续原 A1–A9 目标；保留并行修改，没有提交整个工作区或启用 B 阶段。

实现与边界：

- 原 `AgentServiceLicenseService.issue` 接受明确父许可 ID/摘要；子许可仍写原 `AgentPlatformStore`。资源 scope/创建根保持原归属，`issuerScope` 单独保存受托授予者的受信范围，撤销记录保存对应 `actorScope`，不把安装者或受托人改记为开发者/所有者。不保存会话凭据。
- `service-license-delegation.ts` 是原智能体域的条件校验和读取函数，没有权限缓存、通用 Grant 表或第二授权引擎。每层检查同资源/归属根/权威、确切父摘要、授予者属于父许可受领范围，以及版本、受领集合、服务形式、宿主、起止时间和剩余转授深度不扩大。受领集合同时是继续转授的范围上限；明确广泛许可可收窄为指定主体，指定集合不能转授集合外主体。深度最多 32 层，循环/缺失/错误引用不能被截断后继续放行。
- 原 `AgentPublicationPermissionEvaluator` 通过 `ctx.authorization` 解析祖先、原替代回执、当前归属及授予者状态；已知父依据纳入允许和拒绝审计。请求摘要绑定完整子许可命令、父引用与实际主体 scope，普通编辑权或管理员式 authoring 适配不能代替父许可。当前身份读取适配缺失时拒绝转授，不能靠历史许可上的名字构造认证证明。
- 父许可到期、撤销、被替换、来源缺失或授予者失效时，后代使用和继续授予被拒绝。子许可更新沿用原成对替代事务，不能删掉/换掉父引用或更换发行者；替代旧子许可会使引用旧版本的后代失效。原授予者在父许可失效后仍可撤回自己的子许可，资源所有者也可撤销；撤销不是新授予。
- SQLite 在原 checkpoint 内检查祖先，内存临界段在最后一次 await 后再次检查当前父记录与撤销/期限；PG 在原事务内对祖先许可取共享锁，与原撤销/替代使用的排他锁协调。缺父依据时不能只凭一条已经持久化的 allow 写入。SQLite checkpoint 升至 10，继续读取 1–9；PG 复用原许可/撤销 JSON 字段，没有新表或改写历史迁移。
- 本块只覆盖本权威内的服务许可转授，不代表资源操作权限、预算、披露或服务开放许可已齐全。`activeIssuer` 仍需由正式身份权威装配，结构化当前身份/归属修订、企业代表资格、通用资源授权及跨权威来源仍待 A3/A8。长时间等待后的期限检查、身份/归属撤销与副作用提交之间的原子保证仍须 A6 验收；本轮的许可行锁与读取后复核不能替代全部代际栅栏。

验证：

- 实施前以真实 SQLite/原授权端口复现：明确持有可转授许可的不同账号仍被拒绝签发子许可。实现后以实际父/子许可和审计记录验证多级转授及范围收窄，没有模拟模型。
- 另一个真实失败：让授予者在原授权端口第二次评估的产物读取期间失效，仍返回 allow。补充来源读取结束后的祖先授予者复核后拒绝；第一次故障注入被原端口第二次评估正常拦下，因此不将第一次绿色结果记录为产品故障。
- 新增共用契约 7 项，SQLite/PG 共 14 项，覆盖十类范围扩张、缺转授权、错误/跨 scope 父引用、未来/过期许可、当前身份读取缺失、原归属变化、丢失祖先、多级撤销、32 层边界、子许可原子替代、提交前撤销、SQLite 重开及 PG 跨连接读取。原本机用例扩展转授和祖先替代失效，实际本机所有者存储确认 `identity_accounts` 仍为零记录。所有测试使用独立 SQLite 目录/PG 私有 schema 并清理，未写日常业务库。
- 最终先运行 `npx tsc -b packages/plugins/src/builtin/agents/platform` 构建实际依赖，再运行 `npx vitest run tests/agent-service-license.test.ts tests/agent-service-license.pg.test.ts tests/agent-service-license-local-owner.test.ts tests/agent-publication-permission.test.ts tests/agent-publication-permission.pg.test.ts tests/authorization-port.test.ts tests/authorization-evidence.test.ts tests/authorization-evidence.pg.test.ts`：8 文件 88 项全部通过，无跳过。此前 84 项和竞态修复前的 88 项是中间结果，不冒充最终复核。
- 目标源码/测试 ESLint、继承原工具配置的定向测试类型检查通过，临时配置清理。架构边界检查在最后读取后身份复核调整前通过（4764 文件），保留原 loader YAML 基线提示；最后两文件调整后的 ESLint、类型与全部 8 文件测试重新通过。
- 两次 `npm test` 的完整构建分别被并行商店模块中 `ArtifactService.delete`、`SecretsBox | SecretsAccess.decrypt` 接口错误中断；本轮未修改这些无关文件。最终定向构建通过不等于完整服务端构建通过。未运行全量 `npm run check`、真实模型或浏览器验收，A9 不放行。

下一块：推进 A3 通用资源授权原写入口的授予资格、企业治理依据及不可扩大的委托，补结构化当前权利引用，并继续 A2 来源治理/跨权威许可。正式宿主装配、A4–A9 与 B1–B5 顺序不变，不将本域有限转授当作整个权限阶段完成。

### A3 第二块：原操作授权写入口的当前资格与确切设置事件

继续原 A1–A9 目标，保留并行修改。原始要求、验收标准与不做范围沿用本文前述记录；没有开放服务、另建授权库或替换原运行时。本块定向回归已完成，以下实现不代表 A3/A6/A9 整体通过。

实现与边界：

- 原 `CapabilityPermissions.contextsFor` 对企业资源要求明确的使用和委托策略；持久授权还要求明确允许长期保存。个人授权独立存在。原 `save` 校验实际执行者、当前定义/输入契约及选定资源范围，不能只信任客户端的 `canRemember`；管理批量写与 save 在异步等待前固定输入，并在原事务内重新读取授予者、执行者、策略修订与定义。
- `AccountParticipationService.lockAuthorizationContexts` 在原事务内锁定并检查原账号/会话、租户和成员事实；PG 沿用原策略行与设置 CAS。SQLite 在原批量设置/事件事务内检查当前本机所有者，避免异步检查通过后所有者失效仍提交。没有增加身份、权限或策略权威。
- 新增迁移 `0364_capability_grant_setting_evidence.sql`，只给原授权及授权事件增加原设置事件引用。授予、设置及事件在同一事务提交；撤销仅清除该事件所证明的确切设置修订，不靠时间戳猜测归属。历史引用保持空，不补造依据，也不清除无法证明属于旧授权的后续设置。保存与撤销在原事务用相同锁序协调。
- 发现企业收回长期资格后授权选项仍标成已授权，已使该状态同时校验当前持久资格与确切资源范围，保持与实际 allows 检查一致。旧账号级 fixture 更新为正式迁移后的执行者字段、模式及修订；授权选项可以存在但不表示获准，相关测试仍检查实际拒绝。
- 扩大审批回归发现：旧直接派发只对 `persistent-grant` 自动批准复核权限，人工批准后明确撤销仍可能到达执行点。已在原 `AgentRunService.admissionRefusal` 对所有工具调用查询既有审批策略，明确拒绝或读取失败时拒绝派发；人工确认不能覆盖后来撤权。该改动不增加运行账本或审批权威，也不是 A6 的全部代际、副作用提交与外部结果对账保证。
- 上述事务内比较摘要没有被冒充为 A1 持久 `AuthorizationEvidence`。通用资源权利/治理的结构化修订引用、所有授权 writer 的原端口接入、有限资源委托及正式宿主装配仍待 A3/A8；A2 来源治理及跨权威许可、A4–A9 仍未完成。

验证进展：

- 实施前真实复现 4 项失败：企业无策略仍可选、未安装执行者可写授权、异步等待后失效所有者仍写入、调用方修改批量参数改变实际授权对象。随后复现撤销时 PG 微秒时间被 JS Date 截断导致原允许设置残留，改为确切事件引用。
- 新增隔离 PG/SQLite 套件覆盖事务中策略/成员变化、两次并发提交、未知执行者/契约、旧授权不覆盖后续 allow/deny、授权替换与撤销竞争、事件写失败的完整回滚、正式 0363→0364 迁移、SQLite 重开及本机零账号。用真实存储和原写入口；逻辑故障注入不调用模型。
- 中间权限回归 8 文件：22 项通过、3 项失败。后续修正旧 fixture 并修复授权选项状态后，`capability-authorizations-isolated.pg.test.ts` 单文件通过。剩余本机投影旧 fixture 未提供当前必需的 hostKey，且后段依赖旧本地账号；没有为通过测试降低宿主密钥要求。直接委派 fixture 已改为明确批准操作，现继续检查派发前撤权和授权读取失败。
- 完整 `npm test` 构建被并行办公模块 `OfficeTemplateCatalog.resolve` 的 `revisionNumber` 类型不一致阻断；未修改办公代码。`npx tsc -p packages/execution-plane` 和 `npx tsc -b packages/agent-runtime` 已通过，不冒充全量服务端构建。新增测试的工具类型检查及前段目标 ESLint/架构检查通过；最终调整后还需复核并记录。
- 扩大到原审批/派发/服务回归时曾有 8 项失败：4 项仍期待只在准入查询一次策略，已改为验证准入与派发均查询；另 4 项服务逻辑用例停在默认人工确认前，尚未进入其要验证的租约恢复/不受信目标分支，已在这些测试请求显式选择 full_access。生产默认审批要求未降低。直接委派测试现通过原账本明确批准，再验证撤权及授权读取失败；不再把持久授权当作副作用确认。

最终复核：

- `npx vitest run tests/local-delegation-approval.test.ts tests/run-approvals.test.ts tests/agent-runtime-dispatch-concurrency.test.ts tests/agent-runtime-service.test.ts tests/capability-grant-authority.sqlite.test.ts tests/capability-grant-authority.pg.test.ts tests/capability-authorizations-isolated.pg.test.ts tests/permission-unification-authority-isolated.pg.test.ts tests/office-task-permission.sqlite.test.ts tests/office-task-permission.pg.test.ts`：10 文件、157 项全部通过，无跳过。新增授予资格套件 14 项；原审批内新增拒绝/读取失败的 memory/PG 用例 4 项。上面的 22 通过/3 失败及 122 通过/8 失败为中间记录，不替代最终结果。
- PG 均使用独立测试库的临时 schema，SQLite 使用临时目录；用正式迁移和原存储，结束清理。原服务/审批自动化测试中的确定性模型适配器仅驱动账本与审批逻辑，不构成模型行为调试或真实模型验收。本轮没有真实模型调用、日常库写入或公网开放。
- 最终对 identity、agent-runtime、execution-plane 分别执行 `npx tsc -p` 通过；agent-runtime 的依赖构建也通过。10 个涉及源码/测试文件 ESLint、新增两文件的工具类型检查、架构边界检查及相关 diff 空白检查通过；临时类型配置已删除。架构检查仍仅保留既有 loader YAML 基线提示。
- 当前完整 `npm test`/依赖构建仍受并行办公模板 `revisionNumber` 接口类型错误影响，定向编译不替代全量构建。`personal-local-approval-projection.test.ts` 仍在未提供宿主密钥处失败，后段还需迁移旧账号准备；该文件未纳入最后 10 个通过文件，也未删除或跳过失败来宣称通过。完整宿主投影、全量 `npm run check`、真实模型和 A9 仍未完成。

下一块仍为 A3 当前资源权利和治理依据，继续原领域授权证据接入并跟踪上述宿主验收欠项。B1–B5 保持关闭，A9 不放行。

### A3 第三块：企业策略治理与原授权的确切策略依据

继续原 A1–A9 目标，沿用 executing-plans / Code，保留并行修改。复用原身份目录、操作权限与策略事件，没有新建 IAM、授权引擎、授权库或启用对外服务。

实现与边界：

- 原企业策略 HTTP 写入口改由 `CapabilityPermissions.setEnterprisePolicy` 执行；`capability-policy-evidence.ts` 属于原操作权限域。沿用 `IdentityAuthorizationService`、`PgRoleDirectoryStore`、`AccountParticipationService` 和原事务连接，重新核验当前账号/会话、企业成员、`capability.policy.manage` 及能力定义，不能仅凭路由前置检查或直接调用领域方法写入。
- 原 `capability_enterprise_policy_events` 保存实际生效的完整策略修订，包括继承后的 `requireConfirmation` 及原身份目录的治理观察。策略、事件与提交前复核处于同一事务；并发修订只允许一个成功，事实或事件被改变时回滚。治理观察不含会话凭据，也不冒充完整的角色授予修订链。
- 原事件生成 account/capability 域 `AuthorizationBasisRef`，绑定原事件 ID、scope、修订与安全快照摘要。内部历史读取核对全部引用，旧部分事件不补造事实；旧依据可解释历史，但当前权限仍查询原权威。内部解析函数不是公开查询接口，后续管理读取须由原授权端口保护。
- 新迁移 `0366_capability_setting_policy_evidence.sql` 只给原设置事件增加 `policy_basis`。原批量设置与 `save` 在事务内解析、锁定并保存确切策略引用，沿用原 grant → setting event 关系；提交前复核来源和实际保存的引用。缺失、歧义或不匹配的策略证据不能产生新的企业授权。
- 历史设置事件保持 NULL，表示证据不完整；新个人设置及撤销的空数组表示该操作不依赖企业策略。迁移不推断历史授权，也不为本机个人 SQLite 新建企业策略权威。旧企业策略缺少完整事件时，新授权须由有资格的管理者经原策略入口重新确认；撤回权限不以补证据为前提，A8 仍须完成可恢复的用户提示。
- 本块提供策略领域证据，不等于所有 writer 已保存 A1 `AuthorizationEvidence` 或接入 `ctx.authorization`。当前角色/资源权利的结构化修订、通用资源有限委托、正式宿主装配以及 A6 身份/归属撤销与副作用的原子栅栏仍未完成；事务内再次读取不能冒充完整撤权竞态保证。

验证进展：

- 实施前真实复现策略路由检查后失去角色仍能提交，以及事件记录旧修订并丢失实际继承的确认要求。随后复现授权未绑定策略事件、原事件缺失仍能产生新授权；均为原写入口行为失败。
- 新增 `capability-policy-evidence.pg.test.ts` 11 项，覆盖当前治理、直接调用拒绝、事务内角色变化、策略事件篡改、历史引用核验、两个授权入口的确切引用、缺失依据、竞争修订以及来源/引用被篡改后的整笔回滚。故障移除后同一命令可成功，原策略旧修订仍可重建。HTTP 测试使用真实账号会话事实注入受信请求钩子，不冒充完整登录流程验收。
- 扩大回归一度 33 通过、1 失败：旧库迁移 fixture 用要求新列的当前 writer 准备迁移前数据。已改为按旧结构写入历史设置/事件，再执行正式迁移，检查历史 `policy_basis` 仍为空；没有放松生产 schema 或补造历史依据。
- 最终运行 `npx tsc -p packages/execution-plane` 后执行 `npx vitest run tests/capability-policy-evidence.pg.test.ts tests/capability-grant-authority.pg.test.ts tests/capability-grant-authority.sqlite.test.ts tests/capability-authorizations-isolated.pg.test.ts tests/permission-unification-authority-isolated.pg.test.ts tests/office-task-permission.pg.test.ts tests/office-task-permission.sqlite.test.ts`：7 文件 34 项全部通过，无跳过。PG 使用正式迁移和独立测试库的临时 schema，SQLite 使用临时目录，结束清理。没有真实模型调用、日常数据写入、浏览器验收或公网开放。
- 目标 7 个源码/测试文件 ESLint、execution-plane 定向编译、两项新增/迁移测试的工具类型检查、架构边界检查（4769 文件）及相关 diff 空白检查通过，保留原 loader YAML 基线提示。定向工具配置首次遗漏 Fastify 主体扩展声明，补入原 API 构建生成的 `session-auth`/`app-core` 声明后通过；临时配置已清理，不新增伪造声明或降低生产类型约束。
- 最后一次 `npm test` 在完整服务端构建阶段被并行办公模块 `service.ts` 的 `OfficeTemplatePort.revoke` 类型错误中断；未修改该模块。之前完整构建曾成功启动测试，但其最终输出在恢复时不可取得，故以上述重新执行的定向结果为本块最终测试依据；定向通过不宣称当前全量构建通过。全量 `npm run check`、旧本机投影准备、正式宿主、真实模型和 A9 仍未完成。

下一块继续 A3 当前身份/资源权利的结构化依据及原授权端口接入，并保留 A2 来源治理/跨权威许可、A8 宿主装配与旧本机投影欠项。A3–A9 未整体通过，B1–B5 保持关闭。

### A3 第四块：原身份角色治理写入口与历史依据

上一 goal turn 分类为 progress：企业策略依据定向测试及实施记录已完成。本轮继续原 A1–A9 目标，沿用 executing-plans / Code，保留并行修改；没有新增权限系统、改变角色矩阵、提交共享工作区或启用服务。

实现与边界：

- 原 `IdentityAuthorizationService.replaceUserRoles`、`defineTenantRole` 和 `assignTenantRole` 在首次异步等待前冻结命令及 actor，避免事务等待期间调用方修改目标、角色或模板，导致实际写入与确认/审计内容不一致。
- 原角色替换入口补关联账号的当前有效性检查；三条治理写入口在审计写入后再经原 `actorAccess` 复核主体、账号、租户及有效角色/权限。检查失败使原目录事务和原审计一起回滚，不凭历史管理员角色继续授予。原个人/团队治理边界、角色等级、自定义角色开关及拒绝行为继续保留。
- 在原 `identity_audit_log` payload 中增加明确版本的治理观察：当时评估的 actor 角色及所需权限；角色替换同时保存原目录解析出的确切角色 ID、code 和 scope。原动作、操作者、资源及请求字段保留，不新建事件表或迁移。历史记录不补造依据；读取到旧允许记录不能代替当前身份核验。
- 这里仍是原身份域的历史治理观察，尚不是可递归解析的完整角色授予修订链，也没有宣称全部 writer 接入 A1 `ctx.authorization`。提交前再读取不能封闭最后一次读取到提交之间的所有竞态；账号/成员锁顺序及 A6 代际栅栏仍须整体落实。SQLite 完整宿主和真实模型未由本块验证。

验证进展：

- 实施前真实复现 5 项失败：角色命令变更改变实际授权、停用账号仍能替换角色、审计等待期间失效仍提交、审计缺少治理观察、自定义角色定义/分配读取后来变更的命令。补齐后内存治理用例通过，确定性身份故障仅验证授权逻辑，不涉及模型模拟。
- 新增 `identity-governance-authority.pg.test.ts` 使用正式迁移、真实账号/成员/目录/审计行及原服务，验证三条写入口在账号预先停用和审计持久化期间停用时拒绝，目录变更与审计同时回滚；正向验证原始冻结命令、角色 ID/范围及历史记录不会使停用账号重新获权。7 项单独通过，无跳过。
- 扩大回归暴露两处旧 fixture：目录增加了已存在的 `app-store.manage` 后数量断言过时；`identity-personal-space.test.ts` 仍连接测试库的共享 schema。后者在 `0204` 迁移校验阶段失败，尚未进入用例写入；未修改任何历史迁移或共享数据。已改为独立临时 schema、正式迁移及清理，个人路径使用真实隔离账号；预算读取先验证无策略时拒绝且不隐式写入，再配置测试策略验证正常读取，没有恢复默认资金授权。
- 中间完整 `npm test` 的服务端构建已通过，7 文件 135 项通过、1 项旧配额 fixture 失败。该失败由上述显式资金策略准备修正；最终回归结果随后补记。先前办公模块构建错误不再作为本轮当前阻塞。

最终复核：

- `npx vitest run tests/identity-governance-authority.pg.test.ts tests/identity-roles.test.ts tests/identity-d3-expert-mode.test.ts tests/identity-authorization.test.ts tests/identity-personal-space.test.ts tests/identity-authorization-pg.test.ts tests/capability-policy-evidence.pg.test.ts`：7 文件 136 项全部通过，无跳过。先前 `npm test` 已完成完整服务端构建，此后仅修改测试准备；没有用旧 dist 替代新身份源码。既有历史迁移演练也使用独立 schema，其兼容身份 fixture 不代表当前账号验收；新治理套件使用未替换的原 PG 身份存储。
- 目标源码及 5 个涉及测试文件 ESLint、继承原 tools 配置的定向类型检查通过，临时配置清理；架构边界检查通过（4769 文件），保留既有 loader YAML 基线提示。相关 diff 空白检查通过。未运行全量 `npm run check`、真实模型或浏览器验收，没有修改日常运行配置或执行公网发布。

下一块继续结构化身份/资源权利修订引用、原授权端口接入和有限资源委托；来源治理、跨权威许可及正式装配仍欠缺，不能以本块历史观察替代完整证据链。A9 未放行，B1–B5 保持关闭。

### A3 第五块：原角色治理事务的可核验提交回执

上一 goal turn 为 progress：原角色治理写入口及隔离回归已完成。本轮继续原 A1–A9 目标，保留并行修改，复用原身份审计与事务；没有新增授权库、修改已有迁移或开放服务。

实现与边界：

- 原 `IdentityAuditWriter.record` 可返回明确的治理回执。`PgIdentityAuditWriter` 取回原审计行实际 ID，`IdentityAuthorizationService` 的角色替换、模板定义和分配只在原事务成功提交后向内部调用者返回回执；原 HTTP 行为未增加开放入口。正式 Web 装配仍使用原 PG 审计写入器。
- 原身份域新增 `governance-evidence.ts`，将原审计的安全字段投影成版本化快照，形成 account/identity 域 `AuthorizationBasisRef`。引用绑定原审计 ID、actor scope、事件修订及内容摘要；角色替换还校验请求角色与解析角色一致。IP、User-Agent 等传输字段不进入对外可解析快照；这是安全投影，不宣称改造所有历史审计 payload。
- 原 PG 审计写入器提供内部确切历史读取，按 ID、租户及操作者定位并核验修订、领域、权威和摘要。写入后在同一事务回读实际事件，缺失或内容被改变时拒绝并回滚角色变更。记录可解释账号停用前的历史，但不能使已停用主体继续授权，也不能将“最新一条事件”当当前绑定来源。
- 内存原审计保存同样的回执索引，提交前不可读取，事务回滚后不可读取；输入和返回快照均隔离可变对象。内存路径只用于逻辑验证，不作为生产持久证据。
- 旧数字审计 ID、缺少治理观察的记录、未提供回执的旧审计适配明确返回 `legacy-incomplete`，不伪造引用或自动升级开放资格。SQLite 历史账号角色审计仍属于这一未完成路径；没有为客户端新建账号或恢复本地账号体系。本机所有者的个人资源依据须使用原本机所有者权威，不能假装成这条企业账号角色链。
- 本块交付确切历史提交回执，当前角色绑定与回执的直接关联、角色授予根及祖先链、结构化当前资源权利和 A1 授权端口接入仍未完成。调用方必须经原授权端口批准历史访问；新增内部读取方法不等于已交付管理 UI/公开查询接口。A6 最终提交栅栏与 A8/A9 未通过。

验证：

- 首先用原服务和真实 PG 复现角色提交返回 `undefined`、无法取得确切证据回执。随后故障触发器复现审计落库内容已改变却仍返回 `recorded`；增加同事务回读后拒绝，原角色和审计一起回滚，移除故障后同一操作恢复成功。
- 新增快照逻辑测试覆盖字段投影、旧记录/不一致角色拒绝、错误权威/修订/范围、参数隔离、提交前和回滚后的不可读取。扩展真实 PG 套件到 10 项，验证三个治理动作、跨连接历史读取、后续账号停用、篡改检测、审计故障回滚及恢复。PG 使用正式迁移与私有 schema，结束清理，没有写日常数据或调用模型。
- 最终 `npm test -- tests/identity-governance-evidence.test.ts tests/identity-governance-authority.pg.test.ts tests/identity-roles.test.ts tests/identity-d3-expert-mode.test.ts tests/identity-authorization-pg.test.ts tests/capability-policy-evidence.pg.test.ts`：服务端构建通过，6 文件 115 项全部通过，无跳过。此前 114 项为提交边界故障用例加入前的结果，不替代最终验证。
- 目标源码/测试 ESLint、继承原 tools 配置的定向类型检查及 diff 空白检查通过，临时配置删除。架构边界检查通过（4770 文件），保留已有 loader YAML 基线提示；该检查在最终同事务回读调整前执行，最终调整后已重新构建、类型检查和跑全部 6 文件。未运行全量 `npm run check`、真实模型、浏览器或完整宿主验收。

下一块将当前角色绑定关联到原审计回执，并补授予根与角色/资源权利依据的原端口消费；不能按时间猜测来源，不能把 `legacy-incomplete` 当完整依据。A2 来源治理/跨权威许可、A3–A9 余项继续保留，B1–B5 关闭。

### A3 第六块：当前角色绑定的确切依据及原企业策略消费

继续既有权限与证据链目标，沿用 executing-plans / Code，保留并行修改。当前环境没有完整 superpowers 技能包；本块使用已安装的上述工作流，不宣称加载了不存在的技能。复用原身份目录、原审计事务和原企业策略事件，不新建角色授权库或授权引擎。

实现与边界：

- 新迁移 `0368_identity_role_governance_basis.sql` 为原直接角色、企业角色定义及分配表增加确切审计引用。历史值保持 NULL；原导入/目录写入改变主体、角色、模板、范围或状态时清除旧引用，插入不能复制旧依据。未修改已执行迁移，也未迁移日常数据库。
- `governance-bindings-pg.ts` 是原身份域的事务辅助函数。三个原治理动作在原审计事务中绑定引用，核对目标、完整角色集合或模板/分配字段，并在 UPDATE 后重新读取实际存储；引用或原审计被提交中的触发器改变时整笔回滚。回执仍须在原事务成功提交后才能对调用方返回。
- `PgRoleDirectoryStore.governanceEvidence` 只读取当前绑定并核验原审计的确切范围、摘要和目标。直接角色需要对应替换回执，自定义角色同时需要定义与分配回执；团队范围不冒充企业角色。缺失、复制到另一主体或已改变的引用标为 incomplete，历史审计仍可解释过去，不能重新授予当前权限。
- 原企业策略事件增加兼容的 `roleBasis` / `roleBasisStatus`，消费上述原目录读取；当前权限继续经原身份服务校验，角色撤销后不能用旧策略依据继续管理。这里 recorded 仅表示当前绑定有可解析回执，不表示授予根、祖先链或角色到权限矩阵的全部修订已证明。旧事件不重写，普通既有策略管理不被错误表述为已经具备对外服务资格。
- 原企业角色定义 writer 只允许更新同一资源所有者的既有 ID；不能用其他企业的角色 ID 将其移动到自己的企业。此处验证的是原 PG 写入路径，不宣称所有历史适配均已完成整改。
- 本机个人资源依据、完整授予根与祖先链、通用资源有限委托、A1 决定消费、A6 原子撤权栅栏和 A8 正式装配仍未完成。没有为本机新建账号治理，没有启用协议或访客页面。

验证进展：

- 原身份 PG 套件增加正式历史迁移、当前绑定替换/导入、模板与分配变化、异主体引用、跨所有者角色 ID、引用/来源故障回滚及恢复；原企业策略套件增加真实角色回执消费与撤权后的拒绝。使用正式迁移及独立测试库的私有 schema，结束清理；不涉及模型模拟或真实模型调用。
- 恢复时上一轮测试进程已结束且输出不可取得，因此重新运行完整服务端构建及六套相关测试，125 项全部通过；随后增加提交中改变原审计来源的故障用例，最终复核结果另记。没有将不可取得的失败输出作为新证据。
- 静态检查发现新辅助函数有一处无用初始赋值，已修正；五个目标源码/测试文件 ESLint、继承原 tools 配置的定向类型检查及 diff 空白检查通过，临时配置已清理。架构边界检查通过（4771 文件），保留原 loader YAML 基线提示。
- 最终 `npm test -- tests/identity-governance-authority.pg.test.ts tests/capability-policy-evidence.pg.test.ts tests/identity-governance-evidence.test.ts tests/identity-roles.test.ts tests/identity-d3-expert-mode.test.ts tests/identity-authorization-pg.test.ts` 完整服务端构建通过，6 文件 126 项全部通过，无跳过。最终结果包含引用及审计来源两类提交故障的回滚/恢复，不以中间 125 项替代最终验证；没有运行全量 `npm run check`，也没有创建混入并行改动的提交。

下一块继续原身份授予根及角色/资源权利依据的结构化串联，再接原授权端口；A2 来源治理/跨权威许可及 A3–A9 余项不裁剪。完整 `npm run check`、真实模型、浏览器和完整宿主验收尚未完成，B1–B5 保持关闭。

### A3 第七块：原治理事务保存授予者依据与实际目录映射

上一 goal turn 为 progress：当前绑定及原审计回执的关联、回归和记录已完成。本轮继续同一 A1–A9 目标，沿用 executing-plans / Code，保留并行修改。没有新增授权引擎、当前授权库或根信任表，没有修改日常数据库或启用对外入口。

实现与边界：

- 原 `RoleDirectoryStore` 增加可选的内部治理观察契约，原 PG 目录实现 `governanceAuthority`，读取已核验的当前绑定回执及实际角色、权限目录 ID/范围/映射。数据继续来自原表；它不是授权判定器。旧适配缺少该方法时不伪造依据，也不因类型存在宣称本机个人路径已完成。
- 原 `IdentityAuthorizationService` 三条治理写入口在变更前读取授予者依据，将其写入原审计安全快照的 `governance.authority`；提交前再次读取，既比较有效权限，也比较确切绑定与目录映射。回执或映射变动即使没有改变最终权限代码，也不能沿用旧依据提交。变更和审计在原事务内一起回滚。
- 快照只保存可验证上游引用和实际目录行，历史事件不重写。直接与自定义角色的上游回执可逐项解析；没有来源的初始角色明确保留 incomplete。新元数据校验包含角色集合、映射、引用权威/领域/范围以及所需操作权限。新治理写入的证据不一致直接拒绝，不能以 `legacy-incomplete` 降级后提交；旧审计适配没有稳定回执 ID 仍明确不完整。
- 原企业策略事件增加兼容的 `rolePermissions` 安全快照，继续用原身份目录与事务复核；不新建权限矩阵。映射变更后即使仍因另一角色持有同一权限，也拒绝旧的策略提交。此前 `roleBasis` 仍为原事件引用，recorded 不代表上游授权根完整。
- 已核对初始化来源：`apps/cli/src/users.ts` 经原 `IdentityService.createUser` / `PgIdentityStore.createUserWithBindings` 提供操作员创建路径；现有企业创建路由也仍有单独的目录写入。它们不能仅因成功建行就被视为完整授权根。后续要在这些原入口保存受信初始化/创建依据，区分运维事实、人的认证主体和企业代表权，不能从现有管理员角色、邮箱或成员关系推断来源。
- 本块保存的是授予时的原目录快照，尚不等于角色矩阵全生命周期修订权威、祖先当前有效性解析或 A6 代际/提交栅栏。当前两次复核不保证覆盖最后一次读取到提交之间的全部竞态。完整根、资源权利/有限委托、本机个人依据、A1 端口消费及 A8 装配仍须完成。

验证：

- 首先真实 PG 复现 7 项失败：上游来源未记录、三条治理入口对绑定引用变化及不改变最终权限集合的映射变化继续提交。修复后的中间回归 127 项通过、6 项失败，定位为测试把错误 code 当成 message；改为核验结构化 `governance_authority_changed`，没有放宽生产拒绝行为。
- 另外复现企业策略的相同映射竞态，以及新证据不一致仍返回 legacy-incomplete 并提交的两项故障。分别补原策略快照/提交复核及原治理服务的写前证据校验。
- 原身份 PG 套件现有 29 项，新增上游引用串联、初始来源不补造、当前变化后历史可读、绑定和映射变化时的拒绝/回滚/恢复、坏证据不能降级。原企业策略套件 13 项，补映射变化的事务回滚及故障移除后恢复。仅用独立测试库私有 schema 和正式迁移，结束清理；确定性故障用于权限逻辑，不涉及模型模拟。
- 最终 `npm test -- tests/identity-governance-authority.pg.test.ts tests/identity-governance-evidence.test.ts tests/identity-roles.test.ts tests/identity-d3-expert-mode.test.ts tests/identity-authorization-pg.test.ts tests/capability-policy-evidence.pg.test.ts`：完整服务端构建通过，6 文件 136 项全部通过，无跳过。旧迁移演练仍保持旧事实不完整，不用其证明现代授权根。
- 八个目标源码/测试文件 ESLint、三项相关测试的定向工具类型检查及 diff 空白检查通过，临时配置已清理。架构边界检查通过（4780 文件），保留已有 loader YAML 基线提示。没有运行全量 `npm run check`、真实模型、浏览器或正式完整宿主验收，没有提交混入并行改动的文件。

下一块继续原初始化/创建入口的授权根，以及祖先/资源权利依据的原端口消费，保留 A2 来源治理和跨权威许可、A3 资源有限委托、A4–A9 全部任务。A3 未整体完成，A9 未放行，B1–B5 保持关闭。
