# Foundation architecture

整体实施顺序、数据迁移与退役验收见[系统级重构与迁移总计划](plans/2026-09-17-system-refactoring.md)。本文描述架构，基础工程不代表整套业务已迁移。

**当前建设重点（2026-09-25 最新纠偏）：Cordis 与插件生态。** 优先完成官方 Cordis 原生插件接入、依赖/配置/生命周期、API 与 Worker 共用组合以及运行组合版本绑定；协作功能作为插件能力消费这些基础。暂停继续扩展自定义协作协议，已实施的 B1/C1 保留为历史切片。当前代码缺口和下一步验收见[原生 Harness 账本](plans/2026-09-25-native-harness-adaptation.md#当前主线cordis-与插件生态优先)，下方阶段启动记录不代表新的排期。

**2026-09-26 插件底座重写进度：** 借鉴 DSH 的有序 bundle/profile 与启动前 peer 检查，继续使用官方 Cordis。API 与 CLI Worker 的入口已消费显式版本 bundle，生成稳定配置修订 ID；生产 CLI Worker 的 Budget、Document、Agent Context、WebSearch、Tools、Driver 和 Run 能力挂载已交给入口的 Loader。API 系统状态暴露该 ID。市场包的 `peerDependencies` 在安装和激活前与宿主版本核对。租户插件激活改为先记 `activating`，获得真实资源后才记 `active`；释放先记 `releasing`，关闭确认后才记完成。迁移 `0122` 保存过渡态。配置修订不是代码制品锁或生产发布：`app.ts` 仍有分散装配，程序化 Worker 的无入口回退仍直接挂载，市场安装与标准 Skill/MCP 控制仍是两个领域入口，跨进程选版、在途排空、历史代码保存和自动恢复尚未贯通。后续收敛时以持久发布记录为选择权威，以 Cordis 只管理受信进程内能力，不能把 Context 当租户隔离边界。

2026-09-26 后续增量：发布记录已分离配置 ID 与带制品摘要的发布 ID，PostgreSQL CAS 指针可保存、选择和重选历史记录；制品引用阻止元数据删除或失效，发布前须验证真实字节。市场的内置插件行由当前 Loader 组合及 Fiber 状态投影，无 owner 的安装不能报 active，API 启动会对账历史 active 状态。协作增加共用消息投影的过程视图，保留 KeeCo 自有事项、成果、记忆、资料和成员入口。API/Worker 已读取同一接单指针，Run 提交事务封存发布 ID 与代际；静态节点遇到已发布版本时拒绝新 Run，仍可按旧 Run 绑定继续领取自己的调用。指针尚未驱动已验证制品的节点装载、多版本 owner 与释放回执，完整热切换和跨部署回滚仍未完成。完整权威划分、发布/回滚顺序及验收门槛见[插件底座重写方案](plans/2026-09-26-plugin-system-rewrite.md)。

标准 Skill/MCP 安装的 `activating`、`activation_failed` 和 `releasing` 状态现由 API 在启动后和定时扫描恢复；原请求审计提供恢复身份。新启用流程与 owner 清理共用 PostgreSQL advisory lock，扫描器不会撤销正在启用的实例；进程在 owner 回执写入前退出时，扫描器以原获取键释放资源。撤销可先关闭新接单并保持 `releasing`，待正在进行的启用操作退出后再清理。恢复只完成已持久化的清理，不重新授权已结束的用户会话。封存 Skill Run 未结束时保持排空，重复扫描不会重复记录排空审计；非排空错误保留 `release_failed` 供显式恢复。旧版启用操作缺少跨进程锁，其遗留的 `activating` 状态需显式恢复。该闭环不等于发布指针驱动的多版本热切换或完整自动回滚。

**2026-09-25 能力演进顺序：** 先完成同 DeepSeek Harness 维度的智能体内部能力及 Cordis 原生组合，再扩展协作协同，最终从实际流程沉淀标准契约，见[阶段范围与验收](plans/2026-09-25-agent-collaboration-evolution-design.md)。主智能体内部的子代理委派属于第一阶段；独立参与者的角色、交接和共同成果属于第二阶段。既有协作与 Document 服务继续保留，后续协作消费同一 Agent 内核，不复制执行循环。该顺序为建设目标，不表示能力已对齐或形成外部行业标准。

**原生 Harness 实施进度：** 已接入 Cordis `agentDriver`/`agentRuns` 服务、上下文贡献与预算，以及计划、能力查看、结果分页、记忆读取、WebSearch 和封存 Skill 读取工具。API/Worker 共用领域实现与执行账本；Worker 根 Context 由应用入口提供。当前尚不具备完整子代理、工作环境、后台任务和浏览器/LSP 能力，详见[实施账本与剩余缺口](plans/2026-09-25-native-harness-adaptation.md)。

**核心能力插件接入（2026-09-25）：** `document` 管理对现有 Document 权威的作用域访问，主 Office 插件通过 inject 消费它；`budget` 统一拥有执行默认边界、原子限流与费用 outbox 生命周期；`createAgentLoopPlugin` 强依赖 Driver、Context 与 Budget；`orchestration` 对原 Collaboration 服务提供 admission/drain 端口；渠道 registry、各 provider 和 ingress/recovery 分别作为插件。应用仍持有根 Context、HTTP transport、数据库基础设施与关闭顺序；不把 Cordis dispose 当成业务恢复或副作用撤销。金额预算预占/结算、钉钉入站及在线 HTTP 自动切换未实现，见[接入与验收](plans/2026-09-25-core-capability-plugins.md)。

**第二阶段已启动：** 按用户随后指示，新增独立参与者的任务分派、承接、交接、提交、复审和人工确认。`collaborationWork` 为官方 Cordis Service，复用 collaboration 的存储和事务事件日志，任务状态与 Agent Run 执行状态分别记录。首批由认证人类参与者操作，可引用同协作已成功 Run 的版本作为证据；尚未增加自主 Agent 角色凭据和自动派发。迁移 `0121` 保存任务/幂等回执并增加成员版本，成员退出后重入不会复活旧任务授权或批准。详见 [B1 实施与验收](plans/2026-09-25-collaboration-work-design.md)。

**第三阶段已启动：** 实验性 `keeco.collaboration-work@0.1` 为 B1 增加精确版本/必需能力协商、严格信封与错误契约、进程内参考入口和认证 HTTP 入口。两入口共用 Cordis work service 及持久任务/回执，不新建执行权威；共享一致性场景分别验证内存与 PostgreSQL。当前仅发布人类任务协作能力，不宣称外部 Agent 或 A2A/ACP/MCP 已互操作。详见 [C1 实施](plans/2026-09-25-collaboration-protocol-design.md)与[协议规范](protocols/collaboration-work-0.1.md)。

KeeCo 是独立的新 Node.js / TypeScript 核心项目。本轮只重构后端，沿用原有 React 前端，不更改页面、交互或前端组件。采用统一应用交付：Node Gateway 在同一端口提供原前端构建产物和 API，无需单独部署前端服务器。浏览器和服务端仍通过明确协议通信，内部按职责组织模块。

## 多端与云化的统一边界（目标，待实施）

当前设计以[多端统一产品及实施规格](plans/2026-09-22-multi-device-product-spec.md)为唯一产品与工程入口。设备连接、缺项检测、配置补齐与持续同步是一个可恢复的准备流程；会话、记忆、成果、审批和逐轮执行位置选择沿用原领域。同一用户多设备不增加参与者，邀请其他人则按协作角色授权。旧网络、接入、共享和平台文档作为专题细则保留，不能分别作为互相割裂的完成标准。

具体工程展开见[2026-09-23 Cordis 设备互联方案](plans/2026-09-23-cordis-device-network-design.md)。每台电脑和个人服务器独立安装；默认 WebRTC 直连/中继，可达服务器用 HTTPS，SSH 为可选适配。连接基础设施不承载业务权威，也不要求用户加入企业；同一人进入协作按域内 userId 映射，deviceId 仅补充访问与执行审计。五项主要插件职责为连接、WebRTC、配置准备、共享接续、受控执行，不构建第二套 Cordis 或全局主电脑。

当前 Web 产品与标准四端宿主分别计量完成度。公共宿主契约统一安装身份、配对、配置、资源、执行能力和恢复语义；Windows/macOS 的 Node 平台实现由受信 Cordis 插件装配，Android/iOS 使用可移植协议组件与系统适配，不直接移植完整 Node/PG。技术方案第 4.5—4.8 节列出共享桌面/移动宿主及四套 OS 适配的职责、候选路径和平台证据；当前不改原前端、不锁定客户端框架、不把浏览器访问写成四端已完成。

模型全部在云端。手机直接配置，或扫码时在用户确认的范围内导入配置/获准个人凭据；源数据库密文和根密钥不迁移，企业主凭据不随普通配对导出。默认补缺项、保留目标已有可用配置；配置跟随采用来源修订、差异、目标 CAS 与暂存验证后激活。秘密轮换授权独立于普通字段同步，连接撤权不冒充供应商 Key 撤销。

Node bootstrap 直接使用官方 Cordis 装配受信 peer-network/传输/会话/受控执行插件；核心不反向依赖 peer 包。身份、模型、collaboration、记忆与制品服务拥有原业务权威，peer 准备状态不进入 Run 状态机。新增契约 browser-safe，API 统一 /api/v1；完整服务仍使用 PG，移动宿主用受限 TS 业务组件与平台存储/网络适配，不移植完整后端或引入 Go。原 src/client 保持不变。

每轮任务有唯一负责人；切换默认位置只影响下一轮。已发送但结果未知的请求不重放；电脑不可达时手机可凭已配置云服务续聊，无冲突纯对话重连后按原准入幂等带回，有并行进展才提示支线选择，不重跑工具。所有路径无法访问云模型时只保留缓存和草稿。共享读取、模型资格和电脑工具权限分别校验，扫码连通不等于获得所有能力。真实平台安装、扫码、凭据授权、事务恢复和四端生命周期按 D0—D5 / U01—U16 及技术方案 T01—T08 验收，当前均不能据设计宣称完成。

完整设计、取舍、阶段任务与验收见[总计划第 3 节](plans/2026-09-17-system-refactoring.md#3-目标模块与依赖)及第 8 节。Windows/macOS/Linux 桌面端、Android/iOS 移动端、浏览器和 CLI 共用公开协议与领域服务；Node.js / TypeScript 统一后端，不要求手机内嵌 Node、PostgreSQL 或常驻 Agent Loop。当前原前端继续同源交付，未来客户端可连接本地或远端服务。

- 客户端负责交互、缓存与系统授权；公开 contracts/未来 SDK 不依赖 Node、Cordis、数据库或某一种宿主。Gateway 将既有前端和未来客户端协议适配到同一应用服务，保持版本兼容窗口。
- Agent、协作、权限和 Document 使用稳定资源 ID 与租户/workspace 归属，不依赖 OS 路径、窗口生命周期或某一云厂商。文件、进程、设备、制品存储等差异通过小型业务端口适配，由应用使用官方 Cordis 装配，不新增框架抽象。
- 每个 Run 只有一个权威服务端。客户端掉线不隐式取消运行；业务事件提供持久游标、快照与断档恢复，Monitor 内存 SSE 仍只负责诊断。个人服务与云端之间的迁移显式移交权威，不默认双主同步。
- 本地 worker 与未来设备执行端共用调用 ID、attempt、租约代际、能力/授权绑定及回执规则；设备断线或休眠不能导致未知副作用被盲目重做。设备注册和可达性不等于获得工具执行权限。
- 云化共享持久状态，Gateway 的连接状态可留内存，但任务、授权和去重权威不能依赖单实例；跨进程通过 outbox/调用账本协调。制品元数据与字节存储分离，数据库、对象存储部分失败需可恢复。

2026-09-22 原生 Agent 声明构建增量：不含作者可执行代码、最大 2 MiB 的规范声明及检查报告随 ArtifactRevision 存于数据库，构建事务同时保存候选和精确绑定，避免为这类小型声明引入对象存储前置。外部 Git/OCI 包仍遵循独立构建与字节存储边界。个人所有者与获授权的组织成员调用同一服务；原生构建不产生准入批准，也不表示外部依赖已经完成安全扫描。真实服务端验证和完整自助发布仍待完成，见[构建计划](plans/2026-09-22-native-agent-build.md)。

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

A2A/ACP 通信适配器将外部身份、会话/任务与消息映射到既有授权、发布、协作及执行服务。MCP Client 负责受控工具连接，它是协议，不是插件。KeeCo 的插件只有 Cordis 插件：应用入口用官方 Loader 装配受信模块。协议 SDK 留在适配包，核心与浏览器 contracts 不依赖它们，不另建插件市场或租户安装体系。

本地委派、外部任务关联、凭据引用和授权入持久领域服务；远端任务权威仍属于对端，超时或取消发送成功不证明远端副作用已经结束。协议协商不赋予执行权限，不受信 ACP/MCP 子进程须经隔离宿主。首批需完成 A2A 双向、ACP 双向和标准插件/MCP Client 互操作，明确已解析、可调用、已互操作的区别；现有自定义清单解析或同名业务 API 不作为标准兼容证据。

## 目标架构：直接使用官方 Cordis

Cordis 框架能力全部使用官方发布包，不维护自有内核、分支或独立 `cordis-runtime` 抽象。应用启动入口负责创建根 Context、挂载插件和协调进程关闭；业务模块直接使用官方服务、事件和 effect API。

**2026-09-18 澄清：上层能力统一由 Cordis 插件提供。** bootstrap 保留根 Context、进程关闭，以及按 `@keeco/plugins` 的 profile 调用官方 `@cordisjs/plugin-loader`。领域内部可保留普通 TypeScript 状态机、类与函数。上下文、记忆、技能、身份、模型、协议、渠道、执行、存储等能力有各自的插件所有者，通过官方服务依赖协作。现有 Monitor 和 Agent Context 已插件化，Agent model call 已消费上下文服务；其他业务仍有 app.ts 直接构造路径，以下为收口目标，不能按图宣称全部实现。

插件行遵从官方 Loader：`id` 是组合内实例 ID，`name` 是受信模块引用，不要求等于插件声明名；同模块可以有多个使用官方 isolate 配置的实例。profile 支持配置替换、禁用与追加；批量创建后由 Cordis 按 inject 激活依赖。解析只接受本次启动登记过的受信插件，未登记模块拒绝加载，不把任意第三方代码引进 API 进程。Loader 解析经其公开 import 扩展点完成，运行时依赖留在插件闭包里。

不可变组合修订可生成普通 Cordis preset 插件，在隔离的服务作用域中演练候选、切换新调用及重选历史组合；相关单元测试验证旧调用仍持有原实例。API 基础插件已接入批量装配，真实 Agent Driver/Run、Monitor 多实例与实际端口关闭有定向证据。持久组合发布库、CAS 指针及制品引用已实现，但尚未接入 API/Worker 的实际接单路径，也没有跨部署历史代码装载、自动切换与在途排空。进程内修订对象不替代现有 Run 绑定和发布账本。开发者入口见[能力插件与组合](../packages/plugins/README.md)。

借鉴 OpenClaw 按[总计划第 3.10 节](plans/2026-09-17-system-refactoring.md#cordis-plugin-adoption)转换为插件职责、服务契约和行为测试。插件只指 Cordis 受信运行模块。资源由所属插件清理，Run/审批/消息的持久状态由业务服务维护；Cordis 内存事件不作为跨进程执行依据。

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

| 职责                                             | 实现归属                                                         |
| ------------------------------------------------ | ---------------------------------------------------------------- |
| Context、服务依赖、插件生命周期、事件、effect    | 官方 Cordis，直接使用原生 API                                    |
| 根 Context、插件装配、启动失败清理、进程启停     | 启动入口持有 Context 与关闭；`@keeco/plugins` 经官方 Loader 挂载 |
| 分层观测、事件关联、诊断缓存、导出与展示接口     | 自有 Monitor，通过 Cordis 插件和公开 API 接入                    |
| Agent Loop、持久调用状态、协作调度、检查点与回退 | 自有业务运行时，使用 Cordis 服务与插件承载                       |
| DSH、Skill 等生态兼容                            | 独立适配插件，不替换 Cordis 或自主业务契约                       |

采用官方 Cordis 不意味着所有产品能力由框架提供。Monitor 的业务事件需要对应模块显式记录；协作恢复、权限、资源预算和持久化仍由平台实现。

## 依赖与生命周期

- `contracts` 只包含 Zod schema 和类型，可被浏览器导入；平台密钥、数据库和 Cordis 对象不进入 wire。
- `config` 读取严格 YAML，不读取环境变量或 `.env`。`storage` 管理连接池和 SQL；它不持有 Agent 状态机。
- 应用直接依赖官方 `cordis`。插件通过原生服务依赖、事件和 effect 协作，不再新增平行的 Context、服务容器、插件注册表或生命周期接口。业务包不依赖应用入口。
- Monitor 按官方插件机制管理注册与撤销，采集异常和慢消费者不得阻塞业务执行。Cordis 插件由官方 Loader 按 profile 挂载；未登记的包说明符拒绝加载，不提供任意第三方插件执行入口。
- API 关闭前结束 SSE 并取消订阅，再释放自身持有的 Cordis 和数据库资源。释放业务资源所需的成功确认由资源所属模块提供，不修改官方 dispose 语义。当前 foundation 标记仅证明其清理回调已执行，不能证明全部异步资源关闭成功。
- Cordis 发布包的类型声明使用无扩展名的相对导出，因此 TS 使用 Bundler resolution。产物仍为 Node 原生 ESM，项目相对导入写 `.js`，由实际 Node 启动测试验证；不修改上游内核、不引入私有 API。

## 当前实现与调整状态

2026-09-22 图执行数据增量：`contracts/graph-definition` 保存纯类型和语法常量，agent-platform 负责闭合解析与版本化摘要，agent-runtime 的 graph 子路径实现纯值、表达式及节点输入输出求值。数值 token 通过普通数据树保存，避免 JSON 和数据库往返引入浮点损失。纯函数不拥有授权、运行存储或外部调用；后续图调度须接到既有 Run／Call／Checkpoint，不能新增进程内权威循环。生产图执行尚未接通，当前准入仍拒绝，见[图内核验证](verification/2026-09-22-graph-execution-kernel.md)。

图计划增量：同一 graph 子路径按 `keeco-graph-plan/v1` 编译经过闭合解析的 Agent／Workflow 定义，记录控制流、循环／汇聚区域、正常输入及分阶段数据依赖。编译属于纯分析，不读取授权或凭据；持久运行必须结合路径身份消费计划。既有 v1 原生构建与图准入拒绝保持原义，见[图计划验证](verification/2026-09-22-graph-plan-compilation.md)。

运行提交增量：RunStore 的 commitDriver 在版本与代际检查下，原子保存驱动状态、调用批次、审批、outbox、可选检查点和事件。现有 AgentRunService 已消费该事务口，失败与回执推进也检查对应运行决策，防止回退或跨轮次接续污染当前任务。该口复用既有持久账本，不引入运行框架；图状态与节点调用仍待接入，见[运行决策验证](verification/2026-09-22-driver-atomic-commit.md)。

2026-09-23 持久图增量：版本化 GraphDriver 状态与 GraphRunDriver 已接入同一 AgentRunService，通过既有调用、回执、检查点和原子提交推进；分支／迭代路径及代际约束请求身份，重启从账本恢复，个人与组织不复制执行服务。生产图制品加载、节点专用适配和多模型封存尚未完成，v1 原生构建仍拒绝非空图。当前真实持久化测试使用明确模型适配夹具，见[图运行验证](verification/2026-09-23-graph-run-driver.md)。

同日图模型增量：图运行采用 `execution-binding/v2`，其中 `execution-graph/v1` 闭包按模型依赖封存精确目录和路由，以节点与请求路径选择调用模型；网络客户端继续使用同一主体复验，密钥不封存。历史运行保留 v1 并省略新字段，现有摘要不改写，旧 v1 消费者拒绝新 schema。受信图发布端口区分源 workload 设置与已验证 runtimeRequirements；生产端口尚未提供该证明，旧构建与图拒绝仍保留，见[图模型绑定验证](verification/2026-09-23-graph-model-bindings.md)。

2026-09-22 协作公共上下文增量：协作域保存已接纳运行的公共历史快照和确定性节选投影，原生运行只持有摘要绑定的服务端引用。API/worker 组合相同读取器，接纳、组装和派发复验当前成员及来源；现有 Agent Context 插件继续承担总输入预算。读取器借用存储且没有后台任务或资源所有权，不建立新的运行框架。已生成调用意图和原始内容保持不变，长期记忆与语义摘要尚未由此实现，见[上下文验证](verification/2026-09-22-collaboration-context-compaction.md)。

2026-09-22 个人使用与组织参与增量：账户关联保留历史租户用户主体，业务请求选择经过验证的参与上下文；独立团队以稳定资源范围承载共享模型和成员关系，企业归属为单独关系。团队创建、邀请、负责人交接、移除与重新加入由身份包中的 `TeamSpaceService` 维护，官方 Cordis 插件负责停止接纳和等待事务完成，应用在关闭借用的数据库池前处置插件。企业内授权分组继续使用既有 teams 结构，不与独立团队空间混为一种成员权威。账户凭据与会话现已独立于空间，个人空间删除/重建可保留账户和团队；账户服务也由官方 Cordis 插件负责停止接纳及等待事务。完整账户注销已增加密码复验、负责人交接约束、共享主体归档及可恢复的文件清理回执；账户恢复、SSO 接续、企业归属预检/切换、真实执行与计费完整旅程尚未交付，详见[实施计划](plans/2026-09-22-person-participation-implementation.md)。

Document 执行适配现位于 `packages/execution-plane`，API 与独立 worker 复用 Office 执行器和制品适配；API 只保留 HTTP 协议转换。worker 有持久 Document/制品依赖时才提供 Office，并负责其 compute 资源实际释放。恢复幂等性按逻辑调用绑定。当前通过真实 Document 内核与 HTTP 模型协议夹具验证个人及团队作用域，真实供应商和自助发布闭环仍待验收，见[Document 执行验证](verification/2026-09-22-person-document-execution.md)。

2026-09-23 Cordis Office 边界修正：`@keeco/office` 现提供真正的 `OfficeHost` 服务插件，API 与 CLI worker 由各自应用根 Context 负责组合；插件作用域拥有有界计算 worker、停止接纳、在途操作排空及释放确认，Document/制品权威保持借用。现有 Agent 工具及旧 HTTP 协议暂借根挂载服务维持兼容。worker 配置了制品存储却未提供应用级 Cordis Office 挂载时拒绝组合。Office 只作为 Cordis 插件挂载，不再登记为租户安装包。

协作原生入口另以 `collaboration.office` 能力封存到无 Agent 分支的 Run，不走 `plugin.*` 或 Agent 编辑器选择。执行时核对外层协作、内层 Run、封存主体及活跃成员，再由应用组合根为该调用挂载隔离 Cordis Office 作用域，执行后确认释放。Document 回执、Cordis 作用域证据和成果来源经持久调用账本投影回原协作页面。已在隔离的原始浏览器页面完成一次性授权、PPTX 创建、调用详情展开、成果打开与预览的现场验收；独立 worker 的同路径亦有 PostgreSQL 集成验证。此仅证明首条原生 PPTX 路径，不代表全部格式、Agent 分支协作或生产实例切换已完成，见[专项计划](plans/2026-09-23-cordis-office-integration.md)。

Document Host 外部回调在验证签名后，按令牌中的用户主体逐请求复验账户、成员及空间状态；不允许 Cookie 或上下文头替换委派主体。停用/退出返回 403，权威不可用返回 503。该检查不改变文档归属和历史作者，也不代表已开始的提交可跨领域回滚；机器委派及令牌撤销世代尚未实现，见 [Host 成员撤权验证](verification/2026-09-22-document-host-membership.md)。

模型发布版本由模型网关在数据库保存无密钥语义快照，候选配置通过 execution-plane 适配读取并复验当前使用权限。个人和组织成员共用此能力。发布模型的路由语义传入执行权威并在接纳新 Run 时比较，封存目录 ID 已贯穿提交、恢复、派发及最终网络调用，同名目录不能替换选定模型，密钥仍实时读取；Agent 依赖及完整自助发布仍待完成，见 [模型版本验证](verification/2026-09-22-model-publication-revisions.md)。

Skill 精确发布引用现由 skills 领域持久保存，绑定空间、Skill/修订 ID、来源/清单/入口摘要，候选解析复验读取权限与真实入口内容；执行权威比较对应发布摘要，后续派发继续复验修订与字节。同内容不同修订不互相替代，团队成员退出后不可继续捕获。Agent 依赖仍明确拒绝，避免执行器忽略声明。个人 Skill 创作与读取现可基于身份领域验证的单用户个人空间所有权，不依赖目录管理角色；共享目录仍按原权限管理。私有草稿以空间、Skill、作者为持久键，迁移保留原作者，API 和转化回查均按作者隔离。该所有权事实不产生账户全局权限；历史歧义范围不推断所有者。见 [Skill 版本验证](verification/2026-09-22-skill-publication-revisions.md) 和 [个人创作验证](verification/2026-09-22-personal-skill-authoring.md)，完整自助发布仍待完成。

自动化由独立 automation 领域保存日历、任务、occurrence 与租约；execution-plane 适配封存发布配置并提交原生 Run。API 和 CLI worker 通过官方 Cordis 插件承载该服务，业务状态和恢复仍以 PostgreSQL 账本为权威。原 AgentExecution ID 只是持久协议关联，其运行结果从 Run 投影；旧会话 ID、旧审批交互、页面导航及数据迁移仍待完成，详见[自动化执行接线](verification/2026-09-22-automation-execution.md)。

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
