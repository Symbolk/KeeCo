# 系统重构并行任务清单

**Goal:** 把《系统级重构与迁移总计划》拆成可独立交给智能体的任务，明确已有成果、修正项、文件归属、前置接口、合并顺序与验收标准。2026-09-19 用户停止 Kimi 后，由 Codex 接手规划、架构审查与集成；用户已明确允许将独立工作分给所有可用智能体，不限 ZCode。

**最新分工（2026-09-19 20:20 第十九轮，Cursor 接管分派/审查/集成，优先于下方历史窗口）：** Codex 三个执行位 13:07—13:13 中断后不再依赖。十条并行目标：Claude Code 四无头会话实施 E01（C3/H1 v2/生产接线）、P01c（复验/撤销轮换/Cordis 插件）、A2A（C4 认证事实/独立互操作）、ACP（消费 P07-L 宿主/admission/CLI stdio），21:03—21:29 均正常终态；ZCode 无头 CLI 完成 Office P14-5b 本轮（21:00 终态）；Kimi Code 桌面会话实施 P21e 转换端口（20:45 报告更新）；Cursor 四个后台子智能体分别承接 P07-L 第二轮、P21b WebSearch 修复、非模型计量、MCP 安装真实调用（首次 20:41 启动被中断，21:36 重启，在途）。各 writer 自报数字未经 root 复验；PG、`tsc -b`、`npm run check` 与 app.ts 接线由 root 串行处理。具体目标、载体与状态见[第十九轮分派记录](2026-09-19-migration-dispatch.md#第十九轮cursor-接管分派十条并行目标2020-启动2136-补记)。历史：[第十八轮](2026-09-19-migration-dispatch.md#第十八轮根验收真实安全反例与目标接续1303)。最新全仓检查尚未通过，局部通过不等于整项完成。

**Architecture:** Node.js / TypeScript 业务内核 + 官方 Cordis 装配 + 原 React 前端同源交付。模型/身份/授权等业务数据以数据库为权威，执行宿主和存储通过业务端口接入，禁止代理旧 Go 后端。已有实现优先补缺和验证，不从零重复搭建。

**Tech Stack:** 现有 Node 24 / npm 11、TypeScript、Cordis、Fastify、React、PostgreSQL；Redis 和隔离执行按任务验收接入。此次讨论 Rust 不构成切换技术栈的授权。

依据：[本轮排查及实际测试](2026-09-17-refactoring-audit.md)、[总计划](2026-09-17-system-refactoring.md)。创建日期：2026-09-17，接手更新：2026-09-19。**本文件是分派清单，任务编号不表示整项已领取或完成；当前负责人和验收证据以第 1 节接手记录为准。**

**当前写入窗口更新（04:02）：** [2026-09-19 接续分派](2026-09-19-migration-dispatch.md)第九轮记录最新所有权：ZCode 已从 P14-5a 转入 [P14-5b](2026-09-19-p14-5b-coding-task.md)，修复 Document 事务并实现 Office 工具；Claude Code 分别实施 E01 review5、P21a 持久层 review2 和 P25b A2A 双向插件。E01 保持 `app.ts`、`runs.ts` 及指定执行接线文件的唯一写入权；根配置/依赖/计划仍由 Codex 协调。C01/M01a 静态切片已有独立验证，D01 完整应用的限定快照已构建运行并导出。该有界窗口优先于下方历史首批分工，不授权其他任务同时改公共文件。完整剩余范围见[阶段验收账本](2026-09-19-migration-status.md)。

**本批独立结果：** Office 内核 11 文件 / 97 项及包级构建、定向 lint/format 通过；P25a 方法名纠偏后协议 28 项与 SDK 方法探针通过。P25b 已按[独立编码卡](2026-09-19-p25b-coding-task.md)开工，复用现有 Run 权威并作为官方 Cordis 插件提供。完整 `npm run check` 当前仍在 lint 失败，后续测试未运行；这些局部证据不关闭 P14/P25 或整体迁移门禁。

**审查补充：** branding/tags 四文件 117 项独立通过，但候选 PG 表与写 SQL 存在两处直接不一致；Document 三文件 49 项通过后，独立反例仍暴露失败后写入及暂存状态问题；E01 103 项局部回归通过后，实际探针仍发现 release 工具未进入模型、操作撤权失效和 capability 版本来源错误。均已发具体 review 给原编码者，不能用测试数量替代业务验收。

路径均相对于 `/Users/zhpeng/workspace/projects/code/company/KeeCo`。标注“新建”的目录为建议位置，领取前先核对其他任务是否已创建。旧项目 `/Users/zhpeng/workspace/projects/code/company/TongminLAIC-AI-Platform` 仅作只读实现/契约/迁移来源。

**2026-09-18 增补：** [第 8 节 O01—O08](#node-optimization-tasks)将 Node.js / TypeScript 架构优化分配到原任务，不另建重复项目。新增顺序按[总计划第 3.8 节](2026-09-17-system-refactoring.md#node-optimization)执行：生产授权及发布配置闭环 → 有界并发/流式取消/独立 worker → 第一方 Office/渠道及模式接入 → 容量实测。新增条目全部待实施；已有验证报告中的“批次完成”不等于整张任务卡完成，领取前核对当前代码接线与遗留项。原业务能力、前端契约、数据保全和 P21a—e 迁移范围保持不变。

**2026-09-18 协议增补：** 新增[第 9 节 P25a—e](#protocol-tasks)，将 A2A、Agent Plugins、ACP 与 MCP / Agent Skills 标准化纳入底层交付。P25 统筹协议适配与互操作，P10/P11 继续拥有插件生命周期与导入目录，P01/P02/P05/P12 保持各自领域权威；新增任务全部待实施。协议定义及首批版本见[总计划第 3.9 节](2026-09-17-system-refactoring.md#protocol-standards)。

**2026-09-19 官方版本复核：** MCP 更新为 2026-07-28，新旧 transport/lifecycle 必须分档；MCP SDK v2 已发布，ACP protocol v2 仍为 Draft。精确 SDK 候选、取消/授权/关联差异及 P25a 有界交付见[协议基线审查](2026-09-19-protocol-baseline-review.md)。本条不代表已实现协议兼容。

**2026-09-18 Cordis 边界增补：** 上层能力统一经 Cordis 插件提供，按[第 10 节](#cordis-adoption-tasks)落实 OpenClaw 借鉴的插件归属与验收。O02 从拆分装配收口为真实插件入口、服务依赖和资源清理；领域内部纯 TypeScript 实现继续复用。

## 1. 第一批怎么分派

**2026-09-19 当前接手状态（覆盖下文历史分派窗口）：** 用户已停止 Kimi；P01 和其公共文件修改窗口不再保留给在途 Kimi。Codex 负责 P00 集成、现状复核与最终验收，ZCode 首个编码任务为 P01/P06 两个协作 WebSocket 的会话持续撤销。身份沿用既有 `IdentityService` 和数据库会话；不重建身份实现。P16 文档登记到 Matter 六七a，但代码已包含六七b 的事实/证据归约、仓储、路由和测试，接手时先验收并补录，再推进 c/d。详细证据、写入范围和后续顺序见 [接手记录](../verification/2026-09-19-takeover.md)。下文 Kimi 归属保留为历史安排，不再作为当前写入锁。

先安排 **1 个集成人 P00**，确认 Kimi 已修改的目录与身份接口，并建立可共享的版本基线。当前仓库没有提交，不能假设 `git worktree` 已能从 HEAD 正常派生。基线不包含 `.local/`、真实 YAML、数据库快照或密钥；建立方式遵守当前仓库工作流。

基线及最小接口冻结后，下面这些可以同时开始。并行指代码所有权分开，不表示同时部署或同时写同一数据库：

| 执行位   | 任务                      | 第一份独立交付                                         | 集成依赖                                    |
| -------- | ------------------------- | ------------------------------------------------------ | ------------------------------------------- |
| 既有任务 | **P01 身份 — Codex 接手** | 复用 Kimi 成果；补 WS 持续撤销并公布实际授权接口       | 不另建身份实现                              |
| Agent A  | **P02 运行时正确性**      | 工具准入回归、提交/取消/恢复语义、持久 transcript 契约 | 使用 P01 授权端口，不重写认证               |
| Agent B  | **P03 模型数据与密钥**    | 模型仓储/密钥解析及数据库来源模型解析器                | P01 归属/授权契约；P22 数据映射             |
| Agent C  | **P04 模型协议**          | 错误脱敏、截断处理、真实协议 mock 测试                 | 历史重放等 P02 transcript 契约；接线等 P03  |
| Agent D  | **P05 协作正确性**        | request 摘要/作用域、分支恢复回归                      | P02 Run 端口；真实 Agent 绑定等 P12         |
| Agent E  | **P07 执行边界**          | 禁止将同用户子进程当安全沙箱，补启动/清理/协议限制     | P02 执行契约                                |
| Agent F  | **P20 交付与构建**        | 保持开发 WS 回归、干净安装/容器构建                    | app.ts 接线由 P00；与 P06 约定 upgrade 归属 |

如果并发资源有限，优先保留 P01、P02、P03/P04 模型工作线、P20；P05/P07 随后进入。P03/P04 可由同一智能体顺序执行。P08 Redis、P13 制品存储、P19 契约盘点、P22 数据映射也可先做不依赖身份实现的部分，但不要提前接入未经授权的生产入口。

## 2. 公共文件与交接规则

### 2.1 文件只有一个当前写入方

| 文件/资源                                                                      | 所有人                                       | 其他任务如何提交需求                                                                                                 |
| ------------------------------------------------------------------------------ | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `apps/api/src/app.ts`、`runtime.ts`、`index.ts`                                | P00（Codex）；ZCode 首批仅获 WS 最小接线范围 | 交付独立路由/plugin 工厂及装配说明，P00 在约定窗口接线                                                               |
| `packages/contracts/src/index.ts` 与公共导出                                   | P00                                          | 各域新增独立 schema 文件，提交导出/版本变更说明                                                                      |
| `packages/config/src/index.ts`、`config/example.yaml`、`deploy/container.yaml` | P00                                          | 各任务交付配置 schema/示例片段与校验用例；不各自加整套配置                                                           |
| 根 `package.json`、lock、TS references、workspace exports                      | P00                                          | 任务列依赖和版本；集中更新 lock，不并发安装覆盖                                                                      |
| `migrations/*.sql` 编号和排序                                                  | P00/P22 串行分配                             | 各域提供 SQL 草案、回填/兼容方案；不得修改已应用的 0001—0004，Kimi 新增的 0005_identity 编号保留，领取前复查最新编号 |
| 总计划、架构、README、全局验证记录                                             | P00                                          | 各任务写 `docs/verification/Pxx.md`，由 P00 汇总                                                                     |
| 本地真实配置/密钥                                                              | 指定本地配置集成人                           | 只在已授权范围内定点写入；不通过提示词、日志或 PR 传递值                                                             |
| 测试数据库/schema、端口、临时目录                                              | 每任务独立                                   | 共享集成库只由集成人串行运行；禁止并发 TRUNCATE                                                                      |

独立 worktree 优先。暂时只能共用目录时，上表是写入锁：不得覆写别人未完成的文件，不得用 `git reset/clean` 清理工作区。Kimi 已停止执行，P00 保留其成果并统一协调新的写入范围。

### 2.2 先冻结的小接口

这些是必须回答的契约问题，不是要求另建统一框架；接口名称以实际实现为准。

| 契约           | 提供者            | 消费者与必须明确的内容                                                                                           |
| -------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------- |
| 认证主体/授权  | P01（Codex 接手） | verified subject、tenant、workspace、资源操作、会话撤销；HTTP/WS/worker 如何使用。P01 不替业务域实现所有资源规则 |
| 凭据解析       | P03，与 P01 对齐  | 密文格式/key id/轮换、旧密文只读兼容、错误脱敏；会话签名和供应商加密分别处理                                     |
| 模型调用       | P03/P04，P02 消费 | 数据库 model/route 引用、授权后的绑定、流事件/完成原因/用量/取消；命令里不持久化明文密钥                         |
| Run 与执行     | P02               | durable receipt、版本/代际、工具允许集、目标授权、取消/超时、真实资源清理报告                                    |
| 协作事件/命令  | P05               | 命令幂等范围、逐流游标、快照版本、分支/输入/审批；P06 只做传输适配                                               |
| 制品引用       | P13               | artifactId、tenant/workspace、版本/摘要/媒体类型、授权读写；Document/知识/插件不传本机路径                       |
| Agent 发布解析 | P12               | 已发布修订、模型选择、工具/技能集合、授权与能力要求；P05 不凭 agentId 自行构造配置                               |

接口冻结时保存输入/输出样本和最小契约测试。依赖未实现时允许使用测试替身；生产装配不得用假登录、无条件 allow、Echo 或空列表掩盖未接通。

协议前置接口（P25a，W0 同步冻结）：已验证的外部主体与连接授权、已发布 Agent 能力投影、外部 session/task/message 与本地协作/Run/call 的持久关联、逐协议取消/输入/审批/错误映射、制品引用及外联策略。协议 SDK 不进入领域公共类型；不得把不同协议同名字段直接视为同一业务身份。

### 2.3 SQL 与数据权威

共用 PostgreSQL 连接不等于新旧领域已共用表。`keeco` schema 管新领域表，旧 `public` 表在迁移期间不被任意修改。P22 与各域选择“受控读取旧表过渡到目标表”或“隔离复制/映射”，记录唯一写入方与切换条件。不要让不同智能体分别实现两套模型或身份权威。

迁移优先保留仍被前端/外部 API 引用的稳定 ID；必须换 ID 时提供双向映射及引用对账。不能只按旧文档笼统把全部 ID 换新。

## 3. 全部任务索引与依赖

“可开始”允许独立实现和测试；“可集成”要求真实依赖接通。P01 已由 Codex 接手，沿用现有代码并逐项补证，不把登录可用等同于全部身份能力完成。

| ID     | 任务                             | 阶段          | 可开始                 | 可集成/验收的主要依赖                                   |
| ------ | -------------------------------- | ------------- | ---------------------- | ------------------------------------------------------- |
| P00    | 集成、版本基线与公共边界         | 全程          | 现在                   | 各任务交付证据                                          |
| P01    | 身份/租户/组织/认证 — Codex 接手 | S2            | 协作 WS 会话撤销已实现 | 其余身份能力与每次运行授权继续按证据验收                |
| P02    | Agent 运行时正确性与授权消费     | S1 收口       | 基线后                 | P01、P04/P07 的执行契约                                 |
| P03    | 数据库模型资产与凭据             | S2            | 基线后                 | P01、P22 映射                                           |
| P04    | 模型协议、流式与取消             | S1/S2         | 基线后                 | P02 transcript、P03 模型解析                            |
| P05    | 协作幂等/分支/恢复               | S1 收口       | 基线后                 | P02；完整 Agent 行为依赖 P12                            |
| P06    | 原协作 REST/WS 兼容              | S1/S2         | P05 事件契约后         | P01、P04、P05；upgrade 接线与 P20 协调                  |
| P07    | 执行宿主与 OS 隔离               | S1/S3         | 基线后                 | P02、目标 OS 实测                                       |
| P08    | Redis 基础设施                   | S2            | 基线后                 | P01/P09 确认消费需求                                    |
| P09    | 模型网关计量/配额/API Key        | S2            | P03/P04 接口后         | P01、P03、P04、P08                                      |
| P10    | 插件安装/激活/配置/撤销          | S2            | P07/P13 契约后         | P01、P07、P11、P13                                      |
| P11    | 技能与生态格式适配               | S1/S2         | 基线后                 | P10 执行准入、P13 制品                                  |
| P12    | Agent/工作流编写与发布           | S2            | 接口盘点可先做         | P01、P02、P03、P10/P11、P13                             |
| P13    | 制品/文件存储                    | S3 前置       | 基线后                 | P01 授权；存储故障测试                                  |
| P14    | Document/Office                  | S3            | P13 端口后             | P01、P05、P13                                           |
| P15    | 渠道/通知/ASR                    | S2/S3         | 签名/协议可先做        | P01、P05、P17 的持久投递                                |
| P16    | 知识/记忆/Matter                 | S3            | P13/模型接口后         | P01、P03/P04、P05、P13                                  |
| P17    | 独立 worker/自动化/调度          | S1 收口/S2/S3 | P02 调度契约后         | 执行消费者提前；自动化/企业容量仍属 S3；P01/P02/P05/P07 |
| P18    | Monitor/审计/遥测                | S2/S3         | 事件 schema 后         | P01、各域事件与审计策略                                 |
| P19    | 全 API 覆盖账本/SDK/页面验收     | S0/S2/S3      | 盘点现在可做           | 实现逐域验收，P01 认证                                  |
| P20    | 开发入口/干净构建/部署矩阵       | S0/S3         | 基线后                 | P06 upgrade 协议、P17 企业形态                          |
| P21a—e | 其他产品，按子卡单独分派         | S3            | 对应契约后             | 见子卡，禁止整体漏项                                    |
| P22    | 迁移工具/字段映射/旧工具去向     | S0/S2—S4      | 盘点现在可做           | 各领域目标模型；写入只在隔离副本                        |
| P23    | 切换/恢复/Go 退役                | S4            | 手册可提前写           | 必需业务 P01—P22 验收闭环                               |
| P24    | 设备执行与多端协议验证           | S2/S3         | 契约样本可先做         | P01、P02、P07、P19；移动 App 另期                       |

建议集成次序（2026-09-18 更新）：P00/P19 基线与覆盖账本、P02/P09/P20 已知问题修复 → P01/P03/P04/P12/P05/P02 生产授权及发布配置真实闭环 → P02/P04/P06/P17 有界并发、流式取消与独立消费者 → P10/P11/P13/P14/P15 第一方产品接入和原页面验收 → 编排模式/知识/Matter/自动化及其他产品 → 事件分发与多副本容量、数据迁移演练 → S4。P00 装配和 P19 契约/整链测试贯穿各步；具体退出条件见总计划 W0—W4。不必等待某阶段所有任务才开始下一阶段的独立工作，但不能越过其验收依赖。

新增索引：**P25a—e 开放协议标准化（S1—S3）**，依赖 P00/P01/P02/P05/P07/P10/P11/P12/P13/P19/P24；a 基线可立即开始，b/c 双向通信及 d 标准包/MCP 运行按前置授权与隔离推进，e 互操作贯穿并在 G2/G3 收口。详细子卡见第 9 节；与原 P00—P24 一起维护进度，不能在迁移验收时遗漏。

## 4. 可直接分派的任务卡

每张卡按“失败用例或可核对样本 → 最小实现 → 独立验收 → 集成说明”交付。每个任务只改自己的目录和测试；需要公共文件变更时交给 P00。下面列出的新文件名是明确交付位置，不表示当前已存在。

### P00 — 集成与公共边界（单一负责人）

- **新增优化：** 主责 O02 装配/关闭，统筹 O03/O04/O06/O08；按第 8 节测试矩阵收取证据，不以新增路由或 503 回归代替产品接通。

- **范围：** 第 2 节公共文件、计划与状态维护；不代替领域智能体实现业务。
- **步骤：** 记录当前版本/源码摘要和 Kimi 占用文件 → 建立可分派基线 → 收集最小接口样本 → 分配迁移编号/测试库 → 按依赖接线并执行整体验收。
- **先修正：** 总计划中的旧状态、`AGENTS.md` 的 cordis-runtime 待移除描述、README/verification 的模型和密钥矛盾。不要修改历史结果来制造全绿。
- **验收：** 每次集成有输入任务版本、实际命令/结果；根 `npm run check`、干净安装/镜像测试均能执行；所有任务有唯一目录和已声明依赖。
- **交付：** 更新本清单的领取/阻塞状态及 `docs/verification/P00.md`。本任务交付开发集成证据，生产切换遵循 P23 手册与具体授权。

### P01 — 身份任务，Codex 接手（原 Kimi）

- **归属：** Codex 接续原 Kimi 的认证、用户/组织/租户、角色授权、会话/OAuth 任务；其他智能体不另建身份实现。复用 `packages/identity/`、认证路由和 `0005_identity.sql`，不重复创建。组织/SSO 等能力必须按实际实现和测试列明，不能默认为已做。
- **交接输入：** 原 `backend/internal/modules/identity/` 与现有前端 auth/client 契约；主密钥/会话/网关密钥的各自用途。
- **必须向其他任务交付：** 验证过的主体与租户/workspace 上下文、资源授权调用方式、401/403、Cookie/Origin、WS 握手及持续撤权接口、服务账号/worker 的授权边界、ID 和旧密码格式兼容策略。
- **验收交接：** 登录成功/失败、跨租户请求、伪造 actor/tenant、注销及撤权后的 HTTP/WS/订阅、旧密码兼容；不能以测试身份替身作为生产验收。
- **当前写入协调：** Codex 统筹现有身份包、身份路由、身份迁移与公共接线；ZCode 首批仅处理 P01/P06 的 WS 会话持续撤销及对应测试。P03/P08 仅提供凭据/Redis 能力，不自行扩建用户和会话体系。

- **2026-09-19 首批接手交付：** 两个协作 WS 已接后台与命令前会话复验，补注销/改密/到期/停用、查询超时、命令积压与迟到订阅清理。ZCode 编码，Codex 复核并补实际 HTTP 注销→双 WS 接线测试；20 项专项行为测试通过。精确窗口、限制与全量验收索引见 [P01/P06 验证记录](../verification/P01-ws-session.md)。每次运行提交者/发布修订/模型工具授权闭环仍为下一优先批次。

### P02 — Agent 运行时正确性（优先）

- **新增优化：** O04 接收已授权发布配置，O05 提供取消/增量/有界执行端口，与 P17 串行协商 `service.ts` 改动；先复核取消与回退的 tenant/workspace 边界。

- **已有/文件：** `packages/agent-runtime/src/{domain,store}/`、`service.ts`、`execution/{model,target}.ts`；对应 `tests/agent-runtime*.test.ts`。不改 providers.ts/isolated*.ts/协作域。
- **第一批：** 为未提供工具仍被执行、工具参数覆盖 toolCallId/round、非法 JSON 被替成 `{}` 建失败测试；调用前验证允许集合与输入 schema，受信元数据和用户参数分开。
- **第二批：** 定义持久 transcript 工具调用与版本兼容，交给 P04；验证初始 checkpoint/call 的崩溃窗口、晚到回执、租约/取消、F1—F4，修复已证实缺口。
- **第三批：** 提供持久接收后即返回、有界 dispatch、取消和排空端口。HTTP 接线交 P00，独立 worker 归 P17。
- **验收：** 未授权工具零执行；原始工具参数可恢复；逐崩溃点重启不漏任务/不重复有效推进；长模型调用不阻塞提交响应；取消有执行端确认或明确未知状态。
- **依赖：** 先用独立授权 fixture，生产必须消费 P01；不实现另一套身份/模型供应商配置。

### P03 — 数据库模型资产与密钥（优先）

- **新建：** `packages/model-gateway/src/{catalog,credentials,resolver}/`、`packages/secrets/`、`tests/model-catalog.test.ts`、`tests/secrets.test.ts`；应用路由建议 `apps/api/src/model-catalog.ts`，接线归 P00。
- **来源：** 旧 modelhub/gateway、`models`/`model_providers`/`model_routes`/grants/specs/price tiers；真实字段由 P22 核对，不照旧盘点中的错误表名写 SQL。
- **第一批：** 明确读旧库/目标 schema 策略、模型与租户/属主关联、路由解析和授权端口；模型/供应商 CRUD、发现/协议检查接口按原前端契约迁移，禁止 YAML 列表。
- **第二批：** 接入 AES-GCM 历史密文/轮换密钥兼容，受控重加密且不改旧库；显式处理历史开发加密格式，不能默默换主密钥。会话签名配置与 Kimi 协同。
- **第三批：** 给 ModelClient 返回已授权的数据库模型绑定，凭据仅在适配器调用边界解析；通过 P00 移除生产 `models.default.apiKey` 路径。Echo 只能显式测试/开发使用。
- **验收：** 多租户/私有模型正反例、路由及 ID 对账、旧新密文往返/篡改/轮换测试；明文不入事件、命令账本、日志；真实模型最小工具回路与 P04 联合验收。

### P04 — 模型协议、流式和取消（优先）

- **拥有：** `packages/agent-runtime/src/execution/providers.ts`、`tests/model-adapters.test.ts`；可新建 `execution/providers/` 分协议，不另建第二套目录/凭据管理。
- **立即可做：** 将上游回显敏感字段、截断结果、非法响应和重定向列为失败用例；统一可公开错误码、响应大小上限、超时和取消，不暴露原始响应正文。
- **接口后做：** 用 P02 transcript 保真重放工具调用，处理工具名/参数/多工具/必要协议元数据；增加 SSE 增量、完成原因、usage 和中断结算。
- **兼容面：** OpenAI Chat、Responses、Anthropic、旧 Gemini 等按 P19 原使用面逐项排期，不因当前只有两个 adapter 就把其他协议默认删掉；不支持的面明确拒绝。
- **验收：** 每协议本地契约/错误/取消测试；至少一条经数据库解析的真实模型→工具→模型回路。各供应商/协议分别记录通过、未测和不支持，mock 成功不等于真实集成。
- **避冲突：** 不改 domain/driver.ts 或配置入口；先提交所需字段给 P02/P00。

### P05 — 协作幂等、分支与恢复（优先）

- **新增优化：** O04 接 P12 发布解析；O07 共享事件读取；O08 复用编排策略原语。外层协作与内层 Run 保留独立状态与恢复语义。

- **拥有：** `packages/collaboration/src/`、`tests/collaboration*.test.ts` 中领域/仓储测试（WS 测试归 P06）。
- **第一批：** 摘要覆盖 collaboration、Agent 集合等语义输入；验证同 requestKey 跨协作、换分支和重复发送；唯一约束变更交 P22/P00。
- **第二批：** 分支提交中途失败/进程退出、CAS 竞争、取消兄弟分支、部分成功、waiting_input/审批、旧代际回执；确保持久恢复可重入。
- **第三批：** 消费 P12 已发布 Agent 配置，给不同分支绑定模型/工具；定义真实汇合输出与协作回退，不能以重复相同 prompt 当完整编排。
- **验收：** 内存/专用 PG 同组故障测试；不同 Agent 集合不误判 duplicate；杀进程重启后分支关系一致；真实并行性和配额在 P17 中联合证明。
- **交给 P06：** 命令、事件、快照及版本契约；不把 Fastify/WS 对象引入领域。

### P06 — 原协作 REST/WS 兼容

- **2026-09-19 状态：** 历史报告的两个协作 WS 存续期会话撤销缺口已由 P01/P06 联合批次补齐，见 [验证记录](../verification/P01-ws-session.md)；资源成员权限持续更新和剩余业务协议仍待验收。

- **拥有：** `apps/api/src/collaboration-ws.ts`、`apps/api/src/collaborations.ts` 的协议适配、可新建 `collaboration-legacy.ts`；`tests/collaboration-ws.test.ts` 与相应 HTTP 测试。
- **来源：** `docs/migration/collaboration-ws-protocol.md`、`src/client/shared/api/{collaborationChannel,collaborationRuntime}.ts`；实现已有，不重新建另一套 WS 服务。
- **步骤：** 补原 `/api/self/v1` REST 读模型/历史查询 → 对齐命令 ack/error/幂等/输入/审批/plan → 接入模型增量及逐协作游标 → 接入 P01 握手和持续授权。
- **验收：** 原客户端解析器接受帧；断线重发不重复执行；多协作游标不混流；1008/1011、过期游标、慢连接、注销撤权；dev HMR 与两个业务 WS 同时可用。
- **依赖/边界：** 领域决策归 P05，帧与路由归本任务；upgrade 底层归 P20/P00，不能另加抢占 socket 的全局监听器。

### P07 — 执行宿主与 OS 隔离（优先）

- **拥有：** `execution/isolated.ts`、`isolated-host.ts`、`tests/isolated-host.test.ts`、专用恶意行为 fixture；新增具体隔离适配器目录须经 P00 接入。
- **第一批：** 修正“清空 env 即无密钥可达”的假设；实际隔离未就绪时拒绝不受信执行，将现有同用户子进程明确限于受信工具。
- **第二批：** ready 超时、IPC 消息 schema/大小、输出上限、伪造回执、同宿主多调用影响、退出确认、进程树终止和能力版本校验。
- **第三批：** 首个可验收 OS 的文件/网络/用户隔离实现，允许资源/出口清单、CPU/内存/时长限制；不得把 Docker socket 直接交给 Gateway 或工具。
- **验收：** 使用无敏感内容的 marker 文件证明越权读取被阻止；禁止网络/子进程能力确实受限；超时后孙进程不残留，取消/失败有准确回执。Windows/macOS/Linux 分别标实际证据，未测平台禁用相应能力。

### P08 — Redis 基础设施

- **新建：** `packages/redis/`、`tests/redis.integration.test.ts`；配置 schema 变更交 P00。
- **步骤：** 提供 YAML 驱动客户端及生命周期、认证/TLS/超时/重连策略 → 确定独立 db 或键前缀并含租户 → 提供消费者真正需要的原子操作。
- **消费者：** Kimi 的登录安全与 P09 的限流/配额；不擅自把会话、队列或业务权威全部搬进 Redis。
- **验收：** 连接/认证失败、断线重连、TTL、并发原子性、跨租户键隔离、shutdown；禁止 FLUSHDB/KEYS 扫描旧实例。只有启用消费者时才纳入对应就绪检查。
- **依赖：** 可先做连接和端口测试，业务降级策略由各消费者明确，不能静默无限放行。

### P09 — 网关 API Key、用量与配额

- **新建：** `packages/usage/`、`packages/quota/`、`packages/model-gateway/src/{access,metering}/`、独立 HTTP 适配及测试。
- **来源：** 旧 gateway、usage、quota 的 API Key 哈希/轮换、usage events、request traces、price tiers、账单和汇率等。
- **步骤：** 与 Kimi 确定 gateway key 的认证边界 → 迁移配额/价格与 decimal 精度 → 持久请求计量/去重/outbox → 流取消/重试/投递失败重试与管理查询。
- **验收：** 同请求重复投递不重复计费；已产生费用的模型调用不因结果丢失当作零成本；流中断/供应商失败的配额释放与结算；历史总额按租户/区间对账。
- **依赖：** P01/P03/P04/P08；模型协议归 P04，供应商目录归 P03，不复制实现。

### P10 — 插件平台生命周期

- **协议增补：** 与 P25d 接通 Agent Plugins 标准包的准入、安装、升级、授权和撤销；标准合法性与平台安全准入分开报告，MCP 服务不因安装成功就自动执行。

- **新建：** `packages/plugin-platform/`、`apps/api/src/plugin-platform.ts`、`tests/plugin-platform*.test.ts`。
- **步骤：** 安装/修订/配置/激活/撤销状态机 → 受控 bundle 校验、依赖及兼容检查 → 官方 Cordis 激活作用域装配受信插件 → 不受信插件交 P07，资源交 P13。
- **保留：** 旧插件市场安装操作、expectedControlVersion、Idempotency-Key、权限/配置语义和原页面接口。
- **验收：** 依赖循环/缺失、重复安装、半安装恢复、配置冲突、撤销和实际资源释放；仅导入不能执行；跨租户/来源被拒绝；恶意包路径/符号链接不能写出制品范围。
- **依赖：** P01/P07/P11/P13；平台授权与 Cordis 服务依赖分开。

### P11 — 技能和生态格式适配

- **协议增补：** 持有 P25d 所需的 Agent Plugins / Agent Skills 标准解析与可移植组件导出代码；保留旧 DSH/MCP 描述格式为显式兼容适配，不能用旧格式解析通过替代标准符合性。

- **拥有/新建：** `packages/imports/`、`packages/skills/`、`tests/imports.test.ts`、`tests/fixtures/ecosystem/`、`docs/migration/ecosystem-matrix.md`。
- **步骤：** 收集有版本/许可证的 DSH、Skillhub、ClawHub、MCP 样本 → 原始格式解析和能力映射 → 技能草稿/修订/资产/撤销 → 与 P10 安装准入交接。
- **验收：** 每来源每版本的可导入/部分支持/拒绝范围及理由可查询；未知权限/宿主/OS 要求不自动放行；静态解析绝不执行导入代码。
- **依赖：** 静态部分现在可做；资产存储等 P13，执行能力等 P07/P10。不把现有自定义清单可解析宣称成全生态兼容。

### P12 — Agent/工作流编写、准入与发布

- **新建：** `packages/agent-platform/`、对应管理 API 和 `tests/agent-platform*.test.ts`。
- **来源：** 旧 agent、aaas、capability、generationcontrol、runtimeengine 的编写/发布相关部分及 builtin orchestrator/code-workspace；与 P02 的执行状态机分开。
- **子交付：** P12a 草稿/修订/验证和原编写器接口；P12b 准入/发布/撤销/安装/已发布配置解析；P12c 工作流导入/调试/构建面/原编排模式逐项迁移。
- **验收：** 修订不可变、发布/撤销幂等、权限与资源授权、构建失败恢复、禁止执行未准入产物；两种不同 Agent 配置经 P05 真正运行。原有 13 种编排模式逐项映射，不默认全被“分支扇出”替代。
- **依赖：** P01/P02/P03/P10/P11/P13；自有 Go build-plane 控制代码有明确 Node 替代，外部 BuildKit 等工具独立列依赖。

### P13 — 制品与文件存储

- **新建：** `packages/artifacts/`、`apps/api/src/artifacts.ts`、`tests/artifacts*.test.ts`；作为 Document/知识/插件的共同前置。
- **步骤：** 元数据与字节端口、稳定 ID/摘要/租户 → 文件系统适配和鉴权上传下载 → 上传中/校验/可引用/失败清理状态 → 对象存储适配与恢复。
- **验收：** 越权/路径逃逸拒绝、摘要一致、大文件流式/中断恢复、字节成功而元数据失败的清理、删除/孤儿回收、备份包含两侧；多副本不依赖各自磁盘。
- **边界：** 不重写 Document 编辑语义，不给客户端暴露服务端路径；对象存储 SDK 留在适配器。

### P14 — Document/Office

- **新增优化：** 按 O01 收编旧 PPTX TypeScript 计算内核为受信第一方实现；16 工具编排和 DOCX/XLSX/PDF/文本引擎须另按旧 Go runtime 生产行为移植，见 [2026-09-19 基线复核](2026-09-19-office-baseline-review.md)。工具仍经统一授权/审批/回执入口，CPU 重任务可独立执行，不保留原 Go/Python 运行依赖。计算内核、工具/多格式及原页面验收分别交付。

- **新建：** `packages/document/`、Document/Office HTTP 适配、`tests/document*.test.ts`。
- **来源：** 旧 document 与 builtin keeco-office，现有 Office 16 类工具/提案/修订/回执契约，`collaboration-baseline.md` 的文档联动。
- **步骤：** 内容/版本/附件/权限映射 → 提案/确认/应用/冲突/回执 → 原页面编辑预览导出 → 协作引用与恢复。
- **验收：** 历史正文/附件摘要与版本链一致，重复工具调用不重复改文档，版本冲突不覆盖他人修改，撤权后的读写/下载拒绝，编辑器行为保持；不能用通用最后写入覆盖替代旧语义。
- **依赖：** P01/P05/P13；插件产品装配和权限与 P10 协调，文档业务本身独立测试。

### P15 — 渠道、消息、通知与 ASR

- **新增优化：** 按 O01 将渠道协议迁入受信 TypeScript 适配器，保留签名、身份绑定、去重和外发未知状态处理；按 O06 接后台消费者机制。真实消息发送仍按具体授权执行。

- **新建：** `packages/channels/`、`packages/notifications/`、`packages/asr/`，独立协议测试。
- **子交付：** P15a 选定首个在用渠道的签名验证/绑定/接收；P15b 持久 outbox 外发、去重/重试/回执与通知；P15c 其余渠道、ASR 二进制 WS 协议。子目录明确后可分别派发。
- **验收：** 签名伪造/重放拒绝、平台消息 ID 去重、外发成功但回执丢失不盲目重发；租户/绑定撤销生效；ASR stop/partial/final/error/ended 与旧客户端一致。
- **依赖：** P01 身份绑定、P05 协作、P17 投递。飞书登录/OAuth 归 Kimi，飞书业务消息归本任务；不给同一回调配置两个负责人。真实发消息另按具体授权执行。

### P16 — 知识、记忆与 Matter

- **新建：** `packages/knowledge/`、`packages/memory/`、`packages/matter/` 及各域测试；按子域顺序交付，互不建立重复存储。
- **来源：** knowledge、memory、memoryworkbench、协作 Matter 的事实/证据/关系/目标绑定/等待事件及现有外部记忆服务引用。
- **步骤：** 文档/分块/检索及权限 → 记忆读写/撤销和归属 → Matter 事实/关系/事件等待与协作绑定；制品用 P13。
- **验收：** bytea/文件摘要对账、按租户检索不泄露内容、删除后不再召回、记忆来源可追溯、document_version/test_result 等等待事件去重恢复。外部服务不可用不得伪造召回结果。
- **依赖：** P01/P03/P04/P05/P13；大规模索引和容量另列实测，不把样本检索等同全量迁移。

### P17 — 独立 worker、自动化与调度

- **优先级调整：** O05/O06 的有界执行、续租、取消与独立消费者提前至 S1 收口/S2 集成；持久定时任务、多副本容量与企业运维仍在 S3。先复用现有领域仓储与账本，避免为 worker 建第二套状态机。

- **新建：** `apps/worker/`、`packages/automation/`、`tests/worker*.test.ts`、`tests/automation*.test.ts`；不并行改 P02 的核心 service.ts。
- **步骤：** 从 API 装配中抽出有界 dispatch/recover/reconcile 消费者 → 租约心跳/公平性/背压/排空 → 持久定时任务与 occurrence 去重 → 多副本故障测试。
- **验收：** 两个 worker 抢同任务无重复有效推进；杀进程、慢模型、DB 断线、滚动升级可恢复；不同分支确实重叠执行且不超过并发配额；自动化时区/夏令时/错过执行策略明确。
- **依赖：** P02/P05 稳定端口、P01 服务身份、P07 目标能力；采用已有 PG outbox，不为并行开发先引入另一个权威队列。

### P18 — Monitor、审计与遥测

- **拥有/新建：** `packages/monitor/`、`packages/audit/`、`tests/monitor*.test.ts`、`tests/audit*.test.ts`。
- **步骤：** L0—L5 结构化关联字段与脱敏 → 诊断按租户/权限查询和订阅 → 不可采样业务审计存储/查询 → 可选遥测出口与告警。
- **验收：** request/tenant/Run/call/attempt 可关联；事件不含密钥和默认完整内容；慢消费者/导出失败不改变执行事实；必须阻断的审计失败通过显式策略测试；退出清理实际完成。
- **边界：** 不把 Monitor 内存环当计量、执行或审计权威；P09 持有费用账本；P01 提供访问控制端口。

### P19 — 全 API 覆盖账本、SDK 与原页面验收

- **新增优化：** 主责 O03 schema/类型/SDK 与兼容适配边界；按 O08 建业务整链和重启恢复测试，单独声明 runner 与 CI 命令，防止被现有 e2e 排除规则跳过。

- **拥有/新建：** 修复 `docs/migration/api-inventory.md`、新建 `docs/migration/api-coverage.json`、`packages/client-sdk/`、`tests/compatibility/`、`tests/e2e/`；前端业务源码默认只读。
- **步骤：** 从 `src/client/shared/api`、页面直调、上传下载、WS/SSE、docs/branding 等枚举“方法+路径+请求/响应+认证+负责人+状态” → 自动对照 Node 路由 → 用原客户端解析器/页面建立兼容测试 → 无 DOM/浏览器 SDK 样本。
- **验收：** 每个端点有已实现/阻塞/明确退役证据；旧 `{error: string}` 与新错误封装差异被适配；Cookie/分页/幂等/游标/大整数不破坏；SDK 无 Node/Cordis/DB 依赖。
- **依赖：** 盘点可立即做；真实 E2E 按领域交付接入，覆盖登录→模型→协作→文档→插件关键路径。新增 e2e 单独配置 runner，不能被当前 `tests/e2e/**` 排除后误报通过。

### P20 — 开发入口、干净构建与部署矩阵（优先）

- **拥有：** `apps/api/src/devUi.ts`、`tests/dev-ui.test.ts`、`scripts/dev.ts`、`deploy/Dockerfile`/compose/edge、CI；`src/client` 仅构建配置在获分配后修改，页面保持不变。
- **第一批：** R10 已被并行任务修正且 11 项复测通过，不再从头修复；保持 Gateway 单点 upgrade 分发，联合 P06 验证真实 Vite HMR/业务 WS，防止后续身份接线回归。
- **第二批：** 补全容器 workspace manifest 复制与运行依赖，独立干净 npm ci/build/prune/start；校验客户端/文档制品、静态路径、生产关闭 dev proxy、容器健康与退出。
- **第三批：** Linux x64 容器/macOS arm64 首批实测；Windows/其他架构、反向代理 TLS/WS/SSE、升级备份与容量按矩阵逐项执行。
- **验收：** 新环境无旧 Go 服务仍可构建启动；前后端同一入口；镜像无 local.yaml/密钥/旧制品依赖；业务/worker 真实排空和恢复。平台未测标未测。
- **公共文件：** workspace manifest、lock 与 app.ts 改动交 P00；数据库配置不在镜像固化真实值。

### P21a—e — 其他产品能力（每个子卡分别分派）

这些有原前端入口或旧模块，不能从总计划“其他能力”中漏掉。默认需要保留，若要退役必须有明确产品决定和数据处置方案。

| 子卡               | 专属新目录                                          | 独立交付与验收                                                                                     | 依赖                            |
| ------------------ | --------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------- |
| P21a 品牌与标签    | `packages/branding/`、`packages/tags/`              | 原 public/center branding、品牌资产缓存/权限、标签 CRUD/归属/模型绑定；原页面契约通过              | P01、P13；模型引用接 P03        |
| P21b WebSearch     | `packages/websearch/`                               | 旧策略/ACL/检索/fetch，SSRF/DNS 重绑定/重定向防护、出口权限、脱敏和计量；本地恶意目标 fixture 拒绝 | P01、P03/P04、P09               |
| P21c 评估与实验    | `packages/evaluation/`、`packages/experimentation/` | 数据集/评估运行/结果/实验晋升结算；失败重试幂等，历史结果归属和数量对账                            | P01、P02、P09、P12、P13、P17    |
| P21d 招聘/业务案例 | `packages/recruitment/`                             | 旧招聘及 business_case 的实际端点/实体先盘点，逐流程迁移；隐私权限、附件和历史结果可核对           | P01、P12、P13；文档功能按需 P14 |
| P21e 内容转换      | `packages/conversion/`                              | conversion jobs 的输入/进度/结果/失败恢复及原下载；OCR/Poppler 等外部工具声明能力，缺依赖明确失败  | P02、P07、P13、P17              |

每个子卡创建同名 HTTP 适配与独立 `tests/<domain>*.test.ts`，提交自己的迁移草案；不用一份“其他模块完成”报告代替逐项验收。

### P22 — 数据迁移框架与旧工具销账

- **拥有/新建：** `scripts/migrate-data/`、`docs/migration/{data-mapping,asset-inventory}.md`、`docs/migration/table-coverage.json`、`tests/migration/`；SQL 编号和数据库接线与 P00 串行。
- **第一批：** 复核旧 schema/迁移与 34 个模块、23 个 cmd；逐表字段/ID/约束/加密/唯一写入方映射，修正 `models`/`model_routes` 等名称；列用户与模型/文档必须保留数据。
- **第二批：** dry-run、批次、幂等重入、错误隔离、行数/外键/摘要/decimal 对账、快照一致性和增量追平机制；各域转换器由相应任务提供。
- **第三批：** seeds/validate/pack/rotate/conformance 等仍需工具用 Node 重写；一次性修复工具、遗留实例/沙箱按证据分类，不擅自删除。
- **验收：** 隔离副本中断后续跑不重复；关键数据无未解释差异；历史密文能解密或迁移失败可定位且不泄密；新旧写入权威清楚。不得对当前 local.yaml 指向的旧业务表直接跑清空/回填测试。

### P23 — 切换、备份恢复与 Go 退役

- **新建：** `docs/migration/cutover-runbook.md`、`docs/migration/retirement-register.md`、受控预检/核对脚本。
- **步骤：** 列全部旧写入方与排空条件 → 隔离环境全量/增量/恢复演练 → 冻结业务/容量验收基线 → 准备切换及中止阈值 → 生产操作前提交可审阅手册。
- **验收：** 旧新单写、内容/版本/费用对账、原前端关键功能、恢复时数据和字节一致；Node 新写入后退回必须经过兼容/逆向迁移验证。
- **退役范围：** 自有 Go 源码、二进制、SDK、CLI、builtin 产品、后台 worker、build-plane 控制代码和部署依赖逐项销账。仅新仓库无 `.go` 不等于完成。
- **依赖：** 所有必须保留的业务任务、P17/P20 容量与故障、P22 迁移；本清单不授权生产切换、删库或删除旧项目。

### P24 — 设备执行与多端协议验证

- **新建：** `packages/device-execution/` 的服务端适配及 `tests/device-execution*.test.ts`；复用 P19 SDK，设备身份消费 P01 接口。
- **先做：** 设备注册/能力/短期授权/撤销、出站领取与回执、服务端权威、版本协商及数据位置规则的协议样本。
- **验收：** 设备断线/休眠/租约过期/旧回执不重复推进，不因设备在线就授权；禁止擅自将本机数据转到云端执行；跨租户设备和撤权被拒绝。
- **边界：** 无真机/目标 OS 证据时仅标协议验证。Android/iOS App、桌面壳、系统桥接、推送和商店发布另期，不作为本轮偷偷增加的前端重写任务。

## 5. 旧模块逐项归属

下表覆盖本轮看到的全部 34 个旧模块目录。模块拆给多个任务时，以表中职责分界为准，P22 保存表/后台写入方对应关系。

| 旧模块                                     | 新任务及边界                                          |
| ------------------------------------------ | ----------------------------------------------------- |
| identity                                   | P01（Codex 接手）                                     |
| modelhub                                   | P03 供应商/模型/路由/授权数据；P04 协议探测执行       |
| gateway                                    | P04 推理协议；P09 API Key/计量/配额；P01 提供主体     |
| usage、quota                               | P09                                                   |
| agent、aaas、capability、generationcontrol | P12 资产/编写/准入/发布；运行调用授权由 P02 消费 P01  |
| runtimeengine                              | P02 执行权威/恢复；P12 发布解析；P17 worker 装配      |
| orchestration                              | P05 协作语义；P06 旧协议；P12 具体编排模式            |
| pluginhost、sandbox                        | P07 执行隔离；P10 生命周期；P20 外部依赖部署          |
| pluginmarket、pluginruntime                | P10                                                   |
| skills                                     | P11                                                   |
| document                                   | P14；字节由 P13                                       |
| knowledge、memory、memoryworkbench         | P16，含对应 Matter 行为映射                           |
| messaging、notifications、asr              | P15                                                   |
| automation                                 | P17                                                   |
| audit、observability                       | P18                                                   |
| governance                                 | P01 身份/租户治理；P09 配额；P18 审计；P19 逐路由销账 |
| branding、tags                             | P21a                                                  |
| websearch                                  | P21b                                                  |
| evaluation、experimentation                | P21c                                                  |
| recruitment                                | P21d                                                  |
| capabilityconversion                       | P21e                                                  |

旧 `plugins/builtin`、23 个 cmd、后台循环、文件卷、SDK/构建脚本并不包含在上述 34 个模块计数中，继续由 P22 建独立资产条目并指向 P07/P10/P12/P14/P15/P16/P17/P20/P21，最终在 P23 销账。

## 6. 统一交付与验收模板

每个智能体写 `docs/verification/Pxx.md`，只记录自己实际执行的内容：

1. 来源契约、改动文件、对外接口、已完成子项与仍阻塞项。
2. 数据表/迁移草案、权限/凭据影响、是否改变既有数据解释。
3. 测试命令和结果，明确 mock、真实 DB、真实供应商、浏览器、OS/容器的区别。
4. 启动/取消/崩溃/重复/超时/清理的适用故障场景及结果。
5. 给 P00 的依赖、配置、导出、路由注册与迁移编号请求。

各阶段合并门禁：

- **G0 可分派：** 基线可重现、目录所有权/接口明确、既有身份成果保留且不发生并发抢改。
- **G1 S1 收口：** 排查 R01—R13 按所属阶段关闭：G1 先关闭执行/模型/隔离缺口，已修正 R10 保持回归；真实模型工具回路；F1—F4、WS 与旧协作基线有结果。
- **G2 平台闭环：** 真实身份、数据库模型/权限、计量、插件/技能/Agent 发布、选定渠道通过原页面验收；未接入的能力明确不可用。
- **G3 企业与产品：** Document/知识/其他在用产品完成；worker/存储多副本、平台矩阵、容量及恢复有证据。
- **G4 切换退役：** 迁移/对账/停写/切换/恢复/观察窗口和全部自有 Go 资产逐项验收。

优化增补门禁：G0 收取 O02 文件所有权和 O03 覆盖账本；G1 收取 O04/O05 的生产主体、发布配置、实际并发和取消证据；G2 收取 O01/O08 的已接通第一方能力及原页面场景；G3 收取 O06/O07 的多副本、订阅容量与排空恢复结果。某项优化跨阶段时分别记录子项，不一次性标整卡完成。

协议增补门禁：G0 收取 P25a 规范/SDK 版本与支持矩阵；G1 验证领域映射、授权及持久关联；G2 收取 P25b/c/d 的首批双向协议和标准插件真实互操作；G3 收取 P25e 的重启、多副本、撤权、未知副作用及容量证据。P19 在覆盖账本单列协议角色和 transport，P23 在切换清单纳入必需的 P25 profile，未支持的可选能力须明确声明。

## 7. 复制给智能体的通用提示词

把下面提示词和本文件对应任务卡一起交给一个智能体即可；每个智能体只领取一个任务或明确独占的子任务。

```text
你在 /Users/zhpeng/workspace/projects/code/company/KeeCo 执行任务 Pxx。
先读 AGENTS.md、README.md、docs/architecture.md、
docs/plans/2026-09-17-system-refactoring.md、
docs/plans/2026-09-17-refactoring-audit.md，
以及 docs/plans/2026-09-17-parallel-refactoring-worklist.md 中 Pxx 的任务卡、
第 8 节归属该任务的 O01—O08 优化项和总计划第 3.8 节的波次退出条件，
以及第 9 节 P25a—e 与总计划第 3.9 节中归属该任务的协议标准化要求，
第 10 节与总计划第 3.10 节的 Cordis 插件归属、依赖及卸载边界。

身份模块已有实现，2026-09-19 起由 Codex 集成接手；不另建身份系统，修改前核对第 1 节当前写入范围。
先核对当前实现和其他任务的交付，已有能力做增量修正，避免重复重构。
仅修改任务卡拥有的文件；app.ts、全局 contracts/config、根依赖/lock、
迁移编号与主文档由集成人处理，提交接口和接线说明即可。

遵守 Node.js/TypeScript、官方 Cordis、原前端不重写、不代理旧 Go 服务的约束。
模型/供应商/凭据/授权归数据库；YAML 保存基础设施配置及必要的受控密钥配置。
不打印密钥，不把真实配置或业务数据复制到测试/文档。
旧项目只读，数据库写入/迁移只在本任务隔离测试库或已明确授权的目标执行。

按失败用例/契约样本、最小实现、独立测试、集成说明逐项完成任务卡。
依赖未就绪可用测试替身独立验证，生产路径不得假登录、无条件授权、假执行成功。
提交/分支遵守仓库工作流；本任务不包含生产切换或删除旧资产。
交付 docs/verification/Pxx.md，列实际测试结果、数据影响、未验收项和给集成人的接线清单。
```

<a id="node-optimization-tasks"></a>

## 8. Node.js / TypeScript 优化任务（2026-09-18 增补，全部待实施）

以下为原 Pxx 的增量要求，不表示重新分派已占用文件。P00 仍独占公共入口/config/contracts 导出/依赖/迁移编号；新增路径为建议位置，领取前确认所有权。依赖缺失可以独立做契约测试，生产接线必须消费真实服务。每项按“反例或负载基线 → 最小实现 → 领域回归 → 生产装配/原页面验收 → 更新 Pxx 验证记录”推进；不因优化提交文档而创建提交、部署或变更真实数据。

### 8.1 O01：受信第一方能力原生接入

- **主责/依赖：** P10 定义统一工具调用入口，P14/P15 各自拥有 Office/渠道实现；依赖 P01/P02 的授权与执行控制、P13 制品、P22 旧资产映射。P07 继续管理不受信执行。
- **文件：** 现有 `apps/api/src/plugin-tools.ts`、`plugin-activator.ts`，`packages/channels/src/{registry,inbound,outbound}.ts`、`packages/document/src/`；建议新增 `packages/office-kernel/`、`packages/channels/src/adapters/`。新包登记与 app 接线交 P00。
- **步骤：** 逐项登记旧 Office 16 工具及渠道协议/副作用；收编 Node 内核、移植首个渠道适配器；使用编译期受信清单装配到官方 Cordis，统一入口调用领域端口；逐操作对拍后扩展其余渠道。
- **验收：** 直接调用仍强制工具允许集、主体授权、审批和版本冲突；同一回执重放不重复改文档；未知外发结果不盲重发；重计算不阻塞 API；不受信代码无法借受信清单进入 API。原 Node 内核中的网络/进程依赖必须复核，第一方身份不等于可绕过租户规则。
- **测试：** 扩展 `tests/api-plugin-tools.test.ts`、`tests/document-authority.test.ts`、`tests/channels-inbound.test.ts`、`tests/channels-outbound.test.ts`；新增 `tests/office-kernel.test.ts` 与首个渠道协议 fixture。真实渠道收发和原 Office 页面另列证据。

### 8.2 O02：领域装配与可确认的资源关闭

- **主责/依赖：** P00，资源所属模块提供在途等待、停止领取、关闭及实际释放结果；P17 提供消费者排空接口。不建立独立 Cordis runtime/DI 包。
- **文件：** `apps/api/src/{app,runtime,index}.ts` 与各领域包的 `src/plugin.ts`；`apps/api/src/composition/` 仅组合部署插件清单。每个可装配上层能力须有官方 Cordis 插件入口和明确服务依赖，普通领域类在所属插件内部构造，不要求每个对象继承 Service。
- **步骤：** 列出插件提供/消费的服务与资源所有权；将 app.ts 业务构造逐域移入插件，保留路由行为；通过官方依赖机制装配，缺必需服务不接收业务；创建失败时清理已创建资源；关闭按停止入口/领取、在途收敛与回执、宿主退出、数据库/Redis 关闭分层执行。只有互不依赖的释放可并行。
- **验收：** Redis 连接失败、路由初始化失败、后台任务挂起、宿主退出失败均有结果；关闭超时留下可恢复账本状态并报告未释放资源；不能仅凭定时器已清或 Cordis dispose 回调执行宣称清理成功。就绪检查反映已启用关键消费者的依赖状态，缺依赖禁止假就绪。
- **测试：** 扩展 `tests/foundation.test.ts`，新增 `tests/app-lifecycle.test.ts`；验证无剩余任务对已关闭 pool 发请求，停止后无新任务被领取，重复 close 幂等。

### 8.3 O03：公开 schema、旧协议适配与 SDK

- **主责/依赖：** P19 定义覆盖账本/客户端契约，领域任务拥有 DTO 转换，P00 管公共导出。保持 `src/client` 业务源码只读。
- **文件：** `packages/contracts/src/` 按域新增 schema，`apps/api/src/` 对应 HTTP/WS 适配；建议新增 `packages/client-sdk/`、`tests/compatibility/`、`docs/migration/api-coverage.json`。
- **步骤：** 枚举方法+路径+认证+请求/响应/错误/分页/游标样本；为已有 Node 接口建立 schema 与类型推导；隔离旧契约映射；生成或维护消费同一 schema 的 SDK；自动比对路由及原客户端解析器。
- **验收：** contracts/SDK 无 Node/Cordis/DB 传递依赖；Cookie、旧错误信封、大整数、空值/省略字段、WS 帧均兼容；不将数据库实体直接导出。已有持久 JSON、摘要和 ID 解释保持不变，需要修改时提供版本及对账方案。
- **测试：** `npm run frontend:check` 只证明既有 3 文件摘要；新增 `tests/compatibility/legacy-contracts.test.ts` 才验证行为。CI 加无 DOM SDK 样本和浏览器依赖检查，不把类型通过当作协议通过。

### 8.4 O04：已发布 Agent 的生产执行配置

- **主责/依赖：** P12 提供发布解析，P05 绑定分支，P02 执行；P01 提供 verified principal/授权，P03/P10/P11/P13 提供模型、插件、技能和制品解析，P00 统一接线。
- **文件：** `packages/agent-platform/src/lifecycle-service.ts`、`packages/collaboration/src/service.ts` 的 `PublishedAgentResolver`、`packages/agent-runtime/src/service.ts` 及其 `domain/`、`store/` 文件、`apps/api/src/{app,runs}.ts`。解析结果契约按实际消费需求落位，不新增全系统通用 Context 类。
- **步骤：** 明确并保存 tenant/workspace、提交主体、发布修订、模型/路由引用、工具/技能版本、预算及目标能力；校验发布准入和资源授权后提交；恢复使用持久引用；每次执行复核撤权/禁用并在适配边界解密。模型路由的固定版本或动态解析规则须显式约定。
- **验收：** 两种真实已发布 Agent 使用不同配置产生可区分行为；不能用相同 prompt/空工具/workerId 代替用户配置；跨 tenant/workspace 查询、取消、回退都拒绝；撤销发布/授权、资源版本漂移及进程重启有确定结果；账本/事件不含密钥。
- **测试：** 扩展 `tests/api-runs.test.ts`、`tests/api-authz.test.ts`、`tests/api-model-catalog-wiring.test.ts`；新增 `tests/published-agent-execution.test.ts` 跑真实 PG+发布服务+执行器，模型 mock 与真实供应商回路分别登记。

### 8.5 O05：有界并发、执行取消与增量传输

- **主责/依赖：** P02 拥有执行控制/账本，P17 拥有调度装配，P04/P07 实现模型/宿主控制，P06 做流适配，P09 做中断计量；P01/O04 前置授权不可省略。
- **文件：** `packages/agent-runtime/src/service.ts`、`execution/{target,model}.ts`、`execution/providers/`、`execution/isolated.ts`、`store/{port,memory,pg}.ts`；`apps/api/src/collaboration-ws.ts`；新增 worker 装配归 P17。
- **步骤：** 先用慢模型记录当前串行与队首阻塞；按空闲槽位领取并并发执行，增加租户/供应商/目标容量和公平性；续租与旧代际拒绝配套实施；传递截止时间、取消信号及增量。AbortSignal/回调只在进程内控制端口传递，跨进程持久化取消意图/标识，不序列化进程对象。
- **验收：** 两个独立调用可重叠、容量始终有界、慢租户不独占；长于初始租约的调用不被重复有效推进；浏览器断线不取消任务，显式取消最终得到中止确认或未知结果；中断仍保存已发生用量。流增量带代际/序号与背压，不能冒充终态回执，重连可从快照/持久事件收敛。
- **测试：** 扩展 `tests/agent-runtime-service.test.ts`、`tests/model-adapters.test.ts`、`tests/isolated-host.test.ts`、`tests/collaboration-ws.test.ts`、`tests/model-metering.test.ts`；新增 `tests/worker-concurrency.test.ts`。CPU 工作池只接经测量确认的重计算，网络 I/O 不逐请求创建线程。

### 8.6 O06：独立 worker 与共享消费者机制

- **主责/依赖：** P17/P00；P02/P05/P09/P15/P16 提供各域领取、处理、确认/失败接口。先交执行消费者，自动化时区/occurrence 及企业容量仍按原 P17 后续步骤。
- **文件：** 建议新增 `apps/worker/src/index.ts`；复用 `packages/agent-runtime`、`packages/usage/src/outbox.ts`、`packages/channels/src/{outbound,completion}.ts`、`packages/knowledge/src/service.ts`。共享调度机制先在真实消费者间提取小型内部模块，不引入通用平台框架；目录与 TS 引用交 P00 确认。
- **步骤：** 修复计量 flusher 错接会再次入队的 store；定义消费者 start/stop/awaitIdle 及处理结果；迁出 API 定时循环；验证同进程与独立 worker 的等价领域行为；再接其他消费者及多副本。
- **验收：** Run、计量、外发和索引各自保留持久权威与重试分类；账本失败时计量重试次数增长、退避生效、不会报告伪成功；外发未知副作用不自动重做。双 worker 不重复有效推进，杀进程/DB 断线/滚动退出可恢复；退出不继续拉新批次或等待清空无限新工作的队列。
- **测试：** 扩展 `tests/usage-outbox.test.ts`、`tests/api-metering-wiring.test.ts`、渠道及知识领域测试；新增 `tests/worker-recovery.test.ts`，验证实际子进程终止/重启。单机与企业配置均来自 YAML；PG outbox 继续作为权威，不增加平行权威队列。

### 8.7 O07：共享事件读取与可恢复唤醒

- **主责/依赖：** P05 定义持久事件读取，P06 实现订阅分发，P01 提供持续撤权，P18 采集指标，P17/P00 协调多进程生命周期。
- **文件：** `packages/collaboration/src/{store,pg}.ts`、`apps/api/src/{collaborations,collaboration-ws}.ts`；按需新增共享读取实现，不将 Fastify/WS 引入领域包。
- **步骤：** 保存相同协作多订阅的查询数与推送延迟基线；合并实时尾随读取，历史游标独立补读；逐连接做权限过滤、撤权和有界队列；负载需要时增加 LISTEN/NOTIFY 唤醒，保留重连补读与低频扫描。
- **验收：** 不同游标不漏事件/不混流、撤权及时终止订阅、慢连接不拖住其他连接；丢通知、监听连接重建、重复通知均从持久日志恢复。共享缓存隔离作用域，通知不含正文/凭据；诊断 Monitor 不作为业务事件来源。
- **测试：** 新增 `tests/collaboration-event-fanout.test.ts`，扩展 `tests/collaboration-ws.test.ts` 与 PG 契约。容量记录固定订阅数/协作数、数据库查询量、p95 推送延迟、内存和慢连接数量；阈值在负载前声明，不预设性能提升比例。

### 8.8 O08：编排策略组合与整条业务链验收

- **主责/依赖：** P05/P12 定义模式策略，P19/P00 建整链验收；消费 P02/P04/P10/P14/P17 与 P21c 的真实能力。仍按 `docs/migration/orchestration-patterns.md` 逐模式登记，不按模式数量重建独立进程。
- **文件：** `packages/collaboration/src/` 可新增 `strategies/`，`packages/agent-platform/src/runtime-modes.ts`，`docs/migration/orchestration-patterns.md`；新增 `tests/orchestration-strategies.test.ts`、`tests/e2e/` 和独立 `vitest.e2e.config.ts`/浏览器 runner 配置（由 P19 按实际工具链选择）。
- **步骤：** 为各模式保存输入、计划、依赖/汇合、评估修订与恢复样本；从已实现行为提取共享策略原语；保持外层协作/内层执行状态各自权威；建立真实身份→发布 Agent→执行模型/工具→文档提案/确认→计量→重启恢复路径。
- **验收：** ReAct/ReWOO/ToT 等保留不同决策/引用/剪枝语义，评估能力未接通的模式明确不可用；重放不重复应用文档和计费；撤权/取消/重启在链路中生效。纯 HTTP 注入测试、mock 模型链、真实供应商及原页面浏览器验收分别记录。
- **测试：** 契约/策略进入默认套件，e2e 单独命令和 CI job，确保不会因根 `tests/e2e/**` 排除而假绿；保留原前端不变，页面关键操作使用真实后端。切换前所需真实供应商/渠道及历史数据对账不能以 fixture 代替。

### 8.9 波次检查与交付记录

- [ ] W0：P00 记录输入基线/文件所有权，P19 建覆盖账本，P02/P09/P20 关闭作用域、outbox 和容器清单缺口。
- [ ] W1：O03/O04 的最小生产链已接，O02 对新装配路径的失败清理有结果。
- [ ] W2：O05/O06 并发、取消、续租、独立 worker 和关停恢复有实际证据。
- [ ] W3：O01 第一方 Office/选定渠道及 O08 模式/原页面业务链通过。
- [ ] W4：O07 订阅容量及 P13/P20 存储/部署矩阵通过；未验收平台、模式和产品继续列缺口。

实施时先 `npm run build:server`，再用 `npx vitest run <本项测试文件>` 验证行为（workspace 测试可能消费 dist，不能以旧制品假绿）。每轮集成执行 `npm run check`、`npm run frontend:check`；P19 注册独立 e2e 命令后额外执行，P20 执行干净 npm ci/build/prune/start 与实际镜像运行。PG 测试使用各任务独立库/schema，共享集成库串行；涉及真实供应商、渠道或生产数据的验证遵守具体授权边界。

每项证据追加到对应 `docs/verification/Pxx.md`，写明 O 编号、输入版本/源码摘要、已接线入口、命令、结果、未测范围和后续依赖。普通计划文档修改检查格式、相对链接与任务一致性，不重写历史测试结果，也不勾选上述实施完成项。

<a id="protocol-tasks"></a>

## 9. P25a—e：开放协议标准化（2026-09-18 增补，全部待实施）

目标与首批 profile 以[总计划第 3.9 节](2026-09-17-system-refactoring.md#protocol-standards)为准。ACP 暂按 Agent Client Protocol v1 规划；用户如指定其他同名规范，P25a 先修订基线，不能按缩写猜测后直接接线。本节新路径为建议交付位置，实施前由 P00 协调所有权；不改原前端，不启动未经授权的远端服务或第三方包。

### 9.1 P25a：规范基线与领域映射（W0—W1）

- **主责/依赖：** P25 + P00/P19；P01/P02/P05/P10/P12/P13 提供领域端口。
- **文件：** 新增 `docs/migration/protocol-support-matrix.md`、`tests/fixtures/protocols/`；建议 `packages/contracts/src/protocols.ts` 仅存浏览器安全的自有描述/关联 schema。协议状态映射在各适配包，持久关联通过 storage 端口实现，SQL 编号由 P00/P22 分配。
- **步骤：** 固定规范 URL/版本/schema 摘要/许可和 SDK 精确版本 → 逐角色、transport、必选/可选能力建矩阵 → 核查现有代码 → 定义主体、发布修订、外部标识、幂等、事件及产物映射 → 保存正反例和迁移策略。
- **验收：** 不同租户、对端或连接的同名 task/session 不冲突；协议 request id 不被误当业务幂等键；未知版本/未协商能力有明确拒绝；标准版本、SDK 版本、业务修订分别记录。核心及 browser contracts 无协议 SDK 传递依赖。
- **测试/证据：** `tests/protocol-mapping.test.ts`、架构依赖守卫；`docs/verification/P25a.md`。检索未发现协议实现与未做完整互操作审计分别记录；已有 `packages/imports/src/formats/mcp.ts` 是旧描述静态解析，`apps/api/src/agent-plugins.ts` 的业务路由命名不证明 Agent Plugins 标准支持。

### 9.2 P25b：A2A 入站与出站（W1—W3）

- **主责/依赖：** P25；P01 认证/授权、P12 发布解析、P05 协作、P02/P17 执行恢复、P13 制品、P18 审计。
- **文件：** 建议 `packages/protocol-a2a/src/{server,client,mapping,store}.ts`、`apps/api/src/a2a.ts`；装配与对外发现路由由 P00 接线。包依赖官方经测试的 TypeScript SDK，不让核心导入适配器。
- **步骤：** 从已发布 Agent 投影 Card → 入站验证并委派同一应用服务 → 出站作为受授权远端 Agent 调用 → 持久化本地委派与外部任务关联 → 映射状态/输入/产物/取消 → 对接独立客户端和服务端。
- **验收：** 声明能力与实现一致；跨主体查询/取消拒绝；发布撤销、过期授权、流中断、远端长任务和产物授权有结果。网络超时后查证远端任务；无对端幂等保证时不重复发送潜在副作用请求。A2A 不提供的本地 rewind 能力不可伪造为远端回退。
- **测试/证据：** `tests/a2a-protocol.test.ts`、`tests/a2a-recovery.test.ts`、`tests/integration/a2a-interop.test.ts`、`docs/verification/P25b.md`；先以固定 schema/本地对端验证，再记录独立实现的双向结果，不能仅两个自有 adapter 回环。

### 9.3 P25c：ACP Agent 与 Client 双角色（W1—W3）

- **主责/依赖：** P25 + P24；P01 身份、P02/P05 会话执行、P07 进程隔离、P12 发布、P13 文件边界。
- **文件：** 建议 `packages/protocol-acp/src/{agent,client,session-mapping,transport}.ts`、`apps/cli/src/acp.ts`；P00 接 CLI 命令及官方 SDK，不创建新的客户端页面。
- **步骤：** v1 初始化/能力协商 → 映射认证和多轮会话 → 接 prompt/update/cancel 与权限决策 → KeeCo Agent 用标准 stdio 接独立客户端 → KeeCo Client 经宿主调用外部 ACP Agent。文件/终端服务按已协商能力接 P24/P07。
- **验收：** 未初始化调用、版本不匹配、权限拒绝/撤销、并发会话隔离、取消竞态、进程崩溃及实际清理可复现；日志不污染 stdout；工作区文件授权与绝对路径校验在能力执行边界完成。权限请求不能用无条件允许替代，远端提示词不能扩大本地权限；不支持的会话恢复/传输不广播。
- **测试/证据：** `tests/acp-protocol.test.ts`、`tests/acp-host-lifecycle.test.ts`、`tests/integration/acp-interop.test.ts`、`docs/verification/P25c.md`。标准客户端/Agent 可作外部测试依赖，但自有适配、CLI 和工具保持 Node/TS。

### 9.4 P25d：Agent Plugins、Agent Skills 与 MCP 运行链（W1—W3）

- **主责/依赖：** P11 写格式解析/导出，P10 写安装/升级/撤销，P25 写 MCP 适配；P07 宿主、P01/P03 凭据授权、P13 资产、P02 调用回执。
- **文件：** `packages/imports/src/formats/agent-plugins.ts`（新）、现有 `packages/imports/src/{adapt,handoff}.ts`、`packages/skills/src/manifest.ts`、`packages/plugin-platform/src/`；建议新增 `packages/protocol-mcp/src/{client,transport,tool-adapter}.ts`。
- **步骤：** 固定官方样本及 schema → 静态发现组件并逐项诊断 → 映射原始元数据/版本与平台资产 → 准入后启动受控 MCP 连接 → 协商并发现/调用工具 → 产物和回执入现有链路 → 导出可移植组件及差异报告。标准允许的非 SemVer 版本保留原文，不因内部 SemVer 假设错误判为格式非法；平台有额外限制时单列准入原因。
- **验收：** root manifest 与组件发现遵守规范，未知字段/扩展及损坏组件按规范分别处理，不能一概 strict reject；路径逃逸、符号链接和归档资源限额由安装安全层校验。原生平台 manifest 与标准 `plugin.json` 分离；旧格式显式适配。标准 MCP 配置进入受控启动端口，不让服务读取 `.env` 或继承任意宿主环境；占位符仅按规范允许字段展开，凭据通过受控绑定注入。
- **运行验收：** stdio / Streamable HTTP 分别完成真实初始化、工具发现、调用、取消/失败及关闭；工具名称保留与内部 capability 的无冲突映射。工具副作用提示不能直接赋予重试权限；连接凭据不跨 origin 转发。安装撤销切断后续调用，半升级可恢复；可导入≠可安装≠可调用≠互操作通过。
- **测试/证据：** `tests/agent-plugins-format.test.ts`、`tests/mcp-runtime.test.ts`、`tests/integration/agent-plugins-interop.test.ts`、`docs/verification/P25d.md`。Skills 以 [Agent Skills 官方规范](https://agentskills.io/specification)为格式依据，格式兼容与执行脚本授权分开。

### 9.5 P25e：互操作、故障恢复与交付门禁（W2—W4）

- **主责/依赖：** P19/P25，P00 接 CI，P07/P17/P18/P20 验证进程、恢复、审计及部署。
- **文件：** `tests/integration/*-interop.test.ts`、`tests/fixtures/protocols/`、`docs/migration/protocol-support-matrix.md`、`docs/verification/P25e.md`；协议集成测试使用独立 Vitest 配置/命令，由 P00 注册根脚本和 CI。
- **步骤：** 每个 profile 固定独立对端实现/版本 → 跑正反例 → 杀 API/worker/子进程及断连接 → 重启查证并重连 → 撤销权限/安装/发布 → 验证泄漏、重复副作用和跨作用域边界 → 记录容量与关闭时间。
- **验收：** 不可映射语义、可选特性和测试缺口全部可查；重连不丢终态或把取消当成功；旧 attempt 回执不能推进新任务；远端任务仍在运行时本地不能宣称已终止。API 与独立 worker 共用同一委派账本；单进程通过不替代多副本验证。
- **交付命令：** 实施前先确认测试 runner 实际收集文件；构建后执行相关单元测试及新增 `npm run test:protocols`（待 P00 注册，不是当前已有脚本），再执行 `npm run check` 和 `npm run frontend:check`。独立对端在本地隔离环境可验证，不依赖生产凭据；确需外联时按既有授权与配置运行。
- **退出清单：** [ ] G0 基线明确；[ ] G1 授权/持久映射；[ ] G2 A2A 双向、ACP 双向、标准插件及 MCP 两类 transport 互操作；[ ] G3 恢复/多副本/撤权/容量。每项附命令、输入摘要、规范版本、对端版本、结果和未测范围；本次文档更新不勾选。

<a id="cordis-adoption-tasks"></a>

## 10. Cordis 插件体系下的借鉴与实施约束（2026-09-18 增补，分批实施中）

按[总计划第 3.10 节](2026-09-17-system-refactoring.md#cordis-plugin-adoption)吸收 OpenClaw v2026.9.4 的能力设计。以下为原任务的增量，不另建框架，不表示已实现或已分派。

**首批实施记录（2026-09-18）：** 已登记 `packages/agent-context/`，通过官方 Cordis `Service` / `ctx.plugin` 提供上下文服务，并由 API bootstrap 装配和逆序释放；`agent-runtime` 只新增不依赖 Cordis 的 `AgentContextComposer` 消费端口。首版在 model call 意图创建前生成有字符预算的派生 transcript，原始 driver transcript 不改写；assistant 工具调用与后续 tool 回执按原子组保留，摘要及 call metadata 记录来源数量、压缩数量和 `bounded-transcript-v1` 策略版本。已覆盖 `tests/context-composition.test.ts`、`tests/context-compaction.test.ts`、`tests/cordis-plugin-composition.test.ts` 及 foundation 生命周期测试。Monitor 不作为上下文插件必需依赖，避免诊断能力成为执行权威。会话只读端口、记忆召回/删除/撤权、模型 token 预算、摘要独立持久化，以及其他业务域插件化仍待后续批次；本记录不勾选 G1/G2。

1. **P00 / O02：先收口插件装配。** 每个领域交付现有包内 `src/plugin.ts` 或明确的受信插件入口、提供/消费服务、必需/可选依赖和资源责任；P00 接 API/worker bootstrap。部署清单只组合官方插件，不能成为自研 loader。先迁一个真实领域并验证失败边界，再推广；纯函数/类继续复用。证据归 `docs/verification/P00.md`。
2. **P02/P05/P16：上下文与记忆插件。** 首批已交付上下文消费端口、字符预算、组装/压缩 Cordis 服务及 Agent model-call 接线；继续交付会话只读端口、模型 token 预算和记忆召回依赖。`packages/agent-context/` 已由 P00 登记。原始 transcript、工具配对和授权保留；摘要记录来源/策略版本；可选记忆服务缺失按明确策略降级，不能伪造召回。验证 `tests/context-composition.test.ts`、`tests/context-compaction.test.ts` 及记忆删除/撤权。
3. **P10/P11/P12：技能提案与能力目录插件。** 复用 skills 修订/撤销、plugin-platform 安装准入及 agent-platform 发布；学习/评估插件通过服务提交提案。能力目录是业务查询投影，安装态、授权态与执行可用性分别记录，不建立第二套 Cordis registry。验证提案→评测→批准→修订，以及租户停用不卸载其他租户共享服务。
4. **P15/P17/P25：入口及执行适配插件。** 渠道、自动化、A2A、ACP、MCP 分别交付受信插件入口，显式依赖认证、协作/执行、存储及宿主服务。外部标准包不在 API 进程执行；各协议状态映射独立，恢复读取账本/outbox，不依赖 Cordis 内存事件。扩展现有渠道/worker/协议互操作测试。
5. **P01/P07/P18/P20：策略与运行保障插件。** 审批、凭据、审计和 Doctor 通过所属插件服务提供。授权缺失、拒绝或撤销不能被 hook 覆盖；资源所有人提供真实清理结果，Monitor 只观察。复用原精确操作审批和关闭要求，不复制参考项目的权限或配置权威。

每项交付必须回答：**来源版本及借鉴行为 → 所属 Cordis 插件 → 提供的服务及消费者 → 必需/可选依赖 → 持久状态归属 → 卸载/依赖消失/恢复行为 → 验收证据**。参考项目的 hook、slot 或 registry 先分解为领域策略、官方服务依赖或业务目录，不能机械复制框架结构。

新增门禁：G0 收插件依赖/资源矩阵；G1 验证 Agent/协作及前置服务的真实 Cordis 装配；G2 验证上下文、技能、渠道和 P25 插件组合；G3 验证 API/worker 按角色装配与恢复。新增 `tests/cordis-plugin-composition.test.ts` 使用锁定版本真实 Cordis，覆盖必需依赖缺失/晚到/撤销、可选依赖降级、部分初始化失败、作用域撤销后无残留订阅、重复关闭、插件停用后账本可恢复。关闭超时保留可核对失败，不能把 foundation 标记当全局释放证明。插件化不等于必须热更新，不以每租户创建 Context 代替隔离。实施交付仍运行 `npm run check`、`npm run frontend:check` 及对应集成检查。

## 2026-09-19 11:36 执行增补

本批新增 [P01b 身份权限治理](2026-09-19-p01b-coding-task.md) 与 [M01b 模型目录隔离迁移](2026-09-19-m01b-coding-task.md)，分别交 Claude Code 与 Cursor。E01 技能资源授权/可信调用、Office Document 工具与 A2A 继续按独立 review 修复；文件所有权和最新验证见[第十轮分派记录](2026-09-19-migration-dispatch.md#第十轮并行接续与独立复核2026-09-19-1136)。不把本批新增代码或局部测试作为原任务整体完成。
