# 验证记录

验证日期：2026-09-17。环境：macOS、Node.js 24.19.0、npm 11.19.1、独立本地 PostgreSQL 17 测试实例。

## S1：原生 Agent 运行时、执行平面与导入支撑（2026-09-17）

### 实际变更与代码位置

| 变更                   | 位置                                                                                                                                                     |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 领域模型与状态机       | `packages/agent-runtime/src/domain/`（state、driver：模型/工具双路推进、预算判定）                                                                       |
| 权威账本与 outbox      | `packages/agent-runtime/src/store/`（port 接口、memory 单节点实现、pg 事务实现：CAS 推进、FOR UPDATE SKIP LOCKED 认领、作废条目事务内跳过）              |
| 数据库表               | `migrations/0002_agent_runtime.sql`（runs/tasks/calls/attempts/checkpoints/事件日志/outbox/导入记录）                                                    |
| AgentRunService 主循环 | `packages/agent-runtime/src/service.ts`（submit/step/dispatchAll/submitReceipt/cancel/rewind/recover；代际幂等键；副作用分类；预算执行）                 |
| 执行平面契约           | `packages/agent-runtime/src/execution/`（target：ExecutionTarget/ToolCapability/命令与回执；model：ModelClient 端口 + Echo/Scripted 适配器）             |
| 生态导入静态检查       | `packages/imports/src/index.ts`（清单 schema、inspectImport、digest、内存/PG 存储）                                                                      |
| 协作协调领域           | `packages/collaboration/src/domain.ts`（外层状态机与转移表、命令前置矩阵、参与者准入、消息边界、失败可重试分类；纯函数无 I/O）                           |
| 协作存储与外层 Run     | `packages/collaboration/src/{store,memory,pg}.ts`（port、单节点内存、PG 事务实现：事件与状态同事务追加、FOR UPDATE 串行化、乐观版本 CAS、重试重生边）    |
| 协作服务               | `packages/collaboration/src/service.ts`（submitRun 幂等、attempt 编排、reconcile/reconcileAll 收敛、命令矩阵、askInput/submitInput、waiting_input 协议） |
| 协作数据表             | `migrations/0003_collaboration.sql`（collaborations/participants/messages/events/runs，forward-only）                                                    |
| 协作公开 API           | `apps/api/src/collaborations.ts`（协作 CRUD、参与者、消息+撤回、事件游标、外层 Run 提交/命令/问询/输入）                                                 |
| Gateway 装配           | `apps/api/src/app.ts`（store 按数据库配置选择、后台恢复+派发+收敛循环、观测桥接 Monitor、组件状态）                                                      |
| 配置                   | `packages/config/src/index.ts` + `config/example.yaml`（runtime：authority/workerId/leaseTtlMs/tenantId/workspaceId）                                    |

### 契约 / 数据 / 配置影响

- 新增公开协议：`/api/v1/runs*`、`/api/v1/imports*`、`/api/v1/collaborations*`（见 README 表格）。原前端路由与 Monitor SSE 语义未改动。
- 数据：新增 `0002_agent_runtime.sql`、`0003_collaboration.sql`（均 forward-only）；未连接、未读取、未迁移任何旧项目数据库。
- 配置：`runtime` 段带默认值（prefault），现有无数据库配置仍可启动（账本退化为单节点内存，启动时记录 `store.memory_local` 警告）。服务仍不读取环境变量或 .env；无凭据进入源码、日志或文档。

### 验证命令与结果

- `npm run check` 全部通过：ESLint + 架构守卫、严格类型检查（含 tools 配置）、`npm test`（build:server + vitest）、构建、Prettier。
- `npx vitest run`：12 个测试文件 162 项全部通过（本机提供 `.local/test-database.yaml` 指向专用临时 PostgreSQL 17 实例时含全部数据库路径；后续增补节将此基线提升至当前数值）：
  - `tests/agent-runtime-service.test.ts` 22 项 —— 同一组服务契约对 InMemoryRunStore 与 PgRunStore 双后端执行：完整 model→tool→model 循环、Echo 端到端、提交去重/冲突、重复回执恰好一次、崩溃后租约回收续跑、external-unknown 不盲目重试、模型不可用失败、预算耗尽、不受信能力拒绝、取消与迟到回执收敛、回退屏障+旧代际回执归档。
  - `tests/agent-runtime.test.ts` 26 项 —— 领域状态机与存储单元。
  - `tests/api-runs.test.ts` 5 项 —— HTTP 层提交/幂等/列表/事件游标断档快照/检查点与取消回退拒绝码/Monitor 桥接。
  - `tests/imports.test.ts` 9 项 —— 静态检查判定（importable/partial/rejected/非法 entry）、存储 upsert 双后端契约、导入 API、以及跨系统不受信边界：导入声明的能力提交 Run 后 dispatch 以 `no_execution_target` 失败记账，Run 完成，导入永远不构成执行路径。
  - `tests/collaboration-domain.test.ts` 7 项 —— 外层状态机转移表（含重试重生边、内层收敛边）、命令前置矩阵、失败可重试分类、参与者准入规则、消息边界。
  - `tests/collaboration.test.ts` 46 项 —— 同一组协作契约对 InMemoryCollaborationStore 与 PgCollaborationStore 双后端执行：创建+属主+事件+键集分页、参与者准入（人类邀请→invited+system_notice、代理限制、重复）、消息线程序列/撤回/游标、subscribeEvents 从游标尾随事件日志（追加后送达、退订后静默）、外层写入守卫（版本 CAS、非法转移、终态重生）、完整 submit→dispatch→reconcile 循环与事件序、submitRun 幂等/冲突、未派发即取消、在途回执取消收敛（DeferredModel）、interrupt→resume 续接新 attempt、可重试失败重试与次数上限、不可重试失败拒绝、waiting_input 协议与提示词续接、pause/continue、命令前置拒绝、崩溃恢复（received 重启、queued+内层已完成的收敛）、reconcileAll；多代理分支（agents 校验、扇出+全成汇合、单分支失败+兄弟取消、整体取消、在途取消收敛、retry 重建、崩溃重启、askInput 拒绝）。
  - `tests/api-collaborations.test.ts` 7 项 —— HTTP 层协作创建/键集列表/404/400、参与者邀请+代理规则拒绝、消息线程与撤回、外层 Run 提交幂等+事件序、多代理提交 branches 可见与 agents 形状校验、命令与输入协议拒绝码、事件流 SSE（404、积压回放、HTTP 发消息实时到达、帧 id=seq）。
  - `tests/foundation.test.ts` 15 项、`tests/storage.integration.test.ts` 2 项 —— 既有 foundation 回归与迁移行为（并发迁移串行化/校验和/事务回滚；同库共存隔离见下节增补）。
- 真实进程冒烟（临时隔离 PostgreSQL 17，YAML 配置 `--config` 启动）：`db migrate` 后 `/health/ready` 返回 `database: ready`、组件表 collaboration=active；创建协作→邀请（invited+system_notice）→提交 Run（created→succeeded，attempt 1，事件序 collaboration.created→participant.added→message.posted→run.received→planning→queued→started→succeeded，head=9）；重启进程后协作与 Run 状态从 PG 恢复，幂等重放返回 200 duplicate。
- 手动核验：`npm test` 于无 `.local/test-database.yaml` 时数据库路径跳过（此前已验证的跳过行为不变）。测试实例重建方式：`initdb -D /tmp/keeco-pgtest/data -U keeco`（pg_hba 置 trust、仅监听本地）→ `pg_ctl start` → `createdb -U keeco keeco_test` → 写 `.local/test-database.yaml` 指向该库；该实例为一次性资源，验证后停止并删除配置。

### 未验收项（不得视为已通过）

- ~~真实模型供应商调用未验收~~ **已验收**（2026-09-22）：按既有指示直接用旧库现有目录数据（不走 YAML 粘贴 key），`scripts/verify-real-model-loop.mjs` 经开发库目录解析 sophnet/DeepSeek-V4-Flash（openai.chat），密封凭据在适配器边界解密，真实厂商调用完成 模型→test.echo 工具→模型 回路并返回 vendor usage——见 `docs/verification/2026-09-22-s1-closeout.md` §6。~~边界：deepseek 直连路由登记协议与厂商能力不匹配（openai.responses vs HTTP 400，目录数据治理项）~~ **已闭环**（2026-09-22，S2 切片 G）：路由 `01a09e2e-c735-7cee-ac15-2d9f8b96b80f` 协议修正为 openai.chat 并登记 provider_protocol_checks 通过行；同时实证出第二层原因——deepseek 直连强制 OpenAI 函数名模式 `^[a-zA-Z0-9_-]+$`，带点能力 id（test.echo）触发 HTTP 400，已在 openai.chat 适配器边界加"出站净化、入站恢复"（transcript.ts sanitizeOpenAiToolName / openAiToolNameRestorer），`verify-real-model-loop.mjs deepseek/deepseek-flash` 真实回路连续 PASS（vendor usage 回传）。其余协议路由未逐家实测。openai.chat / anthropic.messages 适配器另有本地 mock 服务器全量契约验证（见增补节）。未配置目录时运行回退 Echo 适配器并以 `model.echo_local` 告警。
- ~~隔离插件宿主未实现~~ **已交付**（2026-09-17，进程隔离宿主 + YAML 配置面 + 真实进程冒烟；见增补节）。边界说明：这是进程边界不是强化沙箱（无 seccomp/seatbelt、同用户同文件系统）。
- 协作层已实现状态机/参与者/消息/事件/外层 Run 与收敛，事件流 SSE 实时端点已实现（见增补节），多代理并行分支编排已交付（见增补节），对旧前端的协作 WebSocket 兼容层已交付（2026-09-17，见增补节与 `docs/migration/collaboration-ws-protocol.md`）；跨租户授权语义未实现也未验证，WS 兼容端点暂未认证（S2 身份落地时补齐）；当前所有协调为单租户本地信任作用域。
- ~~旧项目数据库接入~~ **已验收**（2026-09-17，真实旧库 `tlaic-dev.netbird.selfhosted:5432/tongminglaic`：迁移、schema 隔离、业务写入、重启持久化、幂等重放全部通过，见增补节）。剩余：旧业务数据的读取与迁移未开始（S2+，本阶段只新增自有 schema，未触碰任何旧表）。
- ~~CLI 运行时观测命令未实现~~ **已交付**（2026-09-17，`runs list/show/events` 直读权威账本，服务离线可查；见增补节）。
- 远程设备执行端、S2 身份/租户授权、多副本与故障切换验收均未开始。
- 本机 Docker daemon 未启动，未执行镜像构建或容器启动；CI 未在远端运行。

### 阶段进度与下一步

S0 完成；S1 完成条件逐条达成（2026-09-22 收口）：真实旧库接入、协作事件流 SSE、协作 WebSocket 兼容层、CLI 运行时观测命令、隔离插件宿主与多代理并行分支编排此前已交付；本轮补齐 O05 有界并发/续租/取消、O06 独立 worker、P06 全部协作模式命令、O04 真实发布配置生产接线、F1—F4 联合故障证据，并经数据库目录解析完成真实模型→工具→模型回路（sophnet 实测 PASS）。逐条证据与剩余诚实边界见 `docs/verification/2026-09-22-s1-closeout.md`；随后进入 S2（身份会话认证首个切片已交付，见文末增补节）。

---

## S1 增补：多代理并行分支编排（2026-09-17）

一次外层 Run 可按 `agents`（2–8 个唯一 id）扇出为**多个并行内层 Run**：外层只记录与汇合，内层仍是唯一执行权威。所有分支执行同一提示词；并行度来自内层 outbox 的派发循环。

### 实际变更与代码位置

| 变更                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 位置                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| 领域与存储：`OuterBranch{agentId, innerRunId, status}`（queued/running/succeeded/failed/cancelled）挂在外层 Run（仅多代理提交时非空，单分支保持 null 不变）；memory/PG 双实现、乐观 CAS 补丁、事件同事务                                                                                                                                                                                                                                                                                                                 | `packages/collaboration/src/{domain,store,memory,pg}.ts`          |
| 数据表：`collaboration_runs.branches jsonb`（forward-only）                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `migrations/0004_collaboration_branches.sql`                      |
| 服务层：submitRun 校验 agents（长度 2–8、唯一，否则 rejected-agents）；startBranchAttempt 按 `{requestKey}:a{attempt}:b{index}` 幂等键逐分支提交内层 Run；reconcileBranches 逐分支观察内层状态并记录转移事件（run.branch_queued/started/succeeded/failed/cancelled）；join 规则：全成→succeeded、任一失败→failed+取消活跃兄弟分支（无孤儿工作）、cancelling 在全分支沉降后收敛 cancelled；cancel/interrupt 经 activeInnerIds 覆盖全部分支；askInput 对多分支拒绝（multi-branch-unsupported，续接语义目前仅定义于单分支） | `packages/collaboration/src/service.ts`                           |
| 契约：outerRunSubmitSchema 新增可选 `agents`（2–8 唯一）；outerRunPublicSchema 新增 `branches`（可空数组：agentId/innerRunId/status）                                                                                                                                                                                                                                                                                                                                                                                    | `packages/contracts/src/index.ts`                                 |
| API：agents 透传、rejected-agents→400 INVALID_SUBMISSION、toOuterRun 映射 branches                                                                                                                                                                                                                                                                                                                                                                                                                                       | `apps/api/src/collaborations.ts`                                  |
| 测试：协作契约新增 8 项（双后端各 8，共 16）——非法 agents 拒绝+askInput 多分支拒绝、3 代理扇出+全成汇合（事件序含 branch_succeeded×3）、单分支失败→外层 failed+活跃兄弟取消、未派发整体取消（全分支内层 canceled）、在途取消收敛（一分支在途+两分支 pending，branch_cancelled 事件）、多分支 retry 重建全新内层（6 个互不相同 id）、崩溃恢复（branches 声明未扇出→reconcile 重启 attempt）；API 层新增 1 项（提交/view/branches 可见、单分支 branches=null、1/重复/9 个 agents 均 400）                                  | `tests/collaboration.test.ts`、`tests/api-collaborations.test.ts` |

### 验证结果

- `npm run check` 全部通过；提供测试库时 12 文件 **162 项**全部通过（协作契约 32→46，API 协作 6→7）。测试后已停止临时实例并删除配置。
- 真实进程冒烟（临时 PG keeco schema + `db migrate` 含 0004）：提交 `agents:["planner","coder","reviewer"]` → 202，三个分支各得独立 inner run（run_f4dd…/run_11e7…/run_7ea2…），单次请求内收敛 succeeded；事件序 run.received→planning→queued（payload 带 branches）→started（payload 带 agents）→branch_succeeded×3→succeeded（branches:3）；列表/详情均返回 branches；单元素 agents 列表 400。冒烟 schema 已删除。
- 设计注记：dispatchAll 串行派发 outbox，故"并行"是分支互不等待地各自走完账本生命周期（见单分支失败测试：失败分支结算后其余分支继续/被取消），不是同一毫秒并发调用模型。

---

## S1 增补：隔离插件宿主（2026-09-17）

不受信工具代码在**独立子进程**执行，绝不进入 Gateway 进程。这是进程边界（满足“不受信插件不得在 Gateway 进程执行”约束），不是强化沙箱：无 seccomp/seatbelt、同用户同文件系统，confinement 硬化属后续工作，配置示例已注明。

### 实际变更与代码位置

| 变更                                                                                                                                                                                                                                                                                | 位置                                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| 子进程宿主：stdin 行 JSON 请求、fd 3 回复（工具 stdout 噪声永不破坏协议）、惰性 `import(pathToFileURL(entry))`、命名 run 或 default.run 契约                                                                                                                                        | `packages/agent-runtime/src/execution/isolated-host.ts`        |
| 父进程侧 `IsolatedProcessTarget`：`spawn(execPath, stdio 4×pipe, env {})`、就绪握手、逐调用超时→SIGKILL→下次调用复活、旧子进程迟到 exit 不误伤新会话、execute 永不抛出（故障一律回执化：sandbox_timeout/sandbox_crashed/sandbox_unavailable/capability_not_registered/tool_failed） | `packages/agent-runtime/src/execution/isolated.ts`             |
| 能力分类恒为 `external-unknown`：租约恢复永不盲目自动重试沙箱调用；describeCapability 的 run() 直接抛错（沙箱能力只经宿主执行）                                                                                                                                                     | 同上                                                           |
| 配置 `sandbox` 段（tools: id/entry/description/timeoutMs，全局 timeoutMs 默认 30s）；未配置即完全无不受信执行                                                                                                                                                                       | `packages/config/src/index.ts`、`config/example.yaml`          |
| Gateway 装配：本地受信目标优先、沙箱目标随后；onClose 先关沙箱（SIGKILL 子进程）；`/api/v1/system` 新增 sandbox 组件（active/disabled）                                                                                                                                             | `apps/api/src/app.ts`                                          |
| 测试夹具（echo 报 pid / fail / slow / env 探测 / stdout+stderr 洪泛）与 9 项契约测试：跨进程证明（pid 不同）、环境全scrub（仅 macOS 平台注入变量）、失败回执、超时击杀+复活（新 pid）、fd 3 抗噪、能力分类、未知能力不 spawn、close 幂等、服务级端到端（经账本的工具回路）          | `tests/fixtures/isolated/*.mjs`、`tests/isolated-host.test.ts` |

### 验证结果

- `npm run check` 全部通过；提供测试库时 12 文件 **147 项**全部通过（新增 9 项；顺带修复 cli-runs 列表排序测试的毫秒内决胜抖动：改为脚本时钟+顺序 id）；移除 `.local/test-database.yaml` 后 11 文件 106 通过 3 跳过（跳过行为不变）。测试后已停止临时实例并删除配置。
- 真实进程冒烟（临时 PG `sandbox_smoke` schema + YAML sandbox 配置）：`/health/ready` ready；`/api/v1/system` sandbox=active（1 tool · child process · scrubbed env）；HTTP 提交 `tools:["sbx.echo"]` 的 Run 走完 succeeded，输出含子进程 pid（38615）与工具回路，服务进程 pid（38497）不同；**服务退出后子进程不复存在**（close 击杀，无孤儿）。冒烟 schema 已删除。
- 未验收：对恶意工具的对抗性验证（夹具只覆盖契约行为）；强化 confinement（文件系统/网络限制）属后续。

---

## S1 增补：数据库同库复用与 schema 隔离（2026-09-17）

用户决策（2026-09-17）：部署继续 YAML 配置，数据库与凭据直接复用旧项目现有 PostgreSQL（127.0.0.1:55432）的**同一个数据库与同一套凭据**，不再新建独立库/角色（用户已遗忘旧库管理员密码，且要求最少步骤）。因旧库 public 已有 357 张表（含与本项目 `collaborations` 重名的表），同库复用必须做 schema 隔离。

### 实际变更与代码位置

| 变更                                                    | 位置                                                                     |
| ------------------------------------------------------- | ------------------------------------------------------------------------ |
| 配置新增 `database.schema`（默认 `keeco`，标识符校验）  | `packages/config/src/index.ts`                                           |
| 连接池统一设置 `search_path`，未限定表名永不落入 public | `packages/storage/src/index.ts`（createPool）                            |
| migrate 先 `CREATE SCHEMA IF NOT EXISTS`（保留 cause）  | `packages/storage/src/index.ts`（migrate；权限不足时给出管理员指引）     |
| 就绪检查按 schema 定位 `keeco_metadata`                 | `packages/storage/src/index.ts`（databaseStatus）、`apps/api/src/app.ts` |
| CLI 迁移显式传 schema                                   | `apps/cli/src/index.ts`                                                  |
| 同库共存契约测试                                        | `tests/storage.integration.test.ts`                                      |
| 配置示例与 local.yaml 注释（占位符，不含凭据）          | `config/example.yaml`、`config/local.yaml`                               |
| 远程冷连接超时修复（2s→5s，空闲 10s→30s）               | `packages/storage/src/index.ts`（createPool）                            |

### 验证结果

- `npm run check` 全部通过；提供测试库时 9 文件 121 项全部通过。新增"同库共存"用例：public 预置冲突表后执行迁移，断言 public 表集合不变、自有表全部落在 keeco schema、旧表列结构不变。
- 复用的临时测试库自身带有上一轮无 schema 时期的 public 遗留表与迁移账本——本轮迁移在 keeco schema 全新建档，遗留物零影响（等价于真实"脏 public"样本验证）。
- 全新库真实进程冒烟：CLI `db migrate` 应用 3 个迁移后 public=0 张表、keeco=15 张；YAML `--config` 启动后 `/health/ready` 为 ready；创建协作→提交外层 Run（created→succeeded，attempt 1），行落位 `keeco.collaboration_runs`/`agent_runs`/`collaboration_events`，public 仍为 0；停止干净。
- 凭据边界保持：本轮未读取旧项目任何凭据文件（权限拦截生效）；`config/local.yaml` 仅含占位符注释，真实连接串由用户粘贴。

### 真实旧库接入验收（2026-09-17，通过）

用户把旧库真实连接串自行粘贴进 gitignored `config/local.yaml` 后完成验收。目标为旧项目数据库 `tlaic-dev.netbird.selfhosted:5432/tongminglaic`（Netbird 内网主机；此前文档记录的 127.0.0.1:55432 为错误假设，以用户连接串为准）。凭据未经过会话、日志或文档。

- `db migrate --config config/local.yaml`：3 个迁移全部应用；`keeco` schema 15 张表、迁移账本 3 行；public **356 张旧表原封未动**（含重名 `collaborations`）。
- 真实进程（YAML `--config` 启动）：`/health/ready` 为 ready；创建协作→提交外层 Run 走完 created→succeeded（attempt 1）；**重启进程后 Run 状态从旧库恢复**；同 requestKey 重放返回 200 duplicate 且不新增行（2 个幂等键=2 条 Run/2 条内层 Run/12 条事件）。
- 验收暴露并修复真实缺陷：远程冷连接（DNS+TCP+认证）超过原 2 秒连接超时导致首个提交 500——该失败提交**零写入**（事务完整性成立）；修复为 5 秒并降低空闲回收频率后，重启即冷连接提交立即成功。
- 本阶段对旧库只新增自有 schema，未读取、未写入、未迁移任何旧业务表；旧业务数据迁移属 S2+ 范围。

---

## S1 增补：协作事件流 SSE 实时端点（2026-09-17）

S1 剩余项中唯一不需要凭据的收口项，直接建在已验收的每协作事件日志上。

### 实际变更与代码位置

| 变更                                                                                                       | 位置                                                                  |
| ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| 存储端口新增 `subscribeEvents`（游标订阅 + 退订）                                                          | `packages/collaboration/src/store.ts`                                 |
| 内存实现：追加微任务投递、按订阅游标过滤、监听器异常仅终结该订阅                                           | `packages/collaboration/src/memory.ts`（emit/notify/subscribeEvents） |
| PG 实现：`pollIntervalMs`（默认 500ms）轮询、在途守卫、每 tick 有界突发（10×100）、瞬态错误下轮重试、unref | `packages/collaboration/src/pg.ts`（构造选项 + subscribeEvents）      |
| 服务透传                                                                                                   | `packages/collaboration/src/service.ts`                               |
| HTTP 流 `GET /api/v1/collaborations/:id/events/stream`                                                     | `apps/api/src/collaborations.ts`（hijack + SSE 帧 + 连接上限/心跳）   |
| 契约测试（双后端）与 HTTP SSE 测试                                                                         | `tests/collaboration.test.ts`、`tests/api-collaborations.test.ts`     |

### 设计要点

- 帧格式 `event: collaboration-event` + `id: <seq>`：EventSource 断线重连自动带 Last-Event-ID 续传；`?after=` 显式指定起点并优先于头。
- 无重复、无丢失的启动次序：先读快照 head → 以 head 为游标订阅（PG 轮询因此永远不会重放积压行）→ 再从客户端起点回放积压；回放期间到达的实时事件先缓冲、回放结束按 `seq > cursor` 去重后刷新。该次序修复了"订阅游标取客户端起点时 PG 首轮轮询会把积压重发一遍"的自查缺陷（内存实现因 notify 只在追加时触发不受影响，属 PG 特有）。
- 连接治理沿用 Monitor SSE 模式：上限 32（超出 503 STREAM_LIMIT）、15s 心跳（unref）、写失败即关、`onClose` 统一清理；app.ts preClose 先关流再释放运行时。

### 验证结果

- `npm run check` 全部通过；提供测试库时 9 文件 **124 项**全部通过（新增 3 项：内存/PG 各 1 项 subscribeEvents 契约 + 1 项 HTTP SSE）；移除 `.local/test-database.yaml` 后 8 文件 83 通过 3 跳过（跳过行为不变）。测试后已停止临时实例并删除该配置。
- PG 后端真实进程冒烟（临时库 + YAML `--config` 启动）：`curl -N .../events/stream?after=0` 先收到积压帧 id:1（collaboration.created）、id:2（participant.added）各**恰好一次**（无轮询重放），随后 HTTP 发消息，约 500ms 轮询周期内实时收到 id:3（message.posted）。停止进程与实例、删除临时配置，无残留。
- 本轮操作发现并记录：`/tmp/keeco-pgtest` 临时实例实际监听 **127.0.0.1:5432**（trust）；55432 端口被旧项目自己的本地开发实例（SCRAM 口令认证）占用——两者不是同一个库，测试配置必须指向 5432。
- 未验收：SSE 经反向代理/压缩链路的行为；旧前端协作 WebSocket 兼容层（后续 Gateway 适配项）。

---

## S1 增补：真实模型 HTTP 适配器（2026-09-17）

应用户指令复核全部凭据合理性后实现。旧系统模型层完全由数据库驱动（model_providers.credential_ref → AES-256-GCM 加密的 secrets 表，主钥为旧 security.encryption_key），YAML 中没有模型明文密钥——本轮交付适配器与 YAML 配置面，真实 key 需用户粘贴后验收。

### 实际变更与代码位置

| 变更                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 位置                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `ModelToolSpec`（id/description/inputSchema）进入模型端口；工具说明与 JSON schema 由能力注册表解析给供应商                                                                                                                                                                                                                                                                                                                                               | `packages/agent-runtime/src/execution/model.ts`、`execution/target.ts`        |
| HTTP 适配器：openai.chat（Bearer、`{base}/v1/chat/completions`）与 anthropic.messages（x-api-key + anthropic-version: 2023-06-01、`{base}/v1/messages`）；版本段识别（`/v1` `/v3` `/v1beta` 结尾不再追加）；扁平 driver transcript 重建协议级 assistant tool_calls / tool_use 与 tool / tool_result（id 取自 tool 条目，历史轮参数未持久化故以 `{}` 重放）；超时经 AbortSignal.timeout；错误归类 `ProviderHttpError`（status 0=传输/超时），消息不含密钥 | `packages/agent-runtime/src/execution/providers.ts`                           |
| 配置新增 `models.default`（protocol 枚举沿用旧网关标识、baseUrl、model、apiKey、timeoutMs 默认 120s、maxTokens 默认 8192）                                                                                                                                                                                                                                                                                                                               | `packages/config/src/index.ts`、`config/example.yaml`（注释模板，无真实密钥） |
| app.ts 按协议装配适配器；未配置回退 Echo 并记 `model.echo_local` 告警；`/api/v1/system` 组件表新增 model 条目（active/disabled + 协议/型号）                                                                                                                                                                                                                                                                                                             | `apps/api/src/app.ts`                                                         |
| 服务层 toolSpecs：run.input.tools 结合能力注册表解析为模型面 spec（run 幂等摘要不受影响）                                                                                                                                                                                                                                                                                                                                                                | `packages/agent-runtime/src/service.ts`                                       |
| 适配器契约测试：本地 node:http mock（127.0.0.1 随机端口）双协议请求形状断言、错误与超时行为、密钥不泄漏、服务级端到端工具回路                                                                                                                                                                                                                                                                                                                            | `tests/model-adapters.test.ts`                                                |

### 设计要点

- 协议标识、URL 拼接与鉴权头逐一沿用旧网关（inferenceapi/protocols.go）约定：旧供应商记录的 protocol/baseUrl 可原样迁移。
- 非流式：agent 循环整轮等待响应；流式输出与多供应商路由属 S2 模型网关。
- 密钥仅经 gitignored 的 local.yaml 进入进程，不出现在请求 URL、错误消息、日志与观测事件中。

### 验证结果

- `npm run check` 全部通过；提供测试库时 10 文件 **132 项**全部通过（新增 8 项：openai 3、anthropic 2、错误/超时 2、服务级端到端 1）；移除 `.local/test-database.yaml` 后 9 文件 91 通过 3 跳过（跳过行为不变）。测试后已停止临时实例并删除该配置。
- 真实供应商网络调用未发生（无凭据，见未验收项），不以模拟成功替代。

### 密钥复核结论（2026-09-17）

- 数据库（同库同凭据 + keeco schema 隔离）：合理，已在真实旧库验收。
- Redis：凭据有效、实例轻载（db0 共 70 个键且全部带 TTL）；新系统当前无 Redis 消费者，本轮不接线；S2 需要时以独立 db index 或 `keeco:` 前缀隔离。旧系统 Redis 仅用于限流/熔断/配额/登录安全，无会话、发布订阅或队列依赖，共用无冲突。
- 旧 security.\*（encryption_key/session_key/gateway_key/admission_key 等）：跨系统不复用——加密主钥轮换会影响旧库内已加密数据；会话/网关/准入密钥属旧系统自身信任域，KeeCo 后续自行生成。
- 模型供应商 key：旧系统 YAML 无明文（AES-256-GCM 存旧库 secrets 表）；由用户从供应商控制台取有效 key 粘贴至 local.yaml 的 `models.default.apiKey`。是否解密迁移旧库内密钥属 S2+ 数据迁移决策，本轮不做。
- 渠道/OAuth（钉钉、企微、微信、Telegram、知识库、构建签名等）：S2/S3 范围，本轮不接入。

---

## S1 增补：CLI 运行时观测命令（2026-09-17）

关闭未验收项"CLI 运行时观测命令未实现"。命令直读权威账本（PgRunStore + 同一份 YAML 配置），**服务进程未运行时也可查询**——崩溃/重启后从账本核查事实正是其场景。

### 实际变更与代码位置

| 变更                                                                                                                                            | 位置                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `runs list/show/events` 子命令：纯格式化函数（formatRunRow/formatRunDetail/formatEvents，导出供测试）+ 面向 RunStore 端口的命令分发 runsCommand | `apps/cli/src/runs.ts`   |
| CLI 入口接线 runs 分支（需 database 配置，PgRunStore + runtime 作用域）与 --help 更新                                                           | `apps/cli/src/index.ts`  |
| CLI 依赖新增 @keeco/agent-runtime                                                                                                               | `apps/cli/package.json`  |
| 测试 6 项：格式化输出形状、list 新→旧与状态过滤、show 详情、未知 id/用法拒绝、events 游标尾随                                                   | `tests/cli-runs.test.ts` |

### 验证结果

- `npm run check` 全部通过；提供测试库时 11 文件 **138 项**全部通过（新增 6）；移除 `.local/test-database.yaml` 后 10 文件 97 通过 3 跳过（跳过行为不变）。测试后已停止临时实例并删除配置。
- 真实进程冒烟（临时 PG，独立 cli_smoke schema）：服务运行时经 HTTP 提交 2 个 Run（Echo 模型，其一含 test.echo 工具回路，均 succeeded）；**停止服务进程后** `runs list`（新→旧两行）、`--status running` 过滤（0 行）、`runs show`（authority/generation/driver 版本、预算用量、transcript 三条、calls 三行、checkpoint）、`runs events`（seq 1—6 与 head）、未知 id 走统一错误路径——全部仅经 PostgreSQL 完成。临时配置与 pid/log 已删除。

---

## Foundation 0.1 验证记录（S0，2026-09-17）

本记录对应 S0 基础工程。Cordis 原生接入调整（启动入口直接装配、Monitor 插件化、移除 `packages/cordis-runtime`）已在本阶段完成并验证。

### 已验证

- `npm run check` 当时全部通过：ESLint、架构守卫、严格类型检查、构建、Prettier，以及两个测试文件中的 13 项测试。
- 测试覆盖配置校验与错误脱敏、Monitor 有界缓存和订阅清理、官方 Cordis 激活与释放确认、HTTP 健康检查、真实连接上的 SSE 关闭，以及 UI 静态托管和 SPA 回退边界。
- 真实 PostgreSQL 测试通过：并发迁移串行化、重复执行、迁移文件校验和检查、失败事务回滚。使用专用测试库，没有连接旧项目数据库。
- 原前端已有构建产物共 430 个文件原样导入，逐文件与源文件和导入清单的 SHA-256 核对一致。本次没有重新构建或修改原前端源码。
- `frontend:check` 的三个既有传输层文件摘要核对通过；这只是选定契约文件的基线检查。
- `npm start` 启动后，CLI doctor 返回 `ready: true`、`ui: bundled`、Cordis 和 Monitor 激活；当前应用配置为 `database: null`。
- 浏览器在同一地址 `http://127.0.0.1:4310` 加载了原有工作台，显示既有业务导航、协作输入区和未登录状态。未登录或提交业务请求来模拟完整迁移。
- Docker Compose 配置检查通过。

### 尚未验证或实现（截至 S0 结束）

- 本机 Docker daemon 未启动，未执行镜像构建或容器启动；CI 配置已建立，但未在远端运行。
- 登录、身份/租户、模型网关、Document、协作实时端点等旧业务接口尚未迁移。页面能够加载不代表业务功能可用。
- 没有完成企业负载、长时间稳定性、故障切换或多租户隔离验收。

真实数据库测试需要显式提供 `.local/test-database.yaml`，没有该文件时会跳过。验证结束后停用临时数据库并移除其测试配置，避免占用后台资源。

---

## S2 增补：身份会话认证（2026-09-17）

S2 身份域的首个切片：按旧前端既有认证契约实现真实的邮箱密码登录与会话管理，不合理或超出当前阶段的旧身份面明确不迁移。

### 实际变更与代码位置

| 变更                                                                                                                                                                                                                      | 位置                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 身份域包：用户/会话 store 端口 + 内存/PG 双实现、PBKDF2-SHA256 600k 哈希（`$pbkdf2-sha256$iters$salt$key$` 兼容格式）、登录失败限流器、IdentityService（login/resolveSession/logout/changePassword/listUsers/createUser） | `packages/identity/src/{store,memory,pg,password,throttle,service}.ts` |
| 数据表：identity_users / identity_sessions（token 仅存 SHA-256 哈希，forward-only）                                                                                                                                       | `migrations/0005_identity.sql`                                         |
| 配置 `identity` 段（cookieName/cookieSecure/会话与记住我 TTL/限流参数，prefault 默认值）                                                                                                                                  | `packages/config/src/index.ts`、`config/example.yaml`                  |
| 认证路由（旧前端契约：扁平错误体 + E100xxx 错误码 + loginAttempt；HttpOnly SameSite=Strict Cookie；无数据库时公告 identityUnavailable）                                                                                   | `apps/api/src/auth.ts`、`apps/api/src/app.ts`（装配与组件状态）        |
| wire 契约 schema（login/me/login-config/change-password/角色码）                                                                                                                                                          | `packages/contracts/src/identity.ts`                                   |
| CLI 身份引导：`users list` / `users create`（缺省密码走终端隐藏输入；凭据只入库）                                                                                                                                         | `apps/cli/src/users.ts`、`apps/cli/src/index.ts`                       |

### 验证结果

- `npx vitest run tests/identity.test.ts tests/api-auth.test.ts`：22 项全部通过；提供测试库时双后端（内存 + PostgreSQL 17）各 7 项契约测试。
- 覆盖：建用户/邮箱归一化/重复拒绝、哈希往返与旧 peppered 格式拒绝、登录→会话→/me→登出撤销全链路、会话过期、限流计数与锁定恢复（E100002/E100007 + loginAttempt 形状）、不活跃账号拒绝（E100003）、改密码校验当前密码并撤销其他会话、HTTP 层 Cookie 标志（HttpOnly/SameSite=Strict/Max-Age）、token 不出现在 JSON 响应体、无数据库时 503 E100012 与 login-config passwordEnabled=false。

### 裁剪（不迁移的旧身份面，前端经 login-config 公告为禁用）

钉钉/飞书/企微 OAuth、邮箱 OTP、忘记密码邮件流、login-hosts 与品牌化、企业 OAuth 与组织同步、服务账号、跨租户登录候选（单租户直登）、peppered SHA256 只读兼容（数据迁移时强制重置）。

### 未验收项

- 旧用户数据迁移已实现并对账（见下文"S2 增补：旧身份数据迁移与对账"）；真实库 `--apply` 待批准，执行后需抽样登录验收。
- 角色级权限与租户边界（会话守卫、actor 绑定与 participant 角色授权已落地，见下文 S2 增补各节；读路径的 participant 级隔离仍开放）。
- 限流器为进程内实现，多副本共享受限属 S3 运行形态。

### 真实进程冒烟（2026-09-17，通过）

临时 `identity_smoke` schema + `--config` 启动真实服务进程：`db migrate` 应用 0001–0005；CLI `users create` 建号；`/health/ready` 为 ready 且 `/api/v1/system` 的 identity 组件 active；错误密码返回扁平错误体 `{error, code:E100002, loginAttempt{remaining:4,maximum:5,retryAfterSeconds:0}}`；正确登录返回 `{tenantId, activeSurface:"app", requiresSelection:false, candidates:[…]}` 且 Set-Cookie 带 `HttpOnly; SameSite=Strict; Max-Age=28800`；凭 Cookie 访问 `/api/center/v1/me` 返回完整 MeResponse；logout 撤销后同 Cookie 访问 /me 返回 401。冒烟后已停服、删除 schema 与临时配置。

### 浏览器真实登录验收（2026-09-17，通过）

真实旧前端产物（bundled UI，单端口 4399，连真实旧库 keeco schema）人工走通全链路：账户菜单 → 退出登录（确认框）→ 未登录态 → 登录对话框填 `demo@keeco.local` → login 200 → AuthProcessingPage 自动调 `POST /api/v1/auth/active` → `location.replace('/')` 落地登录态首页（侧栏显示"演示用户"，`GET /api/center/v1/me` 200 返回完整用户）→ 再次退出后 /me 返回 401 E100002。验收后已停服并清理临时配置。

验收暴露并修复一个真实契约缺口：旧前端登录是两步流程——login 必须返回非空 `candidates`，否则 `completeLogin` 抛错并误显示"密码错误"；随后 AuthProcessingPage 还要调 `/auth/active {surface, tenantId}` 才真正落地。修复：login 对单候选直接返回 `requiresSelection:false` + 一个候选 `{tenantId, tenantName, role, surface}`；新增 `/api/v1/auth/active`（校验会话 Cookie 与租户匹配，否则 401 E100011 activationInvalid）。已有 9 项 api-auth 契约测试覆盖该链路。

页面上"最近协作加载失败 / 模型列表加载失败"为旧业务 API 未迁移的预期现象，不属于身份域问题。

---

## S1 增补：协作 WebSocket 兼容层（2026-09-17）

旧前端的两个协作 WebSocket 端点按原路径与原子协议接入新 Gateway：`/api/self/v1/collaboration-channel`（只读事件流）与 `/api/self/v1/collaboration-runtime-channel`（全双工命令/事件信封）。协议映射与已知差距见 `docs/migration/collaboration-ws-protocol.md`。

### 实际变更与代码位置

| 变更                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 位置                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| 兼容层路由：channel 只读推流（afterSequence 续传）+ runtime 信封（connection.ready/订阅回放/connection.resume/run.start/message.start/run 控制命令/toLegacyRunView 投影）；P06（2026-09-22）已补齐全部识别命令（input.provide/append、approval.decide、plan.draft/get/confirm、context.compact），无 `command_unsupported` 残留——见 `docs/migration/collaboration-ws-protocol.md` 与 `docs/verification/2026-09-22-s1-closeout.md` §3；SocketChannel 心跳、背压与串行化写链 | `apps/api/src/collaboration-ws.ts`                       |
| tailEvents 启动次序：快照 head 订阅 → 积压回放 → 回放期实时事件缓冲去重后刷新（与 SSE 端点同一模式）                                                                                                                                                                                                                                                                                                                                                                        | 同上                                                     |
| 升级仲裁器：真实 server 上唯一 `upgrade` 监听——服务路径先校验子协议允许列表（无子协议连接一并拒绝）再转入 ws 派发；其余路径交 dev-ui 桥；都不匹配即 destroy                                                                                                                                                                                                                                                                                                                 | `apps/api/src/app.ts`                                    |
| @fastify/websocket 经插件选项 `options.server` 重定向到私有从不监听的派发 server，与仲裁器配合消除双监听竞争                                                                                                                                                                                                                                                                                                                                                                | 同上                                                     |
| dev-ui 升级桥抽为独立工厂 `createUpgradeBridge`（HTTP catch-all 代理保留不变）；桥不再自行决定哪些升级可达                                                                                                                                                                                                                                                                                                                                                                  | `apps/api/src/devUi.ts`                                  |
| 契约测试 6 项（内存后端：握手/回放/续传/run 生命周期/控制拒绝/未知命令）+ dev-ui 桥接回归（HMR 透传 echo + 服务路径不串扰）                                                                                                                                                                                                                                                                                                                                                 | `tests/collaboration-ws.test.ts`、`tests/dev-ui.test.ts` |

### 验证结果

- 切片完成时 `npm run check` 全部通过；提供测试库时 14 文件 **173 项**全部通过（新增 6 项 WS 契约 + dev-ui 桥接回归）。该基线之后并行会话的 S2 在研工作（secrets/model-gateway 包与协作域改动）引入了尚在开发中的测试，其红灯不属于本切片；本切片两个测试文件在当前树下仍 11/11 通过（2026-09-17 复核）。
- 真实进程冒烟（临时 PG `ws_smoke` schema + `db migrate` 0001–0005 + YAML `--config` 启动，真实 socket 全程）：11/11 通过——REST 建协作（ownerId）；channel 按序回放积压 [1,2] 并实时收到 REST 发出的 message.posted（帧带 actor 与 eventId）；runtime connection.ready（协议/心跳公告）→ 订阅 ack（correlationId 匹配）→ run.start ack 内嵌 run view → run.received→planning→queued→started→succeeded（seq 4–8，事件内嵌 run 投影）→ 终态 run.cancel 拒绝 `run-terminal` 且 retryable=false → 重连 connection.resume 从游标按序回放 1–8 + replay.completed + ack accepted；未知子协议在升级阶段拒绝。冒烟后已停服、删除 schema 与全部临时脚本/配置。
- 冒烟暴露并定位两个真实行为：① requestKey 幂等按 tenant+workspace 作用域（非协作），复用旧 key 返回历史 Run 的 ack 且不产生新事件——冒烟改为每次唯一 key（并行 S2 工作正评估按协作收窄该作用域，以最新代码为准）；② ws 库仅在客户端提供子协议时才调用 handleProtocols，无子协议连接会无条件升级——子协议允许列表因此在仲裁器强制执行而非依赖 ws 回调。
- dev-ui 回归修复已验证：双 upgrade 监听竞争（插件路由与 devUi 桥同时抢同一 socket，HMR 返回乱码）经单一仲裁器 + `options.server` 重定向根除；桥接测试断言 101 升级、echo 透传与协作路径不被桥劫走。
- 未验收：两个 WS 端点暂未认证（无会话 Cookie/Origin/租户绑定校验，S2 身份落地时补齐）；经反向代理/压缩链路的长连接行为未验证。

---

## S2 增补：业务面会话守卫（2026-09-17）

身份切片的第二部分：identity 激活（配置了数据库）时，业务 REST/SSE 与两个协作 WebSocket 端点一律要求有效会话；无数据库时保持记录在案的本地信任形态（单操作员、回环级信任），不假装有持久身份。

### 实际变更与代码位置

| 变更                                                                                                                                                                                                                                                                   | 位置                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 会话守卫：`require`（HTTP 401 信封，E100002）+ `verifyUpgrade`（WS 升级：会话 Cookie 必验；浏览器必带的 Origin 存在时须与 Host 同源，否则 403；无 Origin 的工具客户端仅凭 Cookie）；`readSessionToken` 共享解析                                                        | `apps/api/src/session-auth.ts`（新建）                                    |
| 受保护前缀（边界匹配）：`/api/v1/collaborations`、`/api/v1/runs`、`/api/v1/imports`、`/api/v1/models`、`/api/v1/model-providers`、`/api/v1/model-routes`、`/api/v1/model-grants`、`/api/v1/monitor`；health/system/login-config/login 保持公开，/me 家族维持路由内自验 | `apps/api/src/app.ts`（onRequest 钩子 + `request.sessionPrincipal` 装饰） |
| WS 升级仲裁器加会话门：子协议校验通过后先 `verifyUpgrade`，拒绝时写 `HTTP/1.1 401/403` 再 destroy；dev-ui 桥路径不受影响                                                                                                                                               | 同上（onUpgrade）                                                         |
| auth.ts 的 Cookie 解析改从 session-auth 共享，消除重复                                                                                                                                                                                                                 | `apps/api/src/auth.ts`                                                    |
| 契约测试 6 项：REST 拒/放、五个前缀齐验、公开面保持公开、相似前缀不误伤、无 identity 时本地信任、WS 三场景（无 Cookie 401 / 外站 Origin 403 / 同源+Cookie 101，另含无 Origin 工具客户端）                                                                              | `tests/api-authz.test.ts`（新建）                                         |

### 验证结果

- `npx vitest run tests/api-authz.test.ts tests/api-auth.test.ts`：15 项全部通过（真实 socket 走 WS 场景）。
- 全量 `npx vitest run`：21 文件 **337 项**全部通过。期间出现一次 2 项失败的瞬时波动（模型适配器相关断言），随后连续两次全绿未能复现，记录在案。
- 真实进程冒烟（4399 端口、bundled UI、连真实旧库 keeco schema，demo 账号）：无 Cookie 访问 `/api/v1/collaborations` → 401 E100002 信封；登录后同路径 → 200 并返回旧库既有协作记录；WS 升级无 Cookie → HTTP 401、外站 Origin → HTTP 403、同源+Cookie → 101 OPEN。冒烟后已停服并清理全部临时文件。
- 冒烟同时确认守卫先于路由生效：`/api/v1/models` 等模型目录路由尚未接入 buildApp（P03/P00 集成待办），无会话时仍返回 401 而非 404，接入后即自动纳入守卫。
- 客户端套件 390 文件 2984 项通过；服务端 build/format 通过。
- `npm run check` 的 typecheck 环节当前被并行会话 P03 在途文件阻塞（`tests/model-catalog.test.ts` 3 处、`tests/secrets.test.ts` 1 处类型错误，均非本切片文件；其 P03.md 另有一处 Prettier 格式告警）。本切片全部文件 lint/typecheck/test 无错误，P03 收口后需由集成人补跑一次完整 `npm run check`。

### 设计要点与未验收项

- 守卫只在 identity 激活时存在：`buildApp` 注入或数据库装配出 IdentityService 才创建；无数据库=本地信任形态，与 README/系统组件表口径一致。
- 租户绑定按构造成立：单租户形态下 IdentityService 只签发配置租户的用户/会话；多租户边界属后续切片。
- 未验收：角色级授权判定（角色码仅回显）；经反向代理后的 Origin/Host 口径（deploy 侧无代理时同源判断成立）；旧前端登录态下各业务页的完整人工回归（登录链路本身已验收）。actor 绑定已于同日补齐，见下节。

---

## S2 增补：actor 绑定（2026-09-17）

会话守卫的第三部分：已通过守卫的请求不能再声明他人身份。旧前端不走 REST 协作面（走 WS runtime 通道），REST 校验不影响其兼容性。

### 实际变更与代码位置

| 变更                                                                                                                                                                                                                                                                                            | 位置                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| REST actor 校验（仅守卫在场时生效，本地信任形态原样放行）：创建协作 `ownerId` 须等于会话用户；发言 `authorType` 须为 `human` 且 `authorId` 须为本人（会话用户不得冒充 agent/service 主体）；加成员 `actorType/actorId` 同理；Run 输入 `authorId` 须为本人。不匹配统一 403 `ACTOR_MISMATCH` 信封 | `apps/api/src/collaborations.ts`                                                  |
| 升级仲裁器把已验证主体挂在原始请求上（`request.sessionPrincipal`），WS 路由不再二次解析                                                                                                                                                                                                         | `apps/api/src/app.ts`、`apps/api/src/session-auth.ts`（IncomingMessage 类型增强） |
| WS runtime 通道 `message.send` 应答等待中的 Run 时，作者由占位符 `legacy-web` 改为会话用户 id；无 identity 时回退占位符                                                                                                                                                                         | `apps/api/src/collaboration-ws.ts`                                                |
| 契约测试新增 1 项复合场景（冒名创建 403 / 本人创建 201 / 冒名发言与冒充 agent 发言 403 / 本人发言 201 / 冒名加成员 403 / 本人加成员 201 / 无 identity 放行）+ 既有首测改用真实用户 id                                                                                                           | `tests/api-authz.test.ts`                                                         |

### 验证结果

- `tests/api-authz.test.ts` 等 4 个相关文件 29 项全部通过；本切片文件 lint/typecheck/format 干净。交付时点全量 vitest 355/356 通过，唯一失败在并行会话在途的 `tests/isolated-host.test.ts`（macOS seatbelt 用例）；`npm run check` 的 lint 环节另有 2 处报错，同样全部位于并行会话在途文件（`isolated.ts`、`tests/fixtures/isolated/net-connect.mjs`），其收口后需补跑完整 check。
- 真实进程冒烟（4399 + 真实旧库 + demo 账号）：冒名 `ownerId` 创建 → 403 `ACTOR_MISMATCH`；本人创建 → 201。冒烟在真实库 `keeco` schema 留有一条演示协作记录 `colb_8cc6460678efde8cbd62384c`（"actor 冒烟"），随 demo 账号一并保留待用户决定去留。

### 未验收项

- WS `message.send` 的作者绑定只到服务记录层（authorId 不对外投影），未有端到端可观测断言；经真实旧前端页面的业务操作回归（发帖/加成员走 WS 通道）未人工执行。
- 角色级授权（owner/coordinator 等 participant 角色的操作权限矩阵）仍未实施——当前任何登录用户可操作任何协作，属单租户可信成员语义。

---

## S2 增补：participant 角色授权（2026-09-17）

身份切片的第四部分：写操作按 participant 角色矩阵授权。读保持租户内登录成员可见（participant 级读隔离属后续切片）。

### 实际变更与代码位置

| 变更                                                                                                                                                                                                                        | 位置                                    |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| 角色矩阵纯函数 `roleAllowed`：owner/coordinator 全操作；contributor 可发言/提交 Run/Run 控制/输入，不可撤回消息与加成员；reviewer 仅发言；observer 只读。`invited` 计为成员（接受邀请流程未实现前不死锁），`removed` 永不算 | `packages/collaboration/src/domain.ts`  |
| `service.membership`：主体成员行查询（排除 removed）                                                                                                                                                                        | `packages/collaboration/src/service.ts` |
| REST 六个写端点接入 `requireAction`：发言/撤回/加成员/提交 Run/Run 命令/ask/input；先于存在性探测（非成员无法区分 404 与 403）；非成员 403 `NOT_PARTICIPANT`、角色不足 403 `ROLE_FORBIDDEN`；无 identity 的本地信任形态放行 | `apps/api/src/collaborations.ts`        |
| WS runtime 通道同一矩阵：`run.start`/`message.send` 按 `run.submit`、run 控制命令按 `run.command` 门控，拒绝走 `command.rejected`（code=forbidden，retryable=false）；订阅/回放等读路径不门控                               | `apps/api/src/collaboration-ws.ts`      |
| 契约测试新增 3 项：矩阵正负例（非成员/observer/contributor/owner）、读开放写门控、真实 socket 上 observer 的 WS run.start 被拒 + owner 被 ack                                                                               | `tests/api-authz.test.ts`               |

### 验证结果

- `tests/api-authz.test.ts` 10 项全部通过；全量 vitest 22 文件 **359 项**全部通过；`build:server`（tsc -b）无错误；本切片文件 lint/format 干净。
- 真实进程冒烟（4399 + 真实旧库 + demo/observer 双账号）：owner 发言 201 → owner 加 observer 201 → observer 读消息 200 → observer 发言 403 `ROLE_FORBIDDEN` → observer 提交 Run 403；另验证非成员发言 403 `NOT_PARTICIPANT`（先于存在性探测）。冒烟后已停服清理。
- 冒烟在真实库遗留：`observer@keeco.local` 账号与"角色冒烟"协作 `colb_0659c7fab80fe7b64a770b6d`，连同 demo 账号与此前记录一并保留待用户决定。

### 未验收项

- 读路径的 participant 级隔离（列表/详情/事件目前对租户内所有登录成员开放）。
- contributor 撤回本人消息、邀请接受/拒绝流程（invited → active）、removed 成员的 WS 在线连接即时踢除（当前只拦新命令，不断线）。
- agent 主体的运行时身份（agent 成员目前经 human 操作者加入，无独立凭据）。

---

## S2 增补：旧身份数据迁移与对账（2026-09-18）

身份切片收官：旧系统用户/角色/外部身份向 KeeCo 身份域的可重放迁移，先对账后写入。

### 勘察结论（真实旧库，只读聚合，2026-09-17）

`public.users` 109 行（0 删除），归一化邮箱 99 个（10 组重复，最多 2 重）；密码哈希分布：PBKDF2 记录 8 行、旧 peppered SHA256（64 位 hex）100 行、无密码 1 行；`user_external_identities` 仅 2 条飞书绑定（1 个绑定用户属旧哈希、1 个完全无密码——纯 OAuth 账号）；角色码集合与 contracts 十角色枚举同名同义（98 member、96 tenant_admin、11 system_admin，用户可多角色）。

### 迁移规则与代码位置

| 规则                                                                                                                                                                               | 位置                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 邮箱归一化去重：重复组中最近更新的行胜出，败者记 `skipped-duplicate` 且其外部身份重指向胜者（飞书绑定不因合并丢失）                                                                | `packages/identity/src/legacy-migration.ts`                                          |
| PBKDF2-SHA256 哈希结构校验后原样迁移（可登录）；旧 peppered SHA256 与无密码账号走强制重置：随机废弃哈希 + `password_change_required=true`，operator 用 `users reset-password` 恢复 | 同上 + `packages/identity/src/service.ts`（resetPassword，撤销全部会话）             |
| 飞书等外部身份原样保全进 `identity_external_identities`（provider/open_id/union_id/快照/org），不进认证路径——OAuth 依旧禁用，数据为将来重新启用保留                                | `migrations/0008_identity_external.sql`                                              |
| `identity_migration_map` 全覆盖台账（migrated/skipped-duplicate/skipped-deleted + 原因），幂等重放：已映射 legacy id 跳过                                                          | 同上                                                                                 |
| CLI：`db migrate-identity` 默认 dry-run 只读出报告，`--apply` 单事务写入；`users reset-password --email`                                                                           | `apps/cli/src/migrate-identity.ts`、`apps/cli/src/index.ts`、`apps/cli/src/users.ts` |

### 验证结果

- `tests/identity-migration.test.ts`（真实 PG 测试库，夹具含 pbkdf2/旧哈希/无密码/重复邮箱/删除/暂停/飞书绑定/未知角色码）：dry-run 零写入 → apply 全对账断言（去重胜者、角色过滤、强制重置标记、台账 7 行、绑定重指向胜者）→ **迁移的 PBKDF2 用户用原密码真实登录成功**、强制重置用户登录被拒 → 重放 `alreadyMapped=7` 零重复写入。
- 既有 `tests/identity.test.ts` 的 TRUNCATE 因 0008 新表外键需连带两张新表（已修）；全量 vitest 23 文件 **361 项**全部通过。
- 真实旧库 dry-run 演练（`--config config/local.yaml`，public 全程只读）：扫描 109 → 迁移 99、重复跳过 10、删除跳过 0；PBKDF2 保留 5（另 3 行是重复组败者）、强制重置 94、哈希校验 5/0 畸形；飞书绑定 2 条保全（含纯 OAuth 账号 `feishu.*@external.invalid`）。**未对真实库 --apply**——写入共享旧库数据需用户明确批准。
- 飞书逻辑核对：旧登录链路不迁移（login-config 公告 feishuEnabled:false，前端隐藏入口），绑定数据完整保全可回放，未被打乱。

### 未验收项

- 真实库 `--apply` 尚未执行（待批准）；执行后需抽样登录验收若干 PBKDF2 账号。
- `identity_external_identities` 暂无读取 API（仅迁移保全）；OAuth 重新启用是独立切片。
- 旧 roles/permissions 的 20 权限码语义未映射（角色码同名保留，权限矩阵未迁移）。
