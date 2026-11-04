# 长任务停止后继续排队且未被接纳调查

## 用户要求

“几个问题，刚才有一个长时间没有结束的，一直在跑；然后我暂停之后，发送继续，还触发了排队；然后派对结束了之后得到这个未采纳；整个过程都不对，请你看看是哪里出了问题”

截图：`/var/folders/7_/zbsy7vr55r36w6nf9cc1k0ym0000gn/T/codex-clipboard-86c16796-4d5d-46ae-b5c4-ce9dc9fc335f.png`。

## 范围与验收

只读核查截图会话“AgentOS文档汇报格式”的真实 SQLite 执行账本、审批、输入、控制记录与当前代码。还原长时间运行、停止、继续入队、拒绝的时间线，区分已证实原因和待验证推断。

不修改日常业务数据，不重新执行原任务、不变更授权或模型配置、不用模拟模型替代实际行为证据；不做无关重构，不提交或发布。当前是根因调查，不将未实施修复表述为完成。

## 进度

- 已完成只读取证与代码核对；没有修改执行逻辑或业务数据。下面列明已证实结论与未闭合证据。

## 真实时间线（北京时间）

会话 `01a18d7b-3efd-776c-bb22-2c1949693784`；长运行 `01a18d7b-fd04-73fc-b698-ca91877b8d0a`；继续输入 `01a18dbf-5696-736b-8a19-2d0585b6c80f`。

| 时间              | 实际证据                                                                                                                                                                                                        |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 10-30 23:44:35    | 文档任务运行开始。                                                                                                                                                                                              |
| 23:48:12          | 最近一次成功 office.compose，目标文档写到 version=5。不能表述为整份文档已完成。                                                                                                                                 |
| 23:48:18          | 最后一次模型调用成功；随后申请下一次 office.compose 审批。                                                                                                                                                      |
| 23:48:25.829–.831 | runtime_session_events 的 tool/result 为 ABORTED_BEFORE_DISPATCH；turn/end.reason={kind:aborted,reason:{kind:disposed}}；agent_session_mappings 释放 writer。这发生在用户停止之前，不是用户停止造成的工具错误。 |
| 此后              | backend.log 出现多次 personal-local startup failed / sqlite_compare_and_swap_failed，栈涉及 keeco-peer-connectivity；精确导致每次重启的工作区改动未由现有记录闭合。                                             |
| 10-31 00:56:28    | 后端恢复监听。每约 5 秒重复报告本轮 unrouted、refusing cross-publication resume。没有新的模型执行记录。                                                                                                         |
| 00:58:04.387–.389 | 用户控制记录为 action=stop, scope=run；执行账本变为 canceled，dispatchPaused=false。不是遗留“整会话暂停”挡住新输入。                                                                                            |
| 00:58:09          | “继续”被接受，kind=advance、disposition=scheduled。此时旧 run 已 canceled，不是正常等待前一任务结束。                                                                                                           |
| 00:58:11          | 新输入 rejected，blocked_reason=delivery_attempt_5:delivery_unavailable。自创建至拒绝 2506ms；没有为此输入创建新 run。                                                                                          |

长任务账本从开始到取消约 73 分 29 秒，其中宿主释放后至用户取消约 69 分 39 秒没有模型推进。该轮会话投影有 13 条模型成功记录（首轮问答另有 3 条），不能把长等待归因于模型一直推理。

## 根因与代码

1. **重启后的执行版本恢复断裂，阻塞没有变成可见的可恢复状态。** `agent_runs.execution_kind=harness` 但 `composition_publication_id=NULL`；原 writer mapping 保存 publication `sha256:0398ab81f42eb77fe2514e0bc273823f62203c2b077e6977792e6219d92dfc3b`。`packages/execution-plane/src/personal-local-bridge.ts:335` 在 run 没有 seal 时采用当前 generation 的 publication；恢复时它已变为 `sha256:314fd8f05aeedb645e974e77b68ac073607f5b16db330f9707ca94ec35bf3291`。`packages/execution-plane/src/harness/runs.ts:484` 对既有 mapping 作跨版本拒绝；本轮日志每次命中。`packages/plugin-platform/src/run-ledger-sqlite.ts:1008` 的 claim 检查非空 seal，但该路径未补齐 NULL seal。拒绝跨版本恢复是有效安全边界，不能通过删除校验修复；应统一首次绑定与恢复读取的权威版本，并在无法服务原版本时保存、展示明确阻塞及恢复路径。
2. **投递异常被误当作普通排队，并快速耗尽重试。** `packages/plugins/src/builtin/sessions/service/src/service.ts:660` 捕获 submitRun 的所有异常，不保留原异常，统一 recordDeliveryFailure(delivery_unavailable)。`admission.ts:27` 第 1–4 次回到 queued，第 5 次直接 rejected；`service.ts:801` 每次失败立即 kick，没有此处的退避/恢复时机。真实输入在 2.506 秒内走完这条链。它不是模型拒绝内容，也没有真正开始新一轮执行。
3. **UI 把系统投递失败显示成没有解释的“未被接纳”。** `src/client/app/session/SessionTimeline.tsx:552` 只对 steer_not_supported 提供具体提示，其余 reason 都落入通用文字；截图消息处没有对应的投递恢复操作。用户看不到是系统故障，也无法区分尚在等执行与已耗尽投递重试。
4. **审批持久状态与执行状态还存在分歧。** 最后一次 compose 的审批表仍为 pending、expires_at=23:58:18，但其工具调用在 23:48:25 已随宿主释放中断，且截图显示已取消。恢复/停止收敛应同时核对审批权威与投影，不把超时 pending 继续当有效审批。前面的多次批准对应真实独立 compose 调用，不能仅凭画面重复断言重复执行。

## 证据边界

- **新消息 submitRun 内部究竟抛了哪一个异常尚不能确认**：原异常被上述 catch 丢弃，现有日志没有保留五次失败的堆栈。旧任务的 publication 冲突是明确证据，但不能据此断言它也是新消息投递失败的直接异常；后者尚未创建 run。
- 23:48 前另有一次 office.create 的 undefined.title 和一次 compose 参数错误，随后都有成功调用。它们不能解释此后近 70 分钟不推进。
- 后端启动失败与版本变动均有实证；没有凭时间接近断言某个其他智能体、具体编译命令或磁盘余量就是全部根因。
- 只读查询使用 sqlite3 -readonly；核对了实际 @keeco/session 导出的 service/dist 编译结果中也含 delivery_unavailable 和五次阈值，没有把 packages/plugins/dist 的旧残留当作运行实现。

## 修复顺序与待验收

1. 修首次执行版本封存/既有 mapping 恢复一致性；覆盖任务运行中宿主释放、代码更新、同版本恢复及不可服务原版本的明确阻塞。保留跨版本、租户、writer fence 与权限校验，不直接改原任务数据。
2. 为投递失败保存安全错误分类及关联诊断；可重试基础设施失败应等待有效恢复时机并退避，不在几秒内转为语义上的输入拒绝。永久拒绝明确原因，已持久接受的用户输入提供可用重试。
3. 统一运行、审批、输入状态与前端展示；验证停止已确认后发送新消息能启动一轮，暂时失败能恢复，刷新/重启不丢输入、不重复执行。

现有 `tests/session-admission-sqlite.test.ts` 有“五次失败变 rejected”的用例，它证明现有规则，并不证明用户路径合理；`tests/personal-local-bridge-router.test.ts` 有 publication 不匹配等待用例，未将它当作此次“NULL seal + 旧 mapping + 新 generation + 继续消息”的完整验收。

本轮没有实施修复、运行模拟模型或重新执行原用户任务，因此不宣称回归/真实模型验收通过。修复后须用独立 SQLite、附件目录、cookie，走现有网关授权和计量，完成真实模型的运行中重启、停止、继续及错误恢复验收。
