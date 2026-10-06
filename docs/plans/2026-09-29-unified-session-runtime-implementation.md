# Unified Session Runtime Implementation Plan

> 2026-10-06 范围取代：按用户允许的「迁入 Session 或正式放弃」分支，工作项选择正式退役。原 US08「成员、委托、工作项与信息边界」中的 WorkItem 迁移承诺及 B10 产品门槛撤销；旧设计保留在版本历史与 [工作项退役决定](../../runtime/WORK-ITEM-RETIREMENT.md) 中。其余 US01—US14 继续有效；此决定不宣称 delegation 已实现完整 WorkItem，也不删除历史数据。

**2026-10-01 研发交接入口：** [完整剩余工作、Session/Harness目标与Skill Hub执行方案](2026-10-01-session-harness-skill-hub-execution-handoff.md)。该文整合当前未验证源码、六组未闭合项、HermesAgent补充及`linkee.ac.cn`/community对接；继续使用本计划US01—US14，不新增产品主线或状态账本。当前仍进行中、未验收，以`KEECO-RUNTIME-STATUS.md`最新段落为准。

上位入口：[Harness—Session 全系统设计](2026-09-29-harness-session-system-design.md)。通用机制遵守 [Harness 契约](../../runtime/HARNESS-EXECUTION-CONTRACTS.md)，产品行为遵守 Session 契约和 UX。原 US01—US14 是唯一研发工作包；新增 HC01—HC24 是覆盖检查，不是另一套实施计划。

> 面向后续研发智能体：按本计划逐包完成；先读总设计、详细契约和验收矩阵，以及顶部最新交接入口。使用可用的 executing-plans 工作流，不依赖未安装的同名插件。本文是实施设计，实际执行范围以当前用户任务授权为准。

**Goal:** 完成 Harness 从能力装配、模型/工具治理到等待、恢复、结算和资源释放的完整执行闭环，并以稳定的中性 Session 承载自然对话、长程任务和按需协作；用户获得一次发送、可追踪进展、可干预执行和真实产物。

**Architecture:** 新 session 业务边界替换旧双服务；agent-runtime 继续唯一执行账本，Harness/Cordis 管能力与生命周期；Agent/Graph/子任务使用同一派发和结算治理。前端一个 Session store/reducer，成员、委派、GenUI 与产物按需展开。

**Tech Stack:** 当前 Node 24 / TypeScript ESM、Fastify、PostgreSQL、现有对象存储端口、本地 Cordis/Harness、React 和现有编辑/输入组件。Redis 仅通知/缓存，不作为权威队列。研究版本见 runtime/four-project-reference-lock.json，不自动升级上游。

**深读补充：** [DSH/Codex DC01—DC09 与 Harness §6](../../runtime/DSH-CODEX-DEEP-REVIEW.md) 已纳入本计划。优化对象包括 Harness 的通用准备/准入/执行/等待/释放机制，不能只实现新的 Session API。复用现有机制，不新增第二套执行权威。

---

## 0. 执行边界与顺序

### 2026-09-30 整体整改约束（用户最新指令）

本轮已从审查进入整体整改，问题依据 `KEECO-SESSION-HARNESS-CODE-REVIEW-20260930.md`。继续使用本计划的 US01—US14，不另立产品模式或另一套运行时。不得把单个报错修复当作交付；按后端权威、事件生产、接口、前端消费和恢复共同完成一个用户流程。

- **输入框固定复用 `AgentInputComposer`**（用户称 AgentInputCompose）。保留 `src/client/shared/ui/AgentInputComposer.tsx` 及其样式/交互；只修改桌面与 Session 外层适配、请求和状态接线，不重写输入组件，不新增平行输入框。
- 桌面、新建、历史、附件、知识、插件和参与者入口均进入同一 Session；这些是会话中的内容/能力，不再触发 Assistant/Collaboration 模式切换。保留既有小窗口外壳。
- 文案跟随真实行为：统一使用“会话”“新会话”“参与者”“待回应”“产物”“执行记录”等既定术语；保留协议 role、历史别名和迁移证据。不得全局字符串替换协议及旧数据。
- 对照顺序：①统一输入与授权上下文→②原子执行准入、停止/恢复→③可恢复回答与追踪→④问题、动态界面、产物交付→⑤统一入口和页面状态。各层使用相同身份、状态和事件；不以演示数据或仅前端隐藏填补后端缺口。
- 回归材料同时覆盖真实 production composition、HTTP/SSE 数据、输入控件外层、跨 Session 切换、并发与重启；开发期仍不运行测试/构建/类型检查/服务/迁移，统一验证阶段另行执行。

跨层责任：R01/03/05/10/16 归 US06+US10，R02/04 归 US03+US08+US09，R06/07/08 归 US03+US04，R09/11/13 归 US07+US10，R12/14 归 US09，R15 归 US10+US11。最终按完整路径验收，不按修改文件数量宣称完成。

用户已允许为统一身份和稳定运行进行必要破坏式更新，包括现有前端数据流和旧业务接口。该授权不等于现在执行生产删除/迁移；本次阶段是准备设计，后续研发阶段遵守仓库的“完整开发与静态交接后统一验证”。测试、构建、类型检查、Lint、服务、探针和数据库迁移在 US14 之前只编写材料，不执行。

新计划取代 KEECO-SESSION-UNIFICATION-PLAN.md 的“所有身份本质上是协作行”方向；不取代现有 Cordis 原生工具、输入证据、fence、回执及发布机制的有效实现。不恢复 DSH 镜像包，不复制一套新运行时，不以 legacy fallback 掩盖缺能力。

研发基于最新工作区盘点，不 reset/stash/回滚其他智能体的工作。新文件路径均为目标路径；若开始时已有同职责实现，合并到唯一所有者并更新映射，不能再开平行实现。

```text
US01 基线与映射 → US02 领域契约/迁移准备
  → US03/04/05/06 与 US10 同步形成一次发送、执行、事件和界面的纵向链
  → US07 图与委托、US08 协作权限、US09 产物/GenUI；同步补齐 US10 交互
  → US11 全入口接线与退役
  → US12 数据切换材料
  → US13 静态冻结与完整性复核
  → US14 统一验证、隔离迁移演练及部署交接
```

US07/08/09 可在接口冻结后分工，但不需要这轮实际创建智能体。一个整合负责人拥有 contracts、迁移编号、app.ts 组合根、锁文件与切换开关；各执行者交付代码和未运行用例，不能各自宣布整套完成。

## Harness 增补的文件归属与交付检查

以下仍属于对应 US 包；开始研发时核对现有符号，优先整合其他任务已新增的代码。列出的用例名称是待准备的资产，统一在 US14 执行。

| 工作包     | 文件/服务归属                                                                                                                 | 必须补齐的机制和用例                                                                                                                                                               |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| US01/02    | 现有 contracts、Run/Call/Attempt、Profile/schema、迁移映射                                                                    | 对齐 PreparedStepFacts 的事实字段与唯一所有者；无模型的 Graph 节点不假造模型 Step；盘点安装服务、绑定、版本管理的新代码                                                            |
| US03/10    | session admission、输入控件适配与 reducer                                                                                     | 第一次发送即受理，ACK 丢失可查；队列保存原绑定；steer 采用有证据；草稿不丢失，不能二次点击才能运行                                                                                 |
| US04       | agent-runtime/store、run-orchestrator、recovery-scan                                                                          | 保存等待和检查已有结果，结果事务/outbox/CAS 唤醒，避免丢失唤醒；嵌套预算预留、租约丢失封闭派发、外部未知对账；准备 wait-races 和 nested-budget 用例                                |
| US05       | harness/runtime/models.ts、runtime/tools.ts、capabilities.ts；execution-plane/harness/bootstrap.ts；既有 model gateway        | 精确 prepared handle；安装/default/candidate/recovery 的受控模型服务；工具内模型父子 Call、取消与费用；异常 EOF 不当完成，半截调用不执行；provider/Harness/driver 重试受总预算约束 |
| US05/11    | plugin-platform/harness-port.ts、harness-gate.ts；API plugin-market-lifecycle、cordis-native-management、cordis-native-events | 声明有实际消费者；非工具观察者可管理；版本安装/回滚/旧代保留与撤权分开；现存 controlVersion 防护不得简单移除；准备 contribution-consumers 和 native-version-recovery 用例          |
| US06/08    | context、memory/retrieval 现有端口，session events/projection                                                                 | 技能与检索来源、ACL/摘要失效、持久记忆写入治理；事件背压、快照追赶、保留期与 GC；准备 slow-consumer、memory-policy、retention 用例                                                 |
| US07/09/10 | graph、isolated-host、artifacts/document、GenUI、会话 UI                                                                      | 代码恢复能力声明，子任务汇合与预算，局部等待；文本三方冲突、产物固定版本交付；UX §11 的完整因果流程，不以演示计时器替代                                                            |
| US13/14    | 完整性矩阵、实施状态与真实证据                                                                                                | HC01—HC24 和全部 93 条 US 验收（含 SC01—SC08）共同检查；普通 Session、发布 Agent、Workflow 的真实鉴权入口均覆盖；不手造执行目标跳过入口                                            |

新增机制的具体语义以 [Harness 契约](../../runtime/HARNESS-EXECUTION-CONTRACTS.md) 为准。持久等待、预算、pin 的不变量由后端保证；首次发送、流式呈现、干预和结果交付同时提供真实 UI 消费端。保持已有输入框视觉结构，避免把运行治理配置暴露为用户的前置负担。

## Session 动态内容补充的实施归属

依据 Session 契约 §2.1 的16类动态内容清单，以及契约 §12 和 UX §12，将 SC01—SC08 接入原工作包；不新增主线或独立状态账本。US01逐类登记已有事实所有者、事件生产/消费、可见位置、持久/临时边界与恢复方式，US13按同一清单检查覆盖；禁止只实现补充规则却遗漏Session包含的内容。

| 工作包     | 目标文件/既有责任                                                         | 交付要求                                                                                                    |
| ---------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| US02/03    | contracts/session-events.ts、session-resources.ts、session/inputs.ts      | 内容版本、来源、修订/依赖关系；要求提案与用户决定区分；采用证据与失效意图接线，SC01                         |
| US06       | session/context.ts、projection.ts、events.ts；既有Harness Session日志     | 内容纯投影版本、压缩校验/失败路径、多模态使用证据、Attempt内容归属、当前工作视图及水位；SC01/04/05/07/08    |
| US05/09    | 既有内容/renderer定义管理；session/resources.ts、surfaces.ts、delivery.ts | 保留历史投影定义或显式迁移；四类资源关系、持久渲染描述、当前动作准入、依赖变化失效与交付复验；SC01/02/03/05 |
| US07/08    | 既有operation/child归属；session/fork.ts、policy.ts                       | 当前后台工作事实、按稳定边界继承、分支结果版本检查后回收；关系/数量/摘要同样受ACL限制；SC06/08              |
| US10       | 既有session reducer、ArtifactPane、SurfaceRenderer、按需详情区域          | 原位修订、待复核提示、可恢复历史界面、尝试分开、当前工作视图；保持输入框/滚动/草稿，不增加固定仪表盘        |
| US12/13/14 | 迁移映射、静态冻结及统一验收                                              | 旧历史缺来源或使用证据时标未知，不回填假事实；准备SC用例，统一执行并留存数据/界面证据                       |

目标新文件仅在无同职责实现时创建。核心端到端用例：20万要求变15万→当前Step采用→旧产物待复核→GenUI恢复/参数变更→分支回传过期结果→重新验证后交付；包含流中断、多模态遗漏、撤权和投影延迟故障窗口。

## US01 — 盘点与权威映射

**文件：** 更新 runtime/FOUR-PROJECT-ADOPTION.md、runtime/ADOPTION-MAP.md、KEECO-RUNTIME-STATUS.md；新增 runtime/UNIFIED-SESSION-MIGRATION-MAP.md（研发资产）。

1. 逐入口记录当前 submit→claim→Session输入→工具/模型→receipt→投影链，覆盖 assistant、collaboration、Agent、workflow、channel、automation、CLI、ACP/A2A。
2. 盘点 assistant__、collaborations/outer_runs、agent_session__、资源/权限表与每个状态 writer。记录确切已应用迁移清单，编码前分配新编号。
3. 按四项目采用编号记录本地符号、复用/改造/替换/退役、许可及验收项。已修正缺陷先查当前代码，不照历史日志重做。
4. 列出根身份、输入、停止、结果、UI 重复权威，作为 US11 删除清单；把现存相关失败纳入待修清单。

**完成门槛：** 每个入口有一个目标服务和替换点，无“之后再接”的未归属核心链。验收关联 M01/M05/M06。

## US02 — 领域契约和数据模型

**新增：** packages/contracts/src/session.ts、session-events.ts、session-inputs.ts、session-resources.ts；packages/session/package.json、tsconfig.json、src/domain.ts、src/ports.ts、src/pg.ts、src/index.ts；migrations/<next>_unified_sessions.sql。
**修改：** packages/contracts/src/index.ts、根 package/tsconfig references、RunRecord/RunStore、实际受影响外键模型。
**用例：** tests/unified-session-identity.pg.test.ts、tests/unified-session-migration.pg.test.ts（先写不跑）。

1. 用可区分类型隔离 ProductSessionId/RuntimeSessionId/LoginSession，封存命令、ACK、错误、cursor 和 Item union。
2. 实现 Session/alias/owner/input/event/interaction 逻辑模型和 tenant 复合约束；将原正确存储逻辑迁入 session 包。
3. 抽取同库 UnitOfWork 端口，Session 与 Run admission 能共享事务句柄；harness 不依赖 pg。
4. 编写增量迁移、旧数据映射查询、孤儿/冲突检查、维护窗口脚本；不改已应用历史，不运行迁移。

**完成门槛：** 无 mode 判别、无客户端 ID、一个非终态 root 的构造性保证；全部表/约束和迁移规则可静态审阅。S01/S02/S08/S12/S14/M01。

## US03 — 一次受理、定向输入与控制

**新增：** packages/session/src/service.ts、inputs.ts、controls.ts、admission.ts；apps/api/src/sessions.ts。
**迁入/修改：** apps/api/src/assistant-sessions.ts 的 token/去重/队列/交互逻辑；packages/plugin-platform/src/run-ledger.ts；packages/agent-runtime/src/store/pg.ts。
**用例：** tests/unified-session-inputs.pg.test.ts、session-goal-continuation.pg.test.ts 的停止断言。

1. 实现契约 T1 的单事务受理；以已有新实体 ID 服务签发，返回原始幂等回执。
2. advance/steer/queue 显式语义；targetRun+controlRevision 校验，queue 原子认领、移除及冻结；桥接实际投递 followup/steer，内部 context 注入保留来源和 wake 语义，不能统一降成 followup。
3. stopEpoch、cancel intent、目标续行暂停、continue 的作用域与终态后新 Run 规则。
4. 删除“受理后 best-effort 补协作身份”对新路径的依赖，保留旧映射只读迁移逻辑。

**完成门槛：** 任一崩溃点不会形成半会话/重复输入；ACK、runtime_received、applied/processed 不混淆。S03—S07/S09—S13/R09。

## US04 — 统一执行权威及故障恢复

**修改：** packages/agent-runtime/src/service.ts、store/pg.ts、store/port.ts、domain/state.ts、domain/driver.ts；packages/plugin-platform/src/run-ledger.ts、session-persistence.ts；packages/execution-plane/src/harness/run-orchestrator.ts、runs.ts、recovery-scan.ts；packages/harness/src/runtime/agent.ts。
**新增/抽取：** packages/execution-plane/src/session-scheduler.ts、session-advance.ts（整合机制，不新增账本）、packages/session/src/run-projection.ts。
**用例：** tests/unified-session-recovery-processes.pg.test.ts、unified-session-effects.pg.test.ts、unified-session-scheduler.pg.test.ts。

1. 将 legacy/harness 路径选择改为封存策略在单权威下执行；逐段保留正确 reducer 与 graph 算法，不用文件改名冒充统一。
2. 主槽+run fence、准备期续租、失租封闭派发、outbox 恢复、pending inbox 唤醒、最终结算一次性。
3. 统一 dispatch ticket、预算预留、效果分类、未知对账、迟到证据归档、可恢复资源清理。
4. 编写真实不同 PID 的 crash/barrier 用例和故障注入接口；接口只能在测试组成中启用，禁止生产魔法 flag 跳过权限。

**完成门槛：** 新路径无 fallback；缺能力明确等待/拒绝。相关旧 CR/F01—F04 证据语义完整保留。R01—R12。

## US05 — 多进程能力、发布与 owner

**修改：** packages/plugins/src/runtime.ts（实际组合位置在 US01 确认）、owner-prepare.ts、owner-release.ts、published-recovery.ts；packages/plugin-platform/src/harness-port.ts、run-tool-approvals.ts；packages/execution-plane/src/harness/bootstrap.ts、invocation.ts；packages/storage/src/runtime-admission.ts；apps/cli/src/worker.ts。
**用例：** tests/unified-session-capabilities.pg.test.ts 及现有 Cordis publication/owner/native completion 用例。

1. 固定角色与进程 incarnation 分离，API/Worker 启动和重启有不同 owner 身份；不得简单移除试运行独占保护。
2. 建立基于既有 owner/association 的 Worker readiness 和精确 publication 可执行选择，无第二插件目录。
3. 管理 CAS、代码 pin、权限版本分别验证；历史内容可跨 Worker 读取；新代准备/提交/排空/清理可恢复。
4. 代码/文件/网络能力封装为隔离端口，运行机能力不足就拒绝；技能和 MCP 维持正确来源与授权边界。

5. Run 授权/发布上限、Step 请求快照和 Call 执行句柄分离；已绑定 deferred 能力同 Run 下一 Step 展开，真正扩大上限才换绑定。修正 CapabilityView.pin 的契约缺口：工具定义、参数/schema、输出处理和执行 body 必须一致，禁止等待审批后同名重解析偷换实现。
6. 保留 host/scopes/lifecycle 的 owner、drain 和释放证据；细化 Hook 阶段职责，进程内作用域不被用作持久授权或恢复事实。Native/PTC/Graph 均接相同调用管线。

**完成门槛：** 热更新、失租和撤权不会错用代次或越权派发；能力在正确边界变化，旧调用不变。P01—P09/R12，DC01/DC06/DC08/DC10。

## US06 — 持久投影、上下文与事件尾

**新增：** packages/session/src/events.ts、projection.ts、context.ts、goal-continuation.ts；apps/api/src/session-events.ts。
**修改：** packages/harness/src/runtime/session.ts、context 服务和既有流式适配；apps/api/src/collaboration-ws.ts 的兼容编码层。
**用例：** tests/unified-session-events.pg.test.ts、session-context-projection.test.ts、session-goal-continuation.pg.test.ts。

1. sourceEvent 去重、投影 offset、快照水位、opaque cursor/previousCursor、policy 变化与 resync 协议。
2. preview 与 durable event 分离；item/attempt/epoch 归属，最终消息校正旧尾帧。
3. 每 Run 从已授权 Product Session 事实产生上下文快照；压缩不删除事实、不代替控制/权限证据。
4. Goal 仅产生受控后续输入，复用 stopEpoch/准入/额度，等待和唤醒全持久。
5. 工具声明顺序确定、结果按需取片段、上下文分项预算；采用输入关联真实 step/request。事件按语义 Item 聚合，禁止逐事件新建 UI 行。DC02/DC04/DC07。

**完成门槛：** ACL 过滤不会造成错误缺口重载；通知/流断开不改变业务终态。E01—E04/G01—G04。

## US07 — 局部图、代码能力与子智能体

**修改：** packages/agent-runtime/src/graph/plan-types.ts、plan.ts、topology.ts、run.ts、ports.ts；packages/execution-plane/src/harness/workflow-runtime.ts、workflow-interactions.ts；既有 isolated-host.ts。
**新增/抽取：** graph/compile.ts、packages/session/src/delegation.ts。
**用例：** tests/unified-session-graph.pg.test.ts。

1. 纯 DSL→IR 编译与诊断，固定 schema/capability/IR digest，使用 KeeCo 自有契约。
2. 现有图 ready-node/checkpoint/interaction 适配统一台账；无第二图主队列/终态所有者。
3. parent/child Run 的结果 schema、权限/预算/深度上限、资源冲突与汇合检查。
4. 故障恢复按确定节点键与 receipt，代码是受控工具，可服务任意长程任务，不强迫产品转成编码模式。
5. 问题的 none/dependencies/run 阻塞范围、答案目标和持久唤醒；独立工作继续，审批不自动同意。代码 cell 明确恢复能力，不盲重放含未知外部效果的程序。DC03/DC06。

**完成门槛：** 简单问答无需图；复杂图/子任务不绕开取消、权限或账本。W01—W04/B09/R10。

## US08 — Session 成员、委托与信息边界（工作项已退役）

**修改：** packages/collaboration/src/service.ts、domain.ts、context.ts、pg.ts 的生产职责退役；packages/identity/src 的资源授权端口；旧 collaboration 路由。原 work.ts 仅保留历史回归，不迁出新的产品工作项服务。
**新增：** packages/session/src/participants.ts、policy.ts、fork.ts。
**用例：** tests/unified-session-collaboration.pg.test.ts。

1. 移除原 Collaboration 聚合/模式及其业务根，将有效成员、委派与交互能力迁入 Session；独立工作项的指派、依赖、提交/审阅、验收/关闭不再是本期产品范围；资源逻辑在 US09 迁入资源服务，调用/运行状态回到唯一账本。不得保留一个可选 Collaboration 对象作为能力容器。
2. owner/editor/reviewer/viewer 与 history grant；模型输入、摘要、检索、日志和导出统一 audience 判定。
3. 邀请/撤权更新 policyRevision，活动连接失效；委托不是人类 membership。
4. fork 明确边界、新身份与最小上下文；不复制队列、批准、租约和自动续行。

5. 对已编写的 `bindSession`、`SessionJoinMirror`、双成员存储逐项重新评审：可用于迁移核对，不作为目标写路径；新邀请/撤权直接写Session权威。历史参与者、角色、可见范围映射完整后移除生产反向依赖；历史工作项留原表只读，不制造 Session 工作项映射，不能无条件提升历史权限。

6. US11 同步退役 `@keeco/collaboration` 的产品职责、旧服务和生产消费者；旧包可保留为历史兼容/回归材料。当前模块/类型按 participants、delegation、interactions、resources 等真实职责归属，优先复用既有实现，不新建同义的 coordinator 总根。现有用例迁移保留断言，不以删除测试消除旧依赖。

**完成门槛：** 邀请/委托/审阅不创建或绑定Collaboration、不换会话；Session成员是唯一权威；私密信息不靠模型自律保护；工作项正式退役且不出现在当前产品能力清单。旧包的生产依赖移除与全入口接线必须和US11闭环，绑定/镜像代码齐备不能等同本包目标完成。B01—B03/B09/E02/M06；B10 保留历史编号并标退役，不计产品通过。

## US09 — 文本、产物、GenUI 与交付

**修改：** packages/collaboration/src/resources.ts、packages/artifacts/src/service.ts/pg.ts、packages/document 的现有版本/patch 服务、packages/execution-plane/src/collaboration-resource-projection.ts。
**新增/抽取：** packages/session/src/resources.ts、surfaces.ts、delivery.ts；contracts/session-resources.ts；相关新增迁移。
**用例：** tests/session-resources.pg.test.ts、session-surface-actions.pg.test.ts、session-delivery.pg.test.ts。

1. 复用字节和文档版本存储，增加因果依赖/参数快照/验证结果关系；staging到available遵守真实对象回执。
2. patch baseVersion、不同区段合并、同区段三方冲突；人工确认传播到关联产物并失效旧验证。
3. 白名单 Surface schema + revision + action 准入；草稿隔离，409保留，动作经统一输入/交互路径。
4. manifest固定版本/摘要/目标；授权、外部调用、未知对账与部分交付闭环；下载返回真实内容。

**完成门槛：** 不以 mock文件/字符串version++/模拟校验替代生产行为；无需自研 CRDT 才能完成版本化协同。W05/W06/B03—B08。

## US10 — 单会话 UI 与默认入口

**新增目标目录：** src/client/app/session/，组件与职责见 runtime/UNIFIED-SESSION-UX.md §9。
**迁入/修改：** src/client/app/assistant 的组件与 reducer；src/client/shared/api/collaborationRuntime.ts；现有 collaboration timeline/artifact/member 组件；桌面启动与路由注册位置由 US01 列明。
**用例：** sessionReducer.test.ts、SessionComposerAdapter.test.tsx、SessionTimeline.test.tsx、SurfaceRenderer.test.tsx，以及桌面首次发送端到端用例。

1. 一个 store/reducer，快照/增量/预览明确归属； UI 草稿与服务器事实分离。
2. 桌面一次发送→真实受理→会话，复用服务端身份，不再转填第二个输入框；输入组件外观保持。
3. 自然交替时间线、调用树、问题聚合、queue/steer、停止/未知状态、按需成员/委派。
4. GenUI/文档编辑/版本/交付面板接真实端口；移除固定演示数据和按时延自动成功逻辑。
5. 虚拟化、锚点、输入法、减少动态效果、窄屏、键盘/读屏；保持统一字号和现有桌面外壳。
6. in-flight 草稿与新编辑内容分离、失败不覆盖；语义 Item 原位更新、自适应流式追赶、问题局部等待，覆盖 DC03—DC05。UI 交互契约与 US03/US06 同步设计和编码，不等所有功能堆完才对接；测试仍按统一阶段执行。

**完成门槛：** 用户无需选择模式，完整场景不出现二次发送、双输入框、假完成或状态相互覆盖。E01—E08/B01/B08。

## US11 — 全入口收敛与旧实现退役

**修改：** apps/api/src/app.ts、assistant-sessions.ts、collaborations.ts、agent-conversations.ts、agent-runtime-sessions.ts、channel-conversations.ts、workflows.ts、collaboration-ws.ts；apps/cli/src/index.ts/worker.ts；ACP/A2A 和自动化入口（确切文件由 US01 登记）。
**用例：** tests/unified-session-entrypoints.test.ts、旧渠道/自动化幂等、审批恢复和执行测试。

1. 每入口由可信主体映射到同一 SessionCommandService；渠道键、自动化 occurrence 去重保持独立命名空间。
2. 彻底迁出并退役 AssistantSessionService/outer-run 的重复根权威；assistant_*业务表在切换后只读核对，输入/活动/目标/交互/产物分别归Session/Run/Goal/Interaction/资源服务。旧DTO/WS仅限有退役期的边界转译，不继续构造Assistant业务实体或写旧表。
3. 列表与详情都包含同一会话，不再依 kind 隐藏普通记录；修复相关登录/旧协议/前端失败。
4. 全量扫描并记录退役符号、旧 executor fallback、内存队列权威和双 reducer；所有直接消费者同次切换。

5. 按用户最终边界退役 `ensureSessionCollaboration`、`CollaborationService`、outer-run权威、`SessionJoinMirror`目标写路径、旧 `collaborationRuntime`/模式判断及生产 `@keeco/collaboration` 依赖；同步路由、工具能力声明/处理器、事件schema、数据库外键、资源授权、UI列表/详情和worker。已有发布/能力ID如需映射须显式迁移并保留历史pin恢复方案，不能全局字符串替换破坏已发布内容。

6. 迁移前端 `app/assistant`、`assistantApi`、专用reducer、`/assistant`路由、桌面默认跳转以及工具/渠道产生的旧链接；生产消费者全部使用Session contracts/store/API/路由。保留组件和输入框正确行为，禁止只更换界面文案或以AgentSession另建同义根。模型协议role="assistant"和提供方原始日志字段仅在标准边界保留，单独登记，不作为未退役业务的借口。

7. 形成残留清单：只允许有用途和保留期的历史迁移/来源alias/只读归档/边界协议适配。暂留适配不依赖原服务、不可生成新协作行或外层运行；目标源码不得仍以assistant业务实体或collaborationId维持普通会话或多人能力。US13检查依赖和写者，US14走普通对话、邀请、委托、审阅、编辑、交付六条真实入口证明。

**完成门槛：** 全入口链路表零未接线项，兼容不等于保留旧运行时。M05/M06。

## US12 — 数据迁移与切换交付

**新增研发资产：** runtime/UNIFIED-SESSION-MIGRATION-DRILL.md、只读盘点/核对脚本、迁移脚本与前滚恢复说明；更新唯一迁移映射表。

1. 盘点各旧实体、alias、资源字节、授权、队列、未决效果、活跃 Run，输出计数与摘要不变量。
2. 准备新增 schema→只读影子投影→停止旧写入口→排空/检查点→最终回填→writer epoch切换的单次维护窗口。
3. 证明旧程序不参与新 fence 时必须彻底停止；不能仅在新程序里加开关就声称旧写者被挡住。
4. 编写切换前撤回与切换后向前修复/备份恢复程序；旧表保留只读审计，延期清理。

**完成门槛：** 不存在“重建全部数据即可”的遗漏；无法迁移记录有明细与阻塞规则。M01—M06。

## US13 — 静态冻结与自审

1. 按契约逐项核对：每事实唯一所有者、每命令事务边界、每调用权限/效果/预算、每状态 producer/consumer、每 UI 操作真实端点。
2. 补齐所有用例和故障注入脚本，追踪采用矩阵编号→本地符号→验收ID；新增复制代码记录 commit/path/hash/许可。
3. 检查编译引用、依赖方向、迁移编号、schema/event 版本和前后端错误码；锁文件仅由整合负责人按允许阶段生成，不能伪造 integrity。
4. 按 HC01—HC24 对照真实生产入口与每种贡献消费者，确认没有只有注册、缺少消费或恢复的孤岛；UX §11 每项均有真实事件与可操作控件。
5. 冻结清单进入 KEECO-RUNTIME-STATUS.md，记录“代码齐备待统一验证”；列出未解决项，不填 PASS。

**完成门槛：** 所有必需工作包已静态交付，无缺少的适配器或暂存 mock；才进入 US14。

## US14 — 统一验证与部署交接

仅在完整开发/静态交接完成后执行；使用隔离数据库和测试对象存储，生产迁移按单独部署授权/变更流程执行。

1. 在配置的 Node 24 环境执行仓库构建、类型/Lint、完整后端和客户端测试。基线命令以当前 package.json 为准：`npm run check`、`npm run test:client`；不能忽略 PostgreSQL用例 skip 或相关历史失败。
2. 执行矩阵全部 93 条 US-*（含 SC、DC 与 X 分层要求），以及 HARNESS-COMPLETENESS-MATRIX.md 的 HC01—HC24；同一证据可引用但不得漏项。覆盖真实多进程与不同故障窗口，记录实际提供方与受控 fixture 边界；基础设施 HA 未具备的条目标记未验收。
3. 完成 HC24 的四类执行链和三类真实业务入口，至少有纯工具、受控模型消费工具和非工具观察者；覆盖 UX §11 的复杂评审、多人成员撤权与 Worker 恢复。保存真实 UI 操作/截图、数据库状态与工具回执，不用直接构造内部绑定代替入口。
4. 在隔离环境完整演练迁移/前滚，实际验证共享 artifact 可读、旧 writer 拒绝、下载及版本一致性。
5. 完成 X01—X04 的进程级指标；主机/PG高可用资源具备后另验 X05/X06。缺基础设施则明确“主机级 HA 未验收”。
6. 交付每项证据、残留风险、部署/回退边界与操作手册；所有相关失败关闭后才能称本轮统一完成。

**不得发生：** 用原型回放冒充真实运行、用历史日志冒充新版通过、因为功能复杂而留下并行 assistant/collaboration 主线、为通过测试降低权限/fence/unknown 约束。

## 交付状态登记模板

```text
工作包：USxx
状态：未开始 / 进行中 / 代码齐备待验证 / 验证通过 / 阻塞
当前代码基线与实际文件：
保留/替换/退役符号：
事务与权威：
四项目采用编号：
覆盖验收ID与证据（未执行写未执行）：
迁移/兼容影响：
未解决风险及下一责任包：
```

唯一实施状态仍在 KEECO-RUNTIME-STATUS.md 的本轮章节维护。本文是顺序与完成条件，不能演变成第二份互相冲突的进度总账。
