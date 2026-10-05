> 后续修复：下列发现保留为修复前历史。当前代码/验证以 [修复交付记录](KEECO-RUNTIME-REPAIR-20260929.md) 为准；CR01—CR05 缺陷已修复并验证，CR06 必需路径补齐但整体业务适配部分完成，CR07 覆盖推断已撤回。

# KeeCo Runtime 已实现代码审查（2026-09-29）

## 结论与审查范围

当前实现已有实质进展：本地 Cordis/配套和 harness 服务已接入，主要生产 manifest 与根锁文件中的 @deepseek-ai 依赖已退出；PG 输入接收事务、候选代次、配置资产存储、模型工作流执行等均有实际代码。不能再沿用前一轮“尚未实现本地服务/尚未切换依赖”的判断。

但目前仍不能签收“核心完整、全部业务完成”：本轮静态审查发现 **6 项 P1 功能/可靠性问题和 1 项 P2 验收证据问题**。以下结论基于具体控制流与数据读写，不以文档中的“完成”标签作依据。

审查重点：harness 本地 Agent/Session、输入领取/接收/结算、插件配置/切换/重启、工作流实际节点/交互接口、相关迁移、测试源码和既有 P16 报告。本轮没有逐行审阅全部领域/前端变更，没有运行任何测试、构建、服务、探针或迁移，没有修复产品代码。

## CR01 / P1：入队即写 processed，重启后会漏掉尚未执行的输入

**位置：** [runs.ts](packages/execution-plane/src/harness/runs.ts) 689—699 行；同文件 389 行的恢复过滤；[agent-loop.ts](packages/harness/src/runtime/agent-loop.ts) 1136—1152、1204—1214 行；[run-orchestrator.ts](packages/execution-plane/src/harness/run-orchestrator.ts) 的恢复武装/idle 结算。

**代码事实：** handPersistedInputToLoop 在 followup 入队后立即调用 acknowledgeInputProcessed，并不等待该输入对应的驱动 checkpoint 或业务处理事实。bridge.start 只重新交接 `!isRunInputProcessed(row)` 的输入。恢复出来的 ReactLoopAgent 初始为 idle；恢复 inbox 内容本身不会设置 wakeRequested。

**触发窗口：** 第一轮模型调用仍在运行时提交第二条输入，第二条已经进入 nextTurn 并写 processed_at；进程在第二条被消费前退出。即使 inbox splice 已持久化，重启时这条输入也被过滤，不执行恢复唤醒。若 splice 尚未持久化，只有 user/message 接收事件，问题同样存在。

**影响：** 已被 API 接受的输入留在历史/队列却不继续执行；idle watcher 仍可能根据先前回执结算。settleBridgedRun 当前只检查未决调用，没有检查待处理输入，不能兜底阻止这种结算。

**修复要求：** 将“交给 inbox”和“驱动已持久处理”拆开；processed 必须有可恢复的实际处理关联。resume 必须依据持久 inbox、活动/中断 turn、输入和回执恢复驱动，不能只依赖一个提前写入的布尔事实；结算需要排除未完成输入。不能简单对全部 processed 输入重新 followup，否则已完成输入可能重复触发副作用。

**需要补的统一验证：** 在第二输入入队并写确认后、开始第二次模型调用前强制退出；分别覆盖 splice 已持久/未持久两个窗口，重启只执行缺少的工作，先前模型/工具效果不重发。现有 dsh-p06-input-handoff 主要覆盖 accept 已提交但处理确认未落地的窗口，未覆盖本窗口。

## CR02 / P1：候选已切换并释放旧代，才真正核验持久控制版本

**位置：** [harness-port.ts](packages/plugin-platform/src/harness-port.ts) 710—730 行；[lifecycle.ts](packages/harness/src/lifecycle.ts) 309—318、325—333 行；[harness-gate.ts](packages/plugin-platform/src/harness-gate.ts) commit/assertCurrent。

**代码事实：** 配置候选路径先用独立 pool.query 写 association、pin、effective，再执行 switchInstallation 和旧代退役。所谓提交前 `context.assertCurrent(context.controlVersion)` 只比较进程内捕获的两个相同版本值，不查询数据库。真正的 gate.assertCurrent/commit 在整个 body 返回后执行。

**触发窗口：** 进程 A 正在准备候选，进程 B 基于已递增的控制版本完成另一管理操作；A 继续写 effective、切换并退役旧代，最后才发现自己的版本失效。单进程队列无法阻止这个跨进程窗口。

**影响：** 失败操作仍改变真实生效状态，过期候选可以覆盖新控制意图。A 的 committed 已设为 true，失败清理不会撤回已切换候选。association、effective 和操作结果也没有共同提交事务，崩溃可以留下互相不一致的事实。

**修复要求：** 在持久事务内校验 operation owner/fence/controlVersion，提交有效 revision/publication/association 和操作阶段；事务成功后才允许本机准入切换及旧代退役。进程内切换使用真实提交事实，崩溃由同版本 reconcile 恢复。原位更新与 reconcile 的持久写也须纳入同一版本约束。

**需要补的统一验证：** 两个独立进程以屏障控制“候选准备后/持久提交前”交错；输家不能改变 effective、发布候选或关闭赢家所需旧代。不要只测试 PgControlGate.commit 拒绝，因为当前副作用在调用 commit 前已经发生。

## CR03 / P1：原位更新后，持久发布身份与运行实例身份不同

**位置：** [harness-port.ts](packages/plugin-platform/src/harness-port.ts) 667—677 行；[host.ts](packages/harness/src/host.ts) 145—165、601—608 行。

**代码事实：** volatile/reload 分支更新运行插件配置，写入新的 pendingPublicationId 并返回 applied，但复用原 running 实例。HarnessGeneration.publicationId 是构造时设定的 readonly 字段，该路径没有新的 generation 或版本身份切换。

**触发：** 对已启用插件进行一次成功的纯配置更新。

**影响：** 控制面关联与返回值声明新 publication，运行实例仍声明旧 publication。按新发布绑定调用时 Host.acquire 的身份校验会拒绝；按旧发布调用则可能访问已经改成新配置的实现，破坏旧调用版本固定语义。reconcile 也会把这次“已原位生效”的实例识别为旧发布而重新装载。

**修复要求：** 明确运行代次、不可变 publication 和可变配置 revision 的关系。任何影响被 pin 行为的变化使用新代次/快照；确实支持原位变更的字段，须有一致的可版本化配置契约，并保持既有 lease 的承诺。不能只把 readonly 去掉后改字符串来掩盖旧 pin 语义。

**需要补的统一验证：** 原位 configure 返回 applied 后，通过真实 Host.acquire/能力绑定调用新版本；同时持有旧 lease，证明行为符合版本政策。只断言 updateEntryConfig 被调用或返回 applied 不足。

## CR04 / P1：启动恢复优先尝试未生效的 desired，可能丢掉可用旧版本

**位置：** [harness-port.ts](packages/plugin-platform/src/harness-port.ts) 250—266、423—429、319—320 行；[app.ts](apps/api/src/app.ts) remountDesiredEnabled → reconcileInstallations 启动顺序。

**代码事实：** remountDesiredEnabled 调用通用 enable，未指定恢复版本；默认 enable 读取最新 desired 配置。loadClosure 会在实际装载前保存 desired/validated，因此失败候选也可以成为最新 desired。remount 失败只返回 skipped；之后 reconcileInstallations 遇到本机没有 running 就直接 continue。

**触发：** A 为已提交有效版本，保存 B 后插件 apply/候选准备失败，A 按设计继续工作；此时重启进程。启动会尝试 B，B 再次失败后不加载 A，reconcile 又跳过空槽位。

**影响：** “候选失败保旧”只在旧进程存活时成立；重启后本来可恢复的有效版本消失。恢复还可能把尚未获准生效的 desired 作为启动选择。

**修复要求：** 区分用户显式 enable 与恢复已提交发布。恢复优先按 committed effective 和固定闭包装载；未生效 desired 留作待处理意图。无本机 generation 的 reconcile 必须有冷启动恢复路径，不能只收敛已有实例。

**需要补的统一验证：** A 正常，B 装载失败后保持 A；销毁整个进程并使用新的 bootstrap/owner 启动，A 被恢复、B 不被标有效。现有 P07.3 使用同一个仍保留旧 generation 的假 bootstrap，不能证明本窗口。

## CR05 / P1：0153 将旧 delivered_at 无条件升级为“业务已处理”

**位置：** [0153_runtime_input_confirmation.sql](migrations/0153_runtime_input_confirmation.sql) 40—45 行；[run-ledger.ts](packages/plugin-platform/src/run-ledger.ts) 870—875、911—919 行。

**代码事实：** 迁移直接 `processed_at = delivered_at`；读取端还以 processed_at ?? delivered_at 判定已处理。旧 delivered_at 来自 followup 后的独立标记，原实现既没有 Session 原子确认，也没有真实处理 checkpoint。

**触发：** 旧版本输入已标 delivered，但在 Session 持久化或业务处理之前崩溃；随后升级。该行没有可信的 Session/处理关联，却被新代码视为 processed。

**影响：** 恢复扫描永久跳过可能从未处理的用户输入。既有契约明确规定旧 delivered_at 不能直接作为新持久确认，该迁移与此相反。当前 PG 测试反而断言“旧 delivered_at 必须产生 processedAt”，所以通过也不能消除缺陷。

**修复要求：** 按历史 Session 事件、驱动 checkpoint 和回执关联分类；证据不足的行进入待对账状态，既不能自动标完成，也不能盲目重投。去除读取端无条件等同。对已经应用的库通过新增纠正迁移/受控数据修复处理，不修改已应用历史 SQL/checksum。

**需要补的统一验证：** 旧 delivered 有/无 Session 事件、有/无真实回执、有 unknown 效果四类样本升级，保留真实证据和稳定 ID，未确认输入不被伪装成已处理。

## CR06 / P1：工作流目前只实现部分节点，不能关闭 F06/B08

**位置：** [workflow-runtime.ts](packages/execution-plane/src/harness/workflow-runtime.ts) 785、1127—1141 行；[runtime-executions.ts](apps/api/src/runtime-executions.ts) 372—406 行。

**代码事实：** SERVED_PORT_KINDS 只有 ModelCall 和 IntentDetector；其他需要外部执行的节点被 assertAdmissible 直接拒绝。纯数据/控制节点由现有 reducer 处理，但这并不补齐 ToolCall、等待、审批、事件和问答等外部端口。effects resolve、signals 和 question-answer API 无条件返回 503，观察面相应结构也是空数组。

**影响：** 带工具或人工交互的业务图无法完成规格要求的执行/等待/恢复闭环。真实模型图已经能运行，是有效进展；它不等于完整工作流能力。把这些缺口写为“诚实边界”只能说明没有造假，不能替代用户要求的实现，也没有因此获得缩减范围的授权。

**修复要求：** 在现有 GraphExecutionPort 和 Run/call 权威上完成必要节点适配，补 signals/问答/审批/效果对账的持久协议及 API，并提供对应观察投影；保持复用 GraphDriver，不另写引擎。关闭这些路径以前，P14/F06/B08 状态应为部分实现。

**需要补的统一验证：** 至少包含真实工具节点、等待/唤醒、审批拒绝/通过、重复信号、问答继续、效果 unknown 对账和重启恢复的图；既有八个 workflow-runtime-execution 场景未覆盖这组能力。

## CR07 / P2：41 个映射文件通过被扩大为规格覆盖结论

**位置：** [状态总账](KEECO-RUNTIME-STATUS.md) 第 11 节的覆盖审计判据；[runtime-independence.pg.test.ts](tests/runtime-independence.pg.test.ts) 484—509 行；P16 快照的 p16-vas-audit-final.txt。

**证据事实：** 判据为文件 status=passed 且至少有一条 passed 断言。它能排除全文件跳过，不能证明映射到该文件的每项 V/A/S 都有有效断言。runtime-independence 的“two interleaved processes”实际是同一测试进程中的两个对象，依次 await pump/recover/dispatch；没有启动两个独立进程，也没有进程退出、接管和 IPC 屏障。

**影响：** 这组测试证明有限的多实例幂等路径，不证明真实双 API/Worker 并发及崩溃窗口。CR01—CR06 可以与“41/41 文件 PASS”同时成立。安装/构建与迁移演练也不能单独替代 V16 的独立发布归档恢复。

**修复要求：** 建立 V/A/S → 具体测试名/断言 → 默认生产入口/真实后端 → 故障窗口 → 日志/内容身份映射。未覆盖按未覆盖记录；补真正独立进程和冷启动发布恢复验证。不能以文件计数作为完整验收。

## 已有验证事实与本轮边界

本轮只读取 P16 已有 JSON/log 和源码，没有重跑验证。

- 直接读取 test-07-perfile.json：4,267 条后端测试，4,186 通过、6 失败、75 pending；success=false。失败文件为 assistant-sessions.pg.test.ts。没有据此判断这些失败一定由本次 runtime 改造引入。
- 客户端 16 失败、3,110 通过是现有交付记录所述，本轮未独立复核其产生原因；不能替执行者证明“全部为既有问题”。
- 本轮重点引用的十个源码/迁移/测试文件与 P16 快照中对应文件逐字节一致，因此本报告指出的这些问题并非来自本轮阅读过程中发现的快照后改动。
- 根 package-lock.json 也与快照文件一致，但现文件 SHA-256 与状态报告所写的冻结值不一致，需在最终验收材料中重新核对锁文件身份；不要继续引用过期摘要。具体当前摘要见[审查证据 JSON](runtime/KEECO-RUNTIME-CODE-REVIEW-20260929.json)。
- 本轮没有修改业务源码、依赖、迁移、测试或原有状态总账，只新增审查报告和证据。并行会话/前端会话统一相关改动不据此自动判定完成。

## 修复优先级与签收建议

1. 先修 CR01、CR02、CR03：输入执行事实、持久提交顺序、运行版本身份。这三项直接影响核心的可靠性。
2. 同批修 CR04、CR05，保证重启和旧库升级能保留正确状态；迁移修复按实际应用状态选择新增方案。
3. 完成 CR06 的业务能力；保留已有模型图、PG 账本和本地服务，不返工回整仓复制路线。
4. 将上述故障窗口写入用例，全部相关开发完成后统一验证，按 CR07 逐条审计覆盖。

目前可判定“自主化和主体实现已经落地，仍有核心可靠性缺陷及工作流能力缺口”。不能判定“基座已经完备”或“全部业务验收完成”。
