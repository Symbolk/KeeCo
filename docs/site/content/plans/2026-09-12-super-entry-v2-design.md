# 超级入口 v2 设计与实施计划

状态：主入口收口与联调中（当前实施状态见第 11 节）。日期：2026-09-12。

超级入口是会话入口的三模式设计：智能模式（自动理解并关联相关上下文）、从零开始（不参考历史，独立思考）、指定上下文（选择协作、事项或资料）。v2 的目标是把智能模式从"挑选上下文"升级为**入口期能力编译**：用户给出目标，系统产出一份可审查、可修改、可审计的 RunPlan 工件，确认后密封执行。

## 1. 定位与边界

入口编译与运行时编排的分工是本设计的轴心：

- **入口期（新增，静态）**：Run Compiler 根据目标文本和平台能力清单，编译出初始运行配置——参与智能体、插件组合、知识授权、运行机制、事项策略、产物提案。产出 RunPlan 草案。
- **运行期（已有，动态）**：协调者 planner（`backend/internal/modules/orchestration/integration/eino/planning_model.go`）在执行中决定派发与重排，可以偏离草案。此层能力已存在，v2 不改动其职责。
- **反馈期（新增）**：记录 plan 与实际执行的偏差，回填编译质量与用户偏好。

## 2. 设计原则

1. **提案-确认制**。编译器只能组合用户权限范围内的能力；敏感能力（知识授权、建事项、建定时任务、切换执行机制）只能出现在提案中，永不静默生效。`runtimeMode` 是执行机制的目录引用，`permissionMode` 是独立的权限档位（请求批准/帮我批准/完全访问），两者不能互相替代。
2. **一切皆工件**。RunPlan 是版本化实体：带 revision 与 digest、可 diff、落库可审计。版本语义直接套用 goal binding 已有的 revision/digest/supersedes 模式（`backend/internal/modules/orchestration/domain/matter.go` L274-292），不发明新机制。
3. **静态编译、动态执行、偏差反馈**。入口编译只定初始条件；运行中偏离是预期行为而非故障；plan-vs-actual 偏差是编译器迭代的一级数据来源。

## 3. 现状资产与复用范式

四个已验证的范式构成 v2 的骨架，均不需重新发明：

| 范式 | 现有实现 | 在 v2 中的用途 |
| --- | --- | --- |
| manifest 声明 → catalog 投影 → run 密封 pin 三层 | 运行模式：`backend/internal/platform/harnessintegration/mode_catalog.go` L22-42，`RuntimeModePin`（`orchestration/service/runtime_modes.go` L32-38） | 统一能力清单（CapabilityManifest）的整体骨架 |
| 能力动词 + 可用性原因码 | 插件目录 `abilities{kind,effect}`、`availability`、`reasonCode`、CAS revisitetoken（`frontend/shared/src/api/types.ts` L4768-4802） | manifest 的安全声明与可用性字段 |
| revision/digest/supersedes 版本链 | `MatterGoalBindingRevision`（`orchestration/domain/matter.go` L274-292） | RunPlan 与 manifest 条目的版本演进 |
| 最小描述面 + 引用句柄 | planner 候选序列化：`candidateRef + name/description/labels/plugins`（`planning_model.go` L519-527、L602-619） | 编译调用注入给模型的摘要面 |

另有两个直接可用的先例：事项消息指派的"系统建议 + 用户可纠正"交互（`MatterMessageAssignment`，`orchestration/domain/matter.go` L164）；上下文预算纪律（协作历史 65,536 token：`orchestration/service/planning_context.go` L21；知识检索 TopK=8、4096 token：`harness/host/resources.go` L104-132；预算分配插件 `plugins/contextbudget`）。

三套现有目录的描述字段各有缺口，统一清单需补齐的只有两个字段：`whenToUse`（适用场景，planner 目前仅靠 labels 路由）与 `permissionClass`（能力安全分级）。其余字段均有现成来源。

## 4. 总体架构

```
composer（三模式卡片 + 输入框）
  │  plan.draft（WS 命令）
  ▼
Run Compiler（orchestration 内新服务）
  │  输入：目标文本 + 能力清单摘要面 + 用户近期上下文信号
  │  输出：RunPlan 草案（落库，带 revision/digest）
  ▼
PlanCard（前端审查卡：逐项可改可移除，含 rationale）
  │  plan.confirm（WS 命令，携带 planId + revision）
  ▼
run.start（现有命令，扩展 planRef 字段）
  ▼
RunService → planner（可偏离草案）→ host scheduler → harness
  │
  ▼
plan-vs-actual 记录（偏差与原因，随 run 落库）
```

模块归属：

- `internal/modules/capability`（新建）：能力清单投影服务。通过各模块公开 api（照 `backend/internal/modules/document/api.go` 的模式）读取三个目录的权威数据，产出归一投影。不拥有任何权威数据。
- `orchestration/service`（扩展）：Run Compiler 与 RunPlan 存储。复用模块内已有的 eino 模型接入、预算与密封管道。
- 前端：composer 模式状态 + PlanCard 组件（`frontend/shared/src/ui/AgentInputComposer.tsx` 插槽体系内）。

## 5. 工作流与 Schema

### WS1 统一能力清单（CapabilityManifest）

**原则：manifest 是派生投影，不是权威源。** 三个现有目录（agent catalog、runtime-modes、插件目录）保持权威地位，清单服务做归一投影与 revision 汇总。避免改动三个目录的写路径。

Schema 草案（每类能力一条，kind = agent | plugin | mode | workflow）：

| 字段组 | 字段 | 来源 |
| --- | --- | --- |
| 身份 | `id`、`kind`、`revision`、`digest` | digest 借鉴 agent construction 的 ManifestDigest 做法（`agent/service/agent_catalog.go` L38-46） |
| 描述 | `name`、`summary`、`mechanismIdea`、`whenToUse`、`labels`、`group` | 前两者各目录已有；`whenToUse` 新增；group 归一自 mode 的 group 与 plugin 的 category |
| 绑定 | `contracts[]`、`plugins[]`、`requiredGrants[]` | 复用 `plugins/spec/contracts.json` 的 19 契约体系；mode 的 RequiredContracts（`mode_catalog.go` L29） |
| 安全 | `effects[]`（kind + effect）、`permissionClass`（auto \| confirm \| forbidden） | effects 复用插件 abilities 语义；permissionClass 新增 |
| 可用性 | `available`、`reasonCode` | 三目录各自已有，归一 reasonCode 语义 |

**清单规模控制**：编译调用不注入全量清单。两段式——先按标签/近期使用/简单检索过滤出 top-K 候选，再把候选的完整描述面给模型。检索手段 v2 先用标签过滤 + 近期使用排序，向量检索留作后续演进。

**whenToUse 冷启动**：人工标注核心能力（量级几十条），M4 起由 plan-vs-actual 数据回填，不放任模型臆造。

**架构守卫**：capability 模块不得被 harness import；harness 与领域模块的关系维持现状（`docs/architecture/README.md` 约束，`backend/internal/architecture/` 守卫测试随 M1 扩展）。

### WS2 Run Compiler（编译步骤）

**协议**：走现有协作 WS 通道（`/api/self/v1/collaboration-runtime-channel`）扩展两条命令，与 `run.start` 同通道保证顺序性，复用 requestKey 幂等：

- `plan.draft`：提交目标 + 模式 + 用户手动已选项，返回 RunPlan 草案（PlanCard 数据）。
- `plan.confirm`：携带 planId + revision，校验 digest 后转入 `run.start`；`StartCollaborationRunRequest` 增加 `planRef` 字段。

**RunPlan Schema**：

| 字段 | 内容 | 对应现有结构 |
| --- | --- | --- |
| `participants` | agentRefs + 每个参与者的角色理由 | AuthorizedAgent 四元组（`orchestration/domain/strategy.go` L200-210） |
| `plugins` | 插件组合 | 复用 `PluginCombination`（`orchestration/service/plugin_combination.go` L19-31） |
| `knowledgeGrants` | 知识授权提案 | 复用知识选择契约（`plugins/knowledge/selection.go` L18-49） |
| `runtimeMode` | id + revision + digest 密封 | 复用 `RuntimeModePin` |
| `matterPolicy` | 不绑 / 绑现有（含 goal binding revision）/ 提议新建 | `MatterRunContext`、`CreateMatterRequest`（`orchestration/service/matter.go` L254-263） |
| `automationProposal` | 可选定时任务提案 | `TaskCommand`（`automation/service/ports.go` L19-39）字段已齐全 |
| `contextPolicy` | smart / isolated / explicit | 新增枚举，三模式的落点 |
| `rationale[]` | 每个决策的理由 | 给用户看 + 审计 + 反馈数据 |
| `planRevision` / `digest` | 工件版本 | goal binding 版本链语义 |

**编译调用**：小模型 + 两段式候选检索；独立延迟预算（1.5–3 秒）；计入 gateway 配额（现有 quota 管道）。**降级路径**：超时或失败时落回默认组合（现状行为）并在响应中明确标记降级原因，绝不阻塞入口。

**三模式行为矩阵**：

| 模式 | contextPolicy | 编译器行为 | 运行时上下文组装 |
| --- | --- | --- | --- |
| 智能模式 | smart | 完整编译 + 全量提案 | 记忆召回、知识自动注入照常（`harness/host/context.go` L45-106） |
| 从零开始 | isolated | 跳过编译（或仅最小编译） | 跳过记忆召回（`context.go` L52）、知识自动注入、matterContext、continuation；保留用户本次显式添加的文件 |
| 指定上下文 | explicit | 仅对空缺项补提案（可关闭） | 用户手选 grants / matterContext 优先，编译器不覆盖 |

"从零开始"的隔离边界采用：排除历史、记忆与自动知识注入，保留用户显式添加的内容——否则与"指定上下文但不选任何项"无区别。

### WS3 Plan 审查交互（前端）

- 三张模式卡片落在 composer 的 `leadingChrome` 插槽（现知识库选择器位置，`frontend/app/src/pages/AgentPage.tsx` L4099-4106）；模式选择持久化到本地。
- 智能模式提交后渲染 PlanCard：参与者、插件、知识、机制、事项建议逐项可改可移除，每项显示 rationale。交互范式照抄事项建议横条的可纠正模式（`AgentPage.tsx` L4029-4056）。
- 指定上下文模式：统一面板整合现有选择器（知识库、事项、@ 智能体、消息引用），新增"协作作为上下文"选择器；新增协作上下文 grant schema（照知识选择契约模式：`{"contract":"collaboration.context","collaborationIds":[...]}`），planning references 增加协作解析器（`orchestration/service/planning_references.go` L12，适配器照 `orchestration/integration/knowledgereferences/adapter.go` 模式），注入内容吃现有 65k 历史预算。

### WS4 反馈闭环

plan-vs-actual 随 run 落库：草案各字段、planner 实际派发、偏差与原因（planner 的 replan 决策已带理由）。三个用途：编译器提示词与策略迭代；用户级偏好回写（复用 `harness.memory.v1` 的 write 方法）；whenToUse 字段的数据回填。

### WS5 产物扩展

编译器识别目标形态后可在 RunPlan 中携带产物提案，全部止于"提案待确认"：

- 周期性目标 → automation 任务提案（字段映射：Prompt/AgentID/ModelID/PermissionMode/Schedule，`automation/service/ports.go` L19-39）。
- 多阶段工程 → 建 matter + goal binding 提案（`CreateMatterRequest` / `BindMatterGoalRequest`，`orchestration/service/matter.go` L254-263、L303-309）。

在 RunPlan 模型中它们只是产物类型，不是独立功能路径。

## 6. 里程碑

垂直切片：每期是完整可交付的闭环，schema 按终态设计、后续只填充产物类型。

- **M1 清单地基**：CapabilityManifest schema 定稿 + 三个投影适配器 + 清单查询 API + 架构守卫测试 + whenToUse 人工标注（核心能力几十条）。无 UI 变化。
- **M2 编译审查闭环**：Run Compiler + RunPlan 存储 + `plan.draft/confirm` 命令 + PlanCard + 智能模式默认管线（含降级路径与配额接入）。交付：智能模式端到端可用。
- **M3 三模式完整体验**：isolated 隔离策略（`harness/host/context.go` 与 planning input 两个组装点的跳过开关）+ 指定上下文统一面板 + 协作上下文 grant schema 与解析器 + 模式记忆。
- **M4 产物与反馈**：matter / automation 提案产物 + plan-vs-actual 落库 + 编译偏好回写。

每期验证：`go -C backend test ./...`、`npm --prefix frontend test`、`backend/internal/architecture/` 守卫随期扩展（capability 模块边界、harness 不 import 领域模块）。

## 7. 待定板决策

1. **manifest 为投影而非权威源**——推荐投影。否则三个目录的写路径全要改，侵入面不可控。
2. **编译器放 orchestration 内，清单服务独立成模块**——编译器复用模块内 eino/模型接入与密封管道；清单服务跨模块只读，独立便于守卫。
3. **plan 协议走 WS 通道扩展而非新 REST**——与 run.start 同通道保证顺序性，复用 requestKey 幂等。
4. **whenToUse 冷启动采用人工标注**——质量可控，M4 后由真实偏差数据回填。

## 8. 风险与对策

| 风险 | 对策 |
| --- | --- |
| 编译延迟拖慢入口 | 独立延迟预算；PlanCard 渐进流式呈现；超时降级到默认组合并标记 |
| 权限升级 | permissionClass 三级 + 提案-确认制；编译器结构上无权密封 confirm/forbidden 级能力 |
| 能力描述质量差导致错误组合 | manifest digest 可追踪版本；M4 偏差反馈兜底；whenToUse 人工冷启动 |
| 清单过大撑爆编译调用 | 两段式检索注入（先过滤 top-K 再给完整描述面） |
| 过度自动化损害信任 | 所有越界动作（建事项、建任务、开授权）止于提案层；PlanCard 每项带 rationale |

## 9. 代码锚点索引

- 入口与提交链：`frontend/app/src/pages/AgentPage.tsx`（submitRun L2653、runRequest 组装 L2836-2878）、`frontend/shared/src/ui/AgentInputComposer.tsx`、`frontend/shared/src/api/types.ts`（StartCollaborationRunRequest L4660-4699）
- WS 通道：`backend/internal/modules/orchestration/transport/http/collaboration_runtime.go`（run payload L61-91）、`frontend/shared/src/api/collaborationRuntime.ts`
- 编译器落点：`backend/internal/modules/orchestration/service/run_service.go`（CreateRunRequest L18-48）
- 运行时上下文组装（isolated 开关落点）：`backend/internal/harness/host/context.go` L45-106、`orchestration/service/planning_context.go`
- 三目录权威源：`agent/service/agent_catalog.go`、`orchestration/service/runtime_modes.go` + `platform/harnessintegration/mode_catalog.go`、插件目录（`ExecutionPluginCatalogItemView`，types.ts L4768-4793）
- 契约体系：`plugins/spec/contracts.json`（19 契约）
- 版本链参照：`orchestration/domain/matter.go` L274-292
- 产物命令：`automation/service/ports.go` L19-39、`orchestration/service/matter.go` L254-263/L303-309

## 10. 实现核对与必须补齐的协议约束

当前工作树的增量实现状态：

- 已增加入口草案工件服务 `orchestration/service/entry_plan.go` 与 PostgreSQL 修订存储，迁移 `0383_super_entry_plan_revisions.sql`。工件内容加密，保存接口支持 owner-scoped requestKey 幂等与 revision/digest 前置条件。模块装配通过 `Bundle.EntryPlans` 提供服务。
- 之前增加的 `planRef` 仅透传进运行记录，没有确认凭据或权限核验。现在运行入口暂时拒绝携带该字段的请求，包括可能转为追加消息的 `message.send`。完成下述原子确认接入后才能开放。
- 已增加独立 `capability` 投影模块与智能体、插件、运行机制三个只读适配器，生产装配后提供 `GET /api/self/v1/entry-capabilities`。支持 `q`、`kind`、`limit`、`includeUnavailable`；默认返回 24 条，最多 64 条，包含完整可见快照 revision、单项 digest、匹配总数及截断标记。接口不缓存用户目录，不返回执行配置。
- 插件目录补充源修订与操作副作用，模式目录补充所需契约。未知副作用默认 `confirm`，不可用或禁止项为 `forbidden`；确认时仍需重查权限与源版本。核心契约已有人写的通用 whenToUse，具体产品逐项标注与近期使用排序仍需补齐，不能据此把 M1 全部视为完成。
- 已接入 `EntryPlanCompiler`、Gateway 模型适配器和 WS `plan.draft` / `plan.get`。草案请求以用户输入的规范化摘要实现持久化幂等，模型输出只能选择本次候选 ref；显式空选择、用户权限档位和手动机制不会被覆盖。插件引用随草案保存源 revision/digest。浏览器已有提交、按版本恢复及响应校验 API，但 composer 与 PlanCard 尚未接入。
- 编译阶段使用独立 3 秒预算；超时、模型不可用、无匹配候选或非法输出返回注明原因的默认草案，权限/配额拒绝和源目录失败返回错误。模型调用使用现有 Gateway 授权、配额与计量链路，没有新增直连模型通道。当前沿用用户授权模型选择，尚未增加独立的小模型路由策略。
- isolated 在编译阶段跳过模型，explicit 默认不自动补全，用户可通过 completeMissing 开启；这只是入口编译行为，M3 的历史、记忆、知识自动注入与 continuation 的运行时隔离尚未实现。
- `plan.confirm` 的原子入场、PlanCard、M3 的上下文选择与运行时隔离、M4 的产物确认和偏差反馈尚未完成；当前仍禁止凭 planRef 直接运行。

实现必须满足以下约束：

1. **确认原子性**：同一 WebSocket 只提供本连接内的读取顺序，不保证多个连接、进程或断线重连之间的顺序。确认必须在数据库中比较最新 revision/digest，并将确认消费与唯一 Run 入场关联起来；不能先标记 confirmed 再在无事务保障的另一步调用 start。
2. **不可变版本与幂等**：编辑生成新版本，旧版本保留。相同 actor/requestKey 与相同请求内容重放原始结果，即使之后又发生编辑；同 key 不同内容必须冲突。确认必须携带非空 digest 和从 1 开始的 revision。重试必须返回同一次入场，不能重复创建事项、任务或运行。
3. **确认重新授权**：摘要用于识别工件内容，不是权限凭据。确认时重新检查参与者、插件、知识与上下文权限以及机制版本；失效项要求重新审查。执行配置必须来自所确认工件，不能接受客户端在 planRef 旁覆盖目标或权限。
4. **降级边界**：模型超时可以返回标注原因的默认草案，但不能自动执行未确认的授权或产物提案。授权失败、持久化失败和幂等冲突不能伪装成编译降级成功。
5. **消息与运行边界**：计划确认必须开启与该计划绑定的运行，不能通过 message.send 的活跃运行追加路径丢弃计划配置。需要追加消息时使用已有消息语义，并保留当前运行已密封的配置。
6. **资料与隔离边界**：isolated 的保证必须同时覆盖入口检索、历史组装、记忆、自动知识与 continuation；仅在界面清空选择无效。显式上传的本次文件保留。跨协作引用必须由服务端逐项鉴权，按不可信参考资料注入并共享上下文预算。
7. **偏好与能力说明**：实际执行偏差是建议与评估数据，不得直接扩大用户授权、覆盖人工 whenToUse 或悄悄修改默认权限；偏好回写需要明确的范围和可撤销语义。

运行机制的普通选择接口目前允许按稳定 ID 解析到最新配置，这适用于未确认的选择。计划确认不能把该行为当作严格 revision 校验，必须比较确认工件与实际密封 pin 的版本后再入场。

文档中的 `docs/architecture/README.md` 在当前工作树不存在。模块边界应以现有架构守卫及仓库指令为依据；历史代码行号也仅作定位提示。

### 插件版本封存的实施约束

- 当前入口目录的插件 revision 由 manifest、descriptor、policy 与 configuration revision 组成；Runtime Engine 的 ExecutionPluginEntry.SourceRevisionDigest 实际来自 ProjectionDigest，EntryDigest 还包含选择来源与执行投影。它们不是可以直接相等比较的同一版本标识。
- 确认链路不得把入口 revision 当作 EntryDigest，也不得仅在调用执行服务前再查一次目录就宣称已完成版本封存。目录检查与执行快照生成之间仍存在变更窗口。
- 后续需要由插件来源所属模块生成可核验的审查版本到执行快照映射，并在实际生成 immutable ExecutionPluginPlan 的边界校验；相应约束必须参与请求幂等身份，避免同一个 requestKey 携带不同版本约束却复用旧结果。
- published 插件与用户 supplemental 插件都必须覆盖；SelectionReason 的规范化不能造成虚假的版本漂移。未完成这些约束前，plan.confirm 继续不对浏览器开放。

## 11. 当前首页交互（2026-09-13）

前面的方案审查设计仅保留为历史探索。按用户最终要求，首页已移除“查看方案”、计划审查入口及专用编辑组件，统一使用输入框左上方的主题化模式下拉菜单，每种模式都有简要说明。

- **智能模式**：调用已接入 Gateway 的结构化路由，根据需求选择有权限的相关事项或协作；事项通过原有原子打开接口归入协作，已有协作走同一个消息入口。无明确匹配时发起新协作，可带入相关参考资料。科研、办公、会议、分析、工业和调度场景的输出要求进入实际执行输入，不扩大工具权限。指定智能体、文档选区等专用入口仍保留原有语义。
- **指定模式**：从真实可访问目录选择事项、协作、知识库，也可添加文件。服务端按引用 ID 重新读取和核对权限，密封受长度限制的参考摘录，保留原始用户消息。协作引用包含用户消息和已完成的回复结果。后续轮次保留资料引用、知识库限制和本协作历史，不自动召回外部记忆。
- **新建协作**：沿用原有直接发送路径，绕过智能路由；不发送 isolated 策略。旧 isolated 页面链接兼容映射到新建协作。
- **统一发送**：复用入口交接文件、全部参与者、插件和上下文，附件上传完成后只发送一次。普通 prompt 链接仅预填。失败保留草稿；相同请求重试复用路由结果及入场身份，不重复创建协作。
- **运行边界**：引用只能用于新建协作；后续消息不能改写已密封的上下文策略。已有活跃运行继续走正常的追加或排队路径。独立的不可变计划协议没有接回首页。
- **有界行为**：上下文目录显示最近 100 个事项及 100 个协作并提示截断；智能路由对相关性排序后的最多 24 个候选作语义选择，最多带入 4 项参考资料。路由有 45 秒总预算，采用模型已声明的低思考控制与最多 4,096 输出 token；失败明确返回并保留输入。

构建、回归与真实浏览器联调记录见 [实施记录](2026-09-12-super-entry-modes-implementation.md)。
