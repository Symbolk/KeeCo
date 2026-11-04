# Harness 系统工程审查

日期：2026-10-28。对象：当前工作区，包括前两轮尚未提交的 Harness 修复。

## 结论与证据边界

总体方向合理：Harness 管运行循环与执行协调，业务 Run 管任务状态，账本管调用事实，宿主管版本与资源生命周期；Context、Memory、Model 保留各自权威。应继续沿此结构收敛，不需要为可靠性另建一套调度系统或把所有能力并进 Harness。

当前仍不能认定所有逻辑合理或已达到服务核心的可靠性要求。最明显的问题是：调用成功与任务完成的映射仍不完整；防重复执行做得比故障后自动收敛完整；跨层状态协议依赖多处实现维持一致。

本轮进行了源码审查和三个隔离诊断探针，未修改生产逻辑。探针验证的是缺口确实存在，不能将“三个探针通过”解释为缺口修复。前轮 19 个文件、298 个测试通过属于已修复竞态的验证证据，本轮未重新执行该全组，也不能据此声称容量、长时间运行或基础设施 HA 已验收。

## 实际职责与合理性

| 逻辑                       | 当前实现与权威                                                                                                  | 判断及边界                                                                                                                                                                   |
| -------------------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 插件装配、版本绑定、热更新 | `harness/host-core.ts`、`execution-plane/harness/bootstrap.ts`；generation 隔离、publication 固定、准入与 drain | 合理。运行中的任务绑定执行版本，新任务解析当前版本。版本不可用须明确等待或拒绝。当前 orchestrator 切换 generation 要先排空自身 Run，是可解释的可用性取舍。                   |
| Run 路由与准入             | `run-orchestrator.ts`、各入口 route、`personal-local-bridge.ts`；容量控制及原子 claim                           | 合理。普通循环、原生循环、图执行可以共存，但每个 Run 必须固定执行路径。入口对 sealed Harness Run 的保护不可省略；底层返回 `legacy` 的选择结果本身并不是可任意降级的许可。    |
| Session、Turn、Step、Inbox | `harness/runtime/agent-loop.ts`、`sessions.ts`；事件与投影                                                      | 合理。将接纳输入、消费输入、处理完成分开，才能支持补充输入和恢复。内存 idle 只能说明当前循环静止，不应拥有业务完成权威。                                                     |
| 模型派发、流式结果与使用量 | `harness/models.ts`、`runs.ts`、Model Gateway                                                                   | 合理。可信 Session→Run 解析身份，输入封存，先持久化调用意图，终止回执落盘后才交付终止事件。流式预览不是持久化完成证明；诊断 usage 不是计费权威。                             |
| 工具派发与并发调度         | `runtime/agent-loop.ts`、`native-tool-bridge.ts`、`runs.ts`                                                     | 合理。工具声明决定并行或独占，调度有并发上限，已启动调用排空并保留回执。声明为 parallel-safe 仍需要工具提供方的契约与测试，调度器不能从任意工具实现推导安全性。              |
| 授权、审批、模式约束       | dispatch-time revalidation、BridgeApprovalService、Human Decision、task-mode                                    | 合理。身份来自受信绑定，撤销在执行点重新检查；ask/plan 限制执行，不能增加授权。不同入口的装配必须纳入契约测试，仅证明某个底层检查存在不足以证明所有入口已接线。              |
| 补充输入及回执重放         | `recordRunInput`、`acceptRunInput`、`foldInputProcessing`、`acknowledgeInputProcessed`                          | 合理且必要。固定输入身份、冲突拒绝、持久化接纳与处理确认使重复请求不会自动产生新执行。重放已有结果与重新执行外部动作必须保持不同分支。                                       |
| 取消、停止、资源释放       | RunStore.cancelRun、Bridge 心跳、Agent.cancel、dispose/release                                                  | 机制方向合理，状态含义仍需收紧。请求取消、禁止新派发、当前调用停止、回执收齐、资源释放是不同事实，单个 `canceled` 不能证明它们全部完成。                                     |
| 崩溃恢复、租约与不确定结果 | claim/fence、恢复扫描、native-* recovery、correlation ledger                                                    | 合理。失租后拒绝旧写者；有回执则重放；有可验证的未派发证明才续发；无法确认外部效果则保留 unknown。代价是必须提供持续 reconciliation 和明确的阻塞处置，不能停在内存错误记录。 |
| 完成判定与最终结算         | decision completion、`agent.finish`、orchestrator、两个 ledger 后端                                             | 尚不充分。当前存在 token 截断仍投影成功的路径，详见 F1。一个成功的模型或工具回执不自动等于用户任务完成。                                                                     |
| Context、压缩与记忆        | ContextPolicy、`context.ts`、`run-compaction.ts`、中立 Memory 端口                                              | 边界合理。检索材料作为参考上下文，不能提升为系统指令；来源授权与修订需校验；压缩形成派生上下文，保留来源与摘要调用证据。策略可替换，但不能改变授权或凭据权威。               |
| 图、子任务与外部执行器     | workflow-*、GraphDriver、执行绑定和宿主适配                                                                     | 多执行器合理，须共享任务身份、授权、资源预算和回执语义。外部对端报告、KeeCo 观察到的事实、KeeCo 强制执行的约束要分别记录；此审查没有验收所有外部运行时的停止能力。           |

## 状态权威应如何理解

| 状态               | 应由谁证明                                             | 不足以证明它的信号             |
| ------------------ | ------------------------------------------------------ | ------------------------------ |
| 谁可以推进这个 Run | 持久化 claim、writer fence、有效租约                   | 进程中存在 Agent 或 Map 条目   |
| 用户输入已接纳     | 输入身份及已提交的 Session 事件                        | HTTP 请求到达、内存 inbox 插入 |
| 输入已处理         | 当前 fence 下的持久化事件证明与处理确认                | 已接纳、模型开始返回文本       |
| 外部调用结果       | 对应调用身份的持久化回执与来源证据                     | 超时、取消信号、连接断开       |
| 任务完成           | 本轮结束原因、完成决策、必要交付证据、无未决输入及调用 | idle、最后一个调用成功         |
| 执行停止且资源释放 | drain/调用终止证据与资源 owner 的 release 结果         | 业务 Run 被标为 canceled       |

多个状态存储本身合理，因为记录的是不同事实。问题在于它们之间的转换尚未形成足够集中、完整且可验证的协议。

## 已确认的缺口

### F1 / P1：token 截断可能被最终结算为成功

证据链：

1. `runs.ts:2484` 只将 error/aborted 作为失败回执；其他 finish，包括 max-tokens，保存为 succeeded，并保留原 finish。
2. `runtime/agent-loop.ts:1459` 特意保留 max-tokens 为本轮结束原因；只有 completed 才进入 `reviewAgentCompletion`。
3. `sessions.ts:331` 将 max-tokens 对应输入标为已处理。这对于“输入已消费”的含义可以成立，但不能作为完成证明。
4. `run-orchestrator.ts:359` 的结算控制失败读取 completed/error 或 decision/settled，不将 max-tokens 交给业务结算判定。
5. SQLite `run-ledger-sqlite.ts:1766` 和 PG `run-ledger.ts:1621` 从最后 completed receipt 判定，未将模型 `result.finish.kind` 纳入失败/未完成条件。

两个诊断探针分别确认：真实 Loop→Orchestrator 在 max-tokens 后调用结算且没有 controlFailure；独立临时 SQLite 账本会把包含 max-tokens 的 succeeded 模型回执结算为 succeeded。它们覆盖相接的两段路径，不冒充完整生产入口端到端验收。

补充核对（用户指出单请求上限与续接职责后）：以上为直接产生 Harness `max-tokens` 终止事件时的契约缺口，不能泛化为标准供应商路径每次截断都会成功结算。`model-adapters/src/providers/parse.ts` 的 `settleTurn` 将供应商 length 转为 `provider_truncated`；`providers/recovery.ts` 与 `model-gateway/src/dispatch.ts` 当前最多按原输入重试三次并重置部分文本预览，不会带着已有内容续接。标准路径的实际问题是缺少语义续接，重复生成可能再次撞到相同上限，最终失败。

建议：保留“模型调用已完成”的回执语义，将业务完成判断收敛为共享、可穷举的纯判定。显式消费最新相关 turn/decision、终止原因、未决输入/调用及最终交付证据。截断应进入明确的未完成/失败或受预算约束的续行策略，不能默认为成功，也不能无条件重新执行既有工具。

用户要求补充为实现约束：

- `max_tokens` 是每次请求的生成上限，不是跨调用累加或扣减的任务额度；usage 累计用于真实计量，任务总预算单独命名和管理。`agent-loop.ts` 中 sticky max-tokens 是本轮结束原因的保留，不是 token 数累加；成功恢复后的最终结束原因还需单独判定。
- 普通任务不设置偏小的固定应用上限。当前 `providers/complete.ts` 已移除普通请求中的默认输出限制；显式有预算的后台调用保留 callBudget。Anthropic 路径因协议要求提供上限，使用模型容量或明确的请求预算。需要填值时应使用可信模型能力和请求上下文约束，不能凭空填写超过服务支持范围的大数；省略参数也不意味着模型输出无限。
- token 截断应产生可恢复的未完成事实。保留已生成内容、原始结束原因、使用量和安全的续接边界；由 Harness 建立新的、持久化关联的模型调用接续，不让通用传输重试悄悄改写原请求。
- 文本接续遵循供应商支持的对话/继续协议，不假定所有模型支持 assistant prefill。截断的工具参数不得执行；结构化结果要在完整且通过校验后才可使用。已提交的工具回执不得因续接重新派发。
- 续接须响应取消、权限撤销、上下文容量变化，并检测无进展或反复截断。失败时明确保留未完成状态；恢复后的完整回答可成功结算，不因历史上曾出现 max-tokens 而永久失败。

### F2 / P1：结算重试耗尽后缺少自主恢复闭环

`run-orchestrator.ts:389` 在第五次失败后将 watcher 标为 inactive 并写入内存 diagnostics；没有安排后续重试，也没有在此释放 Run、容量或 writer。Bridge 的续租计时器独立运行。再次 deliver/observe 可重新 arm，但存储恢复本身不会触发它。

PG `recovery-scan.ts:64`、SQLite `run-ledger-sqlite.ts:1861` 的恢复候选排除持有有效租约的 running Run，因此死租约扫描不能代替对此类活着但不推进的 holder 的处理。全仓检索 `settlementDiagnostics()` 未找到生产消费点，只有实现和测试；该失败也没有在此路径进入监控告警。

第三个探针确认：让处理确认持续失败至五次耗尽，恢复存储后，不重投输入，观察期内仍未结算，Run 仍驻留且 writer 可续租；模型只调用一次。静态控制流说明后续重新激活依赖外部动作，而非此 watcher 自己。

建议：为“运行静止但未结算”建立持久化恢复义务或可靠的持续监督。将瞬时存储错误、input-pending、external-unknown、writer-lost 分别处理；持续低频退避必须有进度指标与告警。只能补写确认、结算、清理，不能为了收敛而重新派发不确定外部动作。unknown 可长期等待证据，但需要明确、可观察的阻塞状态及处置路径。

### F3 / P2：取消终态与实际停止证据不对齐

SQLite `agent-runtime/src/store/sqlite.ts:2383` 的 cancelRun 根据 `agent_attempts` 是否 in-flight 选择 canceling/canceled；原生 Harness 另外使用 `agent_call_correlations`。Bridge `run-orchestrator.ts:440` 随后才取消本地 Agent 并等待 idle，跨进程则由 `runs.ts:515` 的心跳观察取消后触发 abort。

所以业务 canceled 可以早于原生模型/工具排空。此前已修复取消传播与禁止继续派发，但这不等于新增了“全部外部效果已经停止”的证据。此项为源码确认的语义差异，本轮未新增真实非协作工具的停止实验。

建议：明确 canceled 是用户取消意图的业务结果，另有执行排空/停止确认事实；或让适配器统一汇报运行中的调用，使 canceling 在证据齐全后才进入 canceled。选择哪种都应保持迟到回执可写，标明未知效果，并避免接口声称 abort 等于外部停止。

## 需要收敛的工程风险

- **跨层状态协议分散。** `runs.ts` 约 2915 行、`agent-loop.ts` 约 3013 行不是单独的缺陷证据；真正的问题是启动、输入确认、恢复、审批、派发、结算和释放的守卫分布在桥、循环、两个账本和各入口。此前数轮发现的竞态也集中在这些交界。宜先抽出状态判定与不变量，再拆内部职责，保持现有公共端口。
- **两种存储的语义维护成本。** PostgreSQL 行锁/事务与 SQLite 单 owner/coordinate 是合理的实现差异；授权重验、取消、settlement 等规则被分别实现，需要同一套行为契约用例覆盖，不能只分别证明 SQL 可执行。
- **终结与清理尚缺生产可观察性。** 除 F2，`ensureBridge()` 末尾对旧 bridge.dispose 的异常使用空 catch，旁边注释却写会进入 diagnostics。不能据此认定所有清理失败可见。建议把失败、等待原因、最后进展时间和所属 fence 汇入现有监控，不再增加只供测试读取的孤立 Map。
- **容量有局部上限，端到端背压仍需验收。** ExecutionCapacity 是进程范围；工具并发默认上限 10；Run 有调用次数、尝试次数、deadline 与子任务预算。Inbox 插入和 recordRunInput 本身未体现待处理输入总量上限，不能据此断言全部入口无请求限制，但需要补充跨入口积压容量、拒绝策略与恢复吞吐验收。
- **取消与 drain 依赖能力实现。** AbortSignal 是协作机制，执行器必须实现中止或进程隔离；等待已开始调用 drain 对保留真实回执有价值。对于不响应取消的工具，需要宿主能力声明、排空超时和隔离回收策略，超时后仍须保留 unknown，不能伪造取消回执。

## 推荐实施顺序与验收

1. **完成语义与自主收敛先行。** 修复 F1/F2；对每一种 turn 结束原因、每一种结算阻塞建立表驱动用例；持久化失败恢复后不依赖新输入即可完成确认/结算。对未知外部结果只恢复监督，不重执行。
2. **统一状态契约及取消证据。** 明确 claim→accept→process→settle→drain→release 各阶段的 owner、证明和可重入边界。两种账本消费相同判定或同一套行为契约；让取消状态与停止确认可独立观测。
3. **补系统级验证后再整理模块。** 先用故障注入固定当前行为，再拆 RunLifecycle、InputHandoff、Dispatch/Receipt、Recovery 的内部实现。无需引入新的微服务或替换现有执行器。

下一轮必要场景：

| 场景                                               | 必须验证的结果                                                               |
| -------------------------------------------------- | ---------------------------------------------------------------------------- |
| 空/部分输出后 max-tokens                           | 不误报任务成功；保留真实使用量与输出；续行不重做已完成工具                   |
| 存储不可用超过当前快速重试窗口，随后恢复           | 无新输入也能收敛；模型/工具计数不增加；slot 与 writer 最终释放               |
| 取消发生在准备、派发、收到效果但回执未落盘的各阶段 | 禁止新派发；真实迟到回执可收；停止未知不能变成已停止                         |
| kill、失租、旧 owner 迟到、接管、回执重复与乱序    | 唯一合法写者；原调用最多一个获准的新派发；有证据的结果重放；未知效果不盲重试 |
| 审批等待、插件撤销、版本不可用、子任务未收敛       | 明确等待/阻塞原因，恢复后仍重新校验授权与绑定，不因切换入口绕过              |
| 多 Run 与 followup 积压、长时间运行、清理失败      | 容量有界、可观察、公平推进；失败释放不隐藏、不误清新 owner                   |

现有设计文档 `2026-09-29-harness-session-system-design.md` §8 已区分契约完整、功能闭环、进程级可靠和基础设施 HA，并给出 50 活跃 Session、100 事件连接、16 并发可执行调用等目标。本轮未做负载或灾备验证，这些仍是验收目标；不新增未经测量的 SLA。应分别测量排队、准备、授权等待、provider、持久化、投影、取消观察、排空和故障恢复时间。

## 本轮诊断证据

- 临时测试入口：`tests/harness-system-review.probe.test.ts`，运行后删除，避免将“确认错误行为”的断言混进正式回归。
- 保存的探针源码：`.local/harness-system-review/probes.test.ts.txt`。
- 执行日志：`.local/harness-system-review/probes.log`；1 个文件、3 个诊断探针通过，14.55 秒。
- 隔离：使用内存 fixture 与系统临时目录中的 SQLite；SQLite 在 finally 关闭并删除目录，无共享业务数据库写入，无真实模型或外部工具调用。
- 已修复问题及原回归范围：`2026-10-28-harness-state-consistency-fix.md`、`2026-10-28-harness-reliability-followup.md`。本报告中的 F1/F2 为新增发现，尚未修复。
- 输出限制补充核验：`tests/model-adapters.test.ts`、`tests/model-empty-completion.test.ts` 共 63 个测试通过，日志 `.local/harness-system-review/output-limit-tests.log`。覆盖当前默认输出参数处理、模型容量解析、截断分类与原输入重试等既有行为；不代表续接已实现。
