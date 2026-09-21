# Foundation architecture

整体实施顺序、数据迁移与退役验收见[系统级重构与迁移总计划](plans/2026-09-17-system-refactoring.md)。本文描述架构，基础工程不代表整套业务已迁移。

KeeCo 是独立的新 Node.js / TypeScript 核心项目。本轮只重构后端，沿用原有 React 前端，不更改页面、交互或前端组件。采用统一应用交付：Node Gateway 在同一端口提供原前端构建产物和 API，无需单独部署前端服务器。浏览器和服务端仍通过明确协议通信，内部按职责组织模块。

## 多端与云化的统一边界（目标，待实施）

完整设计、取舍、阶段任务与验收见[总计划第 3 节](plans/2026-09-17-system-refactoring.md#3-目标模块与依赖)及第 8 节。Windows/macOS/Linux 桌面端、Android/iOS 移动端、浏览器和 CLI 共用公开协议与领域服务；Node.js / TypeScript 统一后端，不要求手机内嵌 Node、PostgreSQL 或常驻 Agent Loop。当前原前端继续同源交付，未来客户端可连接本地或远端服务。

- 客户端负责交互、缓存与系统授权；公开 contracts/未来 SDK 不依赖 Node、Cordis、数据库或某一种宿主。Gateway 将既有前端和未来客户端协议适配到同一应用服务，保持版本兼容窗口。
- Agent、协作、权限和 Document 使用稳定资源 ID 与租户/workspace 归属，不依赖 OS 路径、窗口生命周期或某一云厂商。文件、进程、设备、制品存储等差异通过小型业务端口适配，由应用使用官方 Cordis 装配，不新增框架抽象。
- 每个 Run 只有一个权威服务端。客户端掉线不隐式取消运行；业务事件提供持久游标、快照与断档恢复，Monitor 内存 SSE 仍只负责诊断。个人服务与云端之间的迁移显式移交权威，不默认双主同步。
- 本地 worker 与未来设备执行端共用调用 ID、attempt、租约代际、能力/授权绑定及回执规则；设备断线或休眠不能导致未知副作用被盲目重做。设备注册和可达性不等于获得工具执行权限。
- 云化共享持久状态，Gateway 的连接状态可留内存，但任务、授权和去重权威不能依赖单实例；跨进程通过 outbox/调用账本协调。制品元数据与字节存储分离，数据库、对象存储部分失败需可恢复。

S0 盘点平台假设和首批 OS/CPU 支持矩阵，S1 固定领域与执行契约，S2 完成身份/版本/客户端协议验证，S3 验证存储适配与多副本。桌面/移动客户端、系统桥接和推送另行交付；本轮不预选客户端框架、不改原有 React 页面，也不宣称所有平台已经可用。

## 架构重构清单与实施顺序

以下 12 项是本次系统重构的架构工作清单，覆盖现有基础工程调整、待建设的核心能力及旧业务迁移。表中的阶段对应[系统级重构与迁移总计划](plans/2026-09-17-system-refactoring.md#5-阶段任务与完成条件)；列入清单不代表已经实现，具体任务状态和验收证据在总计划及验证记录中维护。

| 编号 | 部分                 | 改造内容与目标边界                                                                                                                   | 工作性质                 | 阶段                                   |
| ---- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------ | -------------------------------------- |
| 1    | 启动与模块装配       | 移除独立 `packages/cordis-runtime/`，由应用启动入口直接装配官方 Cordis；统一初始化、失败清理和关闭协调，资源所属模块确认实际释放结果 | 现有工程重构             | S0                                     |
| 2    | 模块依赖边界         | 分离公开契约、业务核心、平台适配器和应用入口；增加直接及传递依赖守卫，避免核心绑定客户端、OS 或云厂商 SDK                            | 现有工程重构             | S0                                     |
| 3    | API 与客户端契约     | 统一资源 ID、错误码、协议版本、幂等及长任务提交/查询；Gateway 保留旧前端契约并映射到同一应用服务，提供多端 SDK/schema 接入边界       | 现有契约扩展与新建       | S1—S2                                  |
| 4    | 操作系统与设备适配   | 隔离文件路径、进程启动/终止、系统权限与设备操作；按能力、授权和数据位置选择执行目标，平台差异不进入 Agent 状态机                     | 现有平台假设调整与新建   | S1—S3                                  |
| 5    | Agent 执行核心       | 建立持久调用账本、outbox、attempt、租约代际、幂等、取消、超时和预算；本地 worker 与未来远端执行目标共用命令/回执契约                 | 新建核心能力             | S1                                     |
| 6    | 协作与恢复机制       | 保留旧协作语义，建设检查点、Run 级回退屏障、迟到回执与副作用处理；统一断线重连、持久业务事件补读和状态恢复                           | 旧机制迁移与重新实现     | S1                                     |
| 7    | Monitor              | 改为官方 Cordis 插件；扩展业务观测、跨进程关联和权限裁剪；诊断事件、执行权威账本与审计分别维护                                       | 现有工程重构与扩展       | S0 插件化；S1—S3 扩展                  |
| 8    | 插件、技能与导入     | 统一清单、版本、权限、OS/CPU 与宿主兼容描述；建立受控导入及隔离执行宿主，区分可导入与可执行                                          | 新建适配与旧资产迁移     | S1—S2                                  |
| 9    | 身份、租户与设备授权 | 统一用户、租户、workspace 和设备归属；落实 Web/原生客户端认证边界、资源授权、会话撤销及设备授权                                      | 旧业务迁移与扩展         | S2；归属模型在 S1 固定                 |
| 10   | 模型网关与渠道       | 将旧能力直接迁入 Node，保留模型配置及计量数据；统一流式调用、取消、凭据管理、渠道去重与交付回执                                      | 旧业务迁移               | S2                                     |
| 11   | Document 与存储      | 保留内容、版本、权限及协作编辑语义；分离元数据与文件字节，以稳定资源 ID 替代领域中的本机路径，适配文件系统/对象存储及恢复流程        | 旧业务迁移与存储边界重构 | S3                                     |
| 12   | 调度、部署与迁移工具 | 建设独立 worker、多副本调度、租约、背压和排空；完善跨平台启停、升级、数据迁移、备份恢复与旧 Go 退役流程                              | 现有工具调整与新建       | S0 盘点；S1 契约；S3 运行形态；S4 切换 |

优先完成第 1、2 项，并在 S1 首批实现前确定第 3、4 项的契约，以及第 5、6 项的状态与持久化模型。租户、workspace、资源身份和 Run 的唯一权威归属必须从首批业务模型开始落实；完整身份产品在 S2 交付，不意味着这些基础字段和边界可以延后补充。

实施顺序为：S0 收口装配、依赖守卫和资产/平台盘点 → S1 建设运行时、协作、能力适配契约与恢复协议 → S2 迁移身份、模型、插件及渠道 → S3 完成 Document、存储适配和企业运行形态 → S4 切换数据并退役旧 Go。每项改造沿用总计划的契约、故障场景和平台矩阵验收，不能仅以目录拆分或接口定义完成作为交付依据。

桌面壳、Android/iOS App、推送、系统原生桥接及安装更新属于后续客户端交付。本轮完成其所需的服务端边界与协议，并保持原 React 页面及交互；后续客户端通过统一契约使用业务能力，不复制 Agent、协作和权限核心。

## 开放协议底座（目标要求，待实施）

本轮重构纳入 A2A、Agent Plugins、ACP 及 MCP / Agent Skills 标准化。版本、支持角色、传输范围与验收要求见[总计划第 3.9 节](plans/2026-09-17-system-refactoring.md#protocol-standards)，实施归属见[任务 P25a—e](plans/2026-09-17-parallel-refactoring-worklist.md#protocol-tasks)。ACP 暂按 Agent Client Protocol 规划，同名 Agent Communication Protocol 的存量兼容另列，不能混用协议。

A2A/ACP 通信适配器将外部身份、会话/任务与消息映射到既有授权、发布、协作及执行服务；Agent Plugins 是标准包格式，由导入与插件平台接收，MCP Client 负责受控工具连接。标准包不能直接变成 API 进程内的 Cordis 插件。协议 SDK 留在适配包，核心与浏览器 contracts 不依赖它们；应用入口直接用官方 Cordis 装配受信适配器，不新增统一协议运行框架。

本地委派、外部任务关联、凭据引用和授权入持久领域服务；远端任务权威仍属于对端，超时或取消发送成功不证明远端副作用已经结束。协议协商不赋予执行权限，不受信 ACP/MCP 子进程须经隔离宿主。首批需完成 A2A 双向、ACP 双向和标准插件/MCP Client 互操作，明确已解析、可调用、已互操作的区别；现有自定义清单解析或同名业务 API 不作为标准兼容证据。

## 目标架构：直接使用官方 Cordis

Cordis 框架能力全部使用官方发布包，不维护自有内核、分支或独立 `cordis-runtime` 抽象。应用启动入口负责创建根 Context、挂载插件和协调进程关闭；业务模块直接使用官方服务、事件和 effect API。

**2026-09-18 澄清：上层能力统一由 Cordis 插件提供。** bootstrap 仅保留根 Context、部署插件组合及进程关闭协调；领域内部可保留普通 TypeScript 状态机、类与函数。上下文、记忆、技能、身份、模型、协议、渠道、执行、存储等能力有各自的插件所有者，通过官方服务依赖协作。现有 Monitor 和 Agent Context 已插件化，Agent model call 已消费上下文服务；其他业务仍有 app.ts 直接构造路径，以下为收口目标，不能按图宣称全部实现。

借鉴 OpenClaw 按[总计划第 3.10 节](plans/2026-09-17-system-refactoring.md#cordis-plugin-adoption)转换为插件职责、服务契约和行为测试。Cordis 插件（受信运行模块）、Agent Plugins（标准包格式）、租户安装（业务授权记录）分别建模；不导入另一套插件内核，也不将租户启停直接映射为全局插件卸载。资源由所属插件清理，Run/审批/消息的持久状态由业务服务维护；Cordis 内存事件不作为跨进程执行依据。

```mermaid
flowchart LR
  Web[原有 React 前端，保持不变] -->|同源 HTTP / 既有实时协议| API[Node Gateway，统一端口]
  API --> Assets[原前端构建产物，原样托管]
  CLI[Node CLI] -->|同一 API| API
  Boot[bootstrap：根 Context / 部署组合 / 关闭协调] --> Cordis[官方 Cordis]
  Cordis -->|挂载接入插件| API
  Cordis -->|挂载自有插件| Monitor[Monitor 服务与诊断采集]
  API --> Monitor
  Cordis --> Storage[存储插件：PostgreSQL 端口]
  CLI -->|显式迁移| Storage
  Cordis --> Business[业务插件：执行 / 协作 / 上下文 / 记忆 / 身份 / 模型 / 协议]
  API -->|服务契约| Business
  Business --> Storage
```

| 职责                                             | 实现归属                                      |
| ------------------------------------------------ | --------------------------------------------- |
| Context、服务依赖、插件生命周期、事件、effect    | 官方 Cordis，直接使用原生 API                 |
| 根 Context、插件装配、启动失败清理、进程启停     | 应用启动入口，不建立独立框架封装包            |
| 分层观测、事件关联、诊断缓存、导出与展示接口     | 自有 Monitor，通过 Cordis 插件和公开 API 接入 |
| Agent Loop、持久调用状态、协作调度、检查点与回退 | 自有业务运行时，使用 Cordis 服务与插件承载    |
| DSH、Skill 等生态兼容                            | 独立适配插件，不替换 Cordis 或自主业务契约    |

采用官方 Cordis 不意味着所有产品能力由框架提供。Monitor 的业务事件需要对应模块显式记录；协作恢复、权限、资源预算和持久化仍由平台实现。

## 依赖与生命周期

- `contracts` 只包含 Zod schema 和类型，可被浏览器导入；平台密钥、数据库和 Cordis 对象不进入 wire。
- `config` 读取严格 YAML，不读取环境变量或 `.env`。`storage` 管理连接池和 SQL；它不持有 Agent 状态机。
- 应用直接依赖官方 `cordis`。插件通过原生服务依赖、事件和 effect 协作，不再新增平行的 Context、服务容器、插件注册表或生命周期接口。业务包不依赖应用入口。
- Monitor 按官方插件机制管理注册与撤销，采集异常和慢消费者不得阻塞业务执行。当前仍只有受信 foundation scope，不提供任意第三方插件执行入口。
- API 关闭前结束 SSE 并取消订阅，再释放自身持有的 Cordis 和数据库资源。释放业务资源所需的成功确认由资源所属模块提供，不修改官方 dispose 语义。当前 foundation 标记仅证明其清理回调已执行，不能证明全部异步资源关闭成功。
- Cordis 发布包的类型声明使用无扩展名的相对导出，因此 TS 使用 Bundler resolution。产物仍为 Node 原生 ESM，项目相对导入写 `.js`，由实际 Node 启动测试验证；不修改上游内核、不引入私有 API。

## 当前实现与调整状态

以下 S0/S1 描述保留早期实现窗口，其中“完成”仅指所列子项。2026-09-19 的完整范围和缺口见[阶段验收账本](plans/2026-09-19-migration-status.md)；当前执行主体与发布绑定、全域插件化、独立 worker 及协议互操作均尚未完整验收。

S0 已完成：`packages/cordis-runtime` 独立包已移除，启动入口 `apps/api/src/runtime.ts` 直接使用官方 Cordis 组装平台运行时，Monitor 以官方插件机制接入。

S1 核心已实现（2026-09-17）：

- `packages/agent-runtime`：调用权威账本（runs/tasks/calls/attempts/checkpoints + 每 Run 单调事件日志 + 事务 outbox，见 `migrations/0002_agent_runtime.sql`）、AgentRunService 驱动 submit → step → dispatch → receipt → 续步循环。状态只存账本，进程内不持有权威内存状态，重启后由后台恢复推进。InMemoryRunStore 仅供单节点无数据库场景，PgRunStore 为持久权威。
- 执行平面：`ExecutionTarget` / `ToolCapability`（含 sideEffect 分类 none/idempotent/external-unknown、面向模型的 description/inputSchema）/ `ExecutionCommand` / `ExecutionReceipt` 契约、本地受信适配器与**隔离插件宿主**（`IsolatedProcessTarget`：不受信工具在独立子进程执行，env 全 scrub 无凭据可达，协议走 fd 3 与工具 stdout 噪声隔离，逐调用超时 SIGKILL 后复活，能力恒按 external-unknown 分类不盲目重试；YAML `sandbox` 段注册，未配置即无不受信执行。进程边界而非强化沙箱）；`ModelClient` 端口附 openai.chat 与 anthropic.messages HTTP 适配器（协议标识、URL 版本处理与鉴权头沿用旧网关约定，YAML `models.default` 配置，扁平 transcript 重建协议级工具轮次；非流式），Echo/Scripted 为无凭据测试适配器——真实供应商调用待凭据验收，流式与多供应商路由属 S2 模型网关。
- 恢复规则：代际幂等键、租约过期回收、取消收敛、迟到回执归档（F2）、Run 级回退屏障与代际递增（F3）、external-unknown 副作用不盲目重试、预算与截止时间失败。
- `packages/imports`：DSH/Skill/MCP 清单静态检查，importable/partial/rejected 判定，`executable` 恒为 false；导入记录入库可查询。导入永远不等于可执行。
- `packages/collaboration`：外层协作协调（`migrations/0003_collaboration.sql`）。外层 Run 是用户可见生命周期（received→planning→queued→running→…终态），包裹内层 agent-runtime Run（执行权威）。每协作单调事件日志与状态变更同事务追加（EventsAfter 回放）；reconcile 只做状态收敛、不做工作发现（内层仍只经自身 outbox 发现工作）。命令矩阵（取消/中断/恢复/重试/暂停/继续）有精确前置条件；可重试终态经唯一的 received 重生边重开；不可重试失败类（预算耗尽、未知副作用等）拒绝重试。参与者准入：代理仅能以理由把另一代理加为 contributor@task；人类邀请落地 invited + system_notice。waiting_input 问询/答复协议以提示词续接开新 attempt。多代理并行分支编排（`migrations/0004_collaboration_branches.sql`）：提交带 `agents`（2–8 唯一 id）即扇出并行内层 Run（幂等键 `{requestKey}:a{attempt}:b{index}`），逐分支状态记录于外层 branches（jsonb）并各带转移事件（run.branch_queued/started/succeeded/failed/cancelled）；汇合规则为全成→succeeded、任一失败→failed 并取消活跃兄弟分支、cancelling 于全分支沉降后收敛 cancelled；cancel/interrupt 覆盖全部分支；askInput 对多分支拒绝（续接语义仅定义于单分支）。事件日志提供 `subscribeEvents` 订阅 port（内存实现于追加微任务投递、PG 实现按 pollIntervalMs 轮询、有界突发与瞬态错误重试），`GET /collaborations/:id/events/stream` 以 SSE 实时尾随：帧 id=seq 支持 EventSource Last-Event-ID / `?after=` 断线续传，订阅先于积压回放并按 seq 去重（订阅游标取快照 head，PG 轮询不会重放积压），连接上限与心跳清理沿用 Monitor SSE 模式。
- 存储与部署复用：`database.schema`（默认 `keeco`）隔离全部自有表——连接池统一 `search_path`，迁移先建 schema；可与旧项目共用同一个 PostgreSQL 数据库与凭据而 public 零接触（用户决策 2026-09-17，验证见[验证记录](verification.md)增补节）。
- Gateway：`/api/v1/runs*`（提交幂等、列表、事件游标+快照恢复、检查点、取消、回退）、`/api/v1/imports*` 与 `/api/v1/collaborations*` 路由；后台派发循环使任务推进不依赖客户端连接，并在派发后执行外层收敛；AgentRunService 与 CollaborationService 观测桥接 Monitor L1/L2/L3 事件。

尚欠：真实模型供应商适配（需凭据，未验收）、身份/租户授权（S2）。协作事件 SSE 实时端点、隔离插件宿主、多代理并行分支编排与对旧前端的协作 WebSocket 兼容层已实现——两个旧端点（`/api/self/v1/collaboration-channel` 只读流、`collaboration-runtime-channel` 全双工命令/事件信封，`apps/api/src/collaboration-ws.ts`）挂同一协作服务，子协议协商与升级仲裁在 Gateway 单点完成（服务路径升级须携带两个旧子协议之一，非服务路径才桥接 dev UI）；端点暂未认证，会话 Cookie/Origin 白名单/`tid` 租户绑定随 S2 身份补齐。详见[验证记录](verification.md)与[总计划](plans/2026-09-17-system-refactoring.md) S1 状态。

## 协作回退与资源撤销

Cordis 原生 effect/dispose 负责作用域内注册和资源的撤销。协作回退还需要定义检查点、持久状态恢复、在途操作处理、迟到回执接收、恢复执行及外部副作用补偿，不能用卸载插件代替这些业务规则。

Run 级回退屏障必须由协作运行时维护；历史 attempt 的结果是否保存，与它能否推进当前状态分别判断。外部操作不可撤销时应记录真实结果并按业务策略处理，不能因内存作用域已经释放就宣称业务已回滚。

## 观察与持久化

Monitor 保存有界内存诊断窗口，事件带实例 UUID、十进制序号、时间、层次、组件及可选 requestId。缓存淘汰和观察者错误均可见。SSE 每次发送替换窗口快照，重连重新获取当前窗口；不会把跨进程重启当作完整事件重放。消费者慢于有界写缓冲时断开，由浏览器重连；订阅数上限固定为 32。

当前实际事件覆盖 L2（Agent 步骤、导入检查）、L3（调度、派发、恢复、预算）与 L4/L5 基础事件；L0—L1（终端用户视角与协作参与者视角）、不可采样审计、OTel 导出和持久化观察投影尚未实现。Run 权威账本表已由 `migrations/0002_agent_runtime.sql` 建立，Monitor 内存诊断与持久账本保持分离：前者是可丢弃诊断窗口，后者是推进依据。

迁移通过 PostgreSQL 事务和 advisory lock 串行化，已应用文件必须存在且 SHA-256 匹配；不允许插入早于现有版本的迁移。SQL 迁移由受信开发者维护，不提供远程 SQL 或插件执行接口。

## 后续边界

后续按已确认的系统迁移 S1—S4 建设：原生 Harness/execution/collaboration 和导入支撑 → Node 身份/模型/插件平台服务 → Document/其他产品后端和后台任务 → 数据切换及旧 Go 技术栈全面移除。Node 后端直接实现原前端所需接口和业务行为；不建设旧 Go 服务的临时或永久代理、RPC 桥接或请求回退。当前已导入原前端静态制品，不复制旧 Go 代码。模型供应商、加密凭据、目录、路由和授权以数据库为权威；YAML 只提供基础设施连接及运行设置，不维护模型数据副本。模型数据库访问、凭据解密及供应商调用仍需在 Node 模型模块实现，不能把配置了数据库连接视为已经接入模型。

## 统一应用交付的依据与实现

2026-09-17 核查 [OpenClaw Control UI](https://docs.openclaw.ai/web/control-ui)：官方 UI 为 Vite + Lit SPA，由 Gateway 提供，UI 与 WebSocket 使用同一端口；[开发文档](https://docs.openclaw.ai/web/control-ui/development)仍保留独立 UI 开发方式。因此借鉴其同端口统一交付，不把浏览器代码与服务端业务混为一体。官方[发布页](https://github.com/openclaw/openclaw/releases)本次标记最新版本为 2026.9.4，未把“2.0”视为核实的版本号。

原前端源码已迁入 `src/client`（app / admin / shared 三个界面树、`public/` 静态资源、`vendor/` 本地插件依赖包、`docs/site/` 文档站源码），`npm run build:client` 用原工具链（Vite 8 / TS 6）构建到 `dist/client`，Node API 直接托管该目录。`npm start` 是统一运行入口，容器也包含同一制品。没有制品时可用于纯后端开发，状态报告 `ui: not-imported`；存在制品时报告 `ui: bundled`。`frontend:import` 保留为向 `public/ui` 导入外部构建产物的遗留工具，网关不再读取该目录。客户端与后端工具链版本暂不同（TS 6 / Vitest 4 与 TS 5.9 / Vitest 5），通过 npm workspace `@keeco/client` 隔离在单一锁文件内，合并前需按计划验证兼容性。

SPA 导航回退不能覆盖未知 API 或缺失静态资源；API 错误保持 JSON。静态页面托管验收和旧前端业务兼容验收分开，当前尚未迁移登录、模型、Document 或协作 WS 端点。详见 [兼容基线](frontend-compatibility.md)。

持久调用 authority、旧 attempt 回执接收与活动状态推进分离（F2）、Run 级回退屏障（F3）及可恢复 Agent Loop 已在 `packages/agent-runtime` 实现并通过组合约测试（内存与 PostgreSQL 双后端）。协作 rewind 的账本基础成立，但多参与者协调语义（`packages/collaboration`）尚未实现，不能从单 Run 回退测试推导协作回退已完成。

个人和企业最终共用领域契约。企业部署还需身份/租户授权、调度与资源预算、持久队列、隔离插件宿主和容量验证；Node 语言或 Cordis Context 本身不提供这些保证。DSH 作为可选生态适配，不能反向接管自主核心。
