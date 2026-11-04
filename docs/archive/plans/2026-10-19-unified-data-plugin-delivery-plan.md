# KeeCo 统一数据能力插件：安装交付与第一阶段计划

**Goal:** 交付可安装、停用、升级的独立数据插件，在个人本地环境贯通统一存取、跨数据查询、文件管理、证据、Skills/Memory 和资源变化处理。

**Architecture:** 采用 TypeScript/Cordis 插件服务、KeeCo 权威资源端口与独立持久操作账本。复用现有安装状态机，补充受信服务组件 owner；技能、工具和获准后台任务共享同一服务，现有会话呈现结果。保持 Harness 核心不变。

**Tech Stack:** Node 24、TypeScript、Cordis、Zod、KeeCo SQLite owner、现有 Office/Document/Artifact、模型网关、Vitest 与隔离 personal-local 验收。具体检索/图 provider 可替换，不以语言重写作为验收结果。

日期：2026-10-19。状态：G0 三条工程闭环已实现并验证；完整第一阶段尚未交付。关联[体系设计](2026-10-19-unified-data-plugin-architecture.md)、[数据合同](2026-10-19-unified-data-plugin-contracts.md)、。本文替代旧 materials 第一阶段计划的执行地位；旧文保留扩展点调查和参考，不并行执行两套计划。

研发准入：经[当前源码评审](../reviews/2026-10-19-unified-data-plugin-development-readiness.md)，允许启动合同、基础能力和 G0 技术验证；完整铺开需先关闭相应关键依赖。新增缺口与执行顺序见第 9 节，不把本计划的能力目标误认为现有实现。

## 1. 本版明确的选型

- 主体建设 KeeCo 原生统一数据插件，包别名 `@keeco/plugins/builtin/data`，对外产品“灵玑 • DataMind”。复用 DataMind 的能力模型和可适配组件；上游原版保留为对照基线，不默认启动第二套通用 Agent 服务。
- 首版是模块化本地服务，不引入分布式消息队列、独立云数据库或第二套 IAM。插件内允许有界数据规划与算子执行，所有生成、embedding、OCR 经受治理端口。
- 插件元数据和任务使用宿主分配的 SQLite 域；用户文件/文档/附件保留原 owner。原文解析优先复用 Office；分析 SQL 使用独立分析库或受限投影视图；Graph 同时支持文件关系和来源化语义断言。
- Store 和 Query 保持角色权限分离；插件自有明确知识记录通过自己的 owner 持久化；个人 Memory 和 Skill 分别通过既有 owner，不复制存储。
- 固定已安装版本与跟随最新生效版本均支持；新任务后端解析版本，既有任务保持绑定。旧版本运行不能绕过撤销和权限变化。
- 首版对个人本地资源真实验收；跨源接口保留，外部数据库/云盘/媒体以独立适配器扩展。体系完整性不要求一次接入所有供应商。

选择原生方案的理由是已有资源、身份、模型与生命周期均在 KeeCo；整包直连会产生两套这些职责。代价是必须实现语义、查询与生命周期，不能以几个适配工具冒充 DataMind 等价能力。若基准证明某个上游组件显著更好，可在端口后引入受管理 worker；不改变主体身份和权限体系。

## 2. 安装包与宿主交付合同

### 2.1 现有基础与必要扩展

已核对：StandardPluginService 有 import/install/enable/disable/revoke/upgrade/recover，以及带 acquisitionKey 和释放确认的 owner 协议；当前 StandardComponent 只允许 agent-skill/mcp-server。Composition 能核验固定代码摘要与装配受信模块，但不会导入任意上传代码。

设计采用新增 **trusted-service** 组件类型，复用现有安装、版本、authority、acquisition 和恢复机制；这是通用插件平台扩展，不修改 Harness。只接受宿主信任的第一方发行源及经校验代码闭包。不能把未知包动态 import 到 API 进程，也不能因有 SHA-256 就认定发布者可信。

安装包概念清单包含：packageKey、语义版本、完整内容摘要、发行来源证明、宿主 ABI 范围、依赖闭包、受信入口、配置 schema、工具合同、允许注入端口、数据 schema 版本/迁移范围、界面描述、后台任务类型、资源预算与卸载保留策略。字段应扩展既有清单解析器，不创建一套与 StandardRevision 不一致的平行安装格式。

首版支持经宿主发行信任机制接入的服务版本；安装使受信服务获得实例并激活，而不是以商店描述冒充安装。若目标桌面版本尚不能分发和验证该服务闭包，兼容性检查明确拒绝或提示升级宿主；“预装代码开关”可以用于开发预览，不能冒充独立分发验收。

### 2.2 安装与卸载顺序

1. 下载或导入不可变包，验证发行信任、摘要、宿主 ABI、依赖和资源预算；先 staging，不改当前生效实例。
2. 宿主创建安装记录和 acquisition，分配数据根及 SQLite 域；加载已验证受信入口，注入端口，执行可恢复迁移。
3. 启动实例但不开放调用，执行数据库/资源/算子探测；有模型的功能额外验证模型端口；可选能力缺失记录 degraded。
4. 原子公布 active revision 和能力可用性，再注册工具/技能并启用任务 admission；注册失败撤销本次贡献并保留可核对恢复状态。专用界面贡献可选。
5. 数据接入按用户提交或明确选择的范围开始。安装页面不要求重新配置已有账号、模型或文件存储。
6. 停用关闭全部入口 admission、撤销后台委托、取消或排空任务，核对未决效果，释放连接/监听/worker。release 未确认不得显示卸载完成。
7. 卸载包默认保留用户知识记录、集合及结果；提供受信通用导出路径。纯派生索引按策略清理，原始资源不受影响。

active revision 指针与工具/视图注册无法跨进程事务时，采用 prepare/ready/publish 握手；发布后任一入口都校验 admission generation。未就绪不接受新请求，重启可按安装账本重建注册，不能留“商店显示启用、工具无法运行”的成功状态。

升级采用准备新版本 → 兼容迁移/新索引并存 → 验证 → CAS 切新任务指针 → 老任务有界排空。源数据授权仍查当前状态。schema 不向后兼容时禁止伪装无损降级，先备份/迁移并说明旧版本不可继续；迁移失败保留旧实例。卸载后重装按数据 schema/owner 识别，不按显示名称合并用户。

## 3. 宿主接入矩阵

| 扩展面           | 现有文件/基础                                                                                                                              | 本次实施职责与验收                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| 标准安装生命周期 | `packages/plugin-platform/src/standard-types.ts`、`standard-service.ts`                                                                    | 新增 trusted-service owner 与真实 acquire/release，不用独立授权表                  |
| 受信装配         | `packages/plugins/src/composition/mount.ts`、`prepare.ts`、`publication.ts`、`bundle.ts`                                                   | 校验受信闭包/依赖和实际 mount；发布候选不能绕过固定 code pins                      |
| 本地组合根       | `apps/api/src/local-entry.ts`、`local-builtin-tools.ts`、`local-document-files.ts`                                                         | 注入当前本地 owner 和注册适配器；无需云端配置                                      |
| 运行时工具       | `packages/execution-plane/src/capability-plugins.ts`、既有 session composition                                                             | 通过现有注册通道；从当前安装解析真实 pin，不能写死 1.0.0 作为代码版本              |
| 文档/附件/文件   | `packages/document/src/store.ts`、`packages/artifacts/src/service.ts`、`references.ts`、`packages/plugins/src/builtin/files/operations.ts` | 映射 accountId 后调用实际 owner；保留版本、回执与引用保护                          |
| 资源变化         | FileCatalog 版本与 owner 查询；Cordis 事件仅作唤醒                                                                                         | 首版持久 inbox + 有界对账；没有可靠事件不声称实时同步；不修改 owner 私有表进行监听 |
| Memory / Skills  | `packages/plugins/src/builtin/memory`、`skills/service/src`                                                                                | 补本地真实 owner 装配/持久适配；缺失时先报不可用，发布验收必须最终跑通             |
| 模型与成本       | `packages/model-gateway/src/dispatch.ts`、`metering.ts`；执行层治理适配                                                                    | 内部调用真实授权、预占、计量、取消、未知费用恢复；只继承外层 API Key 不算治理      |
| 现有宿主交互     | 现有商店 `MarketPage.tsx`、`PluginDetailDrawer.tsx` 与会话工具结果/文件预览                                                                  | 复用安装、启用、状态和结果呈现；证据/进度/纠错通过会话工具完成，不新增专用数据页面 |
| 上下文           | 执行层已有参考贡献机制                                                                                                                     | 第一阶段工具显式返回引用即可；自动贡献需要实际入口证据，不作为隐含前提             |

H1（安装 owner/交付）、H2（现有安装与会话入口接线）、H3（本地所有者适配/后台委托）是显式宿主工作包。H2 不包含新数据页面或通用 UI 扩展框架。它们属于安装平台、产品壳和组合根；禁止将新逻辑放入 `packages/harness/**` 或 `packages/execution-plane/src/harness/**`。若实施发现必须改通用 NativeAgentTools/AgentContext 主流程才能工作，先更换接入方式，确需通用改动则单列设计评审，不暗中扩大边界。

## 4. 用户体验合同

- 安装详情只展示可用功能、所需资源范围、处理位置、容量/预算和状态；个人本地默认直接使用，不要求企业选择或登录注册。
- 用户已有模型可直接复用。缺少模型时解释哪些功能不可用，仍允许资源盘点等确定性能力；不能展示整体成功而核心问答永远不可运行。
- 用户直接在聊天上传文件并表达意图，执行纳入数据、查询、状态检查、问题修正和文件管理；文件 ID、类型与版本由宿主和插件处理，不要求用户提供 ID、surface、generation 或 `Condition:` 格式。插件返回结构化结果、证据链接及操作回执，复用宿主已有呈现能力。文件页快捷操作和专用数据视图留作可选增强，不作为首阶段门槛。
- 结果按“结论—依据—计算/关系—缺失”展开，默认简洁；原文回看、来源版本和操作效果可直接打开。无需用户理解数据库、图谱或 embedding。
- 无需对已经授权的每次解析/查询重复确认；写入原始资源、出网、导出按实际授权与既有策略判断。必要决策给出具体对象和影响，不重复弹出插件自己的授权框。
- 取消后展示已完成和未决效果；已完成写入不谎称撤销。新数据处理期间旧可用版本是否被用于回答必须明确显示。
- 应用商店与现有技能页布局一致；次要操作使用无边框文字/图标；弹窗容量用 `@keeco/components/basic` 的 overlaySize，不硬编码宽度。

## 5. 第一阶段范围与发布门槛

第一阶段交付个人本地完整闭环：受信安装/升级/停用；文件/文档/附件接入；文档、表格、语义关系与文件血缘；真实 Skills/Memory owner 协作；文件整理；来源更新与派生失效；带证据结果、纠错和可核验构建导出。

支持格式基线：TXT/Markdown、文本 PDF、DOCX、CSV/TSV/XLSX；目录接入先经过受信宿主选择/授权，按支持的来源能力提供引用刷新或显式快照导入。媒体/OCR、远程 DB/云盘、多人共享和跨设备同步扩展后置，但接口、权限与不可用语义在本阶段定义。不得把 Graph、跨数据协调或证据组合后置。

五个数据面都需要真实路径：KB/DB/Graph 由插件分析能力提供；Skills/Memory 委托 KeeCo owner。不得为了通过“不可用返回正确”测试就把后两面排除在完整首版之外。本地 owner 尚缺的持久支持属于 H3；未完成前只能叫预览版。

## 6. 实施工作包与依赖

下列新路径均为计划。每包按“先合同/失败用例 → 最小实现 → 正向/失败验证 → 接入验收”实施，不进行无关重构。无需每个步骤单独提交；仅提交本任务变更。

| 包                | 新建/修改文件                                                                                                                                                                   | 核心工作                                                                          | 必须通过的测试                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| W0 能力基线       | 新建 `docs/reviews/2026-10-19-data-plugin-baseline.md`、`tests/fixtures/data-plugin/`                                                                                           | 固定上游提交与小型合成场景；验证原版 StoreAgent build 装配问题，记录质量/限制     | 原入口实测和源码证据分栏；不调用真实个人资料或业务凭据                                                       |
| W1 合同与 owner   | 新建 `packages/plugins/src/builtin/data/contracts.ts`、`ports.ts`、`resource-owner.ts`                                                                                          | 落实引用、上下文、状态、错误与所有权；数据知识记录/结果导出策略                   | 新 `tests/data-plugin-contracts.test.ts`：身份注入拒绝、不可回读旧版本、scope 不混淆                         |
| W2 持久底座       | 新建 `data/store.ts`、`sqlite.ts`、`migrations.ts`、`operations.ts`                                                                                                             | 元数据、步骤账本、leases/fence、幂等、quota、恢复                                 | 新 `tests/data-plugin-recovery.test.ts`：双 worker、崩溃窗口、未知副作用不重放                               |
| W3 安装宿主 H1    | 修改 standard-types/service；新建 `packages/plugin-platform/src/trusted-service-owner.ts`、`apps/api/src/local-data-plugin.ts`                                                  | 受信分发/装配、安装状态与注册握手、版本切换、释放和恢复；复用现有存储             | 新 `tests/data-plugin-installation.test.ts`；回归 api-standard-plugins 与 composition；篡改包/不兼容宿主拒绝 |
| W4 资源适配       | 新建 `data/adapters/{resources,changes,assets}.ts`；修改 local 组合根                                                                                                           | Document/Artifact/FileCatalog owner 适配、accountId 解析、引用保护、稳定 ID、对账 | 新 `tests/data-plugin-resources.test.ts`：移动、软删除、断连、权限收缩、部分扫描不误删                       |
| W5 受治理处理     | 新建 `data/adapters/{models,processors}.ts`；组合根注入                                                                                                                         | Office、确定性解析、生成/embedding/OCR 端口，数据出网约束和实际费用               | 新 `tests/data-plugin-governance.test.ts`：内层调用计量、未知用量、取消、授权撤销                            |
| W6 多面表示       | 新建 `data/surfaces/{documents,tables,graph}.ts`、`generations.ts`                                                                                                              | 文档混合检索、受限 SQL/计算、两类图、候选 generation 和原子发布                   | 新 `tests/data-plugin-surfaces.test.ts`：旧 chunk/边失效、类型和表权限、失败保持旧 head                      |
| W7 语义与质量     | 新建 `data/semantics.ts`、`quality.ts`、`corrections.ts`                                                                                                                        | 单位/时间/Join、实体候选、质量门槛、修正版本及传播                                | 新 `tests/data-plugin-semantics.test.ts`：同名实体、货币、重复行、多对多放大、错误合并撤销                   |
| W8 五面存取 H3    | 新建 `data/store-planner.ts`、`adapters/{memory,skills}.ts`；改现有 Memory/Skills owner 与本地装配所需持久适配                                                                  | 单一 Store 意图路由及回执；Skills/Memory 无企业真实使用                           | 新 `tests/data-plugin-five-surfaces.test.ts`：保存后立即可用、记忆与方法不覆盖权威事实                       |
| W9 查询与证据     | 新建 `data/query-planner.ts`、`executor.ts`、`evidence.ts`、`verifier.ts`                                                                                                       | 有界依赖计划、跨数据计算、反证、缺失和证据定位                                    | 新 `tests/data-plugin-cross-data.test.ts`：跨三面和方法/记忆组合，含未见过的问法                             |
| W10 管理与变化    | 新建 `data/manage.ts`、`sync.ts`、`invalidation.ts`                                                                                                                             | 文件变更 preview/commit、版本前置条件、持久事件、受信后台委托及对账               | 新 `tests/data-plugin-lifecycle.test.ts`：变化通知丢失、重复事件、取消部分效果、停用不再执行                 |
| W11 构建与结果    | 新建 `data/builds.ts`、`results.ts`                                                                                                                                             | 真实冻结清单、引用保留、验证、分级导出、恢复；模型结果回流保留来源                | 新 `tests/data-plugin-builds.test.ts`：新增/缺失/篡改产物、原文禁导出、同源循环证据                          |
| W12 插件与会话 H2 | 完善 `data/index.ts`、`session.ts`、`target.ts` 与插件技能/工具声明；接入本地组合根、现有安装与会话链路；不新增 DataResourcesPage | 安装后技能/工具可发现，实际 pin 绑定；会话完成接入、查询、状态、纠错及证据回看 | 新 `tests/data-plugin-integration.test.ts`；真实会话验收；未安装/停用不可调用，长任务状态和错误可见 |
| W13 完整验收      | 新建 `scripts/acceptance/data-plugin.mjs`；更新 acceptance README                                                                                                               | 隔离本地宿主安装到卸载全链路、模型质量与边界审计                                  | 新 `tests/data-plugin-acceptance.test.ts` 验证隔离与报告；真实端到端报告无未标记替身                         |

表中 `data/` 均相对于 `packages/plugins/src/builtin/data/`。修改 Memory/Skills 时仍在它们自己的 owner 内处理，不把持久化搬入 data 插件。W3 的正式清单导入适配需覆盖现有导入规范器到 StandardPackageSupply 的全链路，不只扩大 TypeScript union。

总体依赖：W0/W1 → W2 → 宿主与资源基础 → 多面/语义/五面存取 → 查询/管理/构建 → 安装与真实会话闭环 → W13。执行时按第 9 节把 W12 的最小工具入口、W8 的本地 owner 和关键算子验证提前进入 G0，避免在完整开发后才暴露安装及本地依赖问题。开发注册只能支持内部测试，不能替代真实独立安装验收。

## 7. 检查命令与验收内容

实现时先运行相关测试，再运行受影响的现有集成测试；以下为未来验证命令，本次文档工作没有运行：

```sh
npm run build:test
npx vitest run tests/data-plugin-contracts.test.ts tests/data-plugin-recovery.test.ts
npx vitest run tests/data-plugin-installation.test.ts tests/data-plugin-resources.test.ts tests/data-plugin-governance.test.ts
npx vitest run tests/data-plugin-surfaces.test.ts tests/data-plugin-semantics.test.ts tests/data-plugin-five-surfaces.test.ts tests/data-plugin-cross-data.test.ts
npx vitest run tests/data-plugin-lifecycle.test.ts tests/data-plugin-builds.test.ts tests/data-plugin-integration.test.ts
npx vitest run tests/capability-plugins.test.ts tests/session-plugin-composition.test.ts tests/personal-local-session-execution-lane.test.ts tests/artifacts-reference-protection.test.ts tests/model-governance-request-id.test.ts
npm run typecheck
npm run build:server
node scripts/acceptance/data-plugin.mjs
```

验收脚本必须创建独立 personal-local 数据根、SQLite、附件、cookie、临时端口和测试密钥环境，使用当前工作区编译产物；退出清理。脚本不得访问日常 `~/.keeco-dev` 的业务数据或恢复云端配置，不切换日常 8080/4310/5173 服务。缺少真实模型评测配置时标记 quality_not_run，不给整体完整验收 PASS。

合成集包含合同/项目、个人开支/行程、设备/供应商三个领域；50 个左右文件、60 个问题，至少 20 个有依赖的跨三面问题，包含方法和偏好组合、重复/冲突、权限变化与持久恢复。保留未用于调试的问法与数据组合；不得硬编码答案或靠提示指定完整工具顺序。

发布门槛：

- 所有关键权限/身份、错误副作用、版本混用、错误实体合并和关键数值测试通过；不以平均分掩盖这些失败。
- 可回答的保留集跨数据任务完成率目标 ≥90%，关键数值与来源定位全部正确；无法回答时明确缺失，不能伪造证据。
- 冷启动安装、新数据立即可用、原始数据变更、纠错、五面协作、升级时旧操作绑定、停用/卸载保留资产全链路通过。
- 记录首次可用时间、冷/热查询 p50/p95、入库吞吐、峰值内存/磁盘及实际费用，按目标设备校准限额；这些是测量输出，不提前承诺性能。
- 变更 diff 中 Harness 核心路径无新改动；宿主扩展 H1/H2/H3 有独立证据。已有工作区改动不归入本任务，也不要求为此重置。

## 8. 阶段成果与不能省略的收口

里程碑 A：合同、真实所有者与安装生命周期可运行；里程碑 B：五面存取、语义与证据完整；里程碑 C：文件管理、更新修复、构建/纠错和多入口；里程碑 D：隔离端到端与质量验收。A/B 可作为开发预览，但不能称为本方案完整第一阶段。

实际 provider 的性能选择、精确 SDK 版本和设备容量数值允许用基准决定；用户体验、数据所有权、角色权限、版本、安装/退出语义不能留到上线后再决定。遇到缺少宿主能力时，实施其显式工作包或标记未完成，不削掉核心数据面以制造完成状态。

## 9. 研发准入补充：G0 与必需子任务

2026-10-19 静态评审发现以下缺口。它们属于现有工作包的必需拆分，不能被 adapter 文件或内存替身掩盖：

| 子任务                | 拟改/新建路径                                                                                                                              | 准入证据                                                                                                                   |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| W3a 本地安装持久化    | 新 `packages/plugin-platform/src/standard-sqlite.ts`；改 standard-types、导出和 local 装配；新 `tests/data-plugin-standard-sqlite.test.ts` | 标准安装合同当前仅 memory/postgres；补 SQLite 事务、transition 协调、重启扫描和恢复，不能借用云端 PostgreSQL               |
| W3b 受信代码分发      | trusted-service-owner、现有清单导入和受信装配；发布/装载 ADR                                                                               | 明确发行信任、包 schema、ABI、依赖闭包、实际代码装载；两版本真实包安装，非仅预注册模块开关                                 |
| W3c 版本接入证明      | W12 的最小 plugin/tools 入口提前，接现有 session composition                                                                               | 已运行旧任务 + 安装/升级 + 新任务 + 撤销；区分 capabilityVersion 接口版本与代码 releaseDigest，不随意改 1.0.0 掩盖绑定缺失 |
| W4a 文件提交合同      | `packages/plugins/src/builtin/files/operations.ts`、`sqlite.ts` 及公开 owner 接口；新 `tests/data-plugin-file-commands.test.ts`            | 原子 expectedVersion、commandId、真实幂等回执与 lookup；内部目录 CAS 不替代调用方前置版本；copy/create 崩溃重试不重复      |
| W8a 个人 Memory owner | 原 memory engine/owner 中增加 SQLite 持久实现并绑定中立 MemoryCommands；新 `tests/data-plugin-local-memory.test.ts`                        | 真实个人保存/重启/召回/更新及越权拒绝；不可把 Pg Pool 实现当成本地现成服务                                                 |
| W8b 个人 Skills owner | 原 skills/service 增加 SQLite store（若目标宿主仍缺），完成原发布/读取路径；新 `tests/data-plugin-local-skills.test.ts`                    | 方法创建/版本/重启后读取和原 owner 授权；不保存为 data 私有 skill 副本                                                     |
| W1a 可执行合同        | contracts/ports + 合法/非法 JSON fixtures                                                                                                  | 为状态、EvidenceBundle、语义定义、幂等和错误码提供可编译 schema/样例，不让各模块自行推导字段                               |
| W6a 首个算子组合      | documents/tables/graph provider 的明确选择与基准记录                                                                                       | 文档条件 → 图对象 → 两表计算 → 原文验证；确定 SQL 隔离、精确计算、来源 locator 和部分失败语义                              |

G0-A 包含 W3a/b/c；G0-B 包含 W4a、W8a/b；G0-C 包含 W0/W1a/W5/W6a 的最小纵向样例。其成果是可运行的准入证据，仍属第一阶段研发，不新增产品范围。

已核实 embedding 基础位于 `packages/model-gateway/src/operations.ts` 的 createNativeModelCall；W5 应使用其真实治理生命周期，不另建无计量 embedding 客户端。正式性能/质量和完整交付估算在 G0 后确定。

## 10. G0 实施回写（2026-10-19）

三条工程闭环已通过，实际实现、测试命令与限制见 [G0 研发验证记录](../reviews/2026-10-19-unified-data-plugin-g0.md)。W3a 本地安装存储、W3b 受信分发 ABI、W3c 最小会话版本接线、W4a 文件原子命令、W8a/b 个人 Memory/Skills owner 和 W1/W5/W6 的纵向合同/网关/算子样例已提供可运行证据。

这不将 W0–W13 整包标记完成。接下来可继续完整 W2 操作恢复、W4 来源管理、W6/W7 多面语义质量、W9 查询泛化；正式宿主发行/授权/终态装配与技能/工具发现仍按 W3/W12 收口。真实模型质量、完整格式/规模、构建与安装后真实会话闭环最终由 W13 验收，不等待独立 UI。新增 ABI 决策见 [受信服务装载](2026-10-19-trusted-data-service-loading-adr.md)。

## 11. 正式 personal-local 宿主与聊天接线（2026-10-19）

W3/W12 的最小安装—发现—现有聊天闭环已实现：内置签名适配包经标准安装 owner 导入，现有插件组合器提供安装/启停，使用既有 sessionComposition、sessionCapabilities、ExecutionTarget 与模型网关。没有新增数据业务页面，也没有修改 Harness 实现。新任务解析当前安装版本，执行绑定保存准入版本，首次工具调用发生在升级后仍使用已封存版本；撤销与权限始终重新校验。

本批提供 data.status、data.ingest、data.query 三个工具，支持已有 Document owner 的文本/CSV 资料 → 文档条件 → 图关系 → 两表精确计算 → 原文证据核验。原件仍由 Document owner 持有，派生表示按权威 accountId 保存。Memory/Skills 的 G0 owner 证据继续保留，本批尚未暴露为聊天工具。

安装后可在现有聊天的插件组合中使用。通用格式接入、自然语义条件抽取、完整操作恢复、受管理发布签名、插件引擎独立升级和真实模型质量仍为后续研发；本批不得标记为 W3/W12/W13 全量完成。准确实现、验收和使用前提见 [聊天闭环验证记录](../reviews/2026-10-19-unified-data-plugin-chat.md)。
