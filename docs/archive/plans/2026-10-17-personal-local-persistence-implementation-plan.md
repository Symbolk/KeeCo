# 个人本地持久化闭环 Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.
> 上述为计划模板的执行交接标记，不代表本轮获准实施，也不假定该技能别名已安装。实际执行遵守仓库约定：先开发和静态交接，再统一验收；不自动提交、启动服务或创建其他检出目录。

**Goal:** 在一个明确选定并验证的本地宿主上，无企业、云登录和外部 PG 即可开始个人使用，配置模型、保存会话及附件、执行任务，并在进程重启后保留身份、结果和恢复事实。

**Architecture:** 复用现有根 Context、Cordis Profile/Loader、Session 服务和 AgentRunService，只在原领域补齐 SQLite 适配与存储中立端口。一个受保护的 SQLite 所有者管理数据库，领域插件借用端口；文件使用现有 FsBlobStore，秘密使用现有 SecretsBox 加宿主系统密钥库。UI 继续调用同源 API，不运行后端 Cordis 或生成实体 ID。

**Tech Stack:** 本地 `@keeco/cordis`、TypeScript/ESM、Node 24、SQLite worker、React 现有页面；PG 作为兼容回归后端。原生壳、系统密钥库 SDK、首验 OS/架构及发行渠道待明确选择，不以 macOS/DMG 为默认。

---

日期：2026-10-17。状态：**仅实施计划，全部任务与验收待执行**。依据当前工作区（包括未提交修改）静态阅读，不声称代码已实现或测试已通过。

后续授权更新：用户已要求以 Electron 补齐桌面宿主，并直接启动五个 Claude `/goal` + auto mode 研发终端。具体执行见[统一实施与五会话交接](2026-10-17-edge-cloud-five-agent-development.md)；T03 OS 桥接归桌面宿主、T12 增加 Electron 入口、T13 增加真实安装包。本文件原“本轮只改文档”指计划编写当时，不限制后续已授权实施；现有任务/用例仍须真实验收。

上位设计：[总设计](2026-10-14-edge-cloud-collaboration-design.md)、[协议与状态机](2026-10-14-edge-cloud-collaboration-protocols.md)、[交付与验收](2026-10-14-edge-cloud-collaboration-delivery.md)。本文只细化阶段 A，不另建实现状态账本；状态仍归 KEECO-RUNTIME-STATUS.md（历史文档已清理：`KEECO-RUNTIME-STATUS.md`）。Session 内部工作仍遵循[既有实施计划](2026-09-29-unified-session-runtime-implementation.md)。冲突优先遵守 AGENTS.md、用户最新要求和三份上位设计，不能用本计划减少安全条件。

## 1. 阶段出口与范围

### 1.1 两个可独立交接的里程碑

| 里程碑              | 对应工作包                       | 必须完成                                                                                              | 不能声称                                                        |
| ------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| A1 个人本地数据闭环 | EC-01、03a、02a，必要的 07/08/09 | 首启 default、稳定 accountId、个人授权、产品 Session/草稿/pending、附件、重启回读、基础备份与失败说明 | 独立 Agent 执行、手机 M1 真机交付、跨端同步已经完成             |
| A2 个人本地执行闭环 | A1 + EC-02b，必要的 07/08/09     | 本地模型配置、真实调用、Run/Call/审批/回执持久化、版本绑定、故障恢复、实际发行依赖闭包                | 任意工具/插件可用、离线模型推理、手机后台常驻、云端协同已经完成 |

A1 是中间出口，A2 才是本计划“阶段 A 完成”。A1 不等待 SQLite RunStore；未实现执行时只能保存草稿/pending，不能显示执行 `accepted`。A2 真实模型可以是用户选择的联网供应商或已可用的本地模型，本阶段不开发推理引擎。

第一条用户路径：首次打开 → 直接进入个人应用 → 保存草稿和上传附件 → 重启回读 → 配置个人模型 → 提交一次对话和一次受支持的工具任务 → 查看结果/附件 → 关闭重开 → 查看保留的历史；验收在后端核对权威 ID 不变，另以隔离故障场景验证中断恢复。

2026-10-17 用户确认：**产品上没有账号操作，内部保留稳定归属**。纯本地不要求注册、登录、选择账号或进入账号中心，不显示 `default` 登录状态；个人设置直接可用。`default` 和 accountId 是内部身份初始化及数据归属，不要求用户理解或管理。只有用户主动连接云、其他设备或企业资源时才按需认证；认证、本地数据认领和上传分别处理，不能静默合并或上传。若某入口确需展示“账号 ID”，仍须取后端权威 accountId，不能改用别名。

### 1.2 明确不做

- 不做设备配对、云账号认领、联邦登录改造、跨端传输、选择性同步、权威移交、远程委托；这些保留 EC-03b/04/05/06 的前置关系。
- 不全面移植 PG 表，不整体重写 app.ts，不另建 LocalSession、LocalRun 或云/端两套业务服务。
- 不以企业目录、成员同步或全租户管理员作为个人启动前置；保留内部历史 scope 的显式映射。
- 不要求完整应用商店安装、Office、Graph、长期记忆、连接器或 Shell 首批全部可用。T01 冻结的最小路径若实际依赖其中某项，必须补其持久端口或选用已支持的等价产品路径；不能使用空实现、内存降级或绕过准入。
- 不迁移日常 PG/SQLite 数据，不重写历史 ID，不更换本地开发服务目录或端口；新库验收与既有数据迁移是不同交付。

### 1.3 开始实施前的三个决策

1. 记录首验宿主的 OS/架构/渠道与原因；未选前可完成中立领域适配，但不能宣称密钥库、安装包或“无需外部 Node”已验收。
2. 冻结一条最小 Agent 路径及其工具清单：至少一次真实模型回复、一次受限本地文件产出/读取任务，明确审批和文件资格；不开放任意文件系统或 Shell 作为捷径。
3. 明确 dataRoot 的平台解析、容量限制与失败阈值。桌面可采用 `.keeco` 逻辑布局；受限宿主映射到应用私有目录，不假设所有平台都有同样 HOME 路径。默认不扫描或接管旧目录。

## 2. 代码事实与复用边界

| 当前依据                                                                                                                                                                                         | 第一阶段判断                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| [API 入口](../../apps/api/src/index.ts)、[本地认证](../../apps/api/src/local-default-auth.ts)                                                                                                    | 启动仍检查 PG 身份存储。应改为验证持久身份能力，不能删除检查或放宽回环来源限制。                                                   |
| [应用装配](../../apps/api/src/app.ts)、[runtime](../../apps/api/src/runtime.ts)                                                                                                                  | 无 PG 分支有 InMemoryRunStore；正式产品 Session、资源/消息桥接等存在 Pool 条件。不能只换 RunStore 就宣布闭环。                     |
| [SQLite owner](../../packages/storage/src/sqlite.ts)、[worker](../../packages/storage/src/sqlite-worker.ts)                                                                                      | 已有进程锁、worker、批量事务、迁移、备份、beforeClose。`coordinate()` 不是数据库事务；`transaction(statements)` 不是异步回调事务。 |
| [desktop-lite](../../packages/plugins/src/composition/desktop-lite.ts)、[Harness SQLite persistence](../../packages/plugin-platform/src/sqlite-session-persistence.ts)                           | 复用存储装配和运行时日志持久化；`runtime_sessions` 不等于产品 Session，也不等于 Run 账本。                                         |
| [账号服务](../../packages/identity/src/account-identity.ts)、[账号插件](../../packages/identity/src/account-identity-plugin.ts)                                                                  | 服务和插件工厂仍耦合 Pool；创建账号、个人归属、凭据及会话涉及事务，不能只替换 IdentityStore。                                      |
| [附件 SQLite](../../packages/artifacts/src/sqlite.ts)、[文件存储](../../packages/artifacts/src/blob.ts)                                                                                          | 已有适配，应复用；只补闭环需要的装配、权限、恢复和引用保护。                                                                       |
| [SQLite 预算](../../packages/quota/src/sqlite-reservations.ts)                                                                                                                                   | 已有 SqliteBudgetReservations，不再建设另一预留账本；未知消费不能超时自动释放。                                                    |
| [模型目录端口](../../packages/model-gateway/src/catalog/port.ts)、[发布修订](../../packages/model-gateway/src/catalog/revisions.ts)、[凭据解析](../../packages/model-gateway/src/credentials.ts) | 补 SQLite 目录和发布修订；供应商凭据仍归模型领域，复用 ProviderCredentialResolver。                                                |
| [SecretsBox](../../packages/secrets/src/index.ts)、[credentials 插件](../../packages/credentials/src/plugin.ts)                                                                                  | 前者提供认证加密，后者是业务凭据服务，两者都不能被当成已完成的 OS 密钥库适配。                                                     |
| [Session ports](../../packages/session/src/ports.ts)、[admission](../../packages/session/src/admission.ts)、[RunStore](../../packages/agent-runtime/src/store/port.ts)                           | 复用原服务和契约，补持久适配；不把 memory 实现当本地产品存储。                                                                     |
| [Run bridge](../../packages/plugin-platform/src/run-ledger.ts)、[工具审批](../../packages/plugin-platform/src/run-tool-approvals.ts)                                                             | Harness 与现有 Run 的关联/围栏/审批也需 SQLite；不是另一套独立执行引擎。                                                           |
| [AgentRun 插件](../../packages/execution-plane/src/agent-run-plugin.ts)、[组合发布](../../packages/plugins/src/composition/publication.ts)                                                       | 复用现有插件及持久发布准入；不能以 `publicationId=null` 绕过本地版本绑定。                                                         |

以上是改造定位，不代表每个方法都已审计。T01 必须产出入口到端口的方法清单，区分“已实现”“需要适配”“不属于本批”，防止 optional 参数隐藏必需功能。

## 3. Cordis 职责与装配

| 所有者/服务                                     | 复用或改造                                                  | 依赖与卸载约束                                                               |
| ----------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 根 Context/Harness                              | 保留 `apps/api/src/runtime.ts` 的唯一所有者                 | 入口创建、最后关闭；不增加 HostRuntime/DI/注册表                             |
| SQLite/文件根/密钥库                            | 提取并复用 desktop-lite 的 SQLite owner；宿主提供密钥库端口 | 基础设施受保护且长寿命；只有所有者能关闭；业务插件不可卸载数据库             |
| accountIdentity / identityAuthorization         | 复用现有两个领域插件，工厂接收中立端口                      | DB 就绪后身份/授权就绪；缺失时拒绝相关操作，不 allow-all                     |
| 产品 Session / artifacts / model catalog        | 复用领域服务与现有插件；确无插件时在所属包加薄 Service 工厂 | 插件只装配、注入、关闭准入和排空；状态归原领域数据库，不移到 ctx 内存        |
| agentDriver / agentRuns / budget / agentContext | 复用 `agent-run-plugin.ts`、`budget-plugin.ts` 及现有注册项 | 注入 SQLite RunStore、既有预算端口及限定能力；不开第二执行循环               |
| Harness persistence / RunLedger / approvals     | 复用 SQLite persistence；补原端口 SQLite bridge 和审批适配  | 共用同一 owner 与权威 runId；日志、桥接记录不变成第二 Run 主体               |
| Profile/组合发布                                | 复用 profiles/preset/mount/rows/publication                 | 仅受信模块与版本快照；配置不能指定任意路径；固定安装版本先行                 |
| UI/发行构建                                     | UI 仅消费受限能力投影；构建负责依赖裁剪和签名               | ACTIVE 不等于 ready；Cordis disabled 不等于包已剔除；原生 SDK 仅在 apps 宿主 |

启动顺序：解析基础设施配置/路径 → 独占数据所有者及版本检查 → 领域迁移 → 身份/个人授权和数据端口 → 模型/执行依赖 → 可信组合准备与版本准入 → 开放对应能力。系统密钥库锁定只阻断需解密的能力，不应阻断可安全提供的本地数据读取；若数据库自身依赖该密钥，则明确锁定整个数据能力。

关闭顺序：关闭新请求准入和新 claim → 保留授权、回执通道及 DB 进行有界排空 → 未知副作用和恢复状态落盘 → 释放业务作用域 → 关闭 DB/密钥库/Harness。若未知状态无法落盘，不报告干净退出。候选插件 `apply` 无准入闸门或 schema 不兼容时只能维护重启，不承诺热切换。

## 4. 依赖顺序与交接

T 编号只是本文任务定位，不新增项目/插件/实施状态账本。每项均先写测试用例与实现，再静态交接；实际命令只在 T14 统一验收阶段执行。

| 任务                       | 前置                                                        | 工作包   | 出口                               |
| -------------------------- | ----------------------------------------------------------- | -------- | ---------------------------------- |
| T01 最小路径/端口/能力契约 | 无                                                          | 01、03a  | 范围和方法矩阵冻结                 |
| T02 数据所有者与平台导出   | T01                                                         | 02a、08  | 单 owner、事务、迁移及构建入口方案 |
| T03 宿主密钥库             | T01、T02                                                    | 02a、08  | 安全密钥供给与失败边界             |
| T04 身份及本地授权         | T02                                                         | 03a、02a | default 与 accountId 持久闭环      |
| T05 附件与引用             | T02、T04                                                    | 02a      | 本人附件提交/回读/清理保护         |
| T06 产品 Session 数据      | T04、T05                                                    | 02a      | Session、草稿、pending 持久化      |
| T07 模型配置及预算         | T03、T04                                                    | 02b      | 个人模型和秘密持久化               |
| T08 SQLite RunStore        | T06                                                         | 02b      | 唯一 Run 账本及原子推进            |
| T09 Harness 桥接及审批     | T08                                                         | 02b      | 运行时日志、关联、审批可靠恢复     |
| T10 发布修订与执行绑定     | T07、T08                                                    | 01、02b  | 可信组合和模型修订的持久准入       |
| T11 Session 执行集成       | T05、T06、T07、T08、T09、T10                                | 02b      | 现有入口完成对话/任务              |
| T12 应用装配及能力呈现     | 数据切片依赖 T04/T05/T06；执行切片依赖 T11                  | 01、07   | A1/A2 对应能力可真实使用           |
| T13 备份/恢复/发行交接     | 数据切片依赖 T02/T03/T04/T05/T06；执行切片依赖 T12 执行切片 | 08       | 恢复和目标发行证据准备             |
| T14 隔离统一验收           | 对应里程碑的 T12/T13 与静态交接                             | 09       | A1 或 A2 证据完整、清理完成        |

T12/T13/T14 按数据、执行两切片交接，因此 A1 不等待 T07-T11。T04 的 default 无密码路径不依赖云或供应商密钥；若选择数据全库加密则需另加 T03 前置并更新此表。任务可提前编写消费端类型，但不可运行未准备好或以空对象占位的依赖。

## 5. 文件级实施任务

以下“新增”均是**未来建议路径，本轮不创建**。实施前再次核对并优先使用同职责已有文件，不能因路径建议重复建设。修改涉及的各包 `package.json`/`tsconfig.json` 仅按实际 exports/project references 需要调整；不得全仓格式化或改历史迁移。每项静态交接都附调用方清单、事务边界、插件所有权及计划用例。

### T01：冻结最小路径与中立契约

文件：修改 `packages/contracts/src/` 中现有相关 DTO（新增能力 DTO 建议 `packages/contracts/src/local-runtime.ts`）、`packages/plugins/src/composition/profiles/index.ts`、`packages/plugins/src/composition/rows.ts`；盘点 `apps/api/src/app.ts`、`apps/api/src/session-auth.ts`、`apps/api/src/sessions.ts`、`apps/cli/src/worker.ts`。测试新增 `tests/personal-local-contracts.test.ts`。

1. 从正式 Session 创建、上传、模型配置、提交、SSE/查询、取消、审批追踪实际调用，列出每个 Pg*、直接 SQL、Pool 判定和持久状态；包括消息读取、模型修订、组合发布和工具审批。
2. 对每个端口标注 A1/A2 必需方法与授权范围；未支持能力必须在目录、UI 与服务端一致拒绝，不能声称整个接口可用而运行时抛占位异常。
3. 冻结受信宿主分配 UUID v7、accountId 到历史 scope 的服务端映射和能力状态。pending/requestKey 与实体 ID 分开，前端不得生成 UUID。
4. 冻结最小 Agent/工具路径、首验目标与运行/备份容量预算，写入本计划的交接记录，不新增第二插件清单或运行状态库。

静态出口：不存在“以后再确定”的闭环必需端口；外部 SDK 决策未定只阻断对应目标声明，不以猜测的 macOS 实现占位。验收：L01、L03、L15、L20。

### T02：单一数据所有者、事务与导出边界

文件：修改 `packages/storage/package.json`、`packages/storage/src/index.ts`、`packages/storage/src/sqlite.ts`、`packages/storage/src/sqlite-worker.ts`、`packages/plugins/src/composition/desktop-lite.ts`；必要时新增 `packages/plugins/src/composition/sqlite-owner.ts`，由 desktop-lite 和个人 profile 共用而非各开连接。测试复用 `tests/sqlite-owner-recovery.test.ts`，新增 `tests/personal-local-storage.test.ts`。

1. 保留 SQLite 进程独占锁、worker 和单 owner；第一阶段本地 API 进程承担执行，独立 CLI worker 不得再打开同一 SQLite。PG 多进程路径保持原样。
2. 为平台子入口建立真实依赖闭包；从各领域 SQLite 导出追踪 barrel 静态导入，避免统一 index 又拉入 pg/S3/不选用原生包。清单由现有构建/边界检查使用，不成为运行注册表。
3. 领域迁移复用 `database.migrate(domain, version, statements)` 和检查和/备份机制。各领域新增迁移放在其 SQLite 适配旁；已有 `migrations-sqlite/0001_runtime_sessions.sql` 保持不变，不复用全局 PG 序号冒充一致 schema。
4. 把 PG 回调事务翻译为 owner 内条件 SQL 批次、CAS 与 expectedRows。读后分支必须有事务内条件复核；不能 `BEGIN → await 多次 query → COMMIT` 跨 worker 请求串事务，也不能把 `coordinate()` 当数据库原子性。确需扩展时只扩受控 owner 操作，不传可执行回调、不建通用第二事务引擎。
5. 定义磁盘满、只读、损坏、未来 schema、二次启动锁冲突的错误；不静默创建另一库或落到 memory。

静态出口：SQLite 所有者唯一，所有必需写操作明确原子单位及 crash 点。验收：L05、L06、L19、L20。

### T03：主密钥与宿主安全存储

文件：修改 `packages/secrets/src/index.ts`、`packages/config/src/index.ts` 的基础设施声明（仅必要项）；新增中立端口建议 `packages/secrets/src/key-provider.ts`，宿主适配建议 `apps/api/src/host-key-provider.ts`。复用 `packages/model-gateway/src/credentials.ts`；测试复用 `tests/secrets.test.ts`，新增 `tests/personal-local-secrets.test.ts`。

1. 定义获取、锁定、缺失、轮换和历史 keyId 的中立端口；具体 OS SDK 留在 apps，按 T01 目标选择成熟实现并记录版本/原生打包要求。
2. SecretsBox 继续负责 AES-256-GCM，主密钥由系统密钥库管理；不得把 `credentials` 业务插件伪装成 vault，不把真实主密钥放 YAML/dataRoot/前端包或日志。
3. 保留密文版本和轮换恢复；先可靠保有新旧解密能力再更新密文，未完成不得删除旧密钥。密码哈希/会话 token 使用既有合规路径，不能用 UUID 当秘密。
4. 测试替身只能用于协议故障测试；真实个人 profile 禁用确定性开发密钥及静默 plaintext fallback。新增无密钥数据可以继续保存，需解密功能明确未就绪。

静态出口：密钥丢失与恢复说明诚实，备份不承诺复制文件即可恢复 OS 密钥。验收：L07、L17；真实系统密钥库是 A2 必验，不由 mock 代替。

### T04：本地统一账号与资源授权

文件：修改 `packages/identity/src/account-identity.ts`、`packages/identity/src/account-identity-plugin.ts`、`packages/identity/src/authorization-plugin.ts`、`packages/identity/src/authorization-service.ts`、`packages/identity/src/resource-identity.ts`、`packages/identity/src/resource-permissions.ts`、`apps/api/src/local-default-auth.ts`、`apps/api/src/session-auth.ts`、`apps/api/src/index.ts`。新增建议 `packages/identity/src/account-store.ts`、`packages/identity/src/account-store-pg.ts`、`packages/identity/src/account-store-sqlite.ts`、`packages/identity/src/sqlite.ts`、`packages/identity/src/authorization-sqlite.ts`；后两项对齐现有 `packages/identity/src/store.ts`、`packages/identity/src/authorization-pg.ts` 的本人身份事实、权限目录及审计职责。测试新增 `tests/personal-local-identity.test.ts`，复用 `tests/local-default-boundary.test.ts` 和隔离化后的身份 PG 契约测试。

1. 将本地账号创建、默认映射、个人归属、会话签发/解析/撤销所需事务抽到端口，PG 原逻辑迁移到适配器；不顺便重写飞书/联邦绑定规则。其余 PG 用例保持原行为，明确实现支持矩阵。
2. SQLite 首启在同一事务写账号、default 关联及必需个人 scope/审计；由受信后端 `newEntityId()` 分配实体 ID，唯一约束阻止并发/重启创建第二账号。
3. accountId 永久稳定；`default` 只是内部初始化名称，不作为纯本地登录状态展示。所有历史 userId/tenantId/workspaceId 在服务端显式解析，UI 填写它们不产生权限。
4. 本地 default 只在既有回环与可信宿主边界成立；远端请求/恶意 Origin/Host 不享免登录。替换启动检查为持久能力验证，而非“没有 PG 就跳过”。
5. 继续使用原身份/授权 Cordis 服务，权限只覆盖本人资源；本地账号不是所有企业管理员，不为第一阶段创建云绑定或设备登记。
6. 补齐 IdentityAuthorizationService 所需 users/directory/transactor/audit 的本地端口；不能只持久化 accountIdentity 后让授权变成 null。现有 IdentityTransactor 是异步回调，不能直接套 SQLite batch；闭环必需的授权变更与审计应抽成受控用例事务并复核权限。serviceAccounts 本来可缺省且应拒绝 service 主体，不把企业机器账号强行加入个人前置。

静态出口：账号事务、失败回滚、读取与权限路径成闭环，不能只增加一张 SQLite users 表。验收：L01-L04。

### T05：附件字节、元数据及引用保护

文件：复用并按缺口修改 `packages/artifacts/src/sqlite.ts`、`packages/artifacts/src/blob.ts`、`packages/artifacts/src/service.ts`、`packages/artifacts/src/store.ts`、`apps/api/src/artifacts.ts`；测试复用 `tests/artifacts.test.ts`，新增 `tests/personal-local-artifacts.test.ts`。

装配使用同一个 ArtifactService 工厂；确需对外提供 Cordis 服务且无现成入口时，在 `packages/artifacts/src/plugin.ts` 新增薄包装，不把文件生命周期移到应用级第二服务。

1. 装配现有 SqliteArtifactMetaStore 与 FsBlobStore，借用 T02 owner，不新增附件数据库或另一 blob 布局。
2. 保留暂存、哈希、落盘及路径约束；明确字节已提交但元数据失败、元数据存在但字节缺失的恢复状态，API 不以传输完成代替领域可用。
3. 个人授权、Session 引用、运行引用和备份保护由服务校验；下载/Run/备份期间禁止 GC 删除被保护版本。Symlink、路径穿越、外部路径导入都走受信宿主资格。
4. 上传/下载使用有界流和容量预检；失败保留可解释状态，清理由可证明的未引用/过期规则驱动，不直接扫描删除未知文件。

静态出口：复用实现而非重建；引用保护接口供 T06/T11/T13 共用。验收：L08、L09、L17。

### T06：产品 Session、草稿与 pending 持久化

文件：复用 `packages/session/src/ports.ts`、`packages/session/src/admission.ts`、`packages/session/src/service.ts`、`packages/session/src/resources.ts`、`packages/session/src/recovery/model.ts`；新增建议 `packages/session/src/sqlite.ts`、`packages/session/src/admission-sqlite.ts`、`packages/session/src/resources-sqlite.ts`、`packages/session/src/recovery/sqlite.ts`；复用 `packages/session/src/pg.ts`、`packages/session/src/admission-pg.ts` 作为行为基线。测试新增 `tests/personal-local-session.test.ts`，复用 `tests/unified-session-admission.test.ts`。

1. 对齐现有产品 Session 的创建、重命名/CAS、生命周期、成员/资源、事件头及顺序、草稿/提交去重、控制意图和恢复记录；不要把 Harness runtime_sessions 改名后充当产品数据。
2. 事务保存会话变更与事件序列；相同幂等 key/相同摘要返回原事实，不同摘要拒绝。重启不得生成新 Session ID 或重新提交已保存输入。
3. A1 只开放数据路径，尚无执行能力的输入明确保留为未执行 pending；不提前创建虚假 Run、执行回执或 `accepted`。A2 的执行准入/claim 继续由原 SessionAdmission 与 RunStore 集成。
4. 如需要产品 Session 薄插件，在本包新增 `packages/session/src/plugin.ts`，只持有原 SessionService 和借用端口，不新增状态机或 schema 所有者。

静态出口：A1 可用数据端口完整，运行方法的 A2 实现有明确 T08/T11 归属。验收：L10、L11。

### T07：个人模型、发布配置及预算适配

文件：新增建议 `packages/model-gateway/src/catalog/sqlite.ts`；修改 `packages/model-gateway/src/catalog/service.ts`、`packages/model-gateway/src/catalog/port.ts`（仅缺失中立语义时）、`apps/api/src/model-catalog.ts`。复用 `packages/model-gateway/src/credentials.ts`、`packages/quota/src/sqlite-reservations.ts`、`packages/execution-plane/src/budget-plugin.ts`；测试新增 `tests/personal-local-model.test.ts`，复用 `tests/model-catalog.test.ts`、`tests/provider-budget-regressions.test.ts`。

1. 持久化个人 provider/model/route/default/preferences 及所需资格，复用现有目录服务和校验。写配置走个人资源权限，不能要求企业管理员或把模型配置塞进 YAML。
2. 供应商密文继续归模型领域 `credential_ref`，使用既有 ProviderCredentialResolver；不强制迁到 credentials 业务库。只在调用时解密，不向 UI 回传原文。
3. 复用 SQLite 预算预留/结算；调用前持久预留，取消/失联后消费未知保持未结算；仅在证明上游结束后按既有规则保守结算，禁止到期释放后重复调用。
4. 目录若无可复用插件，可新增 `packages/model-gateway/src/catalog/plugin.ts` 薄包装；`access/plugin.ts` 是访问治理，不能冒充目录持久化。目录修订与执行绑定交给 T10，不在此另建发布账本。

静态出口：无模型/网络不可达/密钥锁定/余额不足是不同状态，数据使用不被强制联网。验收：L07、L12、L16。

### T08：SQLite RunStore 与原子推进

文件：新增 `packages/agent-runtime/src/store/sqlite.ts`，必要时拆同目录 SQL/schema 辅助文件；对照 `packages/agent-runtime/src/store/port.ts`、`packages/agent-runtime/src/store/pg.ts`、`packages/agent-runtime/src/store/session-authorization.ts`、`packages/agent-runtime/src/store/working-checkpoint-pg.ts`。复用 `packages/agent-runtime/src/service.ts`，不复制其决策逻辑。测试新增 `tests/personal-local-run-store.test.ts`，复用运行账本契约用例。

1. 按 T01 方法矩阵补 submit/idempotency、driver advance、call/attempt、claim/renew/release、receipt、approval、cancel/barrier、checkpoint/event/outbox 与必要 working-context/session-authorization 语义；不能强转接口或空实现必需 optional 方法。
2. 每次账本转换在 T02 受控事务中原子完成；租约/fence/generation 和过期恢复沿用现有语义，旧持有者的迟到写入必须拒绝。
3. Session 接单与 Run 创建如跨领域事务，明确采用同 owner 的受控 SQL 工作单元，或原端口已有可恢复准备记录+确定幂等关联；没有记录证明不能返回执行 accepted。不假设共享连接天然等于同事务。
4. 崩溃后查询原 Run/Call/receipt 决定推进；未知外部副作用不重新发起。内存仅作缓存/测试，不作为正式 fallback。

静态出口：方法与故障点覆盖表完整，SQLite/PG 跑同一行为断言；本任务是 EC-02b 唯一 SQLite Run 实现。验收：L11、L13、L14、L19。

### T09：Harness 持久桥接、日志与审批

文件：复用 `packages/plugin-platform/src/sqlite-session-persistence.ts`；新增建议 `packages/plugin-platform/src/run-ledger-sqlite.ts`、`packages/plugin-platform/src/run-tool-approvals-sqlite.ts`；对照 `packages/plugin-platform/src/run-ledger.ts`、`packages/plugin-platform/src/run-tool-approvals.ts`；核对 `packages/execution-plane/src/harness/approval.ts`、`packages/execution-plane/src/harness/runs.ts`。测试新增 `tests/personal-local-harness.test.ts`，复用 `tests/sqlite-session-persistence.test.ts`、`tests/native-tool-receipt-replay.test.ts`。

1. SQLite RunLedgerPort 关联 T08 的同一 runId/callId，持久 writer fence、输入消费和回执；运行时 Session 日志沿用现有实现，不能额外建本地 Run 主表。
2. 持久化工具审批的摘要、策略修订、期限、决定、决策人及终态撤销；重启重现原审批，重复/迟到批准不重复执行，参数变更不得沿用旧批准。
3. 检查 bridge 与权威 Run 更新的一致性；不能在桥接层写成功、账本失败时向调用方报告完成。保留异常回执和可恢复关联。
4. 使用现有插件生命周期及 beforeClose；处置 scope 不得关闭借用 DB，不能丢弃待写日志后报告排空成功。

静态出口：RunStore、bridge、runtime persistence 三类职责清楚，无双写权威。验收：L13、L14、L18。

### T10：组合发布、模型修订与固定执行绑定

文件：新增建议 `packages/plugins/src/composition/publication-sqlite.ts`、`packages/model-gateway/src/catalog/revisions-sqlite.ts`；修改 `packages/plugins/src/composition/publication.ts`、`packages/plugins/src/composition/mount.ts`、`packages/plugins/src/composition/preset.ts` 的中立端口使用，复用 `packages/model-gateway/src/catalog/revisions.ts`；核对 `packages/agent-runtime/src/store/pg-publications.ts` 的准入语义并补 SQLite 对应适配。测试新增 `tests/personal-local-publications.test.ts`，复用 `tests/cordis-composition-revisions.test.ts`。

1. 复用 CompositionPublicationStore 与 ModelPublicationRevisionStore 的契约，持久 head/revision、可信包摘要、owner claim/fence 和 Run 的执行绑定。内容摘要是协议标识，不冒充实体 UUID。
2. 首批采用受信随包安装、固定版本；更新后新任务解析当前生效安装版本，旧 Run 仍绑定原版本。旧代码不可用时显式等待兼容执行者/恢复，不静默在新版重放。
3. 核对发布准入要求的 API/worker 角色：本地单进程可以承载两种逻辑角色，但仍须通过既有准备/ready/claim 验证；不能虚构一个远端 worker，也不能删除安全门禁。
4. 候选作用域仅准备，不提前抢占同一工作；无法阻断 apply 副作用时限制为维护重启。schema 不兼容时禁止热更新和回退旧程序直接写新库。

静态出口：实际路径要求的 publication 端口均有持久适配，无 null 绕过；全商店安装与跨版本自动迁移仍不在本批。验收：L15、L18、L19。

### T11：正式 Session 到执行链路

文件：修改 `packages/execution-plane/src/session-run-port.ts`、`packages/execution-plane/src/session-messages.ts`、`packages/execution-plane/src/session-resource-authority.ts`、`packages/execution-plane/src/session-artifacts.ts`、`packages/execution-plane/src/session-advance.ts`、`packages/execution-plane/src/session-scheduler.ts`；核对 `packages/execution-plane/src/harness/workflow-session.ts`、`packages/execution-plane/src/session-agent-resolver.ts`、`packages/execution-plane/src/session-approval-policy.ts`、`packages/execution-plane/src/session-capability-gate.ts`。新增建议 `packages/execution-plane/src/session-messages-sqlite.ts`、`packages/execution-plane/src/session-resource-authority-sqlite.ts`、`packages/execution-plane/src/session-artifacts-sqlite.ts`。测试新增 `tests/personal-local-execution.test.ts`。

1. 将 `Pick<PgSessionModelMessages, ...>` 等具体 PG 类型替换为原领域最小中立端口，保留消息组装纯逻辑；为会话历史、附件权威和结果关联提供 SQLite 查询适配。
2. 复用 createAgentRunSessionExecutionPort、SessionService、AgentRunService 与 Harness；不为本地另写执行器。正式 API、事件流、取消和审批调用相同服务。
3. 冻结路径中若需要 workflow projection/agent resolver/working checkpoint 的 PG 查询，逐项抽端口并补本地实现；若功能不属于首批，禁止挂出该能力，不能用空 projection 假装支持。
4. 仅开放有资格的本人文件/工具。无权限、资源缺失、模型未就绪、组合未就绪都在接单/执行前给出正确原因；已接单后发生变化按原恢复/终结契约落盘。

静态出口：从真实路由到模型/工具及结果回读不再出现必需的 Pool/null/in-memory 分支，跨域提交有恢复依据。验收：L12-L16、L21。

### T12：本地 Profile、应用入口和能力呈现

文件：新增建议 `packages/plugins/src/composition/personal-local.ts`、`apps/api/src/app-core.ts`（共享 HTTP 基础和本批路由装配）、`apps/api/src/local-entry.ts`（薄本地启动入口）；修改 `apps/api/src/app.ts`、`apps/api/src/runtime.ts`、`apps/api/src/index.ts`、`packages/plugins/src/composition/rows.ts` 和相关平台 exports。按最小必要范围修改 `src/client/shared/api/client.ts`、`src/client/shared/api/session.ts`、`src/client/app/session/SessionPage.tsx` 的能力/错误消费；不重做 UI。测试新增 `tests/personal-local-api.test.ts`、`tests/personal-local-composition.test.ts`。

1. 从现有 app 逐域提取装配，PG 与本地复用服务和路由工厂；为本地选择 SQLite/Fs/host vault 依赖，不能复制整个 app 为另一套应用。本地入口只选择依赖并调用共享 app-core，不得静态导入仍含全量 PG/S3 依赖的 app.ts；服务入口继续挂载其余业务域。不同构建入口不是两套后端，业务服务、路由和契约仍只有一份。
2. A1 数据切片装配 T04-T06；仅保存草稿/pending，执行不可用原因明确。A2 执行切片再装配 T07-T11、现有 AgentRun/driver/budget/context 插件，拒绝 InMemoryRunStore fallback。
3. 去除本地正式路由对 `if(pool)` 的错误存在性判断，改为所需端口的能力检查；未支持的可选域不阻塞个人首页、历史、附件和设置，也不返回伪成功。
4. UI 维持同源 API 与后端权威 accountId；纯本地不展示 default 登录状态，不要求账号操作，个人设置无需先进入账号中心。区分已保存/已接单/执行中/待恢复/完成，以及已安装/就绪/无权限。不得把租户选择或全局企业管理员作为个人模型设置条件；外部连接认证只在用户主动使用相应资源时出现。
5. PG profile 与 CLI worker 的服务化行为保留。源码开发继续使用当前工作区的 scripts/dev.ts；本轮及后续开发不得自动把日常 8080/4310/5173 切到验收实例。

静态出口：同一个根 Context、同一个插件目录和业务服务；数据/执行切片分别可交接。验收：L01、L10、L15、L18、L20、L21。

### T13：备份、恢复与发行关卡

文件：修改 `packages/storage/src/sqlite.ts`、`packages/artifacts/src/service.ts` 的必要恢复/保护接口；新增宿主维护编排建议 `apps/api/src/local-data-maintenance.ts`，接入现有受信装配。修改 `scripts/check-boundaries.mjs` 的目标闭包检查、T01 选定的实际发行入口；未确认原生壳前不虚构已有打包脚本。测试新增 `tests/personal-local-recovery.test.ts`、`tests/personal-local-package.test.ts`。

1. A1 先实现可恢复数据快照：关闭写准入或使用经验证的快照边界，保护附件引用，调用 SQLite backup API，保存版本/引用/摘要清单，完整验证后才发布备份。不能直接复制正在写入的 db 文件忽略 WAL。
2. A2 纳入 Run/审批/预算/调用未知状态及版本绑定，恢复不得重演外部副作用；恢复到新隔离 dataRoot 并核对 ID/引用，再由用户明确启用，不能覆盖当前个人库。
3. 明确 OS 密钥可恢复条件、密钥丢失/锁定提示；同盘快照不等于灾难备份。备份文件、日志及证据不携带可直接使用的会话令牌或主密钥。
4. 真实安装包携带兼容 Node/SQLite worker/迁移/前端资源及已选 vault 依赖；检查实际安装后的传递依赖，不依赖开发机 node_modules/外部 Node/PG。签名、权限及更新恢复按首验目标记录证据。
5. 不支持的目标、包渠道或旧 schema 升级明确阻断对应支持声明。冷启动/写入延迟/队列和空间阈值按 T01 冻结预算报告，不凭感觉说可用。

静态出口：数据与执行恢复方案分开完成，打包证据不得由源码 profile 演示代替。验收：L05、L08、L17-L20。

### T14：隔离验收与证据交接

文件：新增 `tests/helpers/personal-local.ts`、`scripts/acceptance/personal-local-persistence.mjs`；修改 `scripts/acceptance/README.md` 增加正式入口。测试文件归各任务，统一证据报告通过后再写 `docs/reviews/2026-10-17-personal-local-persistence.md`（若实施日期变化则用实际日期），并在唯一运行状态账本登记证据。

1. 先静态核对 T01 方法清单、任务依赖和实现差异；每项标注实际文件/接口/用例，不以“插件已挂载”代替行为完成。
2. 验收父进程独占临时 dataRoot、SQLite、附件、cookie、动态端口、模拟供应商和测试 vault 命名空间；模拟 crash 时由父进程负责清理。不得读取/覆盖日常个人目录或共享业务 schema。
3. PG 对照只使用独立测试数据库中的随机临时 schema，复用隔离 helper；旧测试若会 TRUNCATE 共享库，先改隔离后才能入批。缺少测试数据库不能把 skip 计为通过。
4. 依次执行下面用例：数据 → 执行 → 故障 → PG 对照 → 实际安装/系统密钥库 → 明确授权且有费用上限的真实模型。模拟上游只证明协议/故障，不代替真实用户路径。
5. 成功、失败、SIGINT/SIGTERM 均清理；父进程自身被 SIGKILL 时不能保证当场清理，下一次启动依据受限清单确认无活进程后回收自己的测试资源，不扫描删除其他目录。

静态出口：所有用例都有输入、断言、故障点、证据与清理责任。仅当本批必验用例通过且清理完成才记录里程碑完成。

## 6. 验收用例

L 编号仅是本计划的场景定位，括号内引用上位交付文档的验收 ID；不替代上位验收，也不将局部通过扩大到整个跨端用例通过。表中“数据/执行”分别属于 A1/A2；“两者”表示 A1 验数据路径，A2 追加执行路径。

| 用例                     | 批次 / 上位用例                     | 操作与必须断言                                                                                                                                                                                                                                                                                                                     |
| ------------------------ | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L01 首启与稳定身份       | 数据 / I01、I02、H13                | 空的独立 dataRoot、无 PG/云/企业配置启动；直接可用，不显示 default 登录状态，无注册/登录/账号选择或账号中心前置，个人设置直接可用。后端自动建立本地主体，创建数据并重启后 accountId/Session/附件 ID 不变；不要求设备登记或客户端 UUID。取消外部连接认证仍可继续本地使用，未授权不得认领/合并/上传数据。真实发行版另验无预装 Node。 |
| L02 账号事务故障         | 数据 / I18                          | 在账号/default/scope/会话写入边界注入失败并重启；不能出现两个 default、孤立凭据或可登录的半账号；重复初始化返回同一权威账号。                                                                                                                                                                                                      |
| L03 本地边界与越权       | 数据 / I06、I19                     | 非回环、恶意 Host/Origin、伪造 accountId/tenantId/workspaceId、另一主体资源 ID；全部按边界拒绝。合法同源本人读写成功；本地 default 不获得跨租户权限。                                                                                                                                                                              |
| L04 身份兼容             | 两者 / I02、I19、S24                | 隔离 PG 与 SQLite 跑本地账号/会话/撤销/本人授权同一契约；PG 现有密码/飞书等不在本地新增范围但相关回归不得改变 accountId 或已授权绑定规则。                                                                                                                                                                                         |
| L05 owner 与存储失败     | 数据 / H03、H05、H10                | 第二进程打开同库、只读目录、磁盘满、损坏及未来 schema；明确拒绝/锁定对应能力，不删库重建、不回退内存；普通重启恢复已提交数据。                                                                                                                                                                                                     |
| L06 事务与序列           | 数据 / S24、I18                     | 并发写同一 Session/CAS/key，注入事务中断；仅一份合法结果，无部分事件/元数据，事件顺序满足契约；SQLite batch 与 PG 断言相同。                                                                                                                                                                                                       |
| L07 模型秘密             | 执行 / I10、H16、S13                | 保存 provider Key 后重启真实调用；数据库/日志/UI/导出不得出现原文或主密钥。锁定/丢失 vault、轮换中断均有明确状态，不静默生成新密钥覆盖旧密文。                                                                                                                                                                                     |
| L08 附件失败恢复         | 数据 / S07                          | 上传中断、rename 后元数据提交失败、字节缺失、路径穿越/symlink；不会把不可读文件报可用，重启可识别/修复合法残留且无越权读取。                                                                                                                                                                                                       |
| L09 引用与 GC            | 两者 / S08、S22                     | 下载、Session 引用、备份期间并发 GC，A2 再加活动 Run；被保护版本不删，取消/结束后按策略释放，不永久泄漏。                                                                                                                                                                                                                          |
| L10 Session/草稿/pending | 数据 / H28、U02、S24                | 建会话、改名、保存输入/附件、归档/删除及断网重启；存续数据可回读且 ID 稳定，已删除内容不因重启复活，附件引用按生命周期处理。A1 不自动执行 pending，不把保存成功当 accepted；显式提交后才进入 A2。                                                                                                                                  |
| L11 接单幂等             | 执行 / R23、S24、U02                | 相同 key/相同摘要重复提交与重启只产生一份输入及同一 Run；同 key 不同摘要拒绝。模拟 Session 提交与 Run 创建之间崩溃，恢复不漏单、不双 Run、不虚假 accepted。                                                                                                                                                                        |
| L12 模型设置与真实回复   | 执行 / I01、I02、U04                | 无管理员配置个人模型/默认项，退出重启后仍可用；供应商错误/断网/缺模型可区分。最终真实模型回复必须经正式 Session/Run/Call 入账，不替换回复文本。                                                                                                                                                                                    |
| L13 运行阶段 crash       | 执行 / R03、R04、R23                | 分别在 accepted、claim、发出请求、部分流、收到结果未落盘、checkpoint、终结边界杀子进程；重启沿原 Run/Call/fence 查询恢复，旧 owner 迟到写拒绝，未知副作用不自动重发。                                                                                                                                                              |
| L14 审批及取消竞态       | 执行 / R05、R23                     | 审批等待时重启，重复/过期批准、变更参数、取消与完成交错；原审批 ID/摘要保留，至多一次有效消费，终态收敛且已取消操作不能继续执行。                                                                                                                                                                                                  |
| L15 版本与能力           | 执行 / H04、H17、H18、H19、H20、U04 | 固定安装版本运行中准备新组合；未 ready 不派发，同一工作不双推进。新任务绑定当前生效版本，旧任务保留原绑定；缺旧版本明确等待，不 null 绕过。配置不能加载任意路径。                                                                                                                                                                  |
| L16 预算未知消费         | 执行 / R04、R24                     | 供应商接收后断流/进程退出，原预留保持未知；没有结束证明不释放、不自动重试。证明结束后按既有策略结算，重复结算不得改写已结算 actual。                                                                                                                                                                                               |
| L17 一致备份恢复         | 两者 / S22、S23、H16                | 写入/GC 中备份并在各阶段中断；不完整备份不可发布。恢复到新临时根，核对账号/会话/附件摘要/引用，A2 再核对 Run/预算/审批；恢复不重放动作，缺密钥如实失败。                                                                                                                                                                           |
| L18 生命周期与远端无关   | 两者 / H21、H23、H25、H26、H27      | 关停时有日志/回执写入，超时保留恢复事实，DB 最后释放；保存失败不得报干净退出。远端未知不阻塞本地数据能力；无闸门插件或不兼容 schema 只允许维护重启。                                                                                                                                                                               |
| L19 迁移与容量           | 两者 / H10、R13                     | 旧版隔离样本迁移失败可恢复，禁止旧程序写未来 schema。队列/磁盘达到 T01 阈值拒绝新工作但保留已接受事实，不能静默丢弃或把满盘误报成功。                                                                                                                                                                                              |
| L20 真实产物与边界       | 两者 / H02、H22、I01                | 检查已选安装产物、启动工作目录、Node/worker/迁移/前端/vault 资源；移除外部 Node/PG 仍能使用声明能力。浏览器闭包无 Node/Cordis/DB，本地闭包无未选 PG/S3；目标未验证不得扩大支持矩阵。                                                                                                                                               |
| L21 完整个人路径         | 执行 / I01、R23、U02、U04           | 从现有 UI 开始，个人模型对话、本人授权附件、一次受限文件工具任务、审批、结果下载、重启回读全部经过正式 API。UI 状态对应持久事实；不得靠企业、fixture 回复或直接写表制造成功。                                                                                                                                                      |

### 6.1 验收入口契约（待实现，不是现在可运行的命令）

未来新增脚本要求支持下列选项：`--stage data|execution` 选择 A1/A2；`--pg-contracts` 必须具备隔离 TEST 配置否则失败；`--real-model` 必须显式确认费用上限并从隔离实例已经保存的模型配置读取，不能自动读取日常 Key。默认执行阶段只调用受控模拟供应商。

完成实现与静态交接后，先由验收负责人核对本机 Node 24/npm 11、磁盘余量、目标和费用授权，再执行：

```sh
npm run build:server
npm run build:client
node scripts/check-boundaries.mjs
node node_modules/vitest/vitest.mjs run tests/personal-local-contracts.test.ts tests/personal-local-storage.test.ts tests/personal-local-identity.test.ts tests/personal-local-artifacts.test.ts tests/personal-local-session.test.ts
node node_modules/vitest/vitest.mjs run tests/personal-local-api.test.ts tests/personal-local-composition.test.ts tests/personal-local-recovery.test.ts tests/personal-local-package.test.ts -t '^data:'
node scripts/acceptance/personal-local-persistence.mjs --stage data --pg-contracts
```

A2 静态交接后追加：

```sh
node node_modules/vitest/vitest.mjs run tests/personal-local-secrets.test.ts tests/personal-local-model.test.ts tests/personal-local-run-store.test.ts tests/personal-local-harness.test.ts tests/personal-local-publications.test.ts tests/personal-local-execution.test.ts tests/personal-local-api.test.ts tests/personal-local-composition.test.ts tests/personal-local-recovery.test.ts tests/personal-local-package.test.ts
node scripts/acceptance/personal-local-persistence.mjs --stage execution --pg-contracts
```

期望：构建和边界检查成功；必需测试均实际执行、无失败/静默 skip；报告逐项列出 L 用例及上位 ID 的本批子场景、结果、故障证据和清理状态。共享测试文件的数据套件须以 `data:` 为顶层 describe 名称前缀，由 A1 命令明确选择；A2 不加过滤并覆盖整个文件。脚本断言预期套件和用例数量，零匹配、缺依赖或必需项 skip 均失败；A1 过滤掉的执行套件仅记为本批不适用，不冒充通过。

不直接执行 `npm test`/`npm run check` 全仓扫描代替隔离批次。已有复用测试逐一确认数据库隔离后纳入脚本，不是复制名称就认为覆盖。真实安装、系统密钥库、浏览器操作与有费用上限的真实模型用例另附准确操作/命令及证据；仅上述模拟批次通过不能宣称 A2 完成。

### 6.2 证据与阻断规则

每条记录包含：工作区版本及相关未提交文件摘要、宿主/OS/架构、profile 和生效修订、schema 版本、用例/故障点、实际结果、脱敏日志/截图/账本关联、临时资源清理结果。报告不保存 Key、cookie、主密钥或用户真实内容。

- 不能把数据切片通过计为完整 I01/R23 通过，也不能借桌面结果声明手机/其他 OS 完成。
- 无模型、无 vault 真机证据、无实际发行闭包或无 PG 对照时，相关出口标为未通过/未验证，不用模拟、skip 或“理论支持”替代。
- A1 完成：T01-T06、T12/T13/T14 数据切片及所有数据必验通过；T03 实机能力按该切片是否涉及秘密明确记录，不阻塞不需秘密的个人数据验证。
- A2 完成：T01-T14 对应切片和全部 L 用例通过，真实个人路径与真实安装证据齐全。剩余跨端能力仍回到原 EC 工作包推进，不在此提前实现。

## 7. 本轮交付界限

本轮只新增本文并给三份设计增加导航链接；不创建上述建议源码、迁移或测试，不修改配置/锁文件/运行账本，不执行构建、测试、数据库命令或服务。已有未提交代码保留原样；下一轮实施前重新核对实际工作区，不覆盖他人改动。
