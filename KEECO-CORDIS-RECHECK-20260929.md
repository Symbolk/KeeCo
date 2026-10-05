> **关闭记录：2026-09-29 22:13，本页 R1—R3 已完成修复、统一验证与本地部署，远程数据库已到 0167。当前交付结论及准确测试结果见 [Cordis 交付状态](KEECO-CORDIS-COMPLETION.md)。以下保留 20:54 的历史审查，不再代表当前发布阻断状态。**

# Cordis 插件体系再次复查（2026-09-29 20:54 Asia/Shanghai）

## 结论

此前部署的 Cordis A01—A05 主链仍有已通过的历史业务验收证据，当前服务存活、就绪、唯一 owner 和活动插件代次正常。但是，最新整仓已接入正在研发的统一 Session，不能把之前的交付状态直接扩展为最新代码全部完成：本次后端构建失败，新 Session 尚未继承用户选定的 Cordis 工具绑定，数据库仍停留在旧交付的 0163。

这是对两个实际版本的区分：运行中的是此前部署；工作区正在增加 US02—US07 等新实现。旧主链没有因为文档里的新计划自动被撤销，也不能替新实现背书。

## 阻断项与研发关闭条件

### R1：最新整仓构建失败（发布阻断）

命令：`npm run build:server`。退出码 2，共 74 条 TypeScript 诊断（诊断数不是独立缺陷数），涉及 10 个文件：

| 文件                                              | 诊断数 |
| ------------------------------------------------- | -----: |
| packages/session/src/admission-memory.ts          |      1 |
| packages/session/src/admission-pg.ts              |      2 |
| packages/session/src/memory.ts                    |     15 |
| packages/session/src/pg.ts                        |     36 |
| packages/session/src/service.ts                   |      3 |
| packages/execution-plane/src/session-advance.ts   |      2 |
| packages/execution-plane/src/session-scheduler.ts |      4 |
| apps/api/src/app.ts                               |      2 |
| apps/api/src/session-events.ts                    |      2 |
| apps/api/src/sessions.ts                          |      7 |

具体包括未收窄的 undefined、exactOptionalPropertyTypes 不匹配、SessionTenantScope 缺少 workspaceId、修改 readonly 统计字段、非法 const assertion，以及 @keeco/session 工作区解析失败。本机 node_modules/@keeco/session 尚不存在，但 workspace package、依赖声明及 tsconfig 引用已经加入。

关闭条件：完成工作区依赖联接；按契约处理可空字段及租户/工作区作用域，不能靠移除严格检查通过；修正只读统计和断言；冻结源码后统一构建通过。证据：`.local/verification-cordis-recheck-20260929/build-server.log`。构建可能生成部分 dist，该目录本次结果不具备可发布资格。

### R2：新 Session 未继承 Cordis 选择与封存绑定（业务切换阻断）

`apps/api/src/sessions.ts:95` 的 preflight 和 `:107` 的 submitRun 只传固定 nativeTools；未向 AgentRunService 传递用户的 installationId/controlVersion/operations 选择。preflight 成功后只返回 ok，未保留已解析的 executionBinding。`app.ts:4346` 装配的新 SessionService 当前只注入 Office 和宿主内置工具集合。

这与旧助手路径已有的 `resolveSessionPlugins`、`assistant_inputs.execution_binding` 是不同入口。旧助手可用不能证明新 Session 在 UI 切换后仍能使用相同授权的原生插件。

关闭条件：把插件选择纳入新 Session 输入契约和幂等摘要；受理时封存授权；排队、恢复、继续和 steer 明确复用/更新绑定规则；通过共享的绑定解析及派发再校验，不再造注册表。补充新 Session 的选择工具执行、未选不授权、跨租户拒绝、排队绑定独立、升级旧绑定拒绝及重启恢复验收。该问题是静态确认的缺少接线，本次未运行失败构建下的后端来冒充动态证明。

### R3：新 Session 代码与部署 schema 尚未切换（部署阻断）

远程 tlaic-dev 最高迁移为 0163；源码已增加 0164_unified_sessions.sql 和 0165_session_delegations.sql。`app.ts:4343` 在有数据库时装配新 Session 服务，`runtime-admission.ts:30` 启动守卫仍只要求 0161—0163。即使先解决编译，也不能直接以 0163 数据库启动这套新接线并宣布业务可用。

关闭条件：按 US12—US14 的迁移/冻结/统一验证阶段完成备份、迁移、所启用功能对应的启动前 schema 检查及冷启动验收。不得为了本次审查直接迁移仍在研发的 Session 表。本次没有重启服务、修改业务数据或应用新迁移。

## 当前完成情况

| 范围                                                                   | 判断                                                                                                                            |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 已部署 Cordis 安装、配置、启停、版本升级/回滚、治理模型、工具/事件贡献 | 前次闭环验收已通过；本次服务状态复核正常，未重新执行全部后端业务验收                                                            |
| 旧默认助手 / 发布 Agent / Workflow 的 Cordis 适配                      | 有前次完整 API 业务链证据；相关旧代码不等于新 Session 已适配                                                                    |
| 当前前端选择器、安装版本操作、会话 reducer                             | 本次 3 文件、18 条测试通过，无跳过                                                                                              |
| 最新统一 Session 接入及整仓发布                                        | 未完成，R1—R3 阻断                                                                                                              |
| 插件供给                                                               | 业务数据库现有启用安装为 keeco-office 1.1.0 和 text-tools 1.0.0；内部 Cordis 组件数、示例包数、测试包数不能替代实际业务插件供给 |
| 全产品统一验收                                                         | 未完成；前次剩余 2 后端 / 12 前端失败和 75 后端跳过不是本次重新验证的结果，仍需最终冻结后统一收口                               |

## 本次证据和检查范围

- 对前次记录的 42 个文件比对摘要：app.ts 在之后发生变化；这不是全仓文件变更统计。其修改时间晚于本次检查前的 app.js 构建时间。
- 后端重新构建失败，因此停止后续后端业务复跑，不使用陈旧 dist 的通过结果。
- 前端定向：18/18 通过，见 `.local/verification-cordis-recheck-20260929/client.json`。
- 实际服务：/health/live 和 /health/ready HTTP 200，ready=true、database=ready；数据库一个 admission owner；原生关联一个 active、一个 released。
- 远程安装与迁移的只读快照：`.local/verification-cordis-recheck-20260929/deployment.json`。
- 本轮没有修改业务源码，没有把研发中的统一 Session 部署到本地服务。检查结果仅适用于此刻的源码快照；研发继续后需以新证据更新。
