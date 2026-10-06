# UNIFIED-SESSION-FREEZE-REVIEW — 静态冻结自审（US13）

> 2026-10-06 范围取代：WorkItem 已正式退役，原 2026-09-29「迁入 Session」设计及 B10 产品承诺由 [工作项退役决定](WORK-ITEM-RETIREMENT.md) 取代。保留旧数据和历史回归；不以占位表、旧用例或 delegation 声称 Session 工作项已实现。本文其余历史验证记录不因此成为当前验证结果。

> 2026-10-01 增补（G1 多智能体入口段，冻结例外登记）：按 2026-10-01 交接 §1.2 G1（93/268/410 行——多智能体选择与逐智能体参数必须到达真实执行，不得以「拒绝并保留草稿」交付）继续开发期间，下列触碰按 §9 例外条款在此登记——本段为交接计划明列的剩余功能项，非缺陷修复；授权依据为交接计划对统一面范围内冻结的取代条款。**冻结面内生产代码**：`packages/session/src/service.ts`（SubmitBody 增 agents 数组并纳入 payloadDigest 与 steer 拒绝；提交期 preflight 逐字透传 agents；准入 actor 天花板落持久 `agentSelection`；SessionServiceOptions 增可选 `fanoutAgents` 钩子并于 deliver() 在 run 意图落账后、steer 分支前内联触发（best-effort，失败不伤已接纳输入）；`promptOfRecord` 改导出供扇出读取输入原文）；`packages/session/src/delegation.ts`（SessionDelegationOptions 增可选 `admission`——缺席即扇出在该组合内诚实 no-op；delegate() 增 `agent` 入口：父 preflight 携 agentId/逐智能体 executionOptions，子天花板在无扩权检查之后以该子自己的单条记录项收窄（agentSelection=[entry] + 逐智能体选项），submitChild 从持久 agentSelection（长度恰 1）重派同一 agentId；新增 `fanoutAgentSelections`——确定性委托 id `agent:{inputId}:{agentId}` 幂等重放、hint 与持久 claim.claimedByRun 双路、逐智能体失败隔离并落 `delegation.agent_refused` durable 事件）；`packages/execution-plane/src/session-run-port.ts`（G1 委托车道：非人类 actor 仅当 parentRunId 存在且 agentId 在其持久 agentSelection 内才可解析智能体；fresh 绑定（无继承或显式委托车道）时 tools={} 且不传 existingBinding——子 Run 封自己的发布；`steer_cannot_change_agent` 收窄到 targetRunId 车道；agents 数组提交期逐项 resolveAgent 校验、类型化拒绝且草稿可用（S02）；主线 Run 保持 GENERIC——会话级插件/模型照常）；`packages/execution-plane/src/session-advance.ts`（SessionAdvanceOptions 增可选 `fanoutAgents`，1.6 阶段收敛崩溃窗口：内联扇出丢失的输入由确定性 id 重放补齐，隔离失败不阻塞投影）；`apps/cli/src/worker.ts`（组合接线：SessionService 钩子 + SessionDelegation admission + SessionAdvance 钩子，late-bound ref 解循环）；`src/client/app/session/sessionApi.ts`/`handoff.ts`（SessionSubmitInputRequest 增 agents 并随一次性提交透传）。**冻结面外**：`apps/api/src/app.ts`（同形 late-bound `sessionDelegationRef` 接线，先例 collaborationCompatRef）；`src/client/app/desktop/DesktopHome.tsx`（冻结清单外：单智能体=主线 agentId、多智能体=agents 的发送体；逐智能体插件覆盖改为诚实结构性拒绝——智能体发布自持插件集，会话级插件仍生效，不再静默或一概拒绝）。**有意不接线**：packages/execution-plane/src/worker.ts 原生车道 SessionDelegation 不接 admission——该实例只服务 Run 内工具委托，扇出钩子从不在此进程触发，可选字段 no-op 语义如实。**测试**：新增 tests/session-agent-fanout.test.ts（13 例，统一面测试套件计数 31→32；三层：服务准入 digest/逐字透传/steer 拒绝——真 port 权限门（agents 校验类型化拒绝、非人类车道拒、委托车道 fresh 绑定 existingBinding 缺席且 tools={}、未记录 agentId 拒、steer 不改目标 Run 智能体——runs/runStore 为记录型桩，内存孪生无法完成 fresh 解析的如实边界已注明）——内存孪生扇出（确定性 id、双派发子、主线 GENERIC、天花板收窄与逐智能体选项、收敛幂等、无钩子/钩子失败两型崩溃窗口愈合、逐智能体拒绝事件与同胞继续）；层 2 桩的边界在文件头注明：真实 revalidate/成员资格语义由 PG 套件钉定）；扩展 tests/session-wire-contracts.test.ts（+1 例：合法双智能体选择含逐智能体 options 解析、同智能体两次/9 个/agentId+agents 并存/steer+agents 均拒）。均 WRITTEN, NOT RUN。AgentInputComposer.tsx/.css 零触碰（SHA256 复核 8bc18f3b…51fe / caa77cb9…f993 一致）。§6「发送/接纳」行的多智能体入口自此有静态用例；进度登记仅在 `KEECO-RUNTIME-STATUS.md` 首节；本文不因此填任何 PASS。

> 2026-10-01 增补（G4/G5 段，冻结例外登记）：按 2026-10-01 交接 §1.2 G4/G5 继续开发期间，下列触碰按 §9「US14 暴露的修复经登记后例外」条款在此登记——本段为交接计划明列的剩余功能项（G4 五类生产动作 + G5 界面草稿持久化），非缺陷修复；授权依据为交接计划对统一面范围内冻结的取代条款。**冻结面内生产代码**：`packages/session/src/surface-handlers.ts`（新增 session.branch.adopt / session.resource.rebind / session.document.change / session.artifact.validate / session.delivery.decide 五 handler 与 SessionDocumentChangePort 窄缝；owner 缺席=动作种类发布即拒）；`apps/cli/src/worker.ts`（G4 owner 接线：fork/delivery 惰性 getter；document.change 有意不注册——worker 无 DocumentStore，留 pending 交 API）；`src/client/app/session/SurfaceRenderer.tsx`（G5 草稿 sessionStorage 持久化：按 viewer+surface 键 hydrate/写透/终局清除，恢复只回显不重发）。**冻结面外组合根**：`apps/api/src/app.ts`（createSessionDocumentChangePort 适配器 + createSessionSurfaceHandlers 接线）。**测试**：新增 tests/session-surface-g4-actions.test.ts（7 例，统一面测试套件计数 30→31）、扩展 src/client/app/session/SurfaceRenderer.test.tsx（补 useAuth mock + 6 例 G5 草稿用例；原 4 例断言未改）。均 WRITTEN, NOT RUN。AgentInputComposer.tsx/.css 零触碰（SHA256 复核一致）。§1.3「每调用权限/效果/预算」的 G4 动作族自此有对应行；进度登记仅在 `KEECO-RUNTIME-STATUS.md` 首节；本文不因此填任何 PASS。

> 2026-10-01 增补（Skill Hub 段，冻结例外登记）：按 2026-10-01 交接 §7（Skill Hub 对接）继续开发期间，下列触碰按 §9「修复经登记后例外」条款在此登记——均为读码核实的缺陷修复或用例补充，非功能增改；授权依据为交接计划对统一面范围内冻结的取代条款。**冻结面内**：`src/client/app/session/SessionComposerAdapter.test.tsx`（仅测试：修复既有 mock 缺 `useSelfSkills` 导出导致原四例必炸，新增 7 例本轮技能选择——可封存版本门、逐字提交、漂移提示、Skill Hub「使用」prefill 钉定版本、按 scope 持久化、智能体发布拒追加、带选择 steer 排队；`src/client/app/session/**` 生产代码零改动）。**冻结面外但属统一验收 UX**：`src/client/app/pages/SkillsHubPage.tsx`（`HubItemDrawer` 此前从未渲染——版本选择/预检/确认安装/版本文件/使用已安装版本整条 UI 不可达，纯接线修复）。**Skill Hub 链路**（冻结清单外）：packages/skills hub-acquisition.ts `directoryOf` 切片反转（嵌套包预检全死）、apps/api skill-hub.ts 重复路由行（文件不可编译）、`listUseFacts` 过滤放宽；新用例 tests/skill-hub-acquisition.test.ts（11）、tests/api-skill-hub.test.ts（9）、SkillsHubPage.test.tsx（+9 发现/已装），均 WRITTEN, NOT RUN。AgentInputComposer.tsx/.css 零触碰（SHA256 复核一致）。§2 客户端套件计数不变（扩展两件既有，未新增文件）；§6「发送/接纳」行的技能选择流自此有静态用例。进度登记仅在 `KEECO-RUNTIME-STATUS.md` 首节；本文不因此填任何 PASS。

> 2026-10-01 修订：本文下列检查结论是旧静态基线，不代表当前代码通过验收。A5 中“assistant_message 和呈现层残留可登记后通过”的结论已撤回；旧路由 /assistant、assistant.css、旧公共 Assistant 契约已删除，当前条目为 agent_message。迁移 0178/0179 和本轮页面/上下文变更未运行验证。唯一现状以 KEECO-RUNTIME-STATUS.md 首节为准。

> 2026-09-30 复核更正：本文件此前的静态冻结结论已被生产组合链路审查中的缺口推翻，当前不构成研发完成/发布许可。参见 `../KEECO-SESSION-HARNESS-CODE-REVIEW-20260930.md` 与 `../KEECO-RUNTIME-STATUS.md`。后续整改遵循原 US01–US14；统一验证尚未运行。

> 2026-09-30 编写（US13 静态交付，开发期禁跑规则适用：**本审只做 grep/read 级静态核对，不执行测试/构建/类型检查/Lint/服务/探针**）。目的：按 [`UNIFIED-SESSION-CONTRACTS.md`](UNIFIED-SESSION-CONTRACTS.md) 逐项核对统一 Session 交付、对照 HC01—HC24 与 UX §11、记录静态一致性检查结果与未解决项，形成进入 US14 前的冻结清单。
>
> 状态词汇：`静态就绪`（代码/用例已交付且静态核对通过）、`待统一验证`（US14 才执行）、`未解决`（有明确缺口，见 §8）。**本文任何条目不填 PASS**——运行证据只产生于 US14。
>
> 进度只登记于 `KEECO-RUNTIME-STATUS.md`；本文是证据索引与核对快照。

## 1. 契约逐项核对

### 1.1 每事实唯一所有者（写者唯一）

| 事实族                                                                                                                                                                                                     | 唯一写者                                                                                                                                               | 静态证据                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| sessions/session_aliases/session_memberships/session_drafts/session_submissions/session_controls/session_inputs/session_events/session_items/session_projection_offsets/session_interactions/session_goals | `packages/session` `PgSessionStore`/`MemorySessionCore`（经 SessionService/Admission/Participants/Fork/Delegation/Resources/Surfaces/Delivery 服务面） | ports.ts 单接口；pg.ts/memory.ts 双孪生；生产无第二写者（grep：appendEvents/INSERT 语句只在 store 实现） |
| session_work_items / collaboration_work / collaboration_work_receipts                                                                                                                                      | 无当前产品工作项写者；前者是 0164 占位表，后两者为历史数据                                                                                             | 保留旧表及数据；旧 collaboration 包仅用于历史兼容/回归，不是当前 Session 产品能力；B10 退役，不计通过    |
| session_delegations/session_delegation_claims/session_questions                                                                                                                                            | `SessionDelegation`（packages/session/delegation.ts）经同一 store                                                                                      | 0165 表仅 delegation 服务读写                                                                            |
| session_resource_links/session_content_relations/session_surfaces/session_surface_actions/session_delivery_manifests                                                                                       | `SessionResources`/`SessionSurfaces`/`SessionDelivery`                                                                                                 | 0167 表；镜像写路径（collaborationSessionMirror/projection）只 appendReceipt 型增量且失败不回滚主事实    |
| agent_runs/agent_calls/agent_attempts/checkpoints/outbox                                                                                                                                                   | run 台账（`@keeco/agent-runtime` + 桥回路的 plugin-platform run-ledger）——统一 Session 只加列不改写者                                                  | 0164 扩列；run-projection 只读折叠                                                                       |
| assistant__/collaboration_/agent_conversations                                                                                                                                                             | **只读**（0164 之后零新写者；compat/WS 译者不写旧行）                                                                                                  | US11 四切片退役记录（§8-B 表 MIGRATION-MAP）；生产 src 零 `@keeco/collaboration` 导入（§5 检查 4）       |
| collaboration_resources（目录）                                                                                                                                                                            | `LegacyCollaborationResourceService`（冻结副本，execution-plane）+ PG store                                                                            | 切片 (d)；测试过渡权威用 in-repo 包自持副本                                                              |
| collaboration_defaults                                                                                                                                                                                     | 本地 `PgCollaborationDefaultsStore`（apps/api 冻结副本）                                                                                               | 切片 (d)                                                                                                 |

### 1.2 每命令事务边界

- T1 受理（草稿消费→会话锁/建→seq 分配→回执）单事务：`admission-pg.ts`（插入即锁串行）；内存孪生 `core.lock` 同语义。
- 事件 seq 分配在会话行 FOR UPDATE 下：pg.ts `appendEvents`（去重键 + 幂等重放）。
- run 绑定/单活根：部分唯一索引（0164）构造性保证 + `bindRun` CAS 语义（内存孪生已对齐同 Run 重绑=bound，B8 修正）。
- 表面动作：schema→token+key→过期→幂等回放→baseRevision CAS（先 bump 再记账，崩溃重放为冲突非双执行）。
- 交付执行：per-(manifest,target) `claimTarget` 恰一次；未知留 unknown。
- 台账纪律不动：outbox 回执先于 finish；writer_fence/lease/LateWriteError 原样（不可破坏清单）。
- 别名铸造原子性：`ensureSessionByAlias`（PG advisory xact lock 双 int 键；内存 alias 键锁）——会话+别名+owner 成员同一事务。

### 1.3 每调用权限/效果/预算

- 输入权限上界 `authority_ceiling` 随行走（S13）：admission 记录原始提交者上界，队列不合并主体。
- 受众门 `SessionPolicy`（readingPositionOf/contentVisible/derivationSourceAllowed）单一派生：events 路由 accessFor 与读模型共用。
- 委派门链（open→role→code→ceiling JSON 等值→深度梯→独占 claims）：delegation.ts；结算 schema 门（W04）。
- 成员写路径 HTTP=TARGET membership（member 路由）；SessionJoinMirror 目标写已按最终边界决定不接线（app.ts 注释锚）。
- 预算/效果：run 台账预算权威不动；交付外发效果逐租户（DeliveryChannel.deliver 携 tenantId）；导出通道 digest/size 前置失败。

### 1.4 每状态 producer/consumer

- run.settled/input.accepted/question.asked 等事实的 producer=admission/run-projection/delegation；consumer=SessionItemProjection（可重建折叠）+ compat 消息投影 + WS 译者 + 客户端 SessionViewStore（同一折叠规则镜像）。
- 交互状态机（pending/answered/…）：producer=SessionInteractions/DC03 作答路径；无 deadline 列（审批不超时自动通过）。
- delegation 状态：pending→dispatched→…→终态；`recoverPending` 四分支恢复语义（US07）。
- `skill.notice`（切片 (d)）：producer=compat systemNotice；consumer=messages 投影（system_notice 类型）。

### 1.5 每 UI 操作真实端点

客户端 `src/client/app/session/sessionApi.ts` 全部端点对应服务端真实路由（无 mock 面）：sessions CRUD/事件（含 SSE）/controls/members（=唯一成员权威）/questions/:id/answers；Surface/资源链接/内容关系/验证/交付清单路由（session-surfaces.ts）；协作旧面经 compat（非新端点）。桌面一次发送 = createSessionDraft→submitSessionInput→navigate（页面只读）。`/assistant` 旧路由 → Navigate /session（诚实落地，US12 前旧 id 不可解析）。

## 2. 用例与故障注入覆盖（WRITTEN, NOT RUN 全体）

统一 Session 族后端套件 30 份（`ls tests/` 核对）：24 份 `unified-session-*`（domain/identity.pg/migration.pg/admission(.pg)/capabilities(.pg)/events.pg/effects.pg/scheduler(.pg)/recovery-processes.pg/graph.pg/collaboration.pg/cordis-binding/member-routes/delegation-pump/export-channel/entrypoints/channel-entry.pg/native-execution-entry.pg/a2a-entry.pg/acp-entry.pg/workflow-entry.pg）+ session-resources/session-surface-actions/session-delivery 三份 PG + collaboration-compat.pg + channel-conversations（已改写为 Session starter）与 p13-channel-automation-dedup（同轮改写）；客户端 6 件（sessionReducer/sessionDraft/SurfaceRenderer/SessionTimeline/SessionComposerAdapter/DesktopHome）。

故障注入已内嵌（静态核对）：委托泵搁浅/缺行重放/活台账不抢占；交付 digest 不符/尺寸超限先失败；表面 409 草稿保留/过期禁用；入口投影失败在持久受理后诚实抛出+重放治愈（native/A2A/ACP/workflow 四套）；F03 并发恰一活主线（不变量而非计数断言）；内存孪生 bindRun 对齐修正的回归钉。

追踪编号 → 符号 → 验收 ID 的映射按套件文件头注释与 MIGRATION-MAP/ACCEPTANCE 引用（US14 汇总证据时逐条落表）。

## 3. 复制代码记录

- 仓内冻结副本（同仓同许可，源路径留头注）：`collaboration-legacy-vocabulary.ts`、`collaboration-legacy-resource-service.ts`（更名 Legacy…）、`collaboration-defaults-store.ts`（apps/api）；tests/helpers 的 collaboration-agents/conversion-collaboration-fixture 迁移件。
- 上游采用代码的 commit/path/hash/许可记录：`runtime/ADOPTION-MAP.md` + `runtime/THIRD-PARTY-NOTICES.md` + upstream-lock.json（既有机制，本轮未新增上游复制）。

## 4. 静态一致性检查（本轮执行：grep/read）

1. 迁移编号：0161–0167 连续无空洞、无回插位；rollback/ 仅 0154（历史事实）。
2. 依赖方向：`packages/**` 零导入 `apps/**`（命中 2 处均为文档注释：agent-runtime/execution/binding.ts:188、execution-plane/session-run-port.ts:17）。
3. 客户端生产代码零 Node/Cordis/后端 workspace 依赖（命中均为 _.test._ 夹具与 maasApiExamples.ts 的字符串模板代码生成页——非真实导入）。
4. `@keeco/collaboration` 生产导入：全工作区 src 为零（仅注释提及）；依赖声明仅包自身。
5. 死符号：outerRunPrincipalOf/resolveNativeRuntimeMode/RuntimeModeWireSelection 全树零引用（删除后复核）。
6. 错误码：WS 退役码族（B3 清单）与 v1 面 503/410 词表静态在位；统一面 refusal 码经 admission/服务权威。
7. 残留清单 §8 已闭版（A12 项、B13 处置记录）；链路表六入口（entrypoints 套件）。
8. 前端冻结契约基线：`npm run frontend:check` 仍为 PENDING/退出 0 语义（基线文件随文档移除——诚实状态不变，US14 记录）。

## 5. HC01—HC24 对照（静态就绪 ≠ 验收）

| HC                       | 静态证据锚                                                                                                | 状态                                |
| ------------------------ | --------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| HC01 Profile/闭包        | harness/profile（既有 P03/P04 面）；统一面无新增普通导入路径                                              | 静态就绪，待 US14                   |
| HC02 贡献/消费           | native tools 贡献者/技能/插件经真实 Cordis 安装；orchestration 孤岛已随切片 (c) 退役                      | 静态就绪                            |
| HC03—HC08 模型/重试/预算 | model-gateway/agent-runtime 既有权威 + 治理适配（本轮未复制引擎）；HC07 嵌套调用关联在 native-tool-bridge | 静态就绪（US14 计量证据）           |
| HC09 上下文/记忆         | authorized snapshots + 压缩只在快照内 + memory 经 legacy reader 只读（fail-closed 新句柄）                | 静态就绪                            |
| HC10 输入与采用          | admission 三态链 + steer 采纳证据（session-advance）+ DC02/DC05 用例                                      | 静态就绪                            |
| HC11 持久等待            | session_interactions 无 deadline + delegation 问答回环 + goal wake 令牌                                   | 静态就绪                            |
| HC12 公平调度            | scheduler + 单活根构造性保证                                                                              | 静态就绪                            |
| HC13 隔离执行            | 既有 isolated-host（本轮零改动）；不支持平台拒绝                                                          | 静态就绪                            |
| HC14 Graph/委托          | graph 编译诊断 + delegation 门链/结算门/恢复                                                              | 静态就绪                            |
| HC15 效果结算            | 台账回执纪律 + 交付 claim/receipt + 资源 relate(supersedes) 失效链                                        | 静态就绪                            |
| HC16 恢复/HA             | recovery 扫描 + 双进程车道幂等 + US12 演练材料；多 PID 演练 US14                                          | 静态就绪（X 层 US14）               |
| HC17 升级/回滚           | plugin-platform 既有面；skills 决策经统一面（systemNotice）                                               | 静态就绪                            |
| HC18 scope/cleanup       | Cordis 生命周期（本轮零改动；startupCleanup 借用面在 app.ts/worker）                                      | 静态就绪                            |
| HC19 事件与 UI           | E02 游标 + preview hub + SessionViewStore 折叠镜像 + WS 译者                                              | 静态就绪                            |
| HC20 成员/委托/审阅      | participants/policy/fork + 旧聚合退役（四切片）+ §8 闭版                                                  | 静态就绪（US14 走真实入口）         |
| HC21 产物/GenUI/交付     | resources/surfaces/delivery + export 通道；email/publish/release 诚实 no_channel                          | 静态就绪（部分通道=未实现而非伪装） |
| HC22 全入口/迁移         | 六入口 + compat/WS 译者 + US12 drill                                                                      | 静态就绪（US14 六入口证明）         |
| HC23 运维/保留           | monitor 有界诊断（非权威）+ US12 旧表只读保留                                                             | 静态就绪                            |
| HC24 完整闭环            | 依赖 US10—US14 证据汇总                                                                                   | 待统一验证                          |

## 6. UX §11 对照（每行=服务端事实面+客户端呈现面）

24 个场景行（`ls`+逐行 grep 核对）静态映射到位：发送/接纳（draft+submit 路由+SessionComposerAdapter）、预览流（PreviewHub+ViewStore epoch 纪律）、调用行（RunTree/真参数展开）、问题卡（question.asked 投影+InteractionDock DC03 作答）、steer（待采用→采纳证据）、GenUI（SurfaceRenderer 白名单+409 保留）、产物（ArtifactPane+digest 校验下载）、邀请（ParticipantPane 真名册）、冲突（baseVersion 409 draftParams 保留）、断线（SSE 重订阅 resync 不重播）、交付（manifest 批准面+部分回执如实）、停止/继续（stopEpoch+goal-continuation）。逐行运行证据=US14 HC24。

## 7. 残留清单 §8-A 项逐项复查（US13 指定项）

对 [MIGRATION-MAP §8-A](UNIFIED-SESSION-MIGRATION-MAP.md#8-残留清单us11-item-7-交付物随切片推进滚动更新) 各"US13 复查"条款的静态结论（依据=§4 检查结果+本轮定向 grep）：

| #   | 复查条款                           | 静态证据                                                                                                                                                                                                                 | 结论                   |
| --- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| A1  | WS 译者零生产依赖                  | §4 检查 4：apps/api 及全部生产 src 零 `@keeco/collaboration` 导入；依赖声明仅包自身                                                                                                                                      | 通过                   |
| A2  | compat 只读解析；新写路径=会话事实 | 写面仅 ensureSessionByAlias/appendEvents（§1.1 唯一写者族）；`systemNotice` 只落 `skill.notice` 事实，compat 套件第 12 用例断言零 collaboration_messages 写入                                                            | 通过                   |
| A3  | 历史别名行永久只读                 | `pg.ts` 中 session_aliases 仅 2 处 INSERT + 2 处 SELECT，零 UPDATE/DELETE——历史行不可改写，mint 只加新行                                                                                                                 | 通过                   |
| A4  | 未绑定历史行写路径诚实拒绝         | readonly disposition 全写面 410/`collaboration_retired`（compat/defaults 套件退役断言已写入，WRITTEN）                                                                                                                   | 通过（运行证据 US14）  |
| A5  | role="assistant" 业务面零引用      | 残留=语义物品词汇 `assistant_message`+协议字段+呈现层（US11 登记件），无业务实体/服务/路由                                                                                                                               | 通过（词汇残留已登记） |
| A6  | v1/WS 面字段承接收弃               | 译者 schema 承收 agents/model/preferences/plugins/grants 后丢弃（b2 记录）；受理 prompt 即全部事实                                                                                                                       | 通过                   |
| A7  | ack `sourceRunId=inputId`          | 旧回执形状保真于 WS 译者回执（b2 记录）                                                                                                                                                                                  | 通过                   |
| A8  | 再导出消费者边界                   | `toLegacyRunView` 生产消费者=compat/legacy-view/legacy/ws 四模块（全部属退役表面转译族），族外零消费者                                                                                                                   | 通过                   |
| A9  | 过渡材料生产零引用                 | session-binding 路由已改 compat 翻译应答（新句柄出生即绑、历史行 retired、跨会话 409——collaborations.ts:264-298，0166 单向门由退役关闭）；`SessionJoinMirror` 生产唯一命中=app.ts:4542 "不接线"注释；apps/api 零依赖声明 | 通过                   |
| A10 | queued 渠道输入租约重试语义        | 复核结论=**接受**：T1 受理幂等重试达恰一次，有界偏差已在 §8.4 登记；如需 DEFERRED 等价物在统一面另立                                                                                                                     | 接受（非缺陷）         |
| A11 | channel 预算路由层节流             | 无独立引擎；统一面预算权威=run 台账（§1.3），渠道节流在路由层                                                                                                                                                            | 通过                   |
| A12 | 冻结词汇/读者无演化、无写回流      | 词汇模块消费者=observations/resources/legacy-view 三既有读面+资源服务类，零新表面；`PgCollaborationLegacyReader` 全文零写语句（grep 计 0）                                                                               | 通过                   |

## 8. 未解决项（诚实清单，非 PASS）

1. **全体统一 Session 套件 WRITTEN, NOT RUN**——构建/类型未验证，可能存在潜伏编译错（历史上曾发现 SessionLayout assistant.css 路径错这类静态不可见问题）。
2. 交付通道 email/publish/release = 诚实 no_channel（未实现，非伪装）；export 通道已实现。
3. 桌面工作区窗口对 /session 的路由接入（US11 显式遗留，未列入 §8 表——前端壳层事项）。
4. queued 渠道输入由路由租约重试（A10 有界偏差，US13 复核结论=接受，如需 DEFERRED 等价物在统一面另立）。
5. 前端冻结契约基线 PENDING（历史事实，US14 记录）。
6. X05/X06 主机级 HA 依赖基础设施（US14 缺则标注未验收）。
7. 内存孪生与 PG 语义对齐依赖 US14 真跑暴露（bindRun 修正后仍有未知面）。

## 9. 冻结清单（US14 前不得变更的交付面）

`packages/session/**`、`packages/execution-plane/src/{session-*,collaboration-legacy-*,native-agent-tools,harness/workflow-session}`、`packages/agent-runtime/src/graph/**`、`apps/api/src/{sessions,session-events,session-surfaces,collaboration-compat,collaboration-ws,collaborations,collaboration-legacy-view,collaboration-defaults-store,collaboration-defaults,collaboration-observations,collaboration-resources,collaboration-legacy,collaboration-run-plugins,channel-conversations,channel-launcher,native-execution-session,a2a-session}.ts`、`apps/cli/src/{acp-session,acp-runtime,worker}.ts`、`src/client/app/session/**`、migrations 0164–0167、tests/ 统一面 30 套、`scripts/migrate-data/inventory-unified-session-cutover.mjs`、runtime/UNIFIED-SESSION-MIGRATION-DRILL.md、§8 闭版残留表。冻结=不接受功能增改；US14 暴露的修复经登记后例外。
