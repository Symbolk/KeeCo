# P25b 编码任务：Cordis A2A 双向适配插件

P25a review3 已纠正 0.3 方法名与 1.0 body 混用。Codex 独立复跑协议 28 项与容器 11 项通过，重跑官方 SDK 方法探针通过，并核对安装 lock 的 SDK 1.2.0 integrity 与规范锁一致。本卡开始真实适配实现；静态符合性、SDK 同实现回环和独立实现互操作分别验收。

## 所有权与交付

沿用 P25a 原 Claude session，先读 AGENTS、README、architecture、总计划第 3.9/3.10 节、并行清单第 9.2 节及 E01 contract。保留已有改动，不提交、不重置、不改前端、不访问真实配置/凭据/共享 PostgreSQL。

仅写 `packages/protocol-a2a/src/**`、`tests/a2a-protocol.test.ts`、`tests/a2a-recovery.test.ts`、`tests/a2a-plugin.test.ts`、`tests/integration/a2a-interop.test.ts`、`docs/verification/P25b.md`、`docs/verification/P25b-schema.sql`。集成人提供 manifest/tsconfig/依赖，SQL 编号和 bootstrap/API 注册由集成人协调。E01 仍独占 runtime、contracts、agent-platform、identity、model-gateway、collaboration、apps/api 等文件；需要改变端口时在报告列出准确位置与最小变更，不越界、不用类型断言绕过。

## 实现约束

1. 使用精确 `@a2a-js/sdk@1.2.0` 的公共 root/server/client/errors 出口。协议为 A2A 1.0 JSON-RPC，wire 方法 PascalCase。当前不启用 v0_3 translator、Express/gRPC 及其他 transport。保留版本协商/拒绝，未知字段与错误按官方模型；不能自造成功响应。
2. 提供官方 Cordis 插件入口和明确的依赖/资源矩阵。根 Context、进程和监听端口只归 bootstrap；插件提供处理器/客户端服务，消费认证授权、发布解析、Run 服务/仓储、持久关联和批准的 HTTP 连接能力。SDK 类型留在适配包，不进入核心或 browser contracts。领域纯函数可复用。
3. 入站以 `JsonRpcTransportHandler` 包装实现官方 `A2ARequestHandler` 的领域适配器，直接调用真实 `AgentRunService.submit` 和 `RunStore` 查询/事件、实际 cancel。禁止生产使用 SDK DefaultRequestHandler/InMemoryTaskStore 另建执行权威。单 Agent 请求不经要求 2–8 Agent 的协作扇出伪造。Card 从授权可见的已发布安装投影；只声明实现的输入/输出/stream 能力。
4. 身份由服务端认证端口产生，必须明确 transport 主体与本地执行主体的授权映射。客户端 body 的 tenant/contextId/taskId/metadata 不能扩大作用域。每次 submit/get/list/cancel/subscribe 都检查 tenant/workspace/subject、安装/发布及对应资源权限；认证缺失或端口缺失明确拒绝。现有真实 HTTP session 主体可保留真实来源，外部服务主体不伪装成用户或 trusted-local。外联授权与入站资源权限分开。
5. 持久关联只存协议事实，不复制本地 Run 状态机。实现内存与 PG 端口：scope + peer/connection + messageId 的幂等意图/请求摘要、稳定本地提交键、外部 task/context/message 与 local run/call/attempt/generation 对应、card/version/凭据引用和观察游标。JSON-RPC id 不是业务幂等键；同 messageId 不同摘要冲突。并发唯一约束/事务和崩溃窗口可恢复；凭据明文不得落库或日志。
6. 出站实际使用官方 ClientFactory/JsonRpcTransportFactory。每次连接经过批准的 peer/endpoint/credential 端口，禁止跟随任意 Card URL、重定向或远端制品 URL 擅自访问本机/内网；无需真实公网测试。发送前持久意图，已获 remote taskId 后用 GetTask/SubscribeToTask 查证和恢复。超时、断流、401、进程重启不自动重发可能产生副作用的 SendMessage。
7. 网络结果未知必须持久记录不确定性；远端 cancel 请求不等于实际 canceled，SSE 断开不等于取消。只在确有终态时形成对应原 attempt/generation 的回执，旧代次不能推进新 Run。不能将未知结果伪造为 succeeded/failed，也不能用本地 rewind 假装回退远端副作用。未知结果在现有核心 receipt 类型中的接点若未具备，明确列为待集成门禁，保留协议记录而不提交虚假回执。
8. 入站 streaming/blocking/returnImmediately/history 按实际支持实施，首事件和 artifact/status 更新符合 1.0。未接通的 push、extended card、file/data 模式明确不公告并返回规范不支持错误；不得把这些失败路径当业务成功。制品仅通过已有授权端口提供引用，不暴露原始存储路径。
9. dispose 停止准入、abort 本插件请求与观察、移除订阅并等待实际清理；不关闭借用的 PG/RunStore，不用 dispose 代替业务取消，不丢弃持久恢复记录。用真实 Cordis 测试依赖失败、部分初始化失败、重复关闭和保留引用调用拒绝。

## 核心集成门禁

当前 E01 仍在修改生产权威。已有 PrincipalSource、ExecutionTarget kind、服务账号续接和未知 receipt 语义可能不足。先实现本包与真实 Run 服务可复用的适配、持久端口和独占 loopback 测试，再列出逐项接点给集成人协调 E01；不得改核心、使用 `as` 冒充支持、退化到默认放行或宣称 app 已接通。完整 P25b 仍包括实际 bootstrap、核心回执恢复、独立对端和 PG 验收，不能因分批实施从目标删除。

## 验证和报告

- 真实本地 HTTP：官方 SDK client → 本包 server → 真实 AgentRunService/内存 RunStore；本包 client → 独占官方 SDK 对端。确定性的测试模型只能在测试注入，并明确不是生产 Agent/真实供应商证据。
- 双向覆盖成功结果、长任务、错误、严格版本、跨租户/主体 get/cancel 拒绝、同 id 异摘要冲突、并发去重、断流不取消、取消竞争、发送后丢响应不重发、进程重建恢复和旧 generation 回执。HTTP listener 仅测试创建与清理。
- PG 实现和测试先编写，禁止连接共享数据库或应用 migration；根集成人串行验证。内存测试不能代替跨进程/多副本 PG 证明。
- 仅跑本包构建、上述命名测试、定点 eslint/prettier，记录真实退出码；禁全仓 check/全量 Vitest/Docker。tools 类型输出按本任务和在途依赖分清，不以管道末尾成功冒充编译通过。
- `P25b.md` 逐项给真实实现路径、测试命令和边界；记录 SDK/规范版本、对端身份、输入摘要、已验证/待集成/未测。第一里程碑先交双向方法、权限和持久意图，再完成恢复/生命周期。持续实际编码，不停在设计或空接口。
