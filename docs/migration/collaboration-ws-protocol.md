# 旧协作 WebSocket 协议盘点（只读参考，2026-09-17）

来源：旧仓库 TongminLAIC-AI-Platform 只读盘点（Go 后端 handler + 已迁入 `src/client/shared/api/` 的前端传输层）。兼容层已按本盘点实现（见文末映射与差距）；正文保留旧系统行为参考原文。

## 端点与认证

| 端点                          | 路径                                                                          | 子协议                           | 方向                                   |
| ----------------------------- | ----------------------------------------------------------------------------- | -------------------------------- | -------------------------------------- |
| Collaboration Channel         | `GET /api/self/v1/collaboration-channel?collaborationId=&afterSequence=&tid=` | `tlaic.collaboration-channel.v1` | 仅服务端推送（连接后立即 `CloseRead`） |
| Collaboration Runtime Channel | `GET /api/self/v1/collaboration-runtime-channel?tid=`                         | `tlaic.collaboration-runtime.v1` | 全双工命令/事件                        |

- 认证：会话 Cookie（HttpOnly、同站），`/api/self/v1` 路由组强制 `client-app=app` 命名空间 + `SessionAuth` + `RequireTenantScope`；`tid` 查询参数仅 `tenant.manage` 角色生效。
- Origin 校验：`Origin` 头须与服务端配置的精确白名单匹配；缺失 Origin 放行（非浏览器工具）。
- 子协议不匹配 → `StatusPolicyViolation` 关闭。
- 旧后端位置：`backend/internal/bootstrap/apihttp/router.go:766,774`；handler 在 `backend/internal/modules/orchestration/transport/http/collaboration_channel.go` 与 `collaboration_runtime.go`；Origin 白名单在 `websocket_origin.go:14-29`。

## Collaboration Channel（只读流）

- 每帧一个 `CollaborationEventView` JSON：`{eventId, collaborationId, sequence(int64 单调), type, actor{type,id}, payload, occurredAt}`。
- `afterSequence` 续传游标；服务端每页 500 条 DB 轮询、空页 500ms 间隔。
- 客户端校验：collaborationId 匹配、sequence 为安全整数且大于当前游标（重复静默丢弃）、必填字段齐全。
- 断线重连退避：`min(10s, 250ms * 2^min(attempt,5))`；游标仅内存（刷新页从 0 重放）。关闭码 1008（权限回收）触发 REST 全量刷新而非重连。
- 前端传输层：`src/client/shared/api/collaborationChannel.ts`。

## Collaboration Runtime Channel（全双工）

### 信封（双向一致）

```json
{
  "version": 1,
  "kind": "command|ack|event|error",
  "type": "…",
  "id": "…",
  "scope": "connection|collaboration",
  "collaborationId": "…",
  "runId": "…",
  "sequence": 123,
  "correlationId": "…",
  "causationId": "…",
  "sentAt": "…",
  "occurredAt": "…",
  "payload": {}
}
```

命令 id ≤256 字符；sequence 仅服务端事件携带；ack/error 的 correlationId 对应命令 id。

### 客户端 → 服务端命令

- 连接域：`connection.resume {subscriptions:[{collaborationId, afterSequence}]×≤64}`。
- 协作域（须 collaborationId）：`collaboration.subscribe {afterSequence}`、`collaboration.unsubscribe`、`run.start` / `message.send`（大负载：input.text、executionMode、collaborationMode、agentIds、plugins、modelPreference、maxAgents/maxParallelism/maxDepth/maxTokens/maxCostMicros、permissionMode、planRef 等，闭合结构）、`input.append {mode: steer|queue|auto, …}`、`plan.draft/get/confirm`、`context.compact`。
- Run 域（须 runId）：`run.cancel/pause/continue/interrupt/resume/retry`、`approval.decide {interactionId, approved, decisionKey, decisionDigest, expectedVersion}`、`input.provide {result, interactionId, answer, expectedVersion, …}`。
- 未知类型 → `command.rejected {code:"command_unknown"}`。

### 服务端 → 客户端

- 连接即发 `connection.ready {connectionId, protocol, heartbeatSeconds:20}`。
- 命令回执：`ack: command.accepted {correlationId}`；`error: command.rejected {code, message, retryable}`。错误码族：`command_invalid`、`command_unknown`、`command_id_conflict`、`collaboration_not_found`、`collaboration_run_conflict`、`input_expected_run_mismatch`、`input_not_steerable`、`collaboration_run_no_agents`、`execution_unavailable`、`collaboration_run_payload_invalid` 等。
- 订阅生命周期：`replay.started {afterSequence}` → 按页 100 条重放 → `replay.completed {lastSequence}` 转实时；失败 `subscription.failed` 后关连接。
- 领域事件（有 sequence）：`collaboration.title.updated`、`run.created/planning/planned/failed/preparation/snapshot`、`output.delta {stepId, index, turn, channel: answer|reasoning|message, delta}`、`activity.upsert/activity.removed {activityId, revision, epoch, …}`、`lifecycle.event {lifecycle: context.compaction, cycleId, stage, trigger, dropped, memory}`。未知事件类型客户端接受并推进游标。

### 订阅/重连语义

- 无隐式加入：须逐协作 `collaboration.subscribe`（所有权校验失败 → `command.rejected`）；单连接多订阅。
- 重连：先按原命令 id 重发未确认命令（幂等），再 `connection.resume` 批量恢复订阅与游标；游标持久于 `sessionStorage`（`tlaic.collaboration-runtime.cursor.<id>`），仅成功应用的事件推进游标。
- 服务端心跳：20s Ping、10s 写超时；客户端命令超时 130s（`collaboration_runtime_timeout`，可重试）。
- 退避：`min(500ms*2^attempt, 10s)` × 0.75–1.25 抖动。
- 常量：读上限 channel 64KiB / runtime 512KiB；出站队列 256、入队等待 10s（背压）。

## 与 KeeCo 现状的映射（兼容层已实现，2026-09-17）

兼容层代码：`apps/api/src/collaboration-ws.ts`（两个端点均挂真实 `CollaborationService`/`AgentRunService`，行为契约测试 `tests/collaboration-ws.test.ts`）。盘点文档以上的部分仍是旧系统的只读行为参考；以下是实际映射与已知差距。

已实现映射：

- Channel：`GET /api/self/v1/collaboration-channel` 按子协议升级，服务端推送 `CollaborationEventView` 帧（服务端合成 `actor:{type:'service',id:'keeco'}` 与 `eventId`）；`afterSequence` 续传沿用 SSE 端点同源的"快照 head 订阅 → 回放 → 缓冲去重"次序，回放每页 100 条。
- Runtime：`GET /api/self/v1/collaboration-runtime-channel` 全双工信封（version/kind/id/scope/correlationId），连接即发 `connection.ready`；`collaboration.subscribe/unsubscribe`、`connection.resume`（`replay.started` → 回放 → `replay.completed {lastSequence}` → ack `{accepted, results}`）、`run.start`/`message.send`、`run.cancel/pause/continue/interrupt/resume/retry`；命令 id 复用 → `command_id_conflict`，未知 → `command_unknown`；`run.start` 回执内嵌满足旧客户端 `runFromValue()` 必填字段的 run view（presentation/usage/allowedActions 投影），`message.send` 命中 waiting_input 时返回旧 `CollaborationInputReceipt` 形状；run 事件信封内嵌当前 run view。
- 无 `collaborationId` 的首轮 `run.start` 与 `message.send`（原前端首页使用后者）共用会话主体绑定的确定性协作 ID 与 requestKey 幂等创建；有作用域的 `message.send` 仍优先对当前 `waiting_input` 作答。首轮创建成功必须落库，不能仅保留页面的乐观消息。
- 运行成功后的旧前端 run view 在 `result.answer` 投影内层运行账本的持久输出，WS 事件与 REST 历史使用同一投影；单有 `run.succeeded` 状态而没有结果，聊天页不会显示回复。
- 心跳 20s Ping；ack/error 与回放共用同一发送串行链（ack 不越过其确认的事件）；命令回执后 fire-and-forget 派发，慢模型不阻塞命令管道。
- P06（2026-09-22）已补齐全部识别命令，无 `command_unsupported` 残留：
  - `input.provide` / `approval.decide`：等待记录持久化 `interactionId` 与 `expectedVersion`（= 提问时的 run version，任何状态变更都会使其失效），错误映射 `input_expected_run_mismatch` / `approval_decision_mismatch`；审批决定校验服务端签发的 decisionKey/decisionDigest（`approvalDecisionDigest`，绑定 run/interaction/version/动作），伪造摘要拒绝。run view 同步投影 `inputRequests` / `approvalRequest`（含 approve/reject 动作与摘要）。
  - `input.append`：`steer` 只作用于持久 waiting_input 的 run（回执 `delivery:next_step, status:applied`，messageId 为真实落库消息），非等待目标拒绝 `input_not_steerable`（本模型不定义运行中插话）；`queue/auto` 有等待 run 则作答（`next_turn/applied`），无则按 message.send 同路径提升为新 run（`status:promoted`）。
  - `plan.draft/get/confirm`：入口计划持久化于 `collaboration_entry_plans`（迁移 0068），requestKey 幂等（重放返回原 revision `created:false`）、`expected` 链式修订（supersedes，digest 覆盖 planId+revision+全内容且带 `sha256:` 前缀）；`plan.confirm` 经 confirmed_run_id CAS 恰好绑定一个 run（重确认返回原 run `created:false`），回执含 ref/collaborationId/runId/mainThreadId/state 且 ack 信封携带同 runId；参与者仅收录经发布 Agent 钉版（pin）证明的 capability，无法证明的记入 degradationReason，不虚构。
  - `context.compact`：持久保存公共历史的确定性节选投影，`cmp_[0-9a-f]{32}` cycleId 绑定来源摘要；下一次新建模型调用读取已接纳历史范围的投影，已生成调用输入保持不变。`dropped` 只计实际被节选替换的对话/公开结果条目，原始记录不删除；投影与 `started` / `completed` 事件同事务提交。空、短或重复来源返回 `created:false`、`memoryStatus:unchanged`，不发虚假完成事件。真实压缩时 memory 从 pending 到 unavailable，表示未写入长期记忆。节选不是模型语义总结，也不压缩当前运行的私有工具 transcript；缺少上下文装配明确拒绝。详见[持久上下文验证](../verification/2026-09-22-collaboration-context-compaction.md)。

已知差距（未验收）：

- 认证已于 S2 补齐（2026-09-17）：identity 激活时升级仲裁器强制会话 Cookie，Origin 存在时须与 Host 同源（单端口部署即等价于旧白名单语义；无 Origin 的工具客户端仅凭 Cookie）；`tid` 参数当前未被读取，租户绑定按单租户构造成立。未实现的剩余部分是角色级 `RequireTenantScope` 语义与可配置 Origin 白名单（反代/跨域部署形态需要时再引入）。
- 模型文本以真实 `output.delta`（`stepId` 为原生 task id，`channel: answer`）写入协作事件日志，并由 runtime channel 立即转发给已订阅连接。`activity.*`、`lifecycle.event`、`run.snapshot` 仍只在已有业务事实时出现，不合成假事件；旧客户端对未知事件类型接受并推进游标。
- 旧 `run.start` 的执行参数（maxTokens/maxCostMicros/planRef 等）校验后忽略——执行预算沿用 KeeCo 自有 run 契约。

## 原生工具审批接线（2026-09-22）

旧 `run.start` / `message.send` / `input.append` 的 permissionMode 及已确认计划的模式现在持久化至运行输入，参与幂等摘要。原生 pending 工具调用投影为 `waiting_approval` 卡片，包含精确调用和参数预览。`approval.decide` 只允许原提交者决定该调用，保留原 Run 和 attempt；重复决定、不同分支、撤权、取消及重启恢复见 [验证记录](../verification/2026-09-22-collaboration-native-approvals.md)。未提供模式的历史入口保留既有行为，本批没有改写历史输入。
