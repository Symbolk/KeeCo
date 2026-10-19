# 个人供应商按供应商/模型名调用

## 行为与边界

原网关只解析已登记模型，`zai/glm-5.3` 在个人模型为空时返回 `404 modelhub_not_found`，请求不会到达供应商。

现在原生网关按第一个 `/` 拆分地址，优先匹配当前身份可用成员引用中本人拥有的供应商；`zai/vendor/glm-5.3` 向该供应商发送 `vendor/glm-5.3`。个人供应商不创建隐式模型或路由记录，用量及追踪中的模型目录/路由 ID 为 null，供应商 ID 使用已有权威 UUID。没有个人前缀匹配时保留原模型目录解析，UUID 选择不变；多个本人供应商同名时拒绝歧义，停用或缺失凭据时不回退其他供应商。

权限以受信身份及实时个人供应商所有权为准，不依据名称将其他人的或企业共享供应商变成个人连接。API Key 的模型/端点范围、撤销及过期检查继续生效。发送前与调度等待结束后重复校验，供应商删除、停用、所有权/地址/凭据/限额变化均拒绝旧请求。

继续使用原生传输、RPM、TPM/供应商费用门禁、并发调度、用量和追踪链路。RPM 以供应商为单位，不因更换模型名重置。个人供应商由资源归属判定，不进入平台计费和企业月度预算预留，即使模型已登记、有价格也只记录用量，平台费用为 null。企业供应商保持月度计费。未登记模型没有已验证容量/价格；显式配置的严格 TPM 或供应商自身费用上限不能证明可执行时仍拒绝，不猜测容量/价格或绕过限额。需要使用已有容量/价格的登记模型时，仍可通过目录 UUID 使用原有路由。

个人供应商状态从“已连接”改为“已启用”，页面说明其不代表连通性或模型权限已验证，并给出直接调用格式。

## 验证

- `npm run build:server` 通过。
- `npm run typecheck -w @keeco/client` 通过。
- 9 个定向测试文件，73 个测试通过：`personal-provider-native`、`personal-provider-native-isolated.pg`、`model-native-gateway`、`model-native-transport`、`gateway-key-policy`、`native-stream-billing-final`、`provider-budget-regressions`、`p12-tpm-quota`、`p12-spend-cap`。
- 完整 API 隔离测试通过注册两个合成个人账号、创建个人供应商及真实网关 Key 验证 Messages JSON、SSE 原始字节、count_tokens、上游错误分类、零模型记录、用量/追踪、跨账号拒绝、Key scope/撤销、停用、RPM 429/Retry-After 及不可核验预算拒绝。测试仅使用 `.local/test-database.yaml` 的独立 TEST 数据库，临时 schema、附件目录和独立 cookie，finally 检查 schema/目录删除成功。上游为本地协议替身，不代表真实智谱模型权限已验证。
- 本地 4310 API 工作目录为当前 KeeCo 工作区，5173 为工作区 `src/client`；8080 返回 Vite 页面，`/health/ready` 返回 ready。未变更运行配置或切换检出目录。
- `tsc -p tsconfig.tools.json --noEmit` 未全绿：报告 68 处其他模块/测试错误，包括 BudgetHost 重复声明、AgentReleaseRecord 缺少 audience、旧测试引用已移除接口等；新增个人供应商文件没有类型诊断。输出保存在本地 `.local/personal-provider-tools-typecheck.log`，不将这次验证声明为全仓通过。

修复已提交，并于 2026-10-14 按 test 验收、合并 master、生产拉取 master 后构建的流程上线。真实 `zai/glm-5.3` 隔离调用返回 200，发布与清理证据见 发布记录（历史文档已清理：`2026-10-14-personal-provider-release.md`）。

## 生产反馈后的补充修复

首轮验收漏掉了已配置企业月度预算的身份，以及网页聊天完整执行链。生产 Claude Code 请求实际被 `billing_price_unavailable` 拒绝；网页发现列表提交的 `personal/供应商UUID/上游模型名` 尚未进入执行准入。首轮小请求成功不能证明这两个入口已完整可用。

本次将个人供应商计费边界与模型目录解耦；网页地址经过实时所有权验证，准入、封存语义摘要、执行前复验及调度统一支持空目录/路由 ID，保留真实供应商 UUID。已封存请求发生归属、地址或限额变化时拒绝。Anthropic 兼容地址没有模型容量接口时，个人聊天使用单次输出额度 8192，容量元数据仍为未知，不据此放行严格 TPM 预留；客户端原生请求继续保留自己的输出参数。修复限额 PATCH 无法清空为 null 及会话拒绝响应未返回 reply 的问题。

新增验收在独立库开启极低企业月度预算，再执行原生 API 与完整网页会话，断言会话成功、零模型记录、零月度预留、零平台费用。单元回归另覆盖有登记模型的个人供应商不计费、企业供应商计费仍生效，以及跨账号和绑定变更拒绝。
