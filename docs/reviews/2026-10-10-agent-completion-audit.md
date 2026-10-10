# 智能体研发完成情况审查 — 2026-10-10

> 后续修复与复验见 [2026-10-10 智能体审查修复记录](2026-10-10-agent-audit-fixes.md)。以下为修复前的审查快照。

## 结论

当前状态是：**基础架构已接入，多个能力有新增实现，但尚未达到完整研发方案的验收标准。** 不能将 T0–T9 标记为全部完成，也不能声称已经保证调试不影响正常调用。

本次检查的是当前工作区（包含未提交和未跟踪文件），基准 HEAD 为 `9218c833`。没有修改产品实现；以下区分代码缺陷、产品缺口和测试/环境问题。没有执行真实供应商调用或外部写操作。

## 具体发现（按优先级）

### F1 [P1] 编辑页的 Hook 位于提前返回之后，加载完成即可能崩溃

位置：`src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx:2779`；提前返回位于 1798、1811、1826 行附近。

`resolveDebugPluginSelections = useCallback(...)` 在 loading/error 等分支返回之后。初次加载不执行此 Hook，查询完成的下一次渲染执行它，违反 Hook 顺序规则。此次前端测试实际出现 `Rendered more hooks than during the previous render`，AgentWorkbenchPage 46 个用例失败。

影响：进入既有 Agent 编辑页或工作流工作台时，可能直接进入错误边界，无法继续保存、调试或发布。应将 Hook 移到所有条件返回之前，并使用可空状态安全读取，或者改成不增加 Hook 的适配函数。

### F2 [P1] HTTP 连接器未强制绑定凭据使用域，模型可将 token 发往其他公网服务

位置：`packages/execution-plane/src/http-request-connector.ts:184`、`:225`、`:243`。

连接账号仅要求 accessToken；audience 可缺省。调用时只有存在 audience 才限制目标 origin，而每次请求都会添加 `Authorization: Bearer <token>`。因此创建一个没有 audience 的授权后，模型提供任意通过公网校验的 HTTPS URL，即可使服务端携带同一 token 请求该地址。SSRF 私网拦截不能防止凭据被发给任意公网收件方。

影响：一份账号授权被扩大成任意目标的凭据转发能力。应在连接时强制明确服务 origin/允许列表，调用时始终校验；历史缺失 audience 的记录必须拒绝调用并要求补齐授权。此发现来自静态数据流检查，没有向任何第三方发送凭据。

### F3 [P1] 工作流子任务只接通调试，正式 Agent 无法使用相同能力

位置：`packages/agent-runtime/src/execution/authority.ts:1118`；配套测试 `tests/agent-session-debug.test.ts:2059`。

`workflowTaskRefusal` 明确拒绝任何没有 `agentDebug` 的 `workflow.task` 绑定；创建该工具的解析路径也只在调试分支调用。现有测试甚至将“正式绑定不能携带 workflow.task”作为预期。

影响：调试中可用的关联工作流不能按同样方式用于正式 Agent，违背共享执行语义的目标。不能通过简单删掉拒绝条件修复；需要正式配置同样生成工作流修订 pin，再使用同一撤销和派发校验。

### F4 [P1] 默认配置没有为正常任务保留调试之外的执行容量

位置：`packages/config/src/index.ts:148`、`:155`，`packages/agent-runtime/src/service.ts:397`。

调试 attempts/runs 两项限制均默认 null；运行器将缺省调试 attempts 解释为 Infinity。此次只读加载日常配置得到：`maxConcurrentAttempts=1`、`maxConcurrentDebugAttempts=null`、`maxConcurrentDebugRuns=null`。这意味着同一执行服务的唯一槽位可以被调试占据，没有默认正常任务保留容量。即使启用调试限制，配置也未要求其小于总容量。

影响：配置快照隔离已存在，但资源隔离并未默认成立。需要有明确的保留容量或分离调试执行池，并在总容量为 1 时定义可实施的隔离方式；还需验证供应商预算和多进程合计限制，不能用进程内计数代替全局隔离证明。

### F5 [P2] 调试并发配额是先计数后接纳，并发请求可突破上限

位置：`packages/execution-plane/src/session-run-port.ts:406`。

预检调用 `countActiveDebugRuns` 后比较上限，没有同时预留名额或与后续运行创建串行化。多个标签页或多个请求可同时读到相同未满计数，然后分别成功接纳；已接纳但尚未产生 run 的输入也不计入活动 run。

影响：有限配额不能作为硬约束。需要数据库事务中的配额预留/释放或等价原子机制，覆盖接纳失败、重试、崩溃恢复，并增加并发接纳测试。

### F6 [P2] 未保存的工作流选择没有进入调试快照，页面配置与实际执行可能不同

位置：`src/client/shared/authoring/agentWorkflow/components/AgentDebugSession.tsx:23`、`apps/api/src/agent-session-debug.ts:49`、`packages/execution-plane/src/agent-session-debug.ts:236`。

父组件传入 `effectiveBoundWorkflowId`，但 AgentDebugSession 没有读取/转交该属性。快照 API 只接收 agentId/spec/pluginSelections；后端使用已保存 Agent 上的 boundWorkflowId。工作流现在又已经改为随表单显式保存。

复现场景：已保存关联 A，页面改选 B 或移除后不保存，直接调试；实际快照仍固定 A。应让未保存关联也进入经过权限校验的完整快照，或者明确阻止调试并要求先保存，不能声称每轮采用完整当前草稿。

### F7 [P2] 连接器只有 Session/服务端模块，尚未形成 Agent 配置闭环

位置：`src/client/shared/authoring/agentWorkflow/components/PluginConfigSection.tsx:710`，以及 AgentSpec/调试入口。

创建页仍显示“独立账号连接器尚未接入智能体运行”“暂不支持独立绑定”；AgentSpec 没有相应授权引用配置，调试接纳仍禁止额外 connectors。新增 connector authorization、HTTP 适配器和普通 Session 工具解析，并不等于 Agent 的连接器绑定已完成。

需要补账号选择、配置保存、快照/正式解析、撤销反馈和统一工具执行。T6 应标为“服务端部分实现，Agent 产品入口未完成”。

### F8 [P2] 新连接器授权身份带业务前缀，违反项目 UUID v7 硬约束

位置：`packages/credentials/src/connectors.ts:311`；`packages/contracts/src/session-connectors.ts:25` 和 `apps/api/src/connectors.ts:30` 附近。

新 authorizationId 使用 `ca-${newEntityId()}`，并在 API/绑定中作为授权记录身份传递；契约还要求以字母开头，标准 UUID 反而不能直接使用。这不是仅内部 credential key 的别名，而是公开引用的授权身份。

应以原始 UUID v7 作为 authorizationId；存储命名空间前缀保留在内部 key 层。若已有记录，需要保留旧引用解析并迁移，不能直接破坏历史授权和执行绑定。

### F9 [P2] 统一验收脚本包含非临时 schema 的清表测试，且浏览器步骤不会自动完成验收

位置：`tests/agent-platform.test.ts:495`、`:498`；`scripts/acceptance/agent-development-unified-verification.sh:76`、`:95`。

agent-platform 的 PG 用例直接使用 `.local/test-database.yaml` 指定 schema，随后 TRUNCATE 多张表，没有为每轮创建临时 schema。统一脚本将它纳入自动流程，不符合当前验收约定。此次该分支在迁移摘要校验阶段全部失败，尚未到达 TRUNCATE；不要为了“让测试绿”直接修补共享测试 schema 后原样重跑。

浏览器脚本本身是等待人工联调的常驻服务器，统一脚本直接等待它结束，既不会自动操作 UI，也不能仅凭进程正常退出证明浏览器场景通过。需要独立、可退出且有断言的验收驱动，并在最终结果中区分启动成功与场景通过。

## 本次重新执行的验证

| 检查                 | 结果                          | 解释                                            |
| -------------------- | ----------------------------- | ----------------------------------------------- |
| API TypeScript build | 通过                          | 不代表运行服务已启动或行为正确                  |
| 客户端类型检查       | 通过                          | 未发现 Hook 顺序问题属于类型检查正常边界        |
| 后端 11 组           | 242 通过 / 33 失败，共 275 项 | 6 组失败，5 组通过                              |
| 前端 6 组            | 87 通过 / 46 失败，共 133 项  | 失败集中在 AgentWorkbenchPage，已复现 Hook 错误 |
| git diff --check     | 通过                          | 仅空白格式检查                                  |
| 日常 8080 页面       | HTTP 502                      | 4310 无法连接；不能做当前日常环境产品验收       |
| 开发管理进程目录     | 当前 KeeCo 工作区             | 使用 scripts/dev.ts，没有证据表明切换到发布快照 |

后端失败分类：

- agent-platform：12 项失败于既有测试 schema 的 `0204_community_model_asset_reference.sql` 迁移摘要不一致，未进入业务断言。
- workflow-task-subtasks.pg：5 项失败于 fixture 创建模型修订时的 tenant 外键，未进入完整子任务执行；本次临时 `wf_task_*` schema 已清理，复核剩余为 0。
- a2a-lifecycle：5 项失败，涉及测试调用正式解析时未允许 graph 等问题；不能仅据此认定生产 A2A 代码一定错误，但也不能作为完成证据。
- connector-authorization：5 项失败，涉及错误分类、撤销/过期执行断言及 DNS 环境；需逐项区分 fixture 与实现，不能宣称撤销传播已通过。
- sandbox-execution：3 项失败，执行成功与审批等待断言未满足；不能宣称真实沙箱调试已验收。
- workflow-task-target：3 项失败，重复派发、数量限制及取消断言未满足；需定位，不能宣称工作流完整闭环已验收。

五组基础绑定与 Session 测试通过，说明先前建立的隔离基础仍有回归证据；这不覆盖新增能力的全部执行行为，也不证明资源争用隔离。

日志保留在本机 `/tmp/keeco-agent-review-{build,client,tests,ui,lint}.log`。此次没有启动额外浏览器验收服务器、没有修改日常配置或迁移，没有测试真实外部写操作。非临时 schema 测试入口需要先修正，再补跑数据库回归。

## 按研发方案核对完成情况

| 任务                 | 当前状态               | 主要证据 / 未完成部分                                                                 |
| -------------------- | ---------------------- | ------------------------------------------------------------------------------------- |
| T0 环境与正式基线    | 未完成                 | 开发进程目录正确，但 8080/4310 不可用；新增正式能力验收未通过                         |
| T1 保存与个人使用    | 部分实现，有阻塞       | 显式保存、工作流/头像原子字段、自用操作已有代码；编辑页 Hook 崩溃，PG 验收未成立      |
| T2 完整配置解析      | 部分实现               | 插件 seals、快照 authority digest、执行租约已接入；工作流草稿选择丢失，正式能力不对称 |
| T3 插件/MCP          | 部分实现，待全链路验收 | 快照解析与发布选择复用已存在；无本次真实工具组合验收证据                              |
| T4 工作流            | 部分实现               | 子任务 target、pin、迁移已有；仅调试可绑定，单元/PG 集成均有失败                      |
| T5 Sandbox           | 部分实现，未验收       | 执行目标与 lane 接线存在；3 项端到端断言失败，未证明无宿主降级及完整审批              |
| T6 连接器            | 服务端部分实现         | Agent UI/配置未接通；凭据目标约束与身份策略需修复，5 项测试失败                       |
| T7 自用/发布/A2A     | 部分实现，未验收       | audience 分离、个人激活、A2A 停用相关实现已有；5 项测试失败，UI 受 F1 阻塞            |
| T8 调试资源/共享会话 | 部分实现               | 历史、附件、配额接口、快照清理/租约已增加；默认无资源隔离，配额竞争条件尚在           |
| T9 全量验收          | 未通过                 | 测试失败、验收脚本隔离不足、日常服务不可用、缺真实供应商和资源验收                    |

不提供单一“完成百分比”：已有文件数量与产品闭环完成度不等价。

## 修复顺序建议

1. 先修 F1 页面崩溃与 F2 凭据目标约束；同时恢复可验收的开发环境。
2. 补齐正式与调试的工作流配置/解析一致性（F3、F6），明确正常任务资源隔离（F4、F5）。
3. 完成连接器 Agent 绑定并修正身份契约（F7、F8）。
4. 修正隔离测试入口与 fixture，再处理剩余执行断言失败，最后做真实模型和测试资源验收。

未修复和复验前，建议状态维持“研发中 / 未通过验收”，不要继续用旧版 159/191 全通过记录代表当前工作区。
