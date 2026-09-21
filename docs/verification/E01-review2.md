# E01 第二轮中途审查

继续同一 E01 实现，保留全部已有代码及第一轮要求。以下三项来自当前代码和独立行为复现，不代表其余内容已通过。

1. **目标约束在实际 execute 处仍被绕过。** `selectExecutionTarget` 正确挑选 sandbox 并写入 claim，但 `dispatchAll` 随后仍用 `targets.find(candidate => candidate.canExecute(...))`。Codex 以两个支持 model.generate 的纯内存目标（local 在前，sandbox 在后），绑定 deploymentTarget=sandbox、sandboxProvider=sandbox-review，submit 后 dispatchAll(1)，实际结果为 `actual=local-review, claimed=sandbox-review`。必须按 claim 的目标 ID/kind 选择执行者，并复验其能力与要求；记录、授权、能力版本、副作用分类、execute 都须对应同一目标。不能仅修模型专例或测试预期。补两个相同能力目标、相反注册顺序与目标丢失/不匹配反例。
2. **主体范围仍误用数据库 row-id 校验。** config 的 tenantId 默认是 `local`，契约 tenantId/workspaceId 允许长度 1..128；`buildExecutionBinding` 仍用最短 6 且受字符限制的 ROW_ID 校验 principal.tenantId/workspaceId，生产默认配置无法构建 binding。复用各自域的真实 schema，不能改变用户配置或静默改名。第一轮模型 identifier/旧别名也须按领域实际约束检查，不能新造更窄的规则。
3. **模型客户端配置回归。** `createDatabaseModelClient` 重构为调用 `createBoundModelClient({binding, credentials})` 时漏传原有 timeoutMs/maxTokens，调用者设置被静默丢弃。保留选项并用回环模型服务器核对发出的 max_tokens 和超时行为；不得调用真实模型。新 bound client 是否保持同一次解析与纯凭据轮换的语义也要有行为证据。

继续完整任务卡和 E01-review.md，不止修以上三处。Codex 运行集成门禁；你只跑独立内存/回环定向测试，勿碰共享 PG、前端或其他任务文件。
