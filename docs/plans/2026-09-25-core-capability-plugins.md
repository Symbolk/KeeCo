# Cordis 核心能力插件接入

本轮范围来自用户的“第二部”：文档、渠道、预算管理、Agent Loop、Orchestration。沿用官方 Cordis 的 Service、inject、effect 和 Loader 组合；不增加第二套运行时，不扩展 B/C 的自定义协作协议，也不修改原前端。

## 能力与接入位置

| 能力          | Cordis 服务与入口                                                         | 本轮接入                                                                                                                        | 仍有边界                                                                                             |
| ------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Document      | `document`，`@keeco/document` 的 `createDocumentPlugin`                   | 现有版本、proposal、事务、CAS、幂等回执通过作用域端口供 Host、Office、协作资源使用；关闭拒绝新操作并等待已有事务                | 附件和 Host token 仍由应用使用原授权实现装配；插件不拥有数据库池，不撤销历史文档                     |
| Office        | `office`，`createDocumentOfficePlugin`                                    | 主 API Office 声明 `inject: ['document']`；Document 失效时原 Office 停用，恢复后绑定新服务                                      | 每次执行的 Office scope 继续使用受限的显式 Document/附件端口和计算宿主                               |
| 渠道提供者    | `channelRegistry`，`channelRegistryPlugin` + `createChannelAdapterPlugin` | 每个提供者作为独立插件注册、撤销、排空解码与发送；dispatcher 每次发送查询当前注册表                                             | 适配器实现仍在 API transport 层，包只定义中立渠道能力；数据库凭据与身份授权不迁到组合 JSON           |
| 渠道运行      | `channels`，`createChannelsPlugin`                                        | 入口 admission、非重叠 outbox/reconcile 扫描、后台 completion watcher 的清理由插件持有                                          | 持久消息/路由保留重试与恢复；外部消息无法撤回成“未发送”，沿用既有交付语义                            |
| 预算          | `budget`，`createBudgetPlugin`                                            | Run 默认执行边界、租户原子限流、模型与非模型记账、outbox replay 同一生命周期；API/Worker 共用                                   | **未实现货币预算预占、额度分配、结算和余额不足硬拒绝**；RPM 不是金额预算，无定价仍为未知费用而不是零 |
| Agent Loop    | `agentRuns`，`createAgentLoopPlugin`                                      | 强依赖 `agentDriver`、`agentContext`、`budget`；API/Worker 使用同一工厂，执行次数/重试/时限仍由 Run/Call 账本判定               | 兼容性的 `createAgentRunPlugin` 仍可单独装配；没有复制执行循环或新增预算权威                         |
| Orchestration | `orchestration`，`createOrchestrationPlugin`                              | 注入 `agentRuns`，原 Collaboration 的计划、分支、审批、输入、收敛和资源投影原样复用；作用域端口关闭后拒绝新工作并排空已进入操作 | 状态恢复由领域账本驱动，Cordis dispose 不代表任务完成或取消                                          |

## 实际渠道范围

| 提供者   | 现有适配器能力                                | 本轮含义                                                         |
| -------- | --------------------------------------------- | ---------------------------------------------------------------- |
| 飞书     | 事件解码、校验和发送                          | 通过独立 Cordis adapter plugin 装配；凭据缺失仍拒绝              |
| 企业微信 | 事件解密/验证、URL 验证和发送                 | 保留企业微信身份与账户路由规则                                   |
| 微信     | 现有微信服务号/公众号适配器的回调、验证与发送 | 不代表个人微信账号；现有明文模式不验签，不能据此宣称完整安全接入 |
| 钉钉     | 发送                                          | **没有新增入站事件能力**，不能描述为完整双向接入                 |
| Telegram | 现有接收与发送适配器                          | 沿用现有未做 callback 请求认证的限制，不据此宣称安全生产接入     |

测试使用已有本地 transport/HTTP fixture 与测试数据库；本轮没有向真实用户发送渠道消息，也没有使用运营凭据完成外部平台生产联调。

## 组合、卸载与回滚

API profile 增加 Document、Budget、Orchestration、Channel registry/core，以及五个独立 provider entry。注册名表示受信模块，实例 id 仍独立。Agent Loop 沿用 `@keeco/execution-plane/agent-runs` 入口，减少现有组合迁移成本。独立 Worker 复用 Document/Budget/Agent Loop 工厂，仍由 CLI bootstrap 提供根 Context；不强行挂载只有 API 需要的 webhook 与协作入口。

```mermaid
flowchart LR
  D[Document] --> O[Office]
  B[Budget] --> L[Agent Loop]
  C[Agent Context] --> L
  S[Agent Driver] --> L
  L --> R[Orchestration]
  R --> H[Channel ingress and recovery]
  P[Provider plugins] --> G[Channel Registry]
  G --> H
```

插件工厂接收数据库/授权等业务端口；这些活对象不是组合修订数据。组合使用 `createCompositionRevision` 冻结纯数据，再用 `createCompositionPlugin` 挂原生 preset。新旧组合需要用官方 isolate 分开服务作用域，应用在候选准备完成后选择新组合；故障候选卸载后仍可使用原组合。修订恢复只恢复实现与配置，不倒退已写入的 Document、Run、协作或费用数据。

现有 HTTP handler 持有装配时的服务端口。卸载后这些旧引用会拒绝新工作，**本轮没有增加线上 HTTP 自动切换、组合发布数据库或历史代码归档**。要无损发布，应先停止相关入口、排空消费者，再释放提供者；依赖失效时已进入的业务操作可能失败，由原事务/账本保留结果与恢复依据，不能保证外部副作用被回滚。

关闭顺序：渠道停止 admission 与扫描、等待已进入操作并关闭 watcher；停止 Agent 执行 pump；最后一次协作收敛后关闭 Orchestration 与 Agent Loop；Office 等生产者排空后再关闭 Document 与 Budget；最后释放基础设施。资源所有者的 `close()` 是实际排空确认，不能单凭 Fiber dispose 返回推断所有资源已释放。

## 记账修正

模型费用仍通过 `ResilientUsageStore` 写入：主账本失败则持久入 outbox。Budget 的 flusher **直接重放到主账本**，不再重放回 resilient 包装器，防止失败重新入队后被标记已投递。关闭会先停止扫描，再等待模型/非模型在途记账及正在执行的 replay，数据库池由应用最后关闭。

## 验证记录

- 第一轮相关回归：20 文件、195 用例通过。
- 新增 `core-capability-plugins.test.ts`：Document 事务排空/回执保留、租户隔离、Office 依赖失效恢复、单渠道拔插与旧引用拒绝、动态 sender 查找、扫描不重叠/关闭排空、费用 replay 失败保留、原子限流、在途记账排空、真实 Loop/Orchestration 执行及修订恢复、缺 Budget 时不激活。
- `channel-launcher.test.ts` 增加关闭后台轮询测试，保留未完成 Run 给持久恢复。
- 作用域封装保留 `subscribeEvents` 的同步取消函数；新增关闭注销断言，实际 SSE 复测通过。
- lint、架构边界与 TypeScript 检查通过；原始前端 3 份契约快照未变，前端构建通过。
- 独立前端测试：3003 通过、4 个断言失败，另有 1 个 suite 因 Monaco worker 模块加载失败。失败涉及 docs navigation、homepage handoff、MarketPluginDetail 路径和 AgentInputComposer 状态；本轮未改前端源码，也不声称这是经过对照确认的旧基线。
- 全仓格式检查仍报告既有 9 个文件，与上轮日志相同；本轮修改文件已单独格式化。
- 最终 `npm run check`：lint、架构边界、全部 TypeScript 检查通过；后端 **3712 通过、10 失败、32 跳过**（339 文件，533.23 秒）。与上轮 `/tmp/keeco-cordis-core-full-check.log` 的失败用例逐项对照：新增失败 0、解决旧失败 0。新增 11 个行为用例通过。check 因后端旧失败停止，前端测试、前端构建、格式检查已另行执行。
- 旧后端失败仍为 API output.delta 事件断言、API coverage ledger、协作 observations/resources，以及旧插件市场/导入/发布/worker 路由和权威链相关的 6 个用例；没有恢复退役处理器去掩盖失败。
- 修改文件的 Prettier 检查与 `git diff --check` 通过。
- 日志：`/tmp/keeco-capability-full-check-final.log`、`/tmp/keeco-capability-targeted.log`、`/tmp/keeco-capability-sse-regression.log`、`/tmp/keeco-capability-client-tests.log`、`/tmp/keeco-capability-client-build.log`、`/tmp/keeco-capability-frontend-contract.log`、`/tmp/keeco-capability-format.log`。
