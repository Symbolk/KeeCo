# 智能体权限、证据链与对外服务实施计划

> 执行方式：按任务顺序使用 executing-plans 工作流；本文各步骤以复选框追踪。A1 基础实现与隔离验收已通过；A2.1–A2.3 创建来源已通过隔离逻辑验收，来源传递及服务许可仍未完成；不自动创建并行实现或新的运行环境。

**目标：** 先让开发、许可、资源/预算授权、开放资格与每次执行具备完整可核验的依据，再复用这些能力接入浏览器页面、A2A 和 ACP。

**架构：** 统一授权入口保持 `ctx.authorization`；身份、智能体、资源、预算等领域各自保存权威事实，审计保存决定和不可变依据引用。Session、执行账本、模型网关及现有审批机制继续拥有运行、计量和交互事实。协议及页面只做适配，不持有第二份权限、版本安装或任务状态。

**技术栈：** Node 24 / npm 11、严格 ESM TypeScript、Cordis、SQLite / PostgreSQL、Vitest、共享 React/AntD 前端。

**设计依据：** [智能体对外服务与交互页面](2026-10-31-agent-outbound-service-design.md)，用户于 2026-10-31 确认按此拆分，明确“先把权限和证据链这块做完整，再接对外服务”。[过程记录](../reviews/2026-10-31-agent-outbound-service-design.md)。

## 1. 全局约束与完成定义

- 已确认允许安装者在明确服务许可或有效委托下，用自己的资源对外提供别人开发的智能体。
- 一人可承担多个职责，一次确认可产生多项独立证据；不要求个人使用者注册本地账号、加入企业或寻找管理员。
- 沿用统一账号、本机所有者、服务主体与执行主体，前端不分配实体 ID；新增实体由受信端 `newEntityId()` 生成标准小写 UUID v7。
- 不新建 IAM、权限中心、授权引擎、通用 Grant 数据库、商店、安装库、会话系统或执行循环。允许在原领域增加缺失的许可、来源、证据及服务配置记录。
- `AgentGrant` 是目标领域语义，不能假定已有完整同名实现。具体操作授权优先扩展当前 `CapabilityPermissions` 及拥有该资源的评估器；新增领域记录不能复制其已有授权事实。
- 版本绑定保持稳定，资格/权限/预算保持动态。一个 Run 只绑定一个受信 initiator；外部请求者与执行委托来源分开记录。
- 权限缺失、证据不可解析、必需审计不可写、未知策略或未装配评估器均拒绝；不回退到内存可发布服务或模拟模型。
- 只新增迁移，不能修改已应用迁移、直接改旧主键或删除解密密钥。迁移不将历史 `createdBy`、`installedBy`、允许开关升级成对外服务许可。
- 本地日常环境继续运行当前工作区最新代码，沿用 `scripts/dev.ts` 和受信宿主；不切换到发布快照、云端数据库或其他检出目录。
- 所有验收使用独立 SQLite 数据目录或独立测试数据库的临时 schema、附件目录及 cookie 名称，结束清理；模型行为验收必须通过实际模型网关、授权和计量。
- 前端应用 product-first-frontend、标准页面骨架及共享组件。业务文案不展示内部证据字段；技术追溯详情仅向获准管理者展示。
- 本计划不包括匿名执行、支付分成、全量商店重构、外部智能体云端运行、Web 到桌面转发、实际公网发布。

**权限阶段完整通过的标准：** A1–A9 全部完成，SQLite 与 PG 持久/恢复/竞态检查通过，真实模型在内部受控任务中完成授权与撤权验收，既有调用路径不能绕过新门禁，可从一项执行或拒绝记录重建其依据。任何一项未完成，B 阶段不得启用或接入对外服务。

## 2. 既有权威与落点

以下路径在编写时已核对；实施前重读文件及并行改动。表中“新增”是计划文件，不是已有能力。

| 事实             | 复用的当前落点                                                                                                                                                                      | 本计划允许扩展                                        | 禁止产生的重复权威                  |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------- |
| 主体与授权决策   | `packages/contracts/src/principal.ts`、`authorization.ts`；`packages/identity/src/authorization-port.ts`                                                                            | 安全的依据引用、领域动作评估、授予者资格              | 服务独立账号体系、万能角色判定器    |
| 授权审计         | `packages/identity/src/authorization-audit.ts`                                                                                                                                      | 结构化依据、历史查询、事务衔接                        | 第二张“当前权限”快照作为放行依据    |
| 开发、版本和安装 | `packages/plugins/src/builtin/agents/platform/src/service.ts`、`construction-service.ts`、`lifecycle-service.ts`、`store.ts`、`pg.ts`、`sqlite.ts`                                  | 创建归属证据、来源/许可声明与修订                     | 新版智能体目录、发行与安装数据库    |
| 来源治理         | 智能体 creation/construction/candidate 事实；当前目录来源端口 `packages/app-store/src/sources.ts`、`admission.ts` 及 `packages/plugins/src/composition/app-store-agent.ts`          | 原有来源权威的可验证引用/适配；目录准入不授予服务许可 | 恢复旧来源 writer 或新增通用信任表  |
| 操作权限         | `packages/execution-plane/src/capability-permissions-core.ts`、`capability-permissions.ts`、`capability-permissions-sqlite.ts`；`packages/plugins/src/builtin/permissions/index.ts` | 授予资格、范围/期限/转授、证据引用                    | 与应用权限并行的 service allow-list |
| 人工决定         | `packages/plugin-platform/src/human-decisions-sqlite.ts`、`human-decisions-pg.ts`；`apps/api/src/human-decisions.ts`                                                                | 绑定确切版本/范围、授权者资格、可恢复提交             | 专用第二审批队列                    |
| 预算和计量       | `packages/usage/src/account-budget.ts`、`monthly-budget.ts`；`packages/execution-plane/src/provider-budget.ts`                                                                      | 受限服务资金授权引用及原子预留                        | 独立余额、重复扣费流水              |
| 运行与副作用     | `packages/agent-runtime/src/execution/authority.ts`、`binding.ts`；`packages/plugin-platform/src/run-ledger.ts`、`run-ledger-sqlite.ts`                                             | 委托依据绑定、撤销代际、执行前复核                    | 协议自带执行循环和 Run 状态         |
| 产物与交互       | Session resources 与 `packages/plugins/src/builtin/interactions/genui/src/surfaces.ts`                                                                                              | 已批准披露产物、动作证据、出站复核                    | 第二套文件或 UI 状态权威            |

通用商店和应用授权仍有未完成迁移。本计划不等待或代做全量迁移：通过现有领域端口引用唯一当前 writer；将来迁移只替换适配器并关闭旧写入。若实施时相应领域已被并行工作迁入新权威，直接接新端口，记录路径变化，禁止双写两套当前事实。无法证明的来源保持不可开放，不临时造一张信任表绕过。

## 3. 顺序与任务约定

`A1 → A2 → A3 → A4 → A5 → A6 → A7 → A8 → A9（硬门禁）→ B1 → B2 → B3 → B4 → B5`

### 交付与验收摘要

下表是执行清单的摘要，不改变后文的完整范围，也不表示各块已经实现。每块交付同时包含原领域实现、失败/恢复测试和证据记录；不能仅交付类型或管理页面。

| 顺序 | 必须回答的问题             | 交付及验收门槛                                                                      | 复用权威                           |
| ---- | -------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------- |
| A1   | 当时为什么允许或拒绝？     | 决定绑定不可变依据、确切请求和策略修订；审计失败不得放行，重启后可重建              | 原授权端口和审计存储               |
| A2   | 谁开发，谁拥有许可资格？   | 创建根、版本来源、上游许可；许可授予、更新、收窄和撤销可追溯，安装/编辑不产生开放权 | 原智能体创建、构建、发行及安装领域 |
| A3   | 授权者凭什么授权？         | 当前权利和父委托均可核验；子授权不扩大范围，祖先失效后不可继续使用                  | 原资源评估器和操作权限             |
| A4   | 谁承担费用？               | 资金授权独立于数据权限；预留、结算、重试与恢复不重复扣费                            | 原预算、模型网关和计量账本         |
| A5   | 谁能开放哪项服务？         | 确切版本、宿主、受众、资源、披露和费用共同形成开放决定；确认后配置漂移不能继续提交  | 原智能体领域和人工决定             |
| A6   | 执行时是否仍然有权？       | 提交、派发、模型/工具调用、副作用、恢复均复核；验证撤权竞态和未知结果对账           | 原 Session、Run 绑定及执行账本     |
| A7   | 哪些内容可以交给谁？       | 原文、摘要、文件、流式事件与界面动作同受披露约束；批准摘要不能读取原文              | 原 Session 资源及交互表面          |
| A8   | 用户能否管理、撤销并查证？ | 原页面完成保存、恢复、撤销和授权查询；本机与 Web 实际装配可验收                     | 原授权页面、智能体详情及宿主装配   |
| A9   | 整条链是否闭合？           | 隔离 SQLite/PG、并发/恢复、完整检查、真实模型及浏览器验收全部通过                   | 原测试、验收入口和真实模型链路     |

**证据串联：** 开发/来源记录 → 有效服务许可 → 授权者资格及资源/预算授权 → 开放配置修订与决定 → 每次执行决定 → 副作用/产物回执。箭头表示可核验引用，各事实仍由原领域保存；历史快照解释当时依据，当前权威决定现在能否执行。授权 allow 与实际提交回执必须区分，跨领域部分失败不能显示整体成功。

**后续服务顺序：** B1 持久服务配置与文本 A2A → B2 共享会话的浏览器页面 → B3 文件、产物与结构化交互 → B4 ACP 绑定同一安装 → B5 跨入口生命周期及互操作验收。A9 之前不接入这些外部入口；B 阶段也不自动执行公网部署。

**当前续接点：** 已完成项保留已有记录，不重做 A1。A2.5 本域个人许可的原子更新/收窄及成对提交回执、A2.4 原生工具与 Creator 来源传递、A3 原许可领域的有限转授已通过隔离测试。原操作授权、企业策略及当前角色绑定已有确切原审计引用；继续 A3 授予根、角色/资源权利修订的结构化串联、原授权端口消费及不可放大的资源委托，并补 A2.4/A2.5 来源治理、跨权威及上游许可。正式装配由 A8 完成；这些跨块依赖在 A9 统一关闭，不能以缺证据时拒绝的临时行为代替最终完整能力。

每个任务独立验收。默认在同一条实施线上推进，避免多人同时改授权端口和主体契约；是否委派不影响依赖顺序。每块通过后更新过程记录，可按本块实际变更提交；不得使用 `git add .`、提交他人修改或把未验收项勾为完成。

契约和迁移步骤随所属行为任务交付，不做只有空类型、空表或返回成功的脚手架交付。PG 迁移号在实施开始时选取当前最大序号之后的空号，最终文件使用确切编号；此计划不抢占并行任务尚未确定的编号。

### 共享证据契约（A1 定义，后续任务消费）

在 `packages/contracts/src/authorization.ts` 原位扩展以下语义，并提供 Zod 校验；不另建 Decision 或 Principal 类型。所有参数由受信服务从领域事实派生，前端只能提交目标与请求，不能提交这些结构来授予权限。

```ts
type AuthorizationBasisRef = {
  authority: 'device' | 'account';
  domain: 'identity' | 'agent' | 'capability' | 'budget' | 'artifact' | 'source';
  scope: OwnerScopeRef;
  id: string;
  revision: string;
  contentDigest: string;
};
type AuthorizationEvidence = {
  schemaVersion: 1;
  basis: readonly AuthorizationBasisRef[];
  confirmedScopeDigest: string;
  policyVersion: string;
};
```

`revision` 是对应领域的不透明修订，不能只指向最新记录；`contentDigest` 校验不可变安全快照，不容纳秘密。当前有效性向原领域查询；快照仅用于说明过去。到期、撤销代际和父授权由所引用领域记录提供。`Decision`/审计可携带此证据，旧动作保持受控兼容；本计划覆盖的敏感写动作缺证据即拒绝。

## 4. 第一阶段：权限与证据链

### A1：把授权决定变成可持久、可重建的证据

**文件：** 修改 `packages/contracts/src/authorization.ts`、`packages/identity/src/authorization-port.ts`、`authorization-audit.ts`；新增 `packages/identity/src/authorization-evidence.ts`；扩展 `tests/authorization-port.test.ts`，新增 `tests/authorization-evidence.test.ts`、`tests/authorization-evidence.pg.test.ts`。

**接口：** 原 `ResourceEvaluator.evaluate(request): Promise<Decision>` 保留；在原 audit store 增加 `readDecision(scope: OwnerScopeRef, decisionId: string): Promise<AuthorizationAuditEntry | null>`，由端口/管理用例授权后读取。新增 `validateAuthorizationEvidence(value: unknown): AuthorizationEvidence` 仅做结构校验，不作放行决定。

- [x] 拒绝与存储测试覆盖必需依据缺失、审计失败不放行业务写入、不受信请求字段不能注入 evidence、拒绝保留适用策略引用及秘密哨兵不落库。
- [x] 先运行 `npm test -- tests/authorization-port.test.ts`，观察 2 项缺证据仍 allow 的真实失败后实施；存储与竞态用例随后补齐。未把缺失导入或类型错误当行为失败证据。
- [x] 扩展原审计白名单投影和 SQLite/PG 存储，保留旧记录可读但标明证据不完整；历史记录不补造批准。提供原领域事务可消费的 SQLite statement / PG transaction-client 接口，验证变更和审计一起回滚；领域实际 writer 的接入随 A2–A7 完成。
- [x] 重开存储后重建允许和拒绝依据；跨 scope、摘要不匹配、未知字段、审计超时、依据变更及请求/结果可变对象隔离均有测试。
- [x] A1 三套测试及既有授权回归共 7 文件 121 项通过，PG 未跳过；构建、工具类型检查、目标文件 ESLint 通过。证据写在现有 payload，不改已执行迁移。共享目标文件含其他改动，暂不创建会混入他人内容的提交；详情见过程记录。

**交付：** 后续任务有统一证据格式及原有审计入口，不产生第二授权服务。

### A2：建立开发来源、归属根和服务许可

**当前进度：** A2.1–A2.3 创建来源的隔离逻辑验收通过。Creator 复用原 job 保存来源，真人命令和原生工具直接创建均消费原受信身份及任务/派发事实，原智能体创建事务保存对来源及确切写入操作的引用；本机/API/worker 均已装配。原任务检查点、取消恢复、SQLite 重开和 PG 跨连接均有验证，本机完整宿主的自动化协议/持久化用例通过。旧任务不补证据，历史来源不授予当前权限。A2.4 来源传递及 A2.5 服务许可尚未完成；创建证据不能直接开放服务。完整多宿主与真实模型验收仍属 A8/A9，具体结果及适用边界见过程记录。

为避免将部分创建证据误当 A2 整体完成，按以下子块顺序验收：

| 子块              | 交付和验收边界                                                                                 | 状态                                                                                                                                                 |
| ----------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| A2.1 受信直接创建 | 原创建事务同时保存主体、初始版本和证据；旧记录不补造依据                                       | 已验收，见过程记录                                                                                                                                   |
| A2.2 原生工具创建 | 从现有 Run、调用及实际派发记录恢复主体；伪造参数、失效派发和撤销不能建立创建证明；接入宿主装配 | 已实现，隔离逻辑验收通过；完整宿主/模型验收仍属 A8/A9                                                                                                |
| A2.3 Creator 创建 | 复用可恢复任务的准入与身份事实；恢复时重新校验，不能将旧调用上下文当作持续有效授权             | 真人命令、原生直接创建及 Agent 衔接已通过隔离逻辑验收；本机宿主协议/恢复用例通过，真实模型仍属 A9                                                    |
| A2.4 来源传递     | 构建、导入、派生及发行保留可核验的上游引用；缺证据时不得获得开放资格                           | 实施中：草稿/候选来源、原发行安装引用、同域多级派生、原生工具及 Creator 来源传递已通过隔离测试；来源治理及跨权威来源适配待完成，派生宿主授权尚未启用 |
| A2.5 服务许可     | 原智能体领域保存许可范围和修订，原授权端口校验许可方资格；覆盖更新、撤销及双存储恢复           | 实施中：本域个人许可授予、使用、原子更新/收窄、成对提交回执、撤销、有限转授与双存储恢复通过隔离测试；企业代表、上游/跨权威权利及正式宿主装配待完成   |

A2.2 的派发取证与 A2.3 的任务来源复核证明创建来源，不能替代 A6 的副作用提交栅栏。所有子块通过后才将 A2 整体标为完成。

A2.4 的来源治理与 A2.5 的上游许可存在共同边界：先实现本域许可事实和原授权端口判定，再接入来源权威与有限许可链；不因此将任何缺证据来源标为可开放。当前许可资格与实际服务启用、资源使用及预算授权相互独立。

**文件：** 修改智能体平台的 `service.ts`、`types.ts`、`construction-service.ts`、`construction-sources.ts`、`lifecycle.ts`、`lifecycle-service.ts`、`store.ts`、`pg.ts`、`sqlite.ts`；新增同目录 `publication-permission.ts`。扩展 `tests/agent-platform-lifecycle.test.ts`，新增 `tests/agent-publication-permission.test.ts`、`tests/agent-publication-permission.pg.test.ts`。

**接口：** 当前 `publication-permission.ts` 已采用 `AgentPublicationPermissionEvaluator implements ResourceEvaluator`，通过原 `evaluate(request)` 契约装配，后续沿用该实现，不再另建计划早期命名的函数入口；产出 agent/source 域 `AuthorizationBasisRef`。许可由同域 `AgentServiceLicenseService` 消费原授权端口，存储仍由 `AgentPlatformStore` 提供，不创建来源数据库或独立版本服务。

- [ ] 写行为测试：创建者来自受信本机所有者或 accountId；创建、初始归属及证据原子提交；编辑/安装不能推出开放权；伪造作者字符串、自签名或未知来源不能提升资格。
- [ ] 运行 `npm test -- tests/agent-platform-lifecycle.test.ts tests/agent-publication-permission.test.ts tests/agent-publication-permission.pg.test.ts`，记录新增失败。
- [ ] 原位补齐创建/构建/发行记录的来源引用，区分开发贡献者、发布者、权利代表；导入及派生保留上游。服务许可包含被许可主体或受众、版本范围、服务形式、期限和再委托条件，并通过统一授权端口校验授予资格。
- [ ] 对本域受信创建建立归属根；对已有受信来源消费当前来源治理证明。来源验证涉及插件来源的，仅用拥有该来源的端口，不把插件表当通用智能体来源权威；缺少可验证来源时返回不可开放。
- [ ] 新增迁移及历史缺证据状态，验证广泛许可无需逐安装审批、不同安装者使用自有资源、多作者与改名不改权利、目录撤下不等于许可撤销。
- [ ] SQLite 重开与 PG 用例通过后提交，记录来源信任只在授权范围内生效，不声称原创或法定权利认证。

### A3：补齐“谁有权授权”和不可放大的委托

**当前进度：** 第一块完成原服务许可领域的有限转授，不是整个 A3 完成。子许可引用确切父许可及实际授予者 scope，受领范围、版本、服务形式、宿主、期限与剩余深度只可收窄；最多 32 层。原授权评估器解析当前祖先和授予者，原 SQLite/PG 写入口复核许可链，父许可撤销或替换后后代不可继续使用。授予、子许可替换/撤销、来源缺失、授权读取期间身份变化、提交前撤销、本机无账号及持久恢复的相关回归 8 文件 88 项通过。仍须补通用资源授权、结构化当前身份/归属修订、企业代表及正式宿主装配；本块不授予资源或预算权，也不是 A6 身份代际和全部提交竞态的完成证据。

第二块已在原 `CapabilityPermissions` 写入口增加当前授予资格复核：企业无明确策略不得授权，执行者和定义契约必须有效，批量请求固定输入，PG 锁原身份/策略行并校验修订，SQLite 在原写事务检查本机所有者。迁移 0364 使原授权引用确切设置事件，撤销不再以时间戳猜测设置归属；历史记录不补证据。并修复授权选项与当前持久资格不一致，以及原派发入口人工批准后未复核明确撤权的问题。最终隔离授权、审批与派发回归 10 文件 157 项通过；旧本机投影准备及完整构建仍有缺口，不能将本块标为全量验收通过。通用资源权利与治理的 A1 依据引用、原授权端口接入和所有 writer 覆盖仍待完成；内存比较摘要不是持久授权证据，派发修复不等于 A6 完成。具体命令、历史失败及边界见过程记录。

第三块已将原企业策略写入口纳入当前目录资格复核，原事件保存实际生效修订与治理观察；原批量设置和 `save` 经迁移 0366 保存确切策略引用，缺失或提交前变化均拒绝并回滚。相关最终 7 文件 34 项通过，无跳过，定向编译、工具类型检查、ESLint 与架构边界检查通过。最新完整构建被并行办公模块 `OfficeTemplatePort.revoke` 类型错误中断，旧本机投影缺口仍在。策略领域引用已持久化，但角色授予/资源权利修订、完整 A1 决定接入、所有 writer 和正式宿主仍待完成，不能标记整个 A3 通过。

第四块已修复原身份角色治理的命令变更及账号失效边界：三条原写入口固定输入，在原审计持久化后复核当前资格，原角色替换补关联账号有效性检查；原审计保存治理规则与确切目标角色观察。最终身份及企业策略回归 7 文件 136 项通过，无跳过，完整服务端构建已恢复通过，类型检查、ESLint 与架构边界检查通过。旧个人治理 HTTP 用例已改为私有 schema 和明确预算策略；这不解决此前旧本机投影的宿主密钥准备缺口。治理观察仍待串联完整授予修订与 A1 决定，A6 提交栅栏及 A8/A9 未完成。

第五块已为原角色治理事务增加确切提交回执和原审计历史读取；原 PG 写入器同事务核验实际保存的事件，三个原治理动作只在提交成功后返回 account/identity 依据。旧/不完整记录明确 `legacy-incomplete`，不推断当前角色绑定。最终服务端构建与 6 文件 115 项回归通过。当前绑定关联、授予根与祖先链、完整 A1 端口消费及本机个人资源依据仍待完成，A3 不标完成。

第六块通过迁移 `0368_identity_role_governance_basis.sql` 将原当前角色绑定关联到确切原审计回执，`governance-bindings-pg.ts` 在原事务中写入和复核，原目录提供核验读取，原企业策略事件消费引用。导入/替换/范围变更清除旧引用，历史 NULL 不补造；跨资源所有者角色 ID 更新拒绝，提交中引用或来源被改动时角色与审计一并回滚。最终服务端构建、6 文件 126 项、定向类型检查及 ESLint 通过，架构边界通过。recorded 仅表示当前绑定的回执完整，授予根/祖先、权限矩阵修订、本机个人资源依据、A1 消费及 A6/A8/A9 仍未完成，不开放 B 阶段。

第七块在原治理审计中保存授予者的确切绑定回执及实际角色/权限目录映射，三条治理入口与原企业策略均复核映射漂移，不能只比较最终权限代码；新证据不一致拒绝，不能降级成旧记录后提交。上游回执可以逐项核验，初始缺来源仍 incomplete。最终服务端构建和 6 文件 136 项通过，定向类型检查、ESLint 与架构边界检查通过。下一块在原操作员初始化/账号及企业创建入口补受信来源，继续祖先当前有效性、矩阵生命周期、资源依据/有限委托及 A1 消费；不能把已有管理员角色当作完整授权根，也不以此解锁 A6/A8/A9 或 B 阶段。

**文件：** 修改 `packages/identity/src/authorization-port.ts`、`resource-permissions.ts`；操作授权沿用 `packages/execution-plane/src/capability-permissions-core.ts`、`capability-permissions.ts`、`capability-permissions-sqlite.ts` 与 `packages/plugins/src/builtin/permissions/index.ts`；已新增原领域 `packages/execution-plane/src/capability-policy-evidence.ts`、迁移 `0366_capability_setting_policy_evidence.sql` 和 `tests/capability-policy-evidence.pg.test.ts`。计划中的通用依据解析 `packages/identity/src/authorization-basis.ts`、`tests/authorization-basis.test.ts`、`tests/authorization-basis.pg.test.ts` 仍未交付，后续只组合原领域读取端口；扩展 `tests/capability-authorizations-isolated.pg.test.ts`。

**接口：** `authorization-basis.ts` 定义 `resolveAuthorizationBasis(request: AuthorizationRequest): Promise<readonly AuthorizationBasisRef[]>`，只通过注入的领域读取端口取证。原 `CapabilityPermissions.save`/撤销方法和 `CapabilityPermissionPort.assertCall` 延续为写入及消费入口，扩展其受信命令所需字段，不新增 `ServiceGrantStore`。

原身份治理实现继续位于 `packages/identity/src/authorization-service.ts`；对应新增 `tests/identity-governance-authority.pg.test.ts`，扩展原身份角色/专家模式/个人治理测试，不为历史治理观察另建授权 writer 或事件库。

原审计回执与安全快照位于 `packages/identity/src/governance-evidence.ts`，读写沿用 `authorization-pg.ts` / `authorization-memory.ts`；测试为 `tests/identity-governance-evidence.test.ts` 与上述真实 PG 套件。后续依据解析消费这些原领域回执，不能创建平行角色事件库。

- [ ] 写失败用例：可读不可转授、editor 不可发布、普通管理员不能管理个人资源、跨域父授权、循环委托、深度超限、到期、祖先撤销、缩小受众、用途变化、资源选择器越界。
- [ ] 运行 `npm test -- tests/authorization-basis.test.ts tests/authorization-basis.pg.test.ts tests/capability-authorizations-isolated.pg.test.ts`。
- [ ] 将有效权限解析为当前资源权利与有限委托交集；记录父授权、来源、确切范围/目的地/期限与再委托限制。补齐所有原授权写入口的服务端资格检查，不能只在新页面校验。
- [ ] 旧授权保留原有可证明能力，不能迁出新开放权；未知定义、旧宽泛 executor 或不匹配权限版本须重新确认，拒绝自动扩大。
- [ ] 在原领域事务中复核当前资格与预期修订，保存变更、证据及撤销事件。过期 allow 缓存不得放行；远端权威不可用按有效性要求拒绝。
- [ ] 测试收紧传播到子授权、并发授予/撤销仅产生一个合法结果，以及本人一次批量确认仍保存逐项依据；通过后提交。

### A4：明确费用承担和预算证据

**文件：** 修改 `packages/usage/src/account-budget.ts`、`monthly-budget.ts`、`packages/execution-plane/src/provider-budget.ts`、`packages/plugins/src/builtin/sessions/service/src/delegation-budget-ledger.ts`；扩展 `tests/account-budget-isolated.pg.test.ts`、`tests/personal-local-delegation-budget.test.ts`、`tests/personal-local-delegation-billing.test.ts`；新增 `tests/service-funding-authorization.test.ts`。

**接口：** 沿用已有预算预留/结算函数，输入增补经 A1/A3 核验的 budget 域依据引用；保持原计量账本权威。不得让浏览器或模型参数直接选择任意付款主体。

- [ ] 测试有预算但无数据授权、有资料授权但无预算、预算管理者与调用者不同、并发预留耗尽、撤销后重试及父子额度共享。
- [ ] 运行 `npm test -- tests/service-funding-authorization.test.ts tests/account-budget-isolated.pg.test.ts tests/personal-local-delegation-budget.test.ts tests/personal-local-delegation-billing.test.ts`。
- [ ] 将资金来源和批准范围绑定到运行委托；预算不足暂停/拒绝，不能回退私人默认模型额度。幂等预留与实际计量关联同一调用，不建立新余额。
- [ ] 用真实存储验证崩溃后预留可对账，重复回执不双扣，无法确定的外部调用不盲目退款后重跑；通过后提交。

### A5：形成开放资格与人工确认的证据，暂不接外部入口

**文件：** 智能体平台新增 `service-authorization.ts`，扩展 `lifecycle.ts`、`store.ts`、`pg.ts`、`sqlite.ts`；复用 `packages/contracts/src/human-decisions.ts`、`packages/plugin-platform/src/human-decisions-sqlite.ts`、`human-decisions-pg.ts`。新增 `tests/agent-service-authorization.test.ts`、`tests/agent-service-authorization.pg.test.ts`。

**接口：** `evaluateServiceAuthorization(request: AuthorizationRequest): Promise<Decision>` 作为 agent 领域评估器的一部分，消费 A2 许可和 A3/A4 依据。规范动作语义为配置、启用、调用、停用；在现有 action 命名注册处登记，不能用 `agent.manage` 一项无条件放行所有动作。

- [ ] 测试有许可缺宿主权、有部署权缺披露授权、仅可发现不可调用、本人/指定主体/组织/全部已认证受众、匿名执行被拒绝。
- [ ] 运行 `npm test -- tests/agent-service-authorization.test.ts tests/agent-service-authorization.pg.test.ts tests/human-decisions.test.ts tests/human-decisions-isolated.pg.test.ts`。
- [ ] 定义稳定服务 ID 和不可变授权配置修订，绑定安装、版本、宿主、入口范围、受众、操作、披露、费用与期限。此时只保存领域事实、开放决定及测试中的生命周期，不创建 HTTP/ACP 公共入口。
- [ ] 人工确认复用现有决定记录，绑定确切配置 digest、审批主体资格及事务；批量确认逐项留证。不能接受外部 `approved: true`、字符串“同意”或模型生成结果充当授权。
- [ ] 测试确认后配置漂移、批准过期、重复点击、跨主体回放、权限在提交时撤销、一次确认多角色、多个领域部分失败；持久结果不可冒充跨库原子成功。
- [ ] 启用提交使用预期修订与重新核验后的证据；缺宿主准备或前置授权时状态不可用。通过后提交。

### A6：将证据与撤权落实到真实执行点

**文件：** 修改 `packages/agent-runtime/src/execution/authority.ts`、`binding.ts`、`packages/execution-plane/src/harness/approval.ts`、`approval-core.ts`、`packages/plugin-platform/src/run-ledger.ts`、`run-ledger-sqlite.ts`；必要的持久字段落原 run store。新增 `tests/run-authorization-evidence.test.ts`、`tests/run-authorization-evidence.pg.test.ts`；扩展 `tests/authorization-port.test.ts`。

**接口：** 保留现有 Run 提交、绑定与再授权入口；绑定增补 A1 依据引用和固定的资源模式。每次 revalidate 从原领域获取当前代际。`Principal` 只由受信入口构造，拒绝从协议输入或工具参数接受 initiator。

- [ ] 测试调用者模式、服务方模式各一条授权路径；单 Run 不能切主体；服务方不能直接使用调用者私有应用，子任务不能扩大父权限。
- [ ] 运行 `npm test -- tests/run-authorization-evidence.test.ts tests/run-authorization-evidence.pg.test.ts tests/authorization-port.test.ts`。
- [ ] 把检查放在提交、排队派发、模型调用、工具调用、副作用提交、取消/恢复/重试各既有执行点；每处记录实际判定依据，不只在入口添加 middleware。
- [ ] 服务方处理调用者材料时，只接收调用者已授权交付的任务输入；实时私有应用操作走重新准入的新 Run 和受权结果交接。机器服务主体以受限工作负载证明执行，不能长期复用某人的会话 cookie。
- [ ] 注入可控故障点测试“先判定后撤销”“派发后撤销”“外部结果未知”“进程重启”；同库副作用用事务/代际栅栏，外部副作用通过已持久意图及幂等回执对账。
- [ ] 验证证据不会变成第二执行状态或复制预算；测试通过后提交。本块逻辑测试不声称已验证真实模型行为。

### A7：实现数据披露与产物批准边界

**文件：** 修改 `packages/plugins/src/builtin/sessions/service/src/resources.ts`、`resources-pg.ts`、`resources-sqlite.ts`；`packages/plugins/src/builtin/interactions/genui/src/surfaces.ts`、`surface-handlers.ts`；`apps/api/src/agent-attachments.ts`、`session-events.ts`、`human-decisions.ts`。新增 `tests/artifact-disclosure-authorization.test.ts`、`tests/artifact-disclosure-authorization.pg.test.ts`，扩展 `tests/session-surface-actions.pg.test.ts`。

**接口：** 在现有 Session 资源读取/下载/发布路径增加接收者判定；批准对象始终为确切资源 ID、修订、digest、受众、用途和期限，产物状态继续由资源域维护。需要提取函数时新增同域 `resource-disclosure.ts`，导出 `evaluateArtifactDisclosure(request: AuthorizationRequest): Promise<Decision>`，注册原授权端口。

- [ ] 测试只读不可外发、开发者/开放者无默认正文访问、错误/引用/UI/流式片段不能泄漏、旧产物 URL 重用、摘要内容/受众/用途变化。
- [ ] 运行 `npm test -- tests/artifact-disclosure-authorization.test.ts tests/artifact-disclosure-authorization.pg.test.ts tests/session-surface-actions.pg.test.ts tests/session-resources-sqlite.test.ts`。
- [ ] 限制原文不能进入直接对外回答任务的模型上下文和检索结果。内部摘要候选保留原权限；有披露资格者审批具体产物后，才能将该产物作为外部任务的受限输入。
- [ ] 给模型提供方发送原文也校验目的地和用途；批准摘要不授予原文下载。一般公开知识范围可以持续自动回答，不增加每轮无意义审批。
- [ ] 查询、搜索、预览、下载、缓存、重订阅、工具事件和 A2UI 数据全部使用相同披露判定；失效 UI 动作不能绕过资源权威。
- [ ] 跨调用者隔离、撤销、过期和恢复用例通过后提交；不以模型回答“我没有泄露”作为通过依据。

### A8：完成授权管理、证据查询与宿主装配

**文件：** 修改 `apps/api/src/capability-permissions.ts`、`agent-platform.ts`、`agent-lifecycle.ts`、`app.ts`、`local-entry.ts`；新增 `apps/api/src/authorization-evidence.ts`（原审计查询的薄路由）及 `src/client/shared/api/authorizationEvidence.ts`；复用 `src/client/app/permissions/CapabilityAuthorizationPage.tsx`、`PendingAuthorizations.tsx`、`src/client/app/pages/MarketAgentDetailPage.tsx`。新增 `tests/api-authorization-evidence.test.ts`，扩展相关现有前端测试。

**接口：** 管理查询通过 `/api/v1/authorization-decisions/:id` 及既有授权接口，调用 A1 原存储读取；鉴权、脱敏后返回视图，不返回凭据或可由客户端伪造的 Principal。证据查询不是新的授权事实存储。

- [ ] 先测试其他用户不可读取证据、企业管理员不可默认读取个人正文、无管理权不能编辑授权、不可用与拒绝状态区分、授权存储失败不显示成功。
- [ ] 运行 `npm test -- tests/api-authorization-evidence.test.ts tests/api-agent-lifecycle.test.ts` 与 `npm run test:client -- --run app/permissions/CapabilityAuthorizationPage.test.tsx app/permissions/PendingAuthorizations.test.tsx`（若后者尚无文件则本块新增）。
- [ ] Web 和 personal-local 分别装配同一契约的领域评估器及持久审计，保持 Cordis 所有权和生命周期。缺评估器保持关闭，不能以本机模式免除智能体授权。
- [ ] 在既有详情/授权页面呈现开发来源、许可范围、资源和预算授权者、到期、失效及撤销入口；一人可一次确认多项。保存和撤销失败保留草稿/上下文，查询历史显示当时依据及当前状态。
- [ ] 在隔离宿主验证保存、刷新、重启、返回、窄屏和键盘；页面不展示默认账号或要求切换个人/企业空间。此块不创建外部访客服务页面。
- [ ] 相关测试、`npm run lint` 和 `npm run typecheck` 通过后提交；记录 SQLite/Web 两条实际装配证据。

### A9：权限阶段整体验收与放行门禁

**文件：** 新增 `tests/agent-permission-evidence-contract.test.ts`、`tests/agent-permission-evidence-contract.pg.test.ts`、`scripts/acceptance/agent-permission-evidence.ts`；修改 `scripts/acceptance/README.md` 和本主题过程记录。

- [ ] 建立共用行为场景，分别运行 SQLite 和 PG：个人同人多角色、多人分工、第三方许可、资源与预算独立、父授权撤销、身份伪造、配置漂移、持久审计失败、未知外部效果、输出披露和权限恢复。
- [ ] 运行 `npm test -- tests/agent-permission-evidence-contract.test.ts tests/agent-permission-evidence-contract.pg.test.ts`；确认未跳过。不得将 retired P21A DDL 镜像恢复成新验收前提，使用当前 `tests/helpers/bounded-test-database.ts` 和正式迁移。
- [ ] 新验收脚本的命令固定为 `node --import tsx scripts/acceptance/agent-permission-evidence.ts --config <隔离验收YAML> --evidence-dir <证据目录>`。YAML 引用已有、经授权可用的模型网关资源，不复制或覆盖日常模型凭据，不引入模拟模型。
- [ ] 真实模型至少完成：获准任务成功、无权限时不触达资源、等待授权后继续、撤权后后续调用被阻断、内部候选审批后向获准测试接收者读取产物、预算正常结算。接收者经原资源接口读取，不提前开放 A2A/ACP/访客服务页面。先用执行栅栏控制竞态再发真实调用，不依赖模型恰好选择某个工具才发现漏验。
- [ ] 输出每场景 `passed`、`realModel`、存储种类、迁移与策略修订、非秘密 run/decision/receipt 引用，以及 `cleaned`。模型缺配置或无法调用写明阻塞，A9 不通过；确定性适配器只能证明逻辑测试。
- [ ] 执行 `npm run check`，补齐 SQLite/PG 集成与浏览器验收。共享工作区已有失败必须定位归属并记录，不能把未通过或未运行的检查写为通过，不能为过检查覆盖别人修改。
- [ ] 逐项对照设计第 7 节和第 10.1 节，保存结果与未验证边界。仅 A1–A9 全通过才允许进入 B1；本阶段不发布公网服务。

## 5. 第二阶段：复用上述权威接对外服务

以下是完整依赖下的任务；每块实施前重读已完成 A 阶段接口。不存在“先跑通接口，再补授权”的旁路。

### B1：服务配置与文本 A2A

**文件：** 智能体平台新增 `service-publication.ts`，扩展原 `store.ts`、`pg.ts`、`sqlite.ts`；新增 `apps/api/src/agent-services.ts`；修改 `apps/api/src/a2a.ts`、`a2a-session.ts`、`packages/protocol-a2a/src/card.ts`、`http.ts`、`server.ts` 及既有两宿主装配；新增 `tests/agent-service-publication.test.ts`、`tests/agent-service-publication.pg.test.ts`，扩展 `tests/a2a-api.test.ts`、`tests/api-a2a-app.test.ts`。

**接口：** 服务管理路由放 `/api/v1/agent-services`；`activateService(principal: Principal, serviceId: string, expectedRevision: string): Promise<ServiceActivationResult>` 调用 A5 领域评估和原子状态提交，不能再做一套 policy。`ServiceActivationResult` 在同文件定义为 `{ decision: Decision; serviceId: string; revision: string; status: 'pending' | 'active' | 'unavailable' }`；只有授权与宿主实际准备均成立才返回 active，allow 不等于已启用。服务配置引用同一安装；A2A Card 为配置投影，认证声明与实际入口一致。新配置修订与启用回执由原智能体领域保存。

- [ ] 先测试 A2A 开关、旧入口和新管理路由均不能绕过 A5；Card 不透露私有资料，发现权和调用权分离；同 contextId 不同主体不共享会话。
- [ ] 运行 `npm test -- tests/agent-service-publication.test.ts tests/agent-service-publication.pg.test.ts tests/a2a-api.test.ts tests/api-a2a-app.test.ts`。
- [ ] 实现持久配置、准备/生效/停用状态及恢复编排；SQLite 若缺协议持久适配，在原 `packages/protocol-a2a` 增补 `sqlite.ts` 实现现有 store 契约，不新建 task store。所有卡片能力仅声明已实现项。
- [ ] 用独立客户端真实调用文本任务，验证查询、断流恢复、取消、预算和撤权。选定宿主缺安全能力即保持不可用，不静默切云端或其他协议。
- [ ] 测试及隔离验收通过后提交。真实公网域名、证书与部署是显式部署步骤，不因本块完成自动执行。

### B2：浏览器访问页面

**文件：** 修改 `src/client/app/routes.tsx`、`routes.test.tsx`；新增 `src/client/app/pages/AgentServicePage.tsx`、`AgentServicePage.test.tsx` 及 `src/client/shared/api/agentServices.ts`；管理入口接入 `MarketAgentDetailPage.tsx`；服务读取及提交使用 B1 与既有 Session API。

**接口：** 页面只消费服务视图和既有 Session 提交/订阅契约；禁止新增专用 Chat store、前端 UUID 或另一套授权状态。

- [ ] 先测试获准用户进入正确服务、未授权不读历史、提交失败保留草稿、幂等重试复用任务、刷新按持久状态恢复。
- [ ] `npm run test:client -- --run app/pages/AgentServicePage.test.tsx` 失败后实现共享会话/工作区装配；审批沿用 A8，授权前呈现实际数据去向和费用范围。
- [ ] 同一任务在桌面宽度、窄屏、键盘操作中完成；返回保留上下文，界面只保留必要标题/状态。需要二维码时只用共享 `QRCode`，并验证解码。
- [ ] 用隔离存储和真实模型完成浏览器任务，记录截图与真实恢复结果；通过后提交。

### B3：文件、产物与 A2UI 外部动作

**文件：** 修改 `packages/protocol-a2a/src/mapping.ts`、`server.ts`、`card.ts`，复用 `packages/plugins/src/builtin/interactions/genui/src/a2ui.ts`、`surfaces.ts` 和共享 `src/client/components/advanced/genui/A2uiSurface.tsx`；新增 `tests/a2a-interaction-evidence.test.ts` 和隔离集成用例。

- [ ] 先测试未协商 UI 时文本/受控链接可用、未知组件目录拒绝、未授权文件引用拒绝，以及动作跨用户、旧版本、重复提交不生效。
- [ ] 运行 `npm test -- tests/a2a-interaction-evidence.test.ts tests/session-surface-actions.pg.test.ts`；实现选定协议版本的内容/动作映射，不能只改 Card 声明。外部动作消费 A7 与既有 surface 准入，不增加动作执行器。
- [ ] 验证文本客户端与支持 UI 的独立客户端都能真实完成任务；资料披露与原文隔离用例持续通过。失败时提供真实降级或拒绝，不能悄悄丢附件。
- [ ] 冻结实际验证的 A2A/A2UI 版本、组件目录和限制，更新兼容矩阵后提交。

### B4：ACP 导出同一已安装智能体

**文件：** 修改 `apps/cli/src/acp-command.ts`、`acp-runtime.ts`、`acp-session.ts`，复用 `packages/protocol-acp/src/agent.ts`、`admission.ts`、`store.ts`；必要时新增原包 `sqlite.ts`；扩展 `tests/acp-cli-serve.test.ts`、`tests/acp-cli-runtime.test.ts`、`tests/unified-session-acp-entry.pg.test.ts`。

- [ ] 先测试 `agent: null`、无持久存储、未授权服务、已撤销安装不能导出；客户端 cwd/文件/终端声明不能扩大权限。
- [ ] 运行 `npm test -- tests/acp-cli-serve.test.ts tests/acp-cli-runtime.test.ts tests/unified-session-acp-entry.pg.test.ts`。
- [ ] 让现有 serve 解析 B1 的服务与真实安装绑定，调用同一准入；主体来自受信宿主和当前服务委托，不从可编辑 YAML 的 userId 自报证明。stdout 仅协议，日志不带凭据。
- [ ] 使用至少一个独立兼容客户端验证真实调用、重启恢复、取消与撤权；按客户端能力决定表单/URL 交互，不宣传未经验证的远程 ACP。
- [ ] 更新版本兼容矩阵并提交，不以 A2A 失败作为自动切换 ACP 的理由。

### B5：统一生命周期和端到端交付

**文件：** 扩展 A9 验收入口，新增 `scripts/acceptance/agent-service-interop.ts`、`tests/agent-service-lifecycle.pg.test.ts`；修改 `scripts/acceptance/README.md` 和过程记录。

- [ ] 验证全部入口在相同版本、主体、资源和预算下得出一致决定；跨入口接续必须重新证明会话访问权。
- [ ] 覆盖权限不变的跟随更新、增加权限、改变公开域/宿主/受众、条目撤下、可撤销许可失效、资源/预算撤销、排空与立即停用、重启恢复和结果未知对账。
- [ ] 验证个人一人闭环后，扩展到多人/企业资源及退出关系；不能将退出企业等同删除个人账号、资源或全部服务。
- [ ] `npm run check` 和所有相关隔离互操作/真实模型验收通过，逐平台列明通过与未验证项；源代码构建通过不等于安装、协议或公网部署验收通过。
- [ ] 最终记录可用宿主、认证方式、协议版本、持久恢复、数据披露边界及实际部署状态。若未执行公网部署，明确保持未部署，不误写“服务已公开上线”。

## 6. 测试运行与迁移纪律

- 命令从仓库根目录执行，使用 Node 24/npm 11；`npm test -- <文件>` 当前包含服务器构建。直接运行 `vitest` 前先 `npm run build:server`，不要因读取旧 dist 得到伪通过。
- 不改变 `fileParallelism: false`。PG 必须具备 `.local/test-database.yaml` 并使用独立测试数据库中的私有 schema；复用 `boundedTestDatabase`、正式迁移和 `dropTestSchema`。不得因为套件静默 skip 就勾选门禁通过。
- SQLite 用临时目录，验证关闭重开和旧库升级；附件和 cookie 同样独立。测试 ID 和秘密通过标准生成器/安全随机源产生，不触碰日常库。
- 原领域写事实、不可变证据和变更事件尽可能同事务；跨领域用持久意图/outbox 及回执协调，准备完成前对外不可用。中断重开后要能继续或拒绝，不从日志猜测状态。
- 迁移保留旧主键、引用和解密材料；历史无法证明的新增能力保持关闭，提供已有授权范围内的修复流程。回滚通过关闭新准入和保留记录，不删除审计或重写历史。
- 新验收脚本必须先验证隔离配置与清理能力，结束同时检查业务结论和 `cleaned=true`；失败也尝试清理并记录残留位置，不吞掉清理失败。
- 每块运行指定测试及相关静态检查；A9/B5 执行完整 `npm run check` 和相关集成。失败有新信息才扩大排查，不反复跑已通过的无关套件。

## 7. 覆盖与复核重点

| 设计要求                                                 | 落实任务     |
| -------------------------------------------------------- | ------------ |
| 三入口共享权威、版本与安装唯一、商店分发与服务开放分离   | A2/A5，B1–B4 |
| 谁开发、谁许可、谁授权、谁开放                           | A1–A5、A8    |
| 本机所有者与账号、来源信任、派生作品、不推断版权         | A2/A3/A8     |
| 单 Run 固定主体、调用者资源/服务方资源、不可扩大的子委托 | A3/A6/A9     |
| 内容来源、模型出站、受限摘要、产物与界面动作             | A7，B2/B3    |
| 预算与计量、父子共享、未知结果对账                       | A4/A6/A9/B5  |
| 版本更新、撤销、竞争、重启恢复、持久证据                 | A1–A7/A9/B5  |
| 管理页面真实保存、个人闭环、窄屏与恢复                   | A8，B2/B5    |
| 独立存储和真实模型、协议兼容边界                         | A9，B1–B5    |

五项重点失败条件均已分配测试：

1. 批准后、提交前撤权：A3/A5/A6 的并发与代际测试，不只测静态 deny。
2. 外部已执行但回执丢失：A4/A6 的幂等与对账测试，不能重复扣费或副作用。
3. 旧库只有操作者名字却被迁成开放许可：A1/A2/A3 的历史升级测试。
4. 服务方与调用者权限混合：A6/A7 的固定主体、受限输入和受权交接测试。
5. 正文接口受保护但流式/UI/缓存泄漏：A7/B3 的所有输出通道及撤销重订阅测试。

计划自检：上述任务覆盖设计第 1–11 节；新文件、测试和命令标为待实现，现有文件已定向核对；没有新增平行权威。接口名均在首次定义任务给出，后续消费原契约。未知迁移序号只在执行时分配，不将其当完成项。

## 8. 当前状态

- 设计已获用户确认，实施顺序已明确。
- A1 已完成基础实现和隔离验收；A2.1 已验收；A2.2 已接入 API/worker，隔离逻辑验收通过。测试结果及其适用范围见过程记录，不代表整条创作路径或真实模型已通过。
- A2.3 原生直接创建已接入本机/API/worker，隔离逻辑验收通过；A2.4/A2.5、A3–A9 未完成。A9 真实模型与全量检查尚未通过，B1–B5 保持未接入。
- A2.5 本域个人许可已增加显式替代：新许可与旧许可撤销记录在原存储原子提交，不改写历史；使用及后续替代均核对提交回执。最终相关回归 8 文件 74 项通过，无跳过；不代表有限委托、正式宿主或 A6 撤权栅栏已完成。
- A2.4 原生工具与 Creator 已传递确切上游引用；原生工具按实际冻结 schema 验证旧任务，Creator 复用原任务/产物及当前宿主主体。授权等待期间取消或主体切换均拒绝新建；提交后恢复核对原草稿来源，不重新补造授权。最终相关回归 15 文件 216 项通过，无跳过，定向类型检查及 ESLint 通过；当前主体/来源适配尚未在正式宿主启用，不等于 A3 授权依据或 A6 原子提交栅栏完成。
- A3 第一块已完成原许可领域的有限转授，相关最终回归 8 文件 88 项通过，无跳过；定向构建、类型检查及 ESLint 通过。完整服务端构建受并行商店模块接口错误影响，未修改无关代码来消除该错误，不能宣称全量构建或 A9 通过。下一块继续当前授予资格及通用资源授权的原写入口，保留 A2 来源治理及跨权威欠项。
- A3 第二块已补原操作权限写入口的当前资格、企业明确策略、原事务复核和设置事件引用；扩大回归同时补原派发入口的人工批准后撤权复核。最终相关 10 文件 157 项通过；当前完整构建受并行办公模板接口类型阻断，旧本机投影准备仍有缺口。最终验证与边界见过程记录；A1 结构化资源依据与正式装配未完成，不解锁 B 阶段。
- A3 第三块已补原企业策略治理复核、实际生效策略事件与原授权的确切策略依据；最终 7 文件 34 项通过。最新完整构建受并行办公模块 `OfficeTemplatePort.revoke` 类型错误阻断，不能沿用早前构建结果宣称当前全量通过。治理观察不是完整身份授予链，A1 聚合决定、资源委托与宿主装配仍待完成。下一块继续结构化当前身份/资源权利依据，A9 不放行。
- A3 第四块原身份角色治理写入口已固定命令、补当前账号与提交前资格复核，并保存原目录治理观察；最终 7 文件 136 项通过。完整服务端构建现已通过，前述构建失败保留为历史记录；全量 `npm run check`、完整身份授予链、原授权端口装配、宿主和真实模型验收仍未完成，B 阶段不解锁。
- A3 第五块原角色治理的确切提交回执、历史范围/摘要核验及同事务落库内容复核已交付，最终完整服务端构建及 6 文件 115 项通过。当前角色绑定的直接引用和授予根尚未串联；旧/缺损记录不自动获权，本机个人依据、A1 消费及 A6/A8/A9 仍待完成。
- A3 第六块已补当前角色绑定的确切原审计引用、失效与历史迁移、原企业策略消费，以及引用/来源提交故障的回滚恢复；最终服务端构建与 6 文件 126 项通过，无跳过。完整授予根/祖先链与权限矩阵修订仍欠缺，不能以绑定 recorded 代替整条链完整；完整资源依据与委托、A1 消费、本机个人依据及 A6/A8/A9 仍待完成。
- A3 第七块已补原治理审计的授予者绑定及实际目录映射，原治理/企业策略提交复核能发现不改变最终权限集合的来源变化，新坏证据不能降级提交；最终服务端构建及 6 文件 136 项通过，无跳过。初始根、祖先当前有效性、矩阵生命周期与完整资源权利链仍未完成，继续原初始化/创建及授权入口，不新建根信任表或开放服务。
- A2.3 的 18 文件 239 项测试已通过；A2.4 草稿来源部分新增 19 项来源测试，本轮相关回归 15 文件 160 项、最后错误处理调整后定向 3 文件 45 项均通过。服务端构建、定向类型检查、目标文件 ESLint 与架构边界检查通过；未运行全量 `npm run check` 或真实模型验收，不宣称全仓及 A9 通过。
- A2.4 正在推进：原草稿、候选事务固定来源，原发行/安装关系及同域多级派生已通过隔离测试；普通编辑和导入保留上游，旧历史不补齐。下一块补来源治理、跨权威来源适配及其许可边界，派生宿主授权随 A3/A8 原授权端口装配后启用；当前缺适配时明确拒绝。不能拿可变草稿解释已发行版本，也不能将目录准入当服务许可。随后继续 A2.5 和 A3–A9。首个服务部署宿主、试点客户端和费用配置在 B1 验收前落实；权限阶段须先支持个人 SQLite 与 Web PG 的既有存储契约。
