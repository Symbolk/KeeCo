# P25b review2 修复的独立快照验收

观察时间：**2026-09-19 11:57–12:00 Asia/Shanghai**。外部 Claude writer 仍在工作，本报告不是其最终交付验收。只读业务源码，未触共享 PG、未运行全仓检查、未启动第二 writer。

为避免读到仓库过时 dist 或覆盖 writer 编译产物，11:57 将 `packages/protocol-a2a/src` 复制到独占 `/tmp/keeco-a2a-independent-1157/src`，独立 tsc 到同目录 dist；Node 24.18.0。所有本轮探针针对这份快照。复制前与11:59:45源文件 SHA-256 完全一致，记录位于该目录 `source-before.sha256` / `source-after.sha256`。这不保证之后的仓库代码仍相同。

已读 review2/review3；本轮不重复 schema 问题，也不覆盖 root 的真实 PG 结论。

## 已确认修复

证据 `/tmp/keeco-a2a-independent-1157/probe.log`（脚本 `probe.mjs` 生成并运行 `evaluated-probe.mjs`，均在该目录）：

- 同主体同意图8并发：1 wire、7 replay、sendAttempts=1。
- 对端记录接受后返回 -32603：现在为 unknown/remote-error，账本 failureDetail 为稳定错误码信息；探针 synthetic-secret 原文未落库/返回。
- 不同主体默认 context 不同；已在前1000条账本内的跨主体 task/context continuation 被拒绝，零 wire。
- 原斜杠范围碰撞的两个主体均创建自己的 intent，不再 replay。
- SlowStore 阻塞失败落账期间，outbound close 保持 pending；释放 gate 后才完成。原 return-not-awaited 问题已修正。
- `plugin.ts` Cordis effect 现在返回 service.close Promise（源码证据；本轮没有独立动态 gate-Cordis disposal证明）。
- SSE 慢事件源每120ms产生一条，共2条；真实HTTP客户端收到2帧。原重复 next 导致丢事件的反例已修好。

## 仍复现：上下文/所有权边界

### 1. ListTasks 仍会接受另一主体同 messageId 的任务

同 approved peer，Alice/Bob 不同 tenant/workspace/subject、相同 messageId；两边 context 已不同。受控 fetch 模拟 peer 的 ListTasks 返回所有任务（而非正确按context筛选），GetTask 返回对应任务及真实原message history。

```text
aliceContext != bobContext
bobTaskIds: [task0, task1]
aliceTaskId: task0
```

当前 `client.ts listTasks` 对未绑定任务只检查 `history.messageId` 是否在本主体意图集合，不检查返回 task/context 以及具体意图的预期 context。messageId 本就允许跨主体重复，因此单凭该字段不能证明归属。现有新增测试注入 foreign task 使用不存在/空history，不覆盖这一反例。恢复未知结果同样不能因消息ID碰巧匹配就建立跨主体绑定。

应按可信 scope + peer + 预期 context + 意图身份建立恢复匹配条件；对候选 task/history 做一致性校验，对其他主体已绑定task不能授予新归属。不要以对端响应中一个可碰撞 messageId 当本地授权证明。

### 2. 超过1000条记录时 continuation 所有权检查失效

在同peer先插入1000条合法fixture意图，然后Alice发送真实SDK消息取得第1001条意图/remote task。Bob指定Alice task/context发新消息：

```text
ownership_beyond_1000: outcome=task, wireDelta=1
```

`requireContinuationOwnership` 只读取 `listOutboundIntents({peerId,limit:1000})` 的前1000条；未找到holders即认定“未见过，允许”，使账户正常累计记录后原owner边界失效。这不是规模性能建议，而是已复现授权绕过。需要存储层精确索引查找/原子授权归属，不能用有限列表缺席证明允许，也不能仅把limit调大。内存/PG同语义；当前其他owner读取也使用1000条上限，会造成旧/新任务的误拒绝，需一起核对。

## 仍复现：SSE 清理未闭合

独立脚本 `/tmp/keeco-a2a-independent-1157/sse-probe.mjs`，日志 `sse.log`，退出0。使用真实Node HTTP loopback和当前bridge，事件源是明确受控generator；生命周期方法使用实际A2AInboundService。本探针检查边界，不声称代替官方SDK完整互操作。

### 3. Inbound.close 不等待活动 stream generator 归还

generator先产生一帧，再在手动gate中等待；客户端已收到第一帧，随后调用并await实际 inbound.close：

```text
inbound_closed_before_stream_return: generatorDone=false
```

根因：HTTP只用 `inbound.track(transport.handle(...))` 追踪取得generator的Promise，该Promise已完成；后续 `streamSse` 与 finally `events.return()` 不在inflight内。close即使abort了signal，依然早于stream清理完成。当前终于返回close Promise的Cordis effect不能自动补齐未追踪资源。

需登记整个拥有的stream生命周期，断开/abort时让pending pull与generator协作终结，等待实际清理；不能用“等待上限到了就算清理”替代资源终止。持久Run不随dispose伪取消。本探针最后释放gate并关闭loopback server，未留挂起进程。

### 4. 慢消费者超时后generator退出，但HTTP连接仍未关闭

真实HTTP客户端接收响应后pause不读；事件源最多100帧，每帧256KiB。等待当前10秒drain上限再加1.5秒：

```text
framesProduced: 8
generatorReturned: true
writableEnded: false
destroyed: false
```

新writeSseFrame确实限制了继续拉取（没有无限生产）且超时返回false，但streamSse随后直接return，只执行generator.return，没有end/destroy该响应。拥有的HTTP stream保持打开。需在超时/关闭分支明确终结响应/连接并等实际清理，且对应观察逻辑纳入生命周期。已有writeSseFrame fake emitter测试只证明helper返回false，不能证明HTTP资源释放。

探针结束时主动destroy客户端、closeAllConnections并关闭server，未留socket。

## 限定现有测试结果与限制

用临时 Vitest 配置把 `@keeco/protocol-a2a` 映射至上述独占快照dist，执行4个非PG命名文件（protocol、recovery、plugin、integration/a2a-interop）。源码测试仍取仓库当前文件，writer可能继续编辑它们；不把结果当最终稳定交付。

- 首次 **71通过/1失败，共72**；唯一失败是 `GetTask with historyLength semantics` 的 fetch ECONNRESET，日志 `tests.log`。这不是把71项称作全绿。
- 针对该失败同快照单独复跑通过（1 passed/35 skipped），日志 `history-retest.log`。现有证据只支持一次瞬时loopback连接失败，未定位为业务回归；最终writer结束后root需重新执行完整限定测试。
- 新增的close失败落账、错误分类、慢事件和slow-reader测试在首次运行中均通过，但上面独立反例说明测试绿仍不足以证明完整所有权/实际资源释放。

本轮新增问题请在原唯一writer继续修复，不新增实现会话。PG/schema后续验收仍由root负责。
