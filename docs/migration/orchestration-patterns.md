# 编排模式逐项映射表（orchestration patterns）

盘点日期：2026-09-18。来源：旧系统只读核查（`TongminLAIC-AI-Platform/plugins/builtin/orchestrator/` 各 `package/plugin.json`、`defaults.json`，`backend/internal/platform/harnessintegration/mode_catalog.go`）与旧前端契约（`src/client/shared/api/runtimeModes.ts`，已导入本工程）。本文件固化 13 种编排模式清单的逐项去向；执行语义的真正实现属 P05/P02 运行侧，本表只承诺**模式描述、目录投影与契约资产**的迁移映射。

## 0. 数量差异的如实标注

工作计划与资产清单写"13 种编排模式"。源码实测：**`plugins/builtin/orchestrator/` 下共 11 个插件目录**——10 个 `*-mode` 各声明 1 个 `runtimeModes` 条目（契约 `harness.orchestrator.v2`，操作 `admit`/`advance`，各带 4 个 JSON schema 资产），外加 `supervisor-router-go`（`examples.*` 键、旧契约 `harness.orchestrator.v1`、无 `runtimeModes` 条目、仅 `advance` 操作）。`plugins/builtin/README.md` 自述"11 个编排插件"，`orchestrator/defaults.json` 首方默认装载清单恰为 10 个 `orchestrator.*` 包。**"13" 在源码中无法复现**，本表按实测 11 项登记（10 个产品模式 + 1 个示例）；若后续在别处发现剩余 2 个模式声明，补登本表。

模式目录在旧系统是**动态装配**：`mode_catalog.go` 从已安装插件包的 `runtimeModes` 条目投影目录项，`Shortcut` 透传为旧前端 `legacyKey`，目录项身份为 `(tenant, user, packageKey, entryKey, entryPlugin, pluginId)` 的摘要。消费面为旧前端 `GET /api/runtime/v1/runtime-modes`（`RuntimeModeCatalog`：revision/defaultId/items，item 含 mechanism、packageKey、providerVersion、available/reasonCode、legacyKey）。

## 1. 逐项映射

| #   | 目录 / 包键                                              | 模式 key（legacyKey）           | 显示名                            | 机制摘要                                             | requiredContracts                           | KeeCo 去向                                                                                                                              |
| --- | -------------------------------------------------------- | ------------------------------- | --------------------------------- | ---------------------------------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `adaptive-mode` / `orchestrator.adaptive`                | `adaptive`（shortcut=adaptive） | ReAct                             | 执行一个动作，读取实际结果后再决定下一步             | `harness.model.v1`、`harness.planner.v1`    | 模式描述注册为目录数据；执行语义 = P05 内层 Run 的"动作→观察→决策"步进循环（默认模式，旧 default=true 保留）                            |
| 2   | `focused-mode` / `orchestrator.focused`                  | `focused`（shortcut=focused）   | 顺序执行                          | 同时只运行一项任务，结束后再启动下一项               | `harness.planner.v1`                        | 目录数据；执行 = 单 attempt 串行调度（协作分支扇出退化为 1）                                                                            |
| 3   | `parallel-mode` / `orchestrator.parallel`                | `parallel`（shortcut=parallel） | 依赖并行                          | 先建立调用依赖图，同时执行已就绪的调用，完成后汇总   | `harness.model.v1`、`harness.tool.v1`       | 目录数据；执行 = P05 分支扇出 + 汇合规则的超集（依赖图就绪调度），工具调用面等 P07/P10                                                  |
| 4   | `planned-mode` / `orchestrator.planned`                  | `planned`（无 shortcut）        | 计划执行                          | 先拆解步骤，再逐项执行和检查；未达标时修订剩余计划   | `harness.model.v1`                          | 目录数据；执行 = 计划/修订 epoch 语义（旧 replan epoch 已在协作基线登记）                                                               |
| 5   | `reflexion-mode` / `orchestrator.reflexion`              | `reflexion`（无 shortcut）      | Reflexion                         | 依据评估反馈总结本次失败原因，再调整下一次尝试       | `harness.model.v1`、`harness.evaluation.v1` | 目录数据；执行依赖评估面（P21），反馈写入下一次 attempt 上下文                                                                          |
| 6   | `review-mode` / `orchestrator.review`                    | `review`（无 shortcut）         | 并行评审                          | 分别检查证据和反例，再综合两份独立意见与未解决的分歧 | `harness.model.v1`                          | 目录数据；执行 = 双分支并行 + 汇合综合（P05 分支编排的特定汇合规则）                                                                    |
| 7   | `rewoo-mode` / `orchestrator.rewoo`                      | `rewoo`（无 shortcut）          | ReWOO                             | 预先列出工具调用及结果引用，依次执行后统一生成答案   | `harness.model.v1`、`harness.tool.v1`       | 目录数据；执行 = 计划式工具调用 + 结果引用槽（状态槽契约已有 `stateContract.slots`），工具面等 P07/P10                                  |
| 8   | `supervisor-router-go` / `examples.supervisor-router-go` | —（无 runtimeModes）            | Supervisor Router Go Orchestrator | 示例：Host 代理协调模型驱动的 Go Cordis 编排器       | —（契约 `harness.orchestrator.v1`）         | **不进入模式目录**：示例资产，P22 建独立资产条目销账；v1 契约不迁移（v2 为唯一编排契约）                                                |
| 9   | `tot-mode` / `orchestrator.tot`                          | `tot`（无 shortcut）            | ToT                               | 生成多个候选方案，评分和剪枝后只执行选定路径         | `harness.model.v1`                          | 目录数据；执行 = 候选扇出 + 评分剪枝（分支编排 + 评估打分，P21 评分面）                                                                 |
| 10  | `verified-mode` / `orchestrator.verified`                | `verified`（无 shortcut）       | 评估与修订                        | 执行后交由已绑定的评估服务验收，依据失败反馈修订     | `harness.model.v1`、`harness.evaluation.v1` | 目录数据；执行 = attempt 产出经评估套件验收（与 P12b 准入证据链同族，P21 落地后接通）                                                   |
| 11  | `workflow-mode` / `orchestrator.workflow`                | `workflow`（无 shortcut）       | 状态机执行                        | 启动已绑定的工作流，按实际状态等待或完成             | `harness.workflow.v1`                       | 目录数据；执行 = 消费 Agent 绑定的工作流指针（`agents.bound_workflow_id`，P12c 批一/批二已落地：编写面 + 绑定对），运行时装配属 P05/P02 |

## 2. 契约与资产映射

- **编排契约**：10 个产品模式统一 `harness.orchestrator.v2`（操作 `admit` / `advance`，各 4 个 JSON schema：`admit.request/response`、`advance.request/response`）。迁移时 schema 资产作为模式注册的校验描述存入数据库（模型/模式目录属数据库而非 YAML 清单——AGENTS.md 既定）；`supervisor-router-go` 的 `harness.orchestrator.v1`（`advance-input/output`、`configuration` 3 个 schema）不迁移。
- **目录投影**：旧 `/api/runtime/v1/runtime-modes` 的 `RuntimeModeCatalog` 形状（revision/defaultId/items/available/reasonCode/legacyKey）在 KeeCo 由模式注册表投影重建；`legacyKey` 仅 `adaptive`/`focused`/`parallel` 三项有值，其余为空——兼容解析逻辑 `selectedRuntimeMode` 已随前端资产导入。
- **requiredContracts 含义**：`harness.model.v1` → P03 模型目录（已落地）；`harness.planner.v1` → P05 计划步进；`harness.tool.v1` → P07/P10 工具面；`harness.evaluation.v1` → P21 评估面；`harness.workflow.v1` → P12c 工作流编写/绑定（已落地）+ P05/P02 工作流运行。目录项 `available=false` + `reasonCode`（旧 `mode_binding_required` 等）按依赖就绪状态投影。
- **不在本表**：各模式的 Go 实现（`internal/`、`cmd/`）属插件资产，P22 登记；执行语义逐项验收在 P05 第三批（"两种不同 Agent 配置经 P05 真正运行"含模式差异）。

## 3. 验收锚点

- 逐项对照：10 个产品模式全部有目录注册记录与 `runtimeModes` 投影，无一项被默认"分支扇出"吞并（对照工作计划 P12 验收条款）。
- `adaptive` 为默认模式（旧 `default: true`），目录投影 `defaultId` 指向其注册项。
- `workflow` 模式可用性以 Agent 绑定工作流为前提（`bound_workflow_id` 非空且指向同租户已准入工作流），否则 `available=false` 且 `reasonCode=mode_binding_required`——与旧行为一致。
- 差异标注：清单"13" vs 实测 11，见第 0 节。
