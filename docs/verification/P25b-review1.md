# P25b 第一轮中途审查：发送原子性与主体隔离

Codex 于 2026-09-19 独立直接调用当前源码，官方 SDK + 受控 fetch 对端，
没有真实外网请求、没有共享 PG。日志：
`/tmp/keeco-p25b-outbound-review.log`。

请在已实现增量上继续原任务，先把以下行为缺陷作为回归，再完成其余互操作测试。
不删测试、不收窄双向任务范围。只有一个原 session 继续写入。

## 已复现的两项关键缺陷

1. **同一发送意图并发执行 8 次 wire send，而账本仅记录 1 次。**
   同一个 `A2AOutboundService`、同 principal/peerId/messageId/text，
   `Promise.all(Array.from({length:8},()=>service.send(input)))`，受控 SDK
   fetch 统计 **8 次请求**，`record.sendAttempts` 却为 **1**。
   根因：第二个调用在第一意图仍 intended/0 时也被 admit 为 fresh；
   `updateOutboundIntent(state:'sent')` 不是条件领取，也不返回赢得领取与否。
   需要 protocol store 的原子 CAS/claim（PG 条件 UPDATE/RETURNING，内存
   同等语义），唯独赢家能够发送。发送前崩溃继续按 unknown 处理，不能为了
   提高可用性自动重发可能已产生副作用的请求。跨服务实例并发同样需要证明。
2. **出站重放跨租户共享。** Alice(t1/w1) 发送后，Bob(t2/w2) 在有权限访问
   相同 approved peer 的条件下，用相同 messageId/text 得到 Alice 的
   `outcome:'replay'`、同一个 intentId，零 Bob 新请求。outbound intent
   完全没有本地主体/租户/工作区字段，唯一键与 digest 均不含这些范围。
   peer 是远端目的地，不是本地调用者。请持久可信本地主体/Run/调用关联，
   结构化范围键、摘要与 PG 唯一约束保持一致；两个合法主体不能接管或读取
   对方意图。重启后的归属也必须成立。

上述并发探针的受控对端先记录发送，再返回 JSON-RPC -32603 internal error，
当前 8 个结果全部为 `refused`。这种内部错误不能证明远端没有执行副作用；
请将“已明确拒绝准入”与“执行结果未知”分开，只对有协议依据的拒绝返回
refused，其他保留 unknown，并证明不重发。

## 相邻源码缺口（尚未作为动态通过/失败证据）

- `getTask/listTasks/cancelTask/verify` 公共入口没有 principal，亦未调用
  authorization；只凭 peer/task/message id 使用服务凭据读/取消远端任务。
  必须在相应消费层拥有明确可信主体及 owner/scope 授权，生产路径不能默认
  把“能持有 Service 对象”当成任意业务主体有权。后台恢复可用明确系统恢复
  端口及持久委派，不假造用户；拒绝时零远端请求、零 cancelRequested 写入。
- inbound digest 与本地 submit key 没包含 agentKey。同一个 peer/messageId
  在另一 agent endpoint 重放时，已绑定分支直接返回 existingBinding/run，
  没有确认属于本 endpoint。agent 是请求语义的一部分；跨 agent 应冲突或
  按明确命名空间独立处理，不能返回另一 Agent 的 Run。
- `http.ts` 最外层 catch 将 `String(error)` 原样给客户端（bridge failure）。
  认证/凭据/数据库错误不得回显敏感细节。使用稳定公开错误及请求关联，
  测试故意包含 synthetic-secret 的错误不会出现在 HTTP/协议账本/回执。
- `executionPrincipalFromTransport` 把 service 外部协议主体标为 http-session。
  不能靠虚假的来源绕过核心类型缺口。核对 E01 最新 service authority：
  当前无生产服务账号权威时应明确不可用，必要新 source/target 契约只列
  集成需求，不越界改 runtime、不强转、更不能声称 service interop 完成。
- 出站 close 只 abort/clear 而不 await 在途请求完成；插件资源释放不能先于
  拥有的在途发送/账本落定。HTTP/SSE 慢消费者及断开同样需有限等待和清理。

继续原 P25b 文件范围。API/core/identity/Office 均不属于你；schema 为候选，
无需占迁移号、不运行共享 PG。当前已有首批源码可以改进，不能以 mock
互操作或文档声明取代原子领取、真正主体隔离和真实退出行为。
