# 第二阶段首批：独立参与者的任务承接与验收

2026-09-25，用户明确要求开始第二阶段。这覆盖原计划中“第一阶段全部验收后才进入第二阶段”的排期限制，不改变第一阶段未完成的事实。

## 本批交付

在已有 collaboration 领域增加持久 work item。协调者分派任务，负责人承接和提交，独立审核人批准或要求修改，协调者最后确认。交接要求新负责人重新承接；依赖任务完成后才可承接。所有修改带 expectedVersion 和 requestKey，任务、幂等回执与已有 collaboration 事件在同一事务提交。旧消息、运行和前端协议保留。

首批入口面向经过认证的人类参与者；成果可引用同协作、同租户/工作区且已成功的既有 Agent 外层 Run，并固定它的版本。引用只表示证据来源，不表示任务完成，也不会重新执行模型。首批不允许客户端冒充 Agent 提交审核；机器参与者独立凭据与自动派发为后续切片。

已有邀请状态不能直接取得新工作流写权限，增加本人接受邀请操作。旧接口对 invited 的既有行为不在本批改变。新任务的负责人和审核人必须是不同的有效人类参与者，协调者不得确认自己产出或自己审核的成果；observer 只能读取。协调和确认限 collaboration 范围的 owner/coordinator，任务/计划范围角色不获得空间管理权。

## 结构与取舍

- 复用原 collaboration 存储和事件日志；不使用进程内 Cordis 事件作为持久协调权威。
- 独立 work item 记录职责/验收；复用既有 Run 作为执行证据。直接扩展 OuterRun 状态会混淆执行成功与人工验收，故不采用。
- 浏览器安全的请求/响应 schema 放 contracts；业务转换留 collaboration；Cordis 服务宿主放 execution-plane，由应用入口装配。只新增 `/api/v1/*` 路由。
- PostgreSQL 提供跨实例恢复、事务 CAS、去重和成员撤权序列化；内存实现用于本地/单元测试，不能作为跨进程恢复证据。
- 成果为有界说明及可选 Run 版本引用，历史提交与审核记入事件和回执。Document/附件合并、跨设备接管、外部 Agent、自动重分派及标准协议不在本批实现。

## 验收

覆盖完整分派→承接→提交→修改→重交→审核→确认，分派者/生产者/审核者权限差异，交接与依赖等待，已撤权/未接受邀请/跨租户拒绝，同版本并发只成功一次，重复请求不重复事件，重启后回执与记录一致，事务失败无部分写入，旧 Run 引用的版本和归属检查，插件释放后不能再调用。运行 PostgreSQL、HTTP 接线及现有协作回归，再运行全仓检查。已知基线失败单独报告。

## 实现记录

- `packages/contracts/src/collaboration-work.ts`：浏览器安全的任务、提交、审核、命令 schema。任务修订是业务 CAS 版本，不是对外协作标准的版本声明。
- `packages/collaboration/src/work.ts`：纯状态决策和服务入口。任务动作是 `accept`、`handoff`、`replace_reviewer`、`submit`、`review`、`complete`、`cancel`。协调者可以收回在审任务重新分派，新负责人必须重新承接；旧负责人无权提交迟到结果。
- 现有 `PgCollaborationStore` 与 `InMemoryCollaborationStore` 实现同一存储端口。PG 写事务对每个协作空间的 work 命令串行化，并锁定成员事实；任务、命令回执、事件全部成功才提交。没有额外执行队列。
- 迁移 `0121_collaboration_work.sql` 新建任务与回执表，并给参与者增加 `membership_version`。PG 触发器在身份、角色、范围或状态改变时递增版本，内存实现对应更新。重新加入的同一个 participantId 不恢复旧分派或审核；协调者显式重新指定后才可继续。
- `packages/execution-plane/src/collaboration-work.ts`：官方 Cordis Service 与 effect。关闭拒绝新请求，并等待已经进入的存储操作完成；不持有自建 Context、不管理持久任务终态。
- 应用启动通过已有 profile/Loader 装配服务。HTTP 身份只取真实 session，trusted-local 也不接受请求体自报的 actor。第一方内存身份实现用于认证集成测试，不改变无身份本地配置的 401 行为。

所有负责人、审核人字段均为现有 **participantId**，不是 userId。协调操作要求 collaboration 范围的 owner/coordinator；生产、审核和最终确认不得由同一个参与者自我完成。可选成果证据 `{ runId, version }` 指向同协作已成功的外层 Run，原 Agent 账本不会被任务提交重写。

### HTTP 入口

| 方法与路径                                                                  | 作用                                                                  |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `POST /api/v1/collaborations/:collaborationId/participation/accept`         | 本人接受已有邀请；重复接受不新增事件                                  |
| `POST /api/v1/collaborations/:collaborationId/work-items`                   | 协调者分派，包含目标、验收标准、负责人、审核人及可选依赖              |
| `GET /api/v1/collaborations/:collaborationId/work-items?afterId=…&limit=50` | 有界分页；返回 items 和 nextCursor                                    |
| `POST /api/v1/collaborations/:collaborationId/work-items/:workId/commands`  | 提交带 requestKey、expectedVersion 的动作；审核另带 submissionVersion |

requestKey 在同协作、同调用者内唯一；内容不同复用同一个 key 返回 409。重复成功命令返回当时的原始快照，不把后续状态冒充原回执；读取当前状态用分页接口。工作流历史通过已有 collaboration 事件日志回放。

HTTP 错误为 400（参数）、401（无身份）、403（成员/职责或授权版本不符）、404（缺少任务/依赖）、409（CAS、状态、依赖或执行证据冲突）、503（存储、迁移或服务不可用）。部署新写接口前必须应用 `0121`；本轮只在测试数据库/隔离 schema 验证，不修改操作人员的本地业务配置或替他们执行生产迁移。

### 已验证与剩余范围

定向回归 6 个文件、114 项通过（其中包含 PostgreSQL 与既有协作状态机）；随后新增的三名用户分别登录、经生产路由完成全流程也已通过，HTTP/Cordis 套件共 5 项通过。最终全仓运行包含本批新增的全部 24 项测试，全部通过。

`npm run check` 的 lint、typecheck 通过，后端结果为 **3652 项通过、10 项失败、32 项跳过**（324 文件通过、9 文件失败、3 文件跳过），耗时 564 秒。10 项失败与上一阶段最终检查的清单一致，没有新增失败项；主要仍为插件迁移入口/authority、协作事件/资源预期、API 覆盖账本漂移。日志：`/tmp/keeco-stage2-full-check.log`。命令在后端失败后终止，因此前端、构建和格式步骤分别独立执行，结果如下；不能宣称全仓门禁已通过。

当前可交付的是**独立参与者的持久任务承接与验收闭环**。尚未交付 Agent 自主接单/评审身份、自动派发与并行汇总、文档合并、跨设备接管、外部 Agent 协议和第三阶段标准化。第一阶段的子代理、插件发布执行链路和真实模型评测仍按原账本推进；本轮的 Echo 执行复用测试不代表真实模型效果验收。

| 检查             | 结果与证据                                                                                                                                                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 定向回归         | 6 文件、114 项通过：`/tmp/keeco-stage2-regression.log`；随后增加的独立登录流程在 HTTP/Cordis 套件 5 项中通过：`/tmp/keeco-stage2-http-final.log`                                                                                      |
| lint / typecheck | 通过；仅保留原前端 4 条 lint 警告。最终全仓命令也已完成这两步                                                                                                                                                                         |
| 原前端构建与契约 | 构建通过；3 份原始契约快照只读检查通过：`/tmp/keeco-stage2-client-build.log`、`/tmp/keeco-stage2-frontend-contract.log`                                                                                                               |
| 前端完整测试     | 387 文件通过、5 文件失败；3003 项通过、4 项断言/超时失败，另有一个 Monaco worker 模块加载失败。此前已有的导航、入口字段和市场跳转失败继续存在；本次额外出现 OfficeStructuredEditors 的 5 秒超时：`/tmp/keeco-stage2-client-tests.log` |
| Office 超时复查  | 不修改代码、不提高超时，单独复跑该文件 26 项全部通过：`/tmp/keeco-stage2-office-client-recheck.log`。一次复跑不证明间歇问题已消除                                                                                                     |
| 格式检查         | 同基线 9 个文件不通过，均为本轮未修改文件：`/tmp/keeco-stage2-format.log`。本批文件已格式化，`git diff --check` 通过                                                                                                                  |
