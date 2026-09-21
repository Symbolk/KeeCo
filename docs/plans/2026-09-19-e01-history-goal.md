# E01 接续目标：可信多轮历史与远端 unknown 结算

2026-09-19，review7 正常终态后接续；此前 IO 修复由 root 独立审查，不回退。
目标是完整实现 ACP/MCP 需要的 H1 和 R 核心能力并证明真实 Run 行为，不能
只添加接口或留给协议包自行伪造历史/回执。先读 README、architecture、AGENTS、
[ACP 核心集成方案](2026-09-19-acp-core-integration.md) 第 2、6、7、8 节。

## 所有权与依赖

E01 保留 H1/R 需要的 agent-runtime `service.ts`、`context.ts`、
`execution/{history,resolver,binding,target,plugin-target}.ts`、domain/state、store port/memory/pg、
index、必要 contracts 回执 schema；新增/现有对应 history、receipt、runtime
命名测试及 fixtures，候选 SQL 写 `docs/verification/E01-history-schema.sql`，
报告 `docs/verification/E01-history.md`。原则上不改 API 大图；必要的现有执行
适配类型兼容修改须列清，不能碰其他 writer 的新薄适配。

前置修复仍保留 review7 的 skills/instruction、artifacts 字节 owner、相关
API execution-binding/skill 适配及五个对应测试窗口；按
[独立反例](../verification/E01-review7-independent.md) 修实际 proof/open/close
取消边界后顺序完成 H1/R。不能以只修改测试或描述限制代替修复。

**已释放给 Cursor 的 P07-L 窗口不再属于 E01：** execution/isolated.ts、新增
process-host/sandbox-policy/process-lifecycle/workspace-access/workspace-files/
workspace-terminals.ts 及其命名测试/fixtures。Cursor 不改 index、service、
store、contracts、target，不构建共享 runtime/dist；E01 可包级构建。
其他 identity、Office、imports、protocol-*、model-gateway 由其 writer 所有。
不要因目录包含在 runtime 中修改别人的文件。

## 必须实现

- RunStore 是历史权威。可信服务器私有 SubmissionContext 携带经复验的
  RunHistoryReference；持久 acceptedHistory，纳入幂等摘要。公开 wire
  RunSubmit 不接受任意客户端 principal/history。scope、owner、源 generation、
  transcript digest、版本、当前撤权逐项验证。
- 精确 scope + idempotencyKey 查找及恢复；禁止限长 list 后搜索。内存/PG
  语义一致，旧记录空历史兼容，候选新迁移向前追加，不改历史 SQL。
- 模型实际收到原始 user/assistant/tool 角色和 toolCalls/toolCallId；保留
  当前 prompt，不把历史拼成 User:/Assistant: 字符串。第三轮不重复第一轮，
  重开服务恢复相同 references/binding，历史异常不得以空历史成功绕过。
- 读取/load 投影使用同一权威读服务，向 ACP 给可直接使用的具体公开端口。
  当前授权每次复验，不能让协议展示缓存变成执行依据。source provenance
  扩展若必要必须表达真实可信认证，不把远端服务主体伪装 http-session。
- ExecutionReceipt / Attempt 结算明确支持 external-unknown。网络断开、
  超时或发送后无终态证据不能伪 failed 导致重试；相同 attempt 重投不得发第二次。
  保持 F2 旧代次归档和 F3 回退屏障，迟到真实结果的接收/推进分离。
  不建通用协议框架；A2A/ACP/MCP 仅消费中性回执和现有领域执行 target。
- 真实 AgentRunService + recording model 做至少三轮：第一轮工具调用与
  工具结果、第二轮原角色保留、第三轮无重复；同 key 异历史冲突、越权、
  撤权、漂移、恢复窗口、unknown 不重发、旧代次迟到回执有行为证据。
- 编写真实 PG 用例交 root 串行运行；自己限定内存/回环、包级 tsc、lint、
  format 与受影响现有回归，自主修到通过，不跑 PG/全仓 check。

尽早把实际公开端口和数据形状写到报告，便于 ACP 当前 writer 对接；未实现
不得声称生产已接好。不要只给端口计划结束，也不等待逐步批准常规实现。
服务账号来自 P01c，缺口精确记录；不能另建 key/身份库。Node24 固定 PATH，
不读真实秘密，不提交发布，完整系统迁移范围不缩减。

## 接续补充（12:39）

- 独立报告末尾新增第五个反例：真实 FsBlobStore 在实际关闭 FD 后注入
  fs.close callback EIO，close 仍 resolved。复现脚本与日志在报告末尾。
  自定义 ByteStore close reject 测试不覆盖这个生产错误吞噬点，需一并修复。
- MCP writer 已确认 plugin-target 的 handler 只允许 Record/throw，execute
  把所有返回都记 succeeded、abort throw 记 canceled。R 必须提供明确结果
  判别分支，使 MCP 持久 outcome.record.state=unknown 可以映射真实不确定
  回执；不能把未知塞进普通 JSON output 假成功。具体 MCP 调用已经接受
  InvocationContext + AbortSignal。仅改中性结果契约，不让 runtime import MCP。
