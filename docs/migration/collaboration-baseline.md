# 协作基线（collaboration baseline）

盘点日期：2026-09-17。来源：旧系统 Go 编排服务与前端协作客户端的只读核查（`backend/internal/modules/orchestration/`、`frontend/shared/src/api/collaborationRuntime.ts` 等）。本文件固化必须在 KeeCo 保留的可观察行为；内部实现可以重新设计。

## 1. 参与者与结构

- 主体三类：`human | agent | service`；人类主体 ID 必须等于操作用户。协作者角色 owner|coordinator|contributor|reviewer|observer，作用域 collaboration|plan|task，状态 active|invited|removed。Agent 添加协作者受限：只能以 contributor@task + 理由添加另一 agent。人类邀请 → invited + 通知 + system_notice 消息。
- 协作聚合：kind personal|group|task，purpose general|conversion|automation；创建时自动建 owner 与主线程（`:main`）。消息类型 text|proposal|decision|question|task_update|artifact|system_notice；序号 Sequence int64；ReplyToID；撤回 WithdrawnAt；上限 65,536 rune。
- Agent 不是默认协作者：按 Run 选择（AgentID/AgentIDs）并经授权器 + 能力匹配；工具是宿主插件族（planner/orchestrator/compaction/memory/skill/knowledge/sandbox/model/artifact/…）。

## 2. 运行结构（两级）

外层 Collaboration Run =「一次用户消息执行」，包裹内层编排 Run/StepRun，再派发子 agent 执行。规划由确定性 planner 完成；调度器语义：**ExecuteRun 只推进一个已知 Run，绝不通过扫描/抢占数据库行发现工作**（数据库记录状态与事件，不是队列）。

## 3. 顺序与事件

- 每个协作单调 `NextEventSequence`；事件可经 EventsAfter 分页重放（REST ≤500，WS 页 100/500）。
- 每输出流（stepId）顺序化，丢弃非单调增量；output.delta 载荷 `{stepId, outputId, channel: answer|reasoning|message, index, turn, delta}`。
- 活动投影按 (epoch, revision, sequence, turn) upsert；重规划提升 ActivityEpoch 重置窗口（不分支）。
- 事件带 CorrelationID/CausationID。

## 4. 控制转换（必须保留的可观察语义）

外层状态机：`received → planning → queued → running →（waiting_approval | waiting_input | pausing→paused | interrupting→interrupted | cancelling）→ succeeded | partial | failed | cancelled`；终态 = succeeded|partial|failed|cancelled。展示生命周期与允许操作（pause/continue/cancel/retry/resume）由服务端拥有——**客户端只渲染事实，不得维护第二套 Run 状态机**。

| 命令               | 语义                                                                                                                  |
| ------------------ | --------------------------------------------------------------------------------------------------------------------- |
| run.cancel         | 任意非终态；无活动内层 run → 立即 cancelled + run.cancelled；否则 cancelling + run.cancel_requested，执行器先收敛子项 |
| run.interrupt      | received/planning/queued/running/waiting_approval/waiting_input；保留已完成结果                                       |
| run.resume         | 仅 interrupted → received（重置执行，携带 ContinuationRunID）                                                         |
| run.retry          | 仅 failed                                                                                                             | partial | cancelled → received |
| run.pause/continue | 先作用于内层 run，协作账本幂等记录                                                                                    |

失败语义：外层 AttemptCount/MaxAttempts/NextAttemptAt；规划租约 15min（30s 续期）、finalize 30s；内联规划最多 2 次；~24 个有界失败码映射用户文案（不含原始供应商文本）；auth/config/quota/payload-invalid 不可重试。子执行有 dead_letter 终态。**宿主工具调用用稳定幂等键 `runID:round:callID`；结果不确定（传输错误/无效回执）时保留 PendingCall，绝不假定失败**——这是 KeeCo 调用账本必须继承的边界。

## 5. 检查点/等待/回退的旧语义

- 无对话分支；有 goal 检查点（密封验收 + 绑定 Run 版本的持久 goal checkpoint + progress/journal/evidence）。
- 等待：PendingInput（问人）、PendingEvent（matter 事件 document_version|test_result）；等待期到达的转向输入会取消 pending 事件并撤回密封完成。
- 上下文压缩是 first-class 生命周期事件（context.compaction，cycleId/stage/dropped/memory.status）。
- **旧系统没有工具效果回滚/rewind**：最接近的是 replan epoch、`operation_outcome_unknown` 暂停（避免重复修改）与幂等键。KeeCo S1 在此之上新增 Run 级回退屏障与迟到回执归档，属于超集，不得破坏上述既有语义。

## 6. 断线重连与恢复

- WS 关闭**绝不取消已接纳的 run**（执行上下文与 WS 请求上下文分离）。重连 subscribe/connection.resume 时服务端按状态重派非终态 run（received 重执行、尊重规划租约、重驱动内层、收敛 cancel/interrupt、重检等待）。
- 回放：`replay.started{afterSequence}` → 分页事件 → `replay.completed{lastSequence}`；游标只在帧入队后推进；订阅失败强制关socket 让客户端从持久游标重放；快照内嵌于 run.snapshot / run.planned / run.completed 载荷；接纳 ack 立即携带 admittedRunSnapshot。
- 前端去重：`event.sequence <= cursor` 丢弃；畸形事件置 degraded 且不推进游标（服务端可重传同一持久身份）；close 1011 → 重放，1008 → REST 重同步。
- 会话密文：run 载荷加密 + 摘要（AAD 绑定 tenant/collaboration/run/requestKey/digest/version，版本 1..7 记录密封时代）。

## 7. Document 联动

document 域：版本化文档、document_revisions、document_proposals（pending|committed|partially_committed|rejected，单次提交 ≤100，基版本 + 摘要）、document_receipts（每次提交强制回执）；内容 bytea ≤20MB。协作文档回执从成功工具活动输出提取（docx/pptx/xlsx/pdf，SHA-256）；压缩保留历史回执；DocumentReceiptDigest 游标触发快照。宿主完成前必须对每个交付修订有「已读内容」观察，否则规划错误 document_verification_missing；回执只证明字节被读，不证明满足需求。

## 8. KeeCo 必须成立的场景（S1 验收场景来源）

1. 提交 run → 事件流按序到达 → 断开重连从游标补读，无重复推进。
2. 取消：活动中取消先收敛在途调用；无活动内层立即终态。
3. 工具结果不确定（超时/传输失败）：保留待核对，不盲目重试非幂等操作。
4. 幂等命令：同 CommandID 同摘要重放返回原结果，异摘要冲突。
5. 迟到的旧代联回执：归档事实，不推进当前状态（新增屏障语义）。
6. 回退到检查点后重新执行：旧分支派发被屏障拒绝。
7. 断线不取消；服务端崩溃重启后非终态 run 可恢复推进。
