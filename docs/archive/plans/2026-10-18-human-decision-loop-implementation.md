# 人工决策闭环与后续决策点清单

日期：2026-10-18。本文区分已实现能力与下一步建议。

## 已实现范围

当前 personal-local / SQLite 的原生 Harness 会话任务支持两个人工决策点：

| 决策点                  | 触发位置                                         | 可选动作                                                                             |
| ----------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------ |
| `agent.turn.complete`   | 模型结束、工具结果收齐且没有工具自身的等待协议时 | 确认完成、继续检查和执行、停止本任务                                                 |
| `agent.failure.recover` | 模型失败或已记录的工具失败之后                   | 模型：保留失败并结束、停止；只有原宿主允许重试才出现重试。工具：调整方案后继续、停止 |

会话输入区域和智能体调试会话增加“决策方式”及待决策卡片。会话所有者可分别将完成判断、失败恢复设为“由我决定”，默认仍按现有规则处理。设置带 revision，影响后续新任务；已经开始的任务保留已封存的 provider、版本、模式及继续次数上限。修改设置不要求移除、重新选择插件。

卡片显示保存的结果/失败信息、有效期、有限候选和处理历史。答复保存后显示恢复中。前端仅回传 decision ID、请求摘要和选项，不能指定答复者或任意执行命令。工具失败后的“继续”是重新规划，不能重新派发已保存的工具调用；结果未知的外部副作用仍受原回执与结算规则约束。

这次没有接入云端 PostgreSQL 人工决策收件箱，也没有启用其他旧执行器的人工闭环。未提供端点的宿主隐藏该面板。可训练模型、LLM 和 Jev 继续使用上一阶段的 provider 扩展接口，本次未增加外部推理调用。

## 状态与持久化

1. `ctx.decision` 先在原运行日志中保存绑定、请求、摘要和候选；人工 provider 使用同一后端 UUID v7 决策 ID 写入 SQLite 收件箱，返回 pending。
2. 循环记录 `waiting-decision`。原用户输入保持未处理；编排器在日志同步后释放 Agent、执行槽和写者租约，不将空闲当成成功。
3. HTTP 答复通过权限校验和条件更新落盘，状态变为 answered。这一行同时作为持久唤醒记录：立即尝试恢复；启动时和每两秒扫描补偿遗漏的唤醒。重复唤醒由既有运行认领和写者租约收敛。
4. 恢复时重新验证任务和资源权限，读取原决策及已保存答复。追加 `decision/settled`，完成原输入或恢复原输入的处理责任，并记录 `decision/applied`。不会再次写入同一回合的 `turn/end`，也不会为读取答复再次请求模型。
5. 完成直接结算原任务；继续/重新规划/允许的重试进入下一轮。停止、保留失败、过期、输入失效以及继续次数耗尽都会保留失败结果，不能被先前成功的模型回执覆盖。循环继续次数上限为 10，执行时仍受当前权限、调用预算与期限约束。

SQLite 表：`human_decision_preferences` 保存会话策略及修订；`human_decision_requests` 保存请求快照、候选、规范账号 ID、输入序号、答复及状态。执行采用事实仍由 Harness 日志负责，收件箱不替代原运行账本。

人工等待有效期为 24 小时，但不会延长 Run 自身已有的执行期限。过期或新增输入会使旧问题失效；界面必须重新读取当前状态，不能把旧答案套给新输入。关闭页面不影响保存，进程退出后的恢复由 SQLite 记录和原运行日志驱动。

## 权限边界

- 认证入口取得 `accountId`；通过后端身份关系核对当前成员 userId 与唯一有效统一账号。成员 ID、会话 ID 不能代替账号 ID。
- 仅原任务发起账号可以答复它的决策。会话可见性、有效成员关系、任务状态、资源授权、stop epoch、输入序号、候选和摘要均须匹配；其他成员不能仅因能看会话就代答。
- 同一账号对相同决策的相同答复幂等返回；不同答复冲突，不覆盖第一次记录。答复记录包含规范账号 ID 和服务端时间。
- 答复保存后、恢复执行前仍再次校验权限。插件停用、provider 版本缺失或资源撤权不会因已有人工答复而被绕过。
- 人工选择只能在合法候选中决定，不能扩展工具权限、恢复被禁用模型、增加预算或把未知副作用认定为成功。

## 实现入口

- 核心：`packages/harness/src/runtime/decision.ts`、`decision-loop.ts`、`sessions.ts`。
- 生命周期与输入恢复：`packages/execution-plane/src/harness/runs.ts`、`run-orchestrator.ts`、`bootstrap.ts`。
- 本地收件箱与授权：`packages/plugin-platform/src/human-decisions-sqlite.ts`。
- API 与装配：`apps/api/src/human-decisions.ts`、`local-entry.ts`。
- UI：`src/client/app/genui/HumanDecisionPanel.tsx`，挂接普通会话和调试会话。
- 验证：`tests/human-decisions.test.ts`、`src/client/app/genui/HumanDecisionPanel.test.tsx`，以及原生恢复、本地编排器和 SQLite 账本的回归测试。

测试全部使用临时 SQLite 文件或内存端口，结束时清理；不写日常数据库、附件目录或账号配置。本轮验证：9 个后端测试文件共 121 项通过（人工决策新增 20 项），界面测试 5 项通过；API 构建、客户端及新增测试类型检查、相关 ESLint 与架构边界检查通过。未运行全仓全部测试或日常数据库上的浏览器验收。

## 系统内可扩展的决策点

以下除前两项外均为建议，尚未统一接入 `ctx.decision`。名称为候选接口名，不能当作现有 API。

| 建议决策点                   | 现有接入位置和职责                                                                       | 选择空间                                    | 适合的模式与优先级                                                                            |
| ---------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `agent.turn.complete`        | `harness/src/runtime/decision-loop.ts` 的完成检查                                        | 完成 / 继续 / 停止                          | **已接入规则和人工**；后续适合验收模型、Jev，先观察错误完成率                                 |
| `agent.failure.recover`      | 同文件和 `agent-loop.ts` 的模型、工具失败分支                                            | 允许的重试 / 重新规划 / 结束 / 停止         | **已接入规则和人工**；后续训练故障分类与恢复建议                                              |
| `agent.step.enter`           | `harness/src/runtime/agent-loop.ts::preStep`，现有 `agent/pre-step` 钩子                 | 进入 / 补充信息 / 停止                      | P1；规则先行，高歧义时人工，模型只判断信息是否足够                                            |
| `agent.action.select`        | `harness/src/runtime/agent-loop.ts` 工具执行计划，`harness/src/runtime/tools.ts`         | 执行一个合法候选方案 / 重新规划 / 请求澄清  | P1；LLM/Jev 适合方案比较；需要先显式产生候选，不能直接裁掉模型工具调用而留下缺失 tool-result  |
| `agent.tool.risk-review`     | `execution-plane/src/harness/approval.ts` 及既有 Run 工具审批端口                        | 继续现有审批流程 / 缩小操作 / 拒绝          | P1；规则 + 人工。引用原审批记录，不建立另一份能绕过审批的授权真相                             |
| `model.route.select`         | `model-gateway/src/resolver.ts` 的已授权模型、路由候选选择                               | 合规候选中的质量、成本、延迟折中            | P1；先规则/离线排序，再可训练模型；封存之后不能静默更换 provider 或外发目标                   |
| `context.compaction.select`  | `execution-plane/src/session-auto-compaction.ts::sessionCompactionPlan`                  | 保留 / 压缩 / 推迟                          | P1；阈值规则 + 压缩质量判断。保留最新完整回合、来源及未完成事项，不能抹掉未决人工决策         |
| `context.evidence.select`    | `execution-plane/src/harness/context.ts` 和记忆上下文装配                                | 哪些已授权材料进入本轮、排序和长度          | P2；检索排序模型/可训练模型适合；只从已有权限范围内选取                                       |
| `memory.write.review`        | `plugins/src/builtin/memory/engine/src/core-memory.ts::write`、`memory/write-context.ts` | 保存 / 更新 / 暂不保存 / 请求确认           | P2；个人先行，人工纠正作为独立标签；记忆所属范围、敏感性和历史修订仍由原服务控制              |
| `agent.delegation.select`    | `plugins/src/builtin/sessions/service/src/delegation-initiator.ts::delegate`             | 自行处理 / 指定已授权智能体 / 拆分方案      | P2；规则 + 模型，跨边界委托可人工确认；授权栅栏、预算、截止时间和取消协议继续由委托域负责     |
| `workflow.branch.select`     | `execution-plane/src/harness/workflow-runtime.ts` 的 IntentDetector 分支映射             | 声明过的分支 / 明确默认分支 / 人工选择      | P2；Jev/分类模型适合有限分支。固定工作流条件仍保持确定性，不能任意生成节点或跳过依赖          |
| `artifact.adoption.review`   | `execution-plane/src/optimization-platform.ts::adopt`、creator runtime 的 reviewChoice   | 采用 / 保留旧版 / 继续完善                  | P2；先适配现有人工审阅；发布、版本切换及权限校验由原业务域执行                                |
| `session.destination.select` | `plugins/src/builtin/sessions/intent-router/src/index.ts`                                | 已授权会话/项目候选 / 新建提案 / 留在原会话 | P3；先统一已有人工候选和过期逻辑；不能推断个人/企业工作空间，也不能把导航选择当作发送消息授权 |

推进建议：先稳定当前两个闭环和标签质量，再做行动前检查、行动候选选择、模型路由和上下文压缩。不要一开始把每个条件分支都改成模型决策；只有存在多种合法动作、可保存当时证据、可定义结果指标的地方，才值得新增决策点。

训练数据应区分“模型建议”“用户选择”“实际执行”“后验结果”；人工选择不是正确性的自动证明。按账号及资源范围授权采样，不把企业资源使用视为授权上传整段个人会话或全部记忆。授权、身份解析、凭据解密、幂等写入、预算和写者栅栏始终是确定性执行约束。
