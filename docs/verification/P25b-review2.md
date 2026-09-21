# P25b 第二轮独立审查（2026-09-19）

当前状态：第一轮关键修复有进展，但未通过验收。原 Claude 会话停止后独立审查，未修改业务源码，未运行 PG / 全仓检查。

## 已验证证据

- 限定 `tsc -p packages/protocol-a2a/tsconfig.json` 通过；日志 `/tmp/keeco-p25b-review2-build.log`。
- `tests/a2a-protocol.test.ts`、`tests/a2a-plugin.test.ts`、`tests/a2a-recovery.test.ts`、`tests/integration/a2a-interop.test.ts` 共 **56/56 通过**；日志 `/tmp/keeco-p25b-review2-tests.log`。读取测试确认含官方 SDK 1.2.0 Client/DefaultRequestHandler 的真实 loopback 双向调用；Run/model/auth/store 使用明确测试实现。这不等于真实数据库持久化、生产服务主体权威、API 装配完成。
- 独立 SDK client + 受控 fetch 探针：`/tmp/keeco-p25b-review2-probe.mjs`，日志 `/tmp/keeco-p25b-review2-probe.log`。同主体同意图 8 并发现在 **1 wire send、sendAttempts=1、7 replay**，原子领取修复有效（本轮未验证 PG 跨进程）。
- 普通无归属 Bob get Alice task，动态确认 `A2AOutboundNotOwnedError` 且 wire 增量 0；现有测试同时覆盖 get/list/cancel/verify 拒绝及 cancelRequested 不变。

## 必须修复：动态已复现

1. **远端 internal error 仍被误判明确拒绝，并把错误原文落库和返回。** 受控 fetch 先记录发送再返回 JSON-RPC `-32603`，winner 结果仍 `outcome: refused`，账本却 state unknown / unknownReason null；`failureDetail`、`message` 均含探针 `synthetic-secret`。`classifySendFailure` 把所有 A2AError/JSON-RPC error 当作拒绝。只对白名单且可证明准入被拒绝的协议错误报告拒绝；internal/未分类/执行错误保留 unknown，不重发。使用稳定公开错误与受控诊断，禁止原始 credential/DB/远端错误敏感细节进入账本与业务回执。
2. **默认远端 context 跨主体碰撞，ListTasks 泄露其他主体任务。** Alice 与 Bob（不同 tenant/workspace/subject）发送同 peer/message 后本地 intent 不同，但 `contextId` 完全相同，因为默认派生只含 peer/message。受控合法 peer 按 context 返回两任务，Bob `listTasks` 返回 Alice task ID。默认 context 必须包含可信主体范围；对调用者指定 context 也需要所有权/授权，不能因为有一条同 context intent 就返回 peer 的整组其他任务。
3. **send(taskId/contextId) 绕过新增 owner 检查。** Bob 最初不能 get Alice task；Bob 发新 messageId 并指定 Alice 的 taskId/contextId，请求直接上 wire，peer 按继续任务语义返回该 task 后 Bob 获得自己的 intent 锚点，随后 get Alice task 成功。`admitOutbound` 只做 peer outbound-send 授权，没有在 continuation 前证明任务/context归属。必须在任何发往已有 task/context 的副作用前校验可信 owner/显式跨主体委派；拒绝零 wire、零归属接管。
4. **scopeKey 拼接存在结构歧义。** principal `(tenant='t/a', workspace='b', user='u')` 和 `(tenant='t', workspace='a/b', user='u')` 得到相同 `t/a/b/user/u`；第二次同 message/text 被 replay 到第一 intent。使用不可歧义的结构编码/规范摘要，PG 与内存相同。若产品限制 ID 字符，也必须在认证权威或公开入口验证，当前 shape guard 仅检查 string。不要把测试硬编码斜杠范围当契约。
5. **close 仍提前于失败账本写入完成。** 探针 SlowStore 在 `updateOutboundIntent` 使用手动 gate 阻塞；等写入已进入后调用 close，30ms 后 close 已 resolve，而写入 gate 尚未释放。原因：`send` catch `return this.recordFailure(...)`，finally 立即 `leave()`，没有 await 失败落账。当前 close 测试先 await close 再 await pending，因此掩盖此缺陷。回归需将账本写入阻塞，明确断言 close 不先完成，再释放后确认落账完成。检查所有 return promise/finally 路径与流路径，不只补表面计数。

## 源码审查待修 / 验证

- `plugin.ts` effect teardown 为 `() => void service.close()`，主动丢弃 Promise。即便 Service.close 修正，Cordis dispose 也不能等待拥有资源实际释放。返回 promise，使用延迟账本/流资源断言官方 Cordis disposal 的实际等待，不能仅断言 isClosed 标记。
- `http.ts` 外层 catch 已改成稳定 bridge failure，这是进展；authorization 返回拒绝时仍回显 `decision.message`，handler 的 requireAuthorized 同样。加入包含 synthetic-secret 的拒绝/异常测试，明确公开错误边界。
- `streamSse` 每 50ms `Promise.race([events.next(), sleep(...)])`，超时后再次调用 next；旧 next 会消费后续事件但结果丢弃。另 res.write 返回 false 未等待 drain。需要慢事件、慢消费者、断开/close 的真实 loopback 检查与有界回压，不能靠快速流测试通过。
- inbound 已在 digest/key 与 existingBinding 检查加入 agentKey（源码确认），但此次 56 个测试没有独立跨 agent 的新增动态断言；必须添加同主体同 message 在不同 endpoint 的回归，并验证两 Run/绑定语义。
- source mapping 仍把 service 标记 http-session；E01 生产服务主体目前 fail-closed，不能以带 service 字段测试 double 声称生产 service interop 已就绪。
- root 最新全仓 check 提示本域 lint：client 的 scopeKey 未使用，a2a-recovery 两个未使用导入。请随修复清理并限定 ESLint 验证。禁止自己跑共享 PG 或全仓 check。

继续原 P25b 范围与完整双向互操作目标；新增回归不能删除或改弱既有契约。候选 SQL 不自行占迁移号。API/core/identity 不在写入范围。

## 补充动态检查（同一轮源码快照）

脚本 `/tmp/keeco-p25b-review2-inbound.mjs`，日志 `/tmp/keeco-p25b-review2-inbound.log`；真实 Node HTTP loopback，不使用 PG。

- **agentKey 隔离已动态确认有效**：实际 A2AInboundService + RunStore，经官方 SDK transport，同主体同 messageId/text POST 到 a/b 两 endpoint，得到两个不同 Task/context，protocol snapshot 为 inboundIntents=2/taskBindings=2。该项不再仅有源码证据；仍建议固化为回归。
- **SSE 丢事件已动态复现**：HTTP bridge 的受控协议 generator 分别延迟 120ms 产生两个 envelope（produced=2），客户端实际 HTTP 200、body 长度 **0**。这是事件消费 loop 的独立边界探针（不是替代官方 SDK 双向互操作）；证明 50ms race 丢弃未完成 next 结果，必须保留同一 pending next，直到其完成/有界取消。
- **HTTP 拒绝原因泄露已动态复现**：authenticate 抛出 synthetic-secret 时 HTTP 500 仅 bridge failure（修复有效）；authorize 返回 denied 且 message 含 synthetic-secret-policy 时，HTTP 403 原样返回 `Forbidden: synthetic-secret-policy`。明确拒绝分支也要遵守公开错误边界。
