# 宿主统一上下文预算与独立费用限制

本次延续长任务上下文与记忆系统研发，补齐容量策略从宿主到网关的接线，并修复普通执行路径的费用限制遗漏。没有安装生产 tokenizer，没有采用字节数推断真实 token，也没有改变历史投影或记忆内容。

## 已实现

API `buildApp` 和独立 worker `composeExecutionWorker` 新增宿主选项 `contextBudget`，沿数据库模型目录调用链传递到普通 Run、原生 Harness 共用的模型客户端、会话 ad-hoc 网关及记忆巩固任务。计数器、超时和输出预留来自宿主，不由模型输出或 HTTP 请求正文选择。

旧 `consolidationCounter` 保留为巩固任务专用兼容入口；提供通用 `contextBudget.counter` 时优先采用通用值。输出预留仅用于容量规划，不写入供应商的 `max_tokens`。显式注入的自定义 `modelClient` 和不走目录的开发适配器不属于本次统一接线范围。

缺少可信计数器时继续保存 `unknown`；普通调用维持兼容行为，自动巩固仍因缺少计数或计量能力而不可用。可信计数证明超限时，Run 失败，trace 记录 `refused` 和 `exceeded`，供应商收到零次请求。规划为 `fits` 并不承诺供应商输出一定落在预留范围内。

另修复 `createGovernedDispatchModelClient` 在 RPM 未配置或为 0 时的提前返回。RPM、TPM 与每日费用限制应独立生效；现在普通执行与 ad-hoc 路径一致。已完成调用保留实际 usage 和账单，已耗尽窗口拒绝后续调用，不重复消耗 token/费用窗口。这仍是既有窗口检查机制，不是并发请求的原子费用预留，也不保证单次请求不会越过剩余额度。

## 验证

隔离 PostgreSQL schema 和本地 HTTP 模拟供应商覆盖：

- 通用计数策略开启/关闭两种配置下，真实 API、原生任务和独立 worker 的运行、个人记忆与经验召回、固定 Skill 指令、usage/trace 对账均通过。
- 会话网关采用相同计数策略；原生与 worker 最终完整指令进入计数器，计数结果与 ContextPack 使用同一输入 digest。
- worker 输入已证明超限时，不发送任何新增供应商请求，且拒绝原因落盘。
- 通用计数器优先于旧巩固计数器；旧 worker 巩固计数器仍可用；未配置计数器的可用性边界保留。
- 普通执行与 ad-hoc 两种客户端，在 RPM 为 null / 0 时分别验证 TPM、费用窗口：首次调用已结算，后两次拒绝，供应商请求和账单均仅一条。

测试计数器返回固定夹具值，只验证接线和策略执行，不代表任何真实模型 tokenizer 的正确性。生产 GLM-5.2 / Qwen3.7-plus 的协议计数、工具模板、缓存及实际 usage 校准尚待完成；本次没有模型质量评测，不报告 token 或费用节省比例。

本次未修改本地运行配置、未迁移共享数据库、未调用真实模型。隔离测试通过不能视为 8080 运行服务已更新。

最终联合回归：8 个测试文件、74 项通过；后端构建、工具/测试 TypeScript、涉及文件 ESLint、格式和 diff 检查通过。架构检查通过，保留既有 plugin-loader YAML 配置基线项。测试文件为 `production-execution-wiring`、`consolidation-runtime.pg`、`context-budget`、`dispatch-model-client`、`model-call-budget`、`consolidation-model`、`p12-tpm-quota`、`p12-spend-cap`。
