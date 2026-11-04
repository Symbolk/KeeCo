# Harness 取消、恢复、输入与结算状态审查

日期：2026-10-28（Asia/Shanghai）。基于当前工作区源码，HEAD 为 `48f3daa34575f3e3689ef0d810c9ea52bbb775ee`；保留工作区已有未提交改动。本轮未修改产品实现。

## 结论

发现三项需要修复的状态一致性问题，均有隔离复现：未知副作用可被错误结算成功；取消落到非持有者时未传播到正在运行的原生调用；输入处理确认失败后结算监听无法自动恢复。另在底层 followup 接口复现了结算重试与第二轮输入交错的问题，未证明当前普通会话入口可达，不将它列为另一项已确认的产品入口缺陷。

本轮尚未发现相同逻辑调用在已提交回执重放时重复执行的证据。这不等同于证明任意工具、第三方对端或所有并发交错均具备 exactly-once 保证。

## F1 / P1：已有未知副作用回执被结算查询漏掉

位置：`packages/plugin-platform/src/run-ledger-sqlite.ts:1718`；PostgreSQL 同形逻辑位于 `packages/plugin-platform/src/run-ledger.ts:1583`。

`recordReceipt` 对未知副作用同时写入 `receipt_recorded_at` 和 `dispatch_state='external-unknown'`。但 `settleBridgedRun` 只检索 `receipt_recorded_at IS NULL` 的未决调用，因此跳过有回执的未知状态；随后只在 `dispatch_state='completed'` 的记录里选择最后结果，早先的成功结果足以令整个 Run 成功。

隔离用例 A 使用真实 SqliteRunStore / SqliteRunLedgerPort：顺序提交一个成功调用和一个未知副作用调用，通过正式 recordReceipt 保存结果，再执行正式结算。实际得到 `settled=true, outcome=succeeded`，Run 为 `succeeded`，未知调用仍为 `external-unknown`。这里不是人工伪造数据库的冲突组合。

影响：有外部操作尚未确认的任务被终结为成功，账本与任务状态相互矛盾，后续恢复扫描也不会把它当作运行中任务处理。SQLite 已动态复现；PostgreSQL 的同形缺陷本轮由代码核对确认，未把 SQLite 的动态结果冒称 PG 动态结果。

建议：以未决状态本身为结算屏障，未知状态不因“已记录未知事实”而变为可完成。SQLite / PostgreSQL 同步修正，并补齐有回执和无回执两种未知状态的结算测试。

## F2 / P1：非持有者收到取消后，持有者仍运行并续租

位置：`packages/execution-plane/src/harness/run-orchestrator.ts:376`；`packages/plugin-platform/src/run-ledger-sqlite.ts:1204`；PG 对应 `packages/plugin-platform/src/run-ledger.ts:1036`。

`cancelBridgedRun` 只取消当前 orchestrator 的本地 Map 中的 Run，未持有则返回 false。远端持有者依赖下一次 beginDispatch 发现 `run-not-running`；正在运行的调用没有通过这一检查点。租约续期只校验授权与原租约，没有观察 Run 的取消状态；非 Session 业务 Run 的授权校验直接允许。

隔离用例 D 使用真实 SQLite、正式 SessionPersistence、真实 Harness 循环和两个独立 orchestrator 对象模拟执行所有者边界；不宣称执行了真实双机验收。持有者的模型请求被确定性夹具保持在进行中，另一所有者完成 store.cancelRun 并调用 cancelBridgedRun。经过超过一个完整租期及四个续期周期，实际状态为：

```json
{
  "status": "canceled",
  "agentStatus": "running",
  "aborted": false,
  "hold": { "lost": null, "lateWrites": [] },
  "renewable": true
}
```

影响范围：取消请求与执行所有者分离，且没有另一路会话 stop_epoch 等授权撤销触发的场景；已明确复现非 Session 业务 Run。不能把该结论扩展为所有桌面同进程停止都失效。当前调用只能等自身完成、超时或其他中止，无法靠该取消路径及时停止。

建议：持有者持续观察持久化取消意图，并将其传给当前调用的 AbortSignal。取消传播与允许记录已发生事实的 writer fence 应分开处理，不能简单撤销写权导致取消后的真实回执也无法保存。覆盖 API 接收取消、worker 持有执行，以及取消与晚到回执的交错。

## F3 / P1：一次处理确认失败使结算监听永久停住

位置：`packages/execution-plane/src/harness/run-orchestrator.ts:285`；`packages/execution-plane/src/harness/runs.ts:1034`。

`BridgedAgentRun.whenIdle()` 不只等待 idle，还 flush Session 并确认输入已处理。其中一次确认失败会进入 armSettlement 的 catch，记录 attempts=0 后退出；armedSettlement 条目保留。后续 deliver / observeSettlement 调用 armSettlement 时被 has(runId) 短路。settle 内部的有界重试不包含这一前置阶段。

隔离用例 B 使用真实 Harness / Orchestrator 和仓库既有内存账本、持久化协议夹具。只注入一次 acknowledgeInputProcessed 失败。模型已完成一次，Session 存在该输入的完成证明；随后重投完全相同 inputId，使确认写入成功，仍未触发任何结算回调。Run 持续在 bridged 集合，原租约仍可续期。

影响：瞬时存储异常转变为需人工释放或重启才能恢复的任务；存活租约又阻止其他所有者接管，并持续占用执行名额。既有崩溃恢复测试会显式 release 再重建持有者，未覆盖进程继续存活的这一分支。

建议：把等待稳定 idle、flush、确认输入和结算纳入同一可重试状态机；失败后允许重新挂起监听。旧 watcher、重试计时器和新输入应绑定具体执行代次，避免重复结算及释放新工作。

### 补充证据 C：followup 与结算重试交错

在第一次结算暂时失败后，调用底层 orchestrator.deliver(..., 'followup') 加入第二轮输入。第二轮模型与 Turn 正常完成，但监听仍是第一轮的 armed 条目，重试 settle 不再调用 whenIdle/输入确认。实际模型共调用两次，第二输入有完成事件而无 processedAt，五次结算后停在 input-pending。

用例的结算回调按正式 SQL 的待处理输入规则检查内存账本；不是完整 SQLite 结算联调。当前普通会话的运行中补充入口使用 steer，等待下一工具边界，不等同于上述 followup。因此仅记录为底层接口缺陷和 F3 的相关状态机证据，不推断所有“补充输入”都会失败。steer 在没有后续工具时不唤醒模型是已有明确行为，本轮不把它当作新增 bug。

## 验证与隔离

- 执行 `tsc -b packages/execution-plane` 成功。
- 首批 8 个现有文件、77 项测试通过：取消竞态、SQLite Harness 账本、工具回执重放、模型恢复、结算顺序、输入交付、writer fence 与 preparing 阶段租约/清理。
- 新增的四个审查用例 A/B/C/D 均以正确行为为断言，当前实现全部失败；失败本身是缺陷复现，不是产品验收通过。
- 额外 3 个文件、94 项恢复测试通过：`native-input-continuation`、`dsh-f04-stream-result-replay`、`native-process-recovery.pg`。其中 PG 使用独立 TEST 数据库随机临时 schema，实际启动、终止并重建 OS 子进程，模型/工具对端为确定性夹具；不代表真实模型质量验收。两批合计 11 个文件、171 项现有测试通过，无跳过。
- 临时 SQLite 文件在 finally 中关闭并删除；审查用例其余部分使用独立内存存储。额外 PG 进程恢复测试结束后核验临时 schema 已删除，无残留恢复子进程。无日常业务数据库、真实模型、外部业务工具调用或共享附件写入。没有改动日常运行配置。
- 审查脚本独立存放于 `.local/harness-state-audit/`，不加入默认测试集合；产品源码未修改。

证据：`.local/harness-state-audit/state-races.test.ts`、`vitest.config.mts`、`reproduction.log`、`baseline.log`、`recovery-baseline.log`、`cleanup.json`。

复现命令（Node 24）：

```sh
node_modules/.bin/vitest run --config .local/harness-state-audit/vitest.config.mts
```

建议先修 F1，再修 F2，随后统一处理 F3 与补充证据 C；修复后保留正反例验证，特别检查“拒绝重复执行”没有变成“永远无法恢复”。
