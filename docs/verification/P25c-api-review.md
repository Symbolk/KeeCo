# P25c：ACP 1.4.0 stable v1 API 与核心接点审查

2026-09-19，供 P25c 编码会话必读。只读检查已安装官方 SDK 1.4.0 的公开 `.d.ts`、对应实现、固定规范快照、当前 Run/P07 接点；未修改业务代码，未运行 PG / 全仓检查。本文是实现边界与审查建议，不是 P25c 完成报告。

## 立即影响设计的结论

1. **公开稳定入口首选 `agent()` / `client()` + `methods` + `ndJsonStream`。** `AgentApp/ClientApp.onRequest` 的 handler 参数是 `{params, signal, requestId, client/agent}`；`onNotification` 没有 requestId。`connect(stream)` 返回有 `signal/closed/close()` 的连接；直接 `connect(otherApp)` 仅适合内存 SDK 回环。旧 `AgentSideConnection/ClientSideConnection` 仍公开，但 1.4.0 标为 deprecated；不要依赖 SDK 内部文件/private 状态。根入口包含 UNSTABLE methods/types（例如 fork、providers、NES），根入口存在不等于 stable v1 必须/可以公告全部能力。
2. **SDK 只提供消息/schema/请求分发，不拥有业务初始化、权限或顺序权威。** 为每个连接明确状态与可信主体；initialize/authenticate/new/prompt/load/resume/cancel/update 的顺序及当前授权由插件执行。cwd、additionalDirectories、MCP 配置和 `_meta` 都是输入，绝不能覆盖连接主体或自动成为工作区授权。
3. **取消三层语义不可混淆。** `session/cancel` 是通知，返回 send 完成并不证明 Run/远端副作用已取消；等待 prompt 的最终 `stopReason: cancelled`（或 unknown 事实）。`SendRequestOptions.cancellationSignal` 只发送 `$/cancel_request`，是协作请求取消，返回 Promise 仍等待对端响应，并非本地 timeout reject。`connection.close()` 则拒绝 pending requests 并 abort handler signals；`closed` 在 abort 时 resolve，不等待 handler/底层流/子进程退出。
4. **多轮不是“同 session 新建 Run”就完成。** 当前 `RunSubmit` 只有 idempotencyKey/prompt/tools/budget；`SubmissionContext` 只有 principal/agent/existingBinding；当前 `AgentContextComposer.assemble` 接每个 Run 自己的 transcript，尚无可信 session 历史参数。必须定义持久 session→ordered turns→Run 的权威链接，再由上层注入的历史 port 读取已授权 Run 的原始角色/工具调用/结果，形成 model context。不得把历史拼接进不可信 prompt 冒充 system 指令，不得用第二份可写 transcript 取代 Run 权威。此处需要向 E01/core 明确提出最小可信历史组装接点；第一版若只验证独立双轮，必须报告尚未证明第二轮实际消费第一轮上下文。
5. **P07 当前不是通用 ACP stdio 宿主。** `IsolatedProcessTarget` 公开输入是注册 Node module 的 `run(input)`，固定内部 line JSON、回复 fd3、untrusted 每调用新子进程。ACP 要长期双向 stdin/stdout + 外部可执行 agent + permissions/updates。现有 P07 没有可借用的公开长期外部进程连接端口；私改 hostPath/复制 Seatbelt/profile/把外部Agent标trusted都不能充作复用证明。需要 P07 owner 提供获批准可执行配置、OS隔离能力证明、stdio/stderr边界、进程树实际终止的专用宿主端口；未接好时生产 untrusted 连接拒绝，第一方 fixture 路径只标测试。

## 方法与能力细节

- `initialize` 使用数字 `PROTOCOL_VERSION`（当前 1），不要把 SDK 版本 1.4.0 当 wire version。初始化返回值应公告实际可用能力；客户端核对协商版本后继续，不能只保存任意 peer 版本。
- `session/new` 请求需要 cwd 与 mcpServers；additionalDirectories 若接受就属于完整额外根列表且每个路径必须授权。不能收到任意 MCP stdio command/env 就执行；缺安全接点时明确拒绝非空配置，不要静默丢弃并假装成功。
- stable 基线 prompt 内容包括 **text 与 resource_link**；image/audio/embedded resource 按 promptCapabilities opt-in。仅接文本、把 resource_link 静默丢弃或当路径直接读都不满足基线：保留可信资源引用语义并经授权解析，缺解析能力明确报告接点。不得公告未落地多模态。
- PromptRequest 没有标准 turnId/idempotencyKey，只有 sessionId/prompt/_meta。相同文本的两次合法用户轮次不能全局去重，JSON-RPC request id 也不能当跨连接业务幂等键。需要清楚定义服务器分配有序轮次、并发排队/冲突与恢复识别；若使用 `_meta` 幂等扩展，必须命名空间、显式协商、校验并绑定可信主体/会话/摘要，不能要求普通 v1 客户端凭空提供私有必填字段。
- `loadSession: true` 是 AgentCapabilities 顶层能力；load 要恢复上下文并通过 session/update 回放全部可见历史。`sessionCapabilities.resume: {}` 是不同稳定能力，resume 不返回历史。不能把 load 实现为仅查到 sessionId 返回空成功。二者都须按当前连接主体复验、验证同 session cwd 与额外根授权；跨进程持久恢复通过前不要公告。
- `ActiveSession` 是 SDK 临时 update routing helper，非执行/会话数据库。prompt 的结果也会被排成 `kind: stop`；多轮共用 update queue，没有业务 turn generation，调用者必须严格串行/关联。`readText` 仅拼 agent_message_chunk，忽略工具/计划/审批状态；生产不能据此证明全部执行事实。dispose 仅撤销 routing，不关闭远端 session，更不取消 Run。
- `session/update` 是通知，原始结构有 sessionId、update、_meta，没有通用可信 turnId。连接+session+当前turn的 generation 必须由本地事实建立；换代/重连/取消后的迟到更新须隔离，不能仅按 sessionId 推进新一轮。

## request_permission 的真实边界

- Agent 通过 `ctx.client.request(methods.client.session.requestPermission, params)` 发请求；Client 注册 request handler。返回为 `{outcome:{outcome:'selected',optionId}}` 或 `{outcome:{outcome:'cancelled'}}`，不是顶层 allow/deny boolean。
- options 的 kind 可为 allow_once/allow_always/reject_once/reject_always；optionId 必须属于这次请求，由业务决策 port 选择。SDK response schema 不能替你证明 optionId 是这次列表成员。
- 缺决策 port 默认选合法 reject_once/reject_always 或 cancelled；收到 session/cancel 时 pending permission 必须 cancelled。迟到允许响应不能解锁新轮，关联连接/session/turn/具体toolCall与决策版本。
- allow_always 不能因远端展示文本/选项名直接写长期授权；若产品提供持久授权，由本地可信作用域政策保存并支持撤销。再次执行前复验。Client 发出拒绝不等于能物理阻止恶意外部Agent：操作必须仍在 P07 OS isolation / 文件终端执行授权边界内。

## stdio / close 要补足 SDK 未提供的保证

源码位置：SDK `dist/stream.js`、`dist/line-buffer.js`、`dist/jsonrpc.js`，仅用于只读审查，业务只能使用公开 API。

- `ndJsonStream(output,input)` 参数顺序是输出在前。Node 可用公开 stream Web adapters，但流资源归属仍在宿主。
- LineBuffer 没有最大行字节，直到换行/EOF 前会积累；ndJsonStream 的 readable.start 持续读输入，未按 desiredSize 停读；写 Promise 顺序队列也没有队列容量。必须在字节/消息边界补有限行/总缓冲/输出/请求并发/通知队列与超时。不能只在 JSON parse 后检查长度。
- malformed JSON stdout 行会写 parseError 然后继续解析，不自动把受信协议进程判不可信；宿主应记录/拒绝 stdout 污染按明确策略处理，stderr 则有界诊断脱敏。stable stream 单条消息，不支持 JSON-RPC batch；不要导入 v2 解锁 batch。
- `close()` 返回 void，closed 只证实连接标为关闭：仍需 stop admission、终结 queued/permission、等待 handler 与账本落定、关闭所拥有IO、确认子进程树退出。调用 SDK closed 后直接报 Cordis 清理完成不成立；effect teardown 必须返回真实 drain Promise，不能 `void service.close()`。
- SDK abort cooperative：不合作 peer 的 pending prompt 不能靠 AbortController 自动完成。宿主超时后关闭连接/IO并确认退出，账本保留 unknown（除非取得足够远端终态证据），禁止以默认 cancelled/succeeded 代替未知副作用。

## 与 core 的准确集成请求

- `ExecutionPrincipal.source` 当前仅 http-session/ws-session/trusted-local，没有 acp-stdio；可信本地 CLI 可使用真实 trusted-local 来源，外部协议认证不能假称 HTTP session。需要 E01 owner 决定新增来源或明确可信认证 provenance；无 service authority 时必须拒绝，不能构造 service 对象绕过。
- AgentRunService scope 是构造时固定 tenant/workspace；插件跨租户连接不能把所有主体传给一个固定scope服务。需要 scoped service factory/已认证 dispatch port，保证持久 Run tenant/workspace与主体一致。
- target 是能力执行 target，ACP远端Prompt未知结果不是现有成功回执；保持协议外部意图事实与Run/call/attempt/generation关联，核心 remote target/unknown receipt 接点缺失需 owner补齐，勿加强转。
- 文件端口至少包含可信principal/session/turn授权、canonical roots、symlink/TOCTOU安全策略、最大读写、atomic写策略。terminal=true表示支持全部 terminal 方法，包括 output/wait_for_exit/kill/release，不能仅支持create就广播；远端 command/args/env/cwd是被审查输入，不是shell授权。P07当前不提供完整端口，未接时能力关闭且调用明确拒绝。

后续纯 SDK 最小探针结果会追加本文；这些建议不改变原 P25c 的完整交付范围。

## 纯官方 SDK 动态证据

执行命令（退出 0）：

```sh
PATH=/Users/zhpeng/.nvm/versions/node/v24.18.0/bin:$PATH node /tmp/keeco-p25c-sdk-review.mjs
```

脚本 `/tmp/keeco-p25c-sdk-review.mjs`；输出 `/tmp/keeco-p25c-sdk-review.log`。
全程仅 SDK 公开根入口 API + 内存 Web Streams，没有子进程/网络/PG；这是 SDK 边界探针，不是 P25c 业务互操作验收。

| 探针                                                   | 实际结果                                             | P25c 必须补足的业务责任                                   |
| ------------------------------------------------------ | ---------------------------------------------------- | --------------------------------------------------------- |
| 未 initialize 就请求 session/new                       | 注册 handler 正常返回 sessionId                      | 每连接初始化/认证状态机不能依赖 SDK 自动挡住              |
| 同 session 同文本同时发两个 prompt                     | 两 handler 同时进入，maxActive=2                     | 原子轮次分配与串行/冲突策略由协议服务持久实施             |
| cancellationSignal abort                               | handler.signal 已 aborted，但请求 Promise 未 settled | 协作取消不是 timeout；明确最终响应/超时关闭/unknown       |
| connection.close + await closed                        | 两个 handler 仍在 gate 内，active=2                  | 连接关闭不是业务/资源 drain，不能提前交付 disposal        |
| 只提供 reject_once option，却返回 selected NOT-OFFERED | SDK 接受 response                                    | 本次 options 成员与权限作用域必须业务端验证               |
| ndJsonStream 没有下游 reader                           | 输入源被读到 EOF（6 pulls）                          | 需有限入口缓冲、处理并发和输出排队，SDK不自带整体背压预算 |
| stdout 一行非JSON后4条合法消息                         | 写出 -32700 parseError，随后4条继续可读              | stdout 污染策略由宿主执行，不能假设SDK自动关闭恶意进程    |

这些都是 SDK 明确或实际提供的通用机制边界；并非建议重写 SDK JSON-RPC。请在 Cordis 插件与被授权宿主边界补策略/生命周期，再通过 SDK 公共 API 传输。
