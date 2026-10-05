# Session / Harness 跨层代码审查 — 2026-09-30

> 状态说明：以下 R01–R16 是开始整改前的审查快照，行号对应当时工作区。用户随后授权按既有设计整体处理，本轮已经修改关联代码；实施进度和未闭合项以 [唯一状态账本](KEECO-RUNTIME-STATUS.md) 顶部“2026-09-30 全链路对照整改”为准。不得把本报告直接当作当前所有缺陷仍原样存在，也不得把已修改等同于已验证。

## 结论与边界

**当前工作区不能作为统一 Session 的可交付实现。问题集中在真实用户路径的接线、授权、执行原子性和恢复，而不只是命名、样式或缺少测试证据。**

本轮按最新设计检查了桌面入口、Session 页面、HTTP/SSE、Session 领域与 PostgreSQL 实现、Run 接入与 Harness 路由、上下文、成员、委托、资源、动态界面、交付，以及迁移和相关测试。以下 16 项均给出源码链路和触发条件；没有把仅搜索到旧词汇当作错误，也没有把已有类或测试文件当作功能完成。

- 审查对象：本地共享工作区，HEAD `02c6463a710ee8489cc765b5bf51991070af766d`，含未提交改动。2026-09-30 16:52 +08:00 的 tracked diff 为 929 文件；不是已部署的 Cordis release checkout。
- 方法：静态阅读、调用方/被调用方核对、生产 composition 与测试装配对照。未运行测试、构建、类型检查、Lint、服务、探针或迁移，遵守 `CLAUDE.md` 开发期规则。
- 不代表对仓库每一行、每个旧模块、所有依赖及部署环境作了穷尽验证；本轮重点是统一 Session 改动及其跨层依赖。没有据此给整个 Harness 作 HA、安全或性能认证。
- 工作区有其他研发改动；行号对应本次读取的源码。先前复查报告中的 `attachments: []` 提交字段错误，在本次读取时已经改为 `attachmentVersionIds`，**不再列为未修复发现**。附件是否进入模型是另一问题，见 R05。
- 历史构建诊断不是本轮验证结果。本报告没有重新声称某个诊断数仍然成立。

## 可执行发现

### R01 [P1] 流式回答结束后正文丢失，刷新不能恢复

**位置：** `packages/session/src/run-projection.ts:132–149`；`apps/api/src/session-events.ts:139–149`；`src/client/app/session/SessionTimeline.tsx:66–72`；`src/client/app/session/sessionReducer.ts:99–102`。

`run.settled` 只投影 `runId/status/outputLength`，items 接口直接返回该投影，没有从 Run 权威补齐正文。前端回答组件只读 `summary/text`，缺失时显示“本轮已完成”；权威 item 到达又会删除同 item 的流式 preview。因此用户看到正在生成的正文，随后正文消失；刷新只剩完成提示。失败和取消的 Run 也走同一个回答组件，容易被表现为“已完成”。

**修复：** 保持 Run 为输出权威，通过受权的读取投影补齐结构化回答块或可解析的输出引用；前端按真实终态渲染，不能用固定成功文案替代正文。preview 与最终正文使用同一 item 身份并作内容收敛。

**验收：** 真实模型长回答、失败、取消、断线重连和刷新后，正文与状态均保持一致。现有 `tests/session-context-projection.test.ts:135` 只断言输出长度，不能证明这个闭环。

### R02 [P1] 已登录用户可以向无权参与的同租户 Session 提交输入

**位置：** `apps/api/src/sessions.ts:189–206`；`packages/session/src/service.ts:169–249`；`packages/session/src/admission-pg.ts:191–209`。

HTTP 提交只解析登录 actor。Service 没有执行 `effectiveRole/roleAllows(input.submit)`，PG 接纳只锁定同租户且 open 的 Session，没有成员授权。与 control 路径已有的角色检查不同，提交路径允许非成员以及 viewer/reviewer 持自己的合法 submission token，指定已知的别人的 sessionId 注入输入。`context` 输入还直接跳过模型 preflight。

**修复：** 在接纳事务内检查当前成员、操作权限、撤销状态及输入的资源权限；后台 service/agent 入口使用显式授权委托，不能通过泛化身份豁免。preflight 不等于目标 Session 授权。

**验收：** 同租户非成员、viewer、已撤销成员提交四种输入均不能越权；已准入队列执行时也重新核验必要权限。

### R03 [P1] 历史授权和 audience 在不同读取面不一致

**位置：** `apps/api/src/session-events.ts:135–149`；`packages/session/src/pg.ts:1069–1082`；`packages/session/src/events.ts:265–275`；`packages/session/src/surfaces.ts:185–195`；`packages/session/src/resources.ts:212–220`。

items 路由算出了 `readingPositionOf`，却仅拿它判断是否有成员身份，调用 `listItems` 时丢弃全部读取边界。SQL 没有 audience 或历史授权条件。一个无历史授权的新成员因此能读取旧输入 item，低权限成员也能读取不属于其 audience 的 item。

events 路径也仅对 `itemId` 以 `input:` 开头的事件执行历史边界检查；历史问题、摘要和其他派生内容直接放行。资源列表、Surface 读取同样只检查成员角色。只修 items 不足以堵住其他读取面。

**修复：** 使用统一的内容可见性判定；将原始输入及派生内容的来源边界传递到 items、事件、摘要、资源、Surface 和下载。分页过滤须在数据库/授权投影层完成，不能只隐藏前端。

**验收：** 无历史授权邀请、缩减 audience、撤销后，HTTP、SSE、历史翻页、摘要与资源读取的结果一致；不得泄漏被隐藏内容及敏感派生数据。

### R04 [P1] 交付接口把 Session 成员身份当成了资源读取权限

**位置：** `packages/session/src/delivery.ts:122–140,319–328`；`packages/execution-plane/src/session-resource-authority.ts:38–43,68–81`。

起草交付清单只检查目标 Session 的 `resource.bind`；资源 authority 只按 tenantId 和资源版本读数据库/产物，不接收 actor、来源授权或 Session 资源 grant。下载也只检查清单所在 Session 的 `session.read`。

因此，已知同租户资源 ID、版本及 digest 的用户，即使原资源权限被撤回，也可以把它加入自己的 Session 清单再读取；新成员还可能通过旧清单获取未授予其历史访问权的正文。digest 校验只能证明字节一致，不能证明有读取权。

**修复：** 起草、审批、执行和下载分别校验当前 principal 对精确资源版本及派生内容的权限；交付不能成为从其他 Session/私有文档提取内容的旁路。跨主体交付应使用明确、可审计的授权。

**验收：** 撤销原文档权限后，已知 ID/digest 仍不能绕过；无历史授权成员不能下载被隔离的旧交付。

### R05 [P1] Session 历史、上下文与附件未进入真实 Run 输入

**位置：** `packages/execution-plane/src/session-run-port.ts:122–129`；`apps/api/src/app.ts:1295–1307,1420–1422`；`packages/session/src/context.ts:119–139`。

Session execution port 仅提交本轮 `input.prompt`；API 创建的 RuntimeSession 是 `api-${run.id}`，初始投递仍只有 `facts.input.prompt`。`SessionContextService.buildSnapshot` 没有生产调用。`attachmentVersionIds` 当前只在接纳记录中保存，没有在这条路径解析成模型上下文、附件内容或受权的工具读取引用。

**用户表现：** 第一轮提供信息，第二轮“按刚才的条件继续”却缺少上一轮上下文；附件在界面上传成功，也不能据此认定模型实际读取了它。fork 的 `contextRef` 记录也没有形成续接输入。

**修复：** 在执行准入/投递之间固定受权的 ContextSnapshot，包含历史回答、当前输入、附件版本、摘要与明确的资源引用，并把 snapshot 身份及实际读取证据关联到 Run。不能靠复用另一个会话的 RuntimeSession 绕过权限。

**验收：** 多轮指代、附件问答、长历史压缩、撤权后继续、fork 后继续，都由真实生产 composition 驱动模型输入断言。

### R06 [P1] 先创建 Run、后竞争主线槽位，会留下可执行的未绑定 Run

**位置：** `packages/session/src/service.ts:283–291,335–371`；`packages/session/src/pg.ts:840–868`；`packages/agent-runtime/src/service.ts:635–654`。

两个发送可在尚无 live root 时分别被接纳；`deliver` 先 `runs.submit` 创建 Run，再检查 live root 并 `bindRun`。绑定失败只尝试把 input 放回队列，没有取消或隔离刚才创建的 Run。唯一索引只能约束已绑定的 Run，不能阻止 `session_id = NULL` 的输家被执行泵领取。另一执行策略甚至可能在 submit 返回前完成初始化。

**修复：** 将 Session 主线占位、输入 claim、Run 创建/绑定及可调度状态统一到事务或持久化调度意图中；Run 只有完成绑定、stop epoch 和权限核验后才可领取。失去槽位的输入仍排队，但不能遗留执行副作用。

**验收：** 同 Session 并发发送、双进程恢复、绑定前后故障注入，只产生一条可执行主线；没有可执行的 orphan Run。

### R07 [P1] 排队输入领取后进程退出，会永久卡在 attached

**位置：** `packages/session/src/admission-pg.ts:487–508,539–542,555–559`；`packages/session/src/service.ts:381–398`；`packages/execution-plane/src/session-advance.ts:144–153`。

`claimNextQueued` 先提交 `status='attached'` 和非空 claim，再由 Service 调用执行端。若进程在两者之间退出，恢复扫描不选择 attached；弃置恢复只处理 accepted 且 claim 为空；`requeueIfUnclaimed` 也不接受 attached。即使该 Session 因其他输入被扫描，该输入仍不会恢复。

**修复：** 为投递意图建立可回收 claim/lease，持久化待绑定 Run 或 outbox；恢复根据 Run 和 receipt 证据重放同一 input，不能假设领取后必然完成。

**验收：** 在 queue claim 提交后立即杀进程，重启后该输入恰好进入一次运行，不丢失、不双执行。

### R08 [P1] 停止当前执行后，排队工作仍自动继续

**位置：** `packages/session/src/service.ts:510–558`；`packages/execution-plane/src/session-advance.ts:128–139`；`packages/session/src/goal-continuation.ts:210–225`。

stop 分支只 cancel 当前 live Run，没有提升 stop epoch、冻结队列或暂停 goal；反而只在 continue 分支提升 epoch。取消完成后 `advanceSession` 发现没有 live root，就直接 `resumeSession`。旧 goal 的 epoch 也没有失效。

**修复：** stop 必须原子记录新的控制状态/epoch 并冻结后续准入和领取；Run、child、goal、排队输入在各调度边界核验该状态。continue 显式重新准入，不能让一次 stop 退化为“跳过这一条”。

**验收：** 当前运行+两个 queued input+待唤醒 goal，停止后全部不再产生新工作；晚到回执、重复 stop、多端 continue 均保持控制一致性。

### R09 [P1] 切换 Session 时旧请求可以覆盖新会话

**位置：** `src/client/app/session/useSessionView.ts:115–147`。

`loadingRef` 跨 sessionId 共享，旧 A 请求进行中时切换 B，B 的 `loadDetail` 直接 return；A 返回后无 generation/sessionId 校验就 dispatch `detailLoaded`，随后还写 cursorRef。此时地址和提交回调属于 B，页面却可能显示 A 的内容和状态。

**修复：** 每个 Session 加载世代独立，切换立即重置并中止旧请求；每次 dispatch/写 cursor 都核对世代。加载锁不能阻止新 Session 首次读取。

**验收：** 延迟 A、快速切换 B、让 A 后返回，页面始终显示 B；重复切换、错误返回及 SSE 重连也不能串会话。

### R10 [P2] 时间线只读最早 200 条，长会话新内容无法补齐

**位置：** `src/client/app/session/useSessionView.ts:120–130,151–158`；`packages/session/src/pg.ts:1074–1080`。

前端固定 `getSessionItems(limit:200)`，不传 after，也不遍历分页；后端按 through_seq 升序返回。超过 200 个 item 后，最新 item 不在初始快照；SSE 发现未知 item 触发重载，重载仍取同一批最早 item，不能补齐尾部，可能持续触发重载。

**修复：** 定义最新窗口及向前翻页，或正确拉取分页直至稳定水位；增量补齐基于 after/cursor，保留滚动位置，避免未知 item 导致全量首屏循环。

**验收：** 至少 500 个 item 的真实会话，最新回答可见、旧历史可翻、SSE 不丢失、不重复、不反复整页加载。

### R11 [P1] 真实问题事件不会进入待回应区

**位置：** `packages/session/src/projection.ts:80–84`；`src/client/app/session/sessionReducer.ts:271–276`；`packages/session/src/delegation.ts:755–769`。

后端把 `question.asked/answered` 投影为 notice；前端仅收集 kind=question。即使先修 kind，前端判断是否结束用 answered/status=resolved，后端回答事件给的是 answer 和 lastEventType，仍无法关闭问题。现有前端测试直接构造 question item，绕开真实后端转换。

**修复：** 统一问题 Item 的类型、状态和修订契约，提交回答后从权威事件收敛；不要用彼此独立的手写 fixture 证明接线完成。

**验收：** 从实际问答 API 产生事件，经 PG projection、HTTP、reducer 到 UI，出现问题、保留草稿、回答后关闭、刷新不复活。

### R12 [P1] GenUI 发布与动作在生产链路没有形成可用界面

**位置：** `apps/api/src/app.ts:4593–4596`；`packages/session/src/surfaces.ts:100,167–178,245–246`；`packages/session/src/projection.ts:162–186`。

生产构造 SessionSurfaces 未注入 handlers，任何 actionKey 最终都被拒绝。`surface.published` 又没有 itemId，且不在投影的 NOTICE_EVENT_TYPES 中，因此发布记录不会生成前端期待的 dynamic_surface item；仅增加 SurfaceRenderer 不能使它出现。

**修复：** 接入受治理的实际动作分派端；发布事件带可恢复的稳定 item/Surface 引用，投影产生 dynamic_surface，页面按权限读取当前 schema/data revision。未接入的动作不能被发布为可点击成功路径。

**验收：** 使用生产 app composition 完成“工具发布界面→用户修改→动作准入→真实执行→结果/产物更新→刷新恢复”，不能只在测试里注入 handler。

### R13 [P2] Surface API 返回结构和冲突语义与前端不匹配

**位置：** `apps/api/src/session-surfaces.ts:198–209`；`src/client/app/session/sessionApi.ts:182–189`；`src/client/app/session/SurfaceRenderer.tsx:137–155`；`src/client/shared/api/client.ts:223–227`。

服务端成功返回 `{result: ...}`，客户端把整个 body 当作 SurfaceActionResult 并读取顶层 outcome；成功会被显示成未准入。409 通过公共请求层抛出，无法进入组件的 outcome=conflict 分支，既不展示明确冲突也不按该分支刷新。

**修复：** 显式解包成功返回；统一冲突响应为可判别结果或在 ApiError 分支取当前 revision、保留草稿并刷新。该问题会在 R12 动作接线后立即暴露。

**验收：** 用真实 HTTP body 驱动 UI，accepted/duplicate/conflict/rejected 四条路径逐条核对。

### R14 [P2] Surface 动作的幂等与版本冲突恢复不成立

**位置：** `packages/session/src/surfaces.ts:220–279`；`packages/session/src/resources-pg.ts:284–328`。

动作流程是先查 execution、再执行 handler、再无条件 bump revision、最后 INSERT ON CONFLICT。两个请求能同时穿过读取，执行两次副作用；进程在 handler 完成、记账之前退出也会重放。bump 没有 expected revision CAS。

此外，第一次 revision conflict 会写入 execution 终态；刷新后用同一 actionToken 重试，幂等分支永远返回此前 conflict，且不返回最新 revision。当前代码没有刷新 Surface 时轮换 token 的机制，用户保留下来的草稿无法重新提交。

**修复：** handler 前原子占用 token/版本并持久化 intent；外部效果通过幂等键和 receipt 调和。将“保留冲突草稿”和“消费成功动作令牌”分开，规定重试 token 生命周期。不得宣称这是先 CAS 再执行。

**验收：** 并发同 token、并发同 revision 不同 token、handler 后崩溃、冲突后刷新重试。当前仅验证串行重复和保存 conflict 草稿的测试不足。生产尚未接 handler，因此此项目前按 P2 记录，但必须在 R12 开放真实副作用前修复。

### R15 [P1] 桌面仍按用户选择分叉到旧协作产品流程

**位置：** `src/client/app/desktop/DesktopHome.tsx:475–519`；`src/client/app/routes.tsx:44,70,220`。

纯文字进入 `/session/:id`；只要带文件、参与者、知识、插件或权限/思考配置，就被判定为 collaborationIntent，进入 `/agent` 的 CollaborationAgentPage。旧入口仍是新请求的正常路径，不是历史兼容跳转。用户仅附加资料或改一个参数，就换了业务流程和页面形态。

**修复：** 这些选择成为同一 Session Input 的资源、参与者、能力和执行配置；单次提交后进入同一 Session 视图及既有桌面窗口。旧 URL 仅负责解析历史身份并跳转。保留能力不等于保留另一套协作主线。

**验收：** 纯文字、附件、插件、参与者、知识和配置任意组合，都一次发送、同一身份、同一事件时间线；没有第二次发送或双 composer。

### R16 [P1] 工具、技能、插件与产物追踪没有打通到 Session 时间线

**位置：** `packages/session/src/projection.ts:74–90,162–186`；`packages/execution-plane/src/session-advance.ts:108–139`；`src/client/app/session/SessionTimeline.tsx:136–137,183–223`。

后端 Item 类型映射只有 input、run.settled、compaction 和问题 notice；默认未知 item-bearing 事件也只变为 notice。Session advance 只投影主线终态。前端虽有 call→RunTree、artifact_version、plan、dynamic_surface 分支，这些分支并不因此拥有真实 producer；本次生产调用链未找到把完整 Call/Attempt/技能插件来源与产物版本折叠成对应 Session Item 的接线。

**修复：** 从既有 Run/Call/Attempt/文档/产物权威增加可重建的事件适配和投影，提供明确 item 类型、parent/cause、revision、调用结果引用；前端按同一身份展开详情。模型公开的进度/推理摘要可以展示，不得虚构模型未提供的内部思考内容。

**验收：** 实际使用多轮工具、技能、插件、子任务、失败重试和产物修改，用户能实时看到对应事实，展开查看来源/输入输出摘要；断线重连和刷新后完整恢复。只有流式文字与最后一个完成项不能通过这项验收。

## 16 类 Session 动态内容的本轮覆盖结论

此表评估真实接线，不把“已有表/类型”标记为完成；未发现阻断不等于已验证正确。

| 动态内容                 | 观察到的实现                                        | 仍阻止闭环的部分                                                 |
| ------------------------ | --------------------------------------------------- | ---------------------------------------------------------------- |
| 对话与输入               | draft/token、接纳台账、输入事件、preview            | 正文收敛、提交权限、多轮上下文、长历史分页：R01/02/05/10         |
| 目标、约束、决策         | goal 记录及续跑服务                                 | stop 不能冻结 goal；约束进入实际上下文待接线：R05/08             |
| 计划、事项、依赖         | work item、delegation wait/resource claim 结构      | 实际计划 item 与用户可见进展待接线：R16                          |
| 执行与尝试               | 原有 Run/Call/Attempt、writer fence、receipt 桥保留 | 产品 Session 主线准入、队列恢复、明细投影：R06/07/16             |
| 能力使用与来源           | sealed execution binding、技能 pin 与工具桥         | Session 可恢复能力追踪缺少 producer：R16                         |
| 提问、审批、响应         | question 表/事件、回答入口、既有工具审批            | 真实问题 UI 契约不一致：R11；审批跨层仍需统一验证                |
| 证据、发现、上下文       | ContextSnapshot/compaction 服务                     | 没有生产执行调用；派生授权不闭合：R03/05                         |
| 多模态与证据             | 附件上传、输入 attachmentVersionIds 存储            | 附件到实际模型/工具证据未接入：R05                               |
| 资源关联                 | 四类资源关系及文档版本传播适配                      | 关联/读取不等于资源授权：R03/04                                  |
| 环境与后台操作           | 既有 worker/Harness/runtime 配置                    | 全量环境/后台操作的 Session 可恢复投影未证明；需统一验证         |
| 动态 UI 与动作           | Surface schema、存储、API、Renderer                 | 生产 handlers、item producer、返回契约、幂等恢复：R12/13/14      |
| 文档、产物与交付         | 文档 authority、artifact export channel、manifest   | 读取授权与产物时间线：R04/16；email/publish/release 明确未接渠道 |
| 参与者、委托、分派、评审 | participants、delegation/pump、问题服务             | 无历史授权读取、问答展示、旧入口分流：R03/11/15                  |
| 分支与结果采纳           | fork 身份、boundary/contextRef 事件                 | contextRef 未接实际续接；显式采纳完整 UI/执行闭环未证明：R05     |
| 内容修订、依赖、有效性   | content relation、staleness、validation 记录        | 授权继承及真实动态渲染须补证：R03/16                             |
| 当前工作状态             | liveRun、queue、goal、控制 API                      | stop/恢复/切换一致性：R06/07/08/09                               |

## 对旧概念退役和 Harness 基础的判断

1. 本次搜索没有发现生产源文件对 `@keeco/collaboration` 的实际 import/dependency 恢复；现存包、历史迁移、协议 role="assistant" 不能仅凭名字判定违规。
2. 但产品入口明确保留了 CollaborationAgentPage 和按选择分叉的行为（R15），因此不能写“旧协作概念全面退役”。冻结副本与 legacy resource/defaults 的写入边界还需逐项迁移，不能用“零包导入”代替业务退役验收。
3. 本轮搜索客户端生产代码未发现 `crypto.randomUUID/uuidv4` 直接调用；局部 UI key 不应被混同为服务端业务 ID。仍须通过端到端请求核对全部 ID 的实际来源。
4. 原有 Harness 中可见 writer lease/fence、sealed publication、Run input receipt、技能 pin 和工具桥等正确方向的机制，值得保留。上述新 Session 问题不能通过另建一个执行引擎解决；重点是把产品接纳、上下文、控制和投影接到这些权威机制。
5. 本轮没有运行多进程故障注入、插件隔离、效果调和、预算耗尽、模型切换、Graph/NativeFC/PTC 一致性测试，因此不对 HC01–HC24 填 PASS。

## 修复顺序与交付门槛

1. **授权与真实输入输出先闭合：** R01–R05。建立一条真实发送→模型上下文→回答→刷新恢复路径；权限覆盖历史派生数据和资源，不只检查是不是成员。
2. **执行控制和恢复：** R06–R08。把 Session 主线占位、Run 可调度状态、queue claim、stop epoch 作为同一套可恢复状态机设计；完成并发与进程中断用例。
3. **统一入口和前端状态：** R09–R11、R15。用真实 HTTP/SSE 契约测试驱动，补齐跨 Session 竞争和历史分页。
4. **高级动态能力：** R12–R14、R16。工具/技能/插件/GenUI/产物均由真实权威事实驱动；所有用户动作既有结果，也能在刷新后解释如何发生。
5. 修复后再冻结源码版本，按仓库约定执行统一验证；包括数据库测试确实启用、真实 app composition、浏览器交互、两进程竞争及重启恢复。静态报告、单个 mock suite 和另一个 checkout 的构建结果都不能替代这些证据。

此前 `runtime/UNIFIED-SESSION-FREEZE-REVIEW.md` 中“表面 baseRevision CAS”“权限单点一致”“无缺失适配器”等表述，与 R03/R05/R12/R14 的生产调用链不一致，应在修复并复核后更新。本报告是审查证据；实施状态仅登记在 `KEECO-RUNTIME-STATUS.md`。
