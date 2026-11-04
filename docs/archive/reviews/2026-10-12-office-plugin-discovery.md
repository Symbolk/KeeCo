> 后续纠正：下文“Cordis 会话适配”仅验证工具包装器，不能代表原插件组合完成。实际组合实现与最新状态见 会话内 Cordis 插件组合复核（历史文档已清理：`2026-10-12-cordis-session-composition.md`）。

# Office 插件无法选择的根因

最新状态：15:58 已完成 Cordis 会话适配纠正部署，删除前次 Office 选择特例；最终结果与验收记录见文末。以下调查与前次部署章节为历史过程。

日期：2026-10-12（Asia/Shanghai）。用户会话：`01a12e74-f778-750b-acd9-39a754295351`。

## 结论

内置 Office 执行、插件市场展示、可选择工具目录和智能体发布依赖使用了未接通的生命周期路径。不能把问题归因于用户没有安装，也不能把“选择器为空”解释为整个 Cordis 或 Office 服务没有加载。

初始调查只读。随后按用户要求在当前工作区修复了商店与普通会话的统一目录和 Office 选择绑定，验证见文末；随后经用户明确授权于 14:24:54 +08:00 发布（见文末）。Agent Creator 的插件发布执行闭环仍未接通，不能把目录修复当成该智能体已修复。

## 线上证据

- 当前镜像 `keeco:agent-attribution-20261012`，发布版本 `independent-execution-7e8d53a3a46b`；公网对应服务的本机 readiness 正常。
- 对生产 `keeco` schema 执行只读事务：`plugin_packages`、`plugin_installations`、`plugin_effective_capabilities` 均为 0 条。此事实只证明安装型插件没有记录，不代表内置 Cordis 服务未装载。
- 该会话所属账号归属范围已有 13 次成功、31 次失败的 `session.office` 调用；最近成功时间为 2026-10-12 10:40:48（Asia/Shanghai）。历史成功证明原生 Office 路径实际执行过，不代表全部操作或当前所有工具调用健康。
- 目标公文智能体四轮运行的 `binding.tools` 均为空；已发布 spec 的 `pluginBindings` 和 AgentStep 的 tools 也为空。
- 创建时的真实 `agent_creator_catalog` 回执包含 `supported.plugins=false`。
- 调查时（修复前）线上源文件的 Office 目录、会话插件路由和目录投影 SHA-256 与工作区一致；发布清单中的前端 `SessionComposerAdapter.tsx`、会话插件解析器和旧插件服务摘要也一致。结论不是仅从未部署代码推断。

## 故障链

### 1. Office 的装载不产生安装型插件记录

`apps/api/src/app.ts` 通过 `composition.mount({ name: '@keeco/office', ... })` 直接装载内置服务，随后创建 executor；原生 `session.office` 使用这条执行路径。

`FirstPartyOfficeCatalog.officeProjection()` 却要求在插件平台中存在精确匹配的受信 Office 包、有效安装、匹配作用域及 `platform.isReadyForUse(installation.id)`。生产包表为空，当前立即在 `if (!pkg) return null` 返回，因此无可绑定的 Office 工具投影。

市场的 `bundledPluginCatalog()` 能依据实际 composition 条目展示 Office；这种信息展示本身不生成授权安装记录。市场可见与会话可选不是同一条件。

### 2. 旧就绪判断失去了激活来源

当前 app 创建 `PluginPlatformService` 时没有传入 activator，Office 目录却仍依赖这个实例的 `isReadyForUse()`。

该方法首先检查 `handles.has(id)`；这些句柄由旧 activator 的激活路径建立。新安装由独立的 `HarnessInstallationService` 管理，不会自动填入旧实例的 handles。因此仅补数据库 active 记录仍不能使 Office 目录就绪。

Git 证据：提交 `5062d33f`（2026-10-07 00:55:10 +0800）删除 `activator: new CordisPluginActivator(runtime.context)`，并明确将可执行安装交给 Harness；Office 目录对旧服务就绪状态的依赖仍保留。这是迁移后的接线缺口，不能通过恢复旧激活器绕过统一生命周期来修补。

### 3. 内置 Office 投影缺少前端必需版本

`cordisSessionItems()` 只有在 `document.native` 存在时才返回 `installationControlVersion`。内置 Office 属于 bundled 文档，没有 native 安装字段。

前端 `SessionComposerAdapter.tsx:435` 同时要求 `selectable`、`installationHandle` 和 `installationControlVersion`。即使人为提供一个可绑定的 Office view，最终条目仍缺少版本，被前端过滤。

### 4. 会话选择解析仅支持 Harness 安装实例

`resolveSessionPlugins()` 对所有用户选择调用 `ownedNativePlugin()` 和 `nativeCapability()`，要求存在包内容摘要、manifest entries、实际 installation generation 及持久的管理结果。

composition 直接装载的 Office 没有这套安装 generation。即使只修显示和版本字段，提交时仍不能完成真实绑定。

### 5. 创建流程另有显式限制

`packages/execution-plane/src/creator-platform.ts` 明确将 `supported.plugins` 设为 false；遇到非空 pluginSelections 会抛出 `creator_resource_test_executor_required`，原因是未接入插件隔离测试执行器。

因此会话目录修复后，仍需补齐创建/更新智能体的依赖绑定、隔离测试、发布及执行链路。指令优化流程固定依赖，不能用修改提示词代替能力接入。

## 复现及验证边界

直接在当前生产容器调用已部署的纯函数/类，使用内存 store 和合成输入，没有连接数据库、创建文档、调用模型或写入业务数据：

| 输入                                                  | 结果                                                                      |
| ----------------------------------------------------- | ------------------------------------------------------------------------- |
| composition Office 输入标记为 active；安装 store 为空 | 目录执行投影 0，Office selectable=false，前端可见数 0                     |
| 人为提供 Office 执行 view，以单独检查后续投影         | selectable=true，存在安装 handle，但没有 controlVersion；前端可见数仍为 0 |

第二行是明确的合成对照，不代表生产已存在安装或授权。实际生产数据以只读查询为准。最初这轮没有新发起真实 Office 冒烟；后续完整服务复现见下节。未重新捕获用户浏览器网络响应，不将隔离请求称为用户会话现场抓包。

既有 `first-party-office-catalog.test.ts` 手动提供 activator；目录投影测试仅检查 selectable/handle；目录集成测试检查市场与会话条目一致，没有证明 Office 经真实前端筛选后可选、提交后可执行，因此未覆盖这些组合缺口。

## 继续调查：旧数据及完整服务复现

用户要求继续追查后，补查原 `public` schema：生产全库有 33 条旧插件包记录、3 条旧安装记录；通过 `identity_tenant_migration_map` 精确映射目标会话当前归属，对应旧归属有 11 条包记录（10 active、1 archived）和 3 条安装记录。

三条旧安装的顶层状态均为 `installed_disabled`；另外旧插件子状态里 `bocha-search` 与 `memory` 仍标记 enabled/ready。此处存在历史状态不一致，不能将这些数据算作当前有效授权或直接恢复。旧 `memory` 记录也不是恢复已禁用旧记忆集成的依据。

生产切换脚本 `scripts/maintenance/2026-10-11-production-cutover.mjs` 导入了身份、模型、配额、网关密钥、登录配置和用量历史，没有插件包/安装的迁移步骤；新目录查询 `keeco` 表及当前 Cordis 运行状态，不读取旧 `public` 插件目录。因此旧目录记录不会自动进入新插件选择链路。这解释了旧包记录仍存在而新安装目录为空，不能据此断言所有旧包原本都可执行。

完整服务复现使用当前工作区已编译 API：从独立 TEST PostgreSQL 创建全新的 `keeco_plugin_discovery_test_*` 数据库，另建临时 schema、附件目录、cookie 和随机测试密钥，正常注册合成个人账号。未调用模型，未修改共享配置，也没有向共享数据库写测试实体。

实际 Fastify HTTP 路由结果：

- `GET /api/v1/session-plugins`：HTTP 200，37 个目录条目，selectable 数为 0，经前端同条件筛选后可见工具数为 0。
- Office 条目：`availability=ready`、`selectable=false`，无安装 handle/版本，abilities 为空；说明为“已由 Cordis 装载；由运行组合管理，不能作为工具手动添加或移除。”
- 同一账号调用现有部署 Office 的 create 路由：HTTP 200，返回真实 DOCX 的 documentId、version、digest、format、name 和 result。
- 首次诊断请求多传了 create 不接受的 name 字段，返回 400；按实际参数契约移除该字段并提供 DOCX 正文 plan 后成功。未将这次参数错误归因为插件装载失败。
- 两次独立运行均结束清理数据库和附件；最终报告确认 `databaseRemoved=true`、`attachmentsRemoved=true`。

脚本和结果位于不提交的 `.local/office-plugin-discovery.mjs`、`.local/office-plugin-discovery-result.json`。该复现证明现有组合下“服务已加载、真实文档可创建、选择器仍为空”能够同时发生；它不是生产浏览器抓包，也不代表已修复。

## 修复边界

修复应统一内置可执行能力与插件生命周期的授权投影，连接目录、版本策略、选择解析和实际执行，再补创建/更新智能体的隔离验收。保留停用、撤销、作用域和操作权限校验，不伪造安装记录，不把所有 Cordis 基础服务暴露为可选工具。

验收至少包含：无企业的个人账号看到可用 Office、选择后创建真实 DOCX/PPTX、智能体新版本绑定同一能力、版本更新和撤销生效，以及无权限时准确提示。所有验收数据须使用独立测试数据库及临时附件，结束清理。

## 用户纠正与完成状态更正

用户在上线后明确指出需求是 Cordis 插件体系，不是将 Office 接口直接作为插件接入。复核确认此意见属实：`withSessionExecutions()` 按 bundled/office 名称识别，使用 `session.office` 的 schema 创建 `builtinCapability` 选择；`resolveSessionPlugins()` 为其直接密封 ExecutionTarget，`plugin=null`。这条路径并未建立真实 Cordis 安装代次或通过原生插件 ToolRuntime 执行，不能作为通用插件加载问题的修复。

真实原生路径已经存在于 `cordis-native-executor.ts`：核验安装与持久代次关联，从该代次的 ToolRuntime 发现操作，取得租约并执行注册工具。Office 的 Cordis 插件当前提供 OfficeHost 服务，未在自身插件入口注册 ToolRuntime 工具。商店呈现已装载服务，而会话选择要求具有执行绑定的插件，两者语义断开。Creator 另有 `supported.plugins=false` 和插件依赖测试执行器缺失，仍未打通。

因此，下节测试和上线事实仍然有效，但仅证明 Office 专用接线可以执行，不能证明用户要求已完成。后续应修复 Cordis 插件能力声明、目录投影、会话绑定与 Creator 依赖闭环，去掉产品名称特判。此次更正只更新调查与方案状态，没有再次修改运行代码或部署。

## 上一版专用接线及验收记录（不构成 Cordis 体系修复）

商店列表、详情、安装管理视图与会话目录现在使用同一个 `readCordisCatalog`。后端统一计算 `context.admission`，区分会话可用、暂不可用和平台服务；装载健康不再等同于可以选择调用。普通会话提交再次读取此目录验证所选操作。

内置 Office 使用真实 `session.office` 执行器的操作 schema，通过 `builtinCapability` 协议键选择，不伪造安装 ID，不写入虚假安装记录。安装型插件继续使用真实安装 ID，新任务解析当前生效版本。显式 Office 操作选择替换默认的无限定工具绑定，执行时验证操作范围；执行前重新检查目录和绑定。草稿可保存和恢复两种选择。选择已发布智能体时明确显示不能临时追加工具，已有选择保持可移除，不静默扩大智能体授权。

隔离验收命令：`node scripts/acceptance/unified-plugin-catalog.mjs`。2026-10-12 实际结果：37 个目录条目，1 个可选 Office（16 个操作），商店与会话可用集合一致；从会话提交仅选择 create，正式运行 succeeded，本地模拟模型调用 3 次；绑定中只有一份 session.office，operations=[create]、plugin=null。数据库中实际保存一份 DOCX 修订并验证 ZIP 文件头。临时数据库与附件均已删除。此结果不是在旧部署工具 HTTP 路由上绕过会话执行取得的。

验证：

- 后端相关 7 个文件：157 个测试通过，覆盖目录、普通会话、Office 操作限制、执行绑定与撤销。
- Cordis PostgreSQL 集成测试：7 个通过，含真实安装更新后的生效版本解析和目录路由。
- 前端定向用例：33 个通过、13 个未选中，含 Office 无安装 handle 的选择提交、草稿恢复、版本更新、Agent 选择冲突。
- 后端构建、前端类型检查及本轮新增核心文件 lint 通过。
- 扩大检查并非全绿：整个 Composer 文件另有 4 个推荐入口用例失败（资料调研/文档撰写/会议纪要入口及推荐响应 mock）；全量 tools 类型检查报告 59 处错误，涉及宿主声明、Agent 测试模型等，未在本轮处理。不得将定向通过写成全仓通过。
- 本地现有 scripts/dev.ts 自动重启正常，API 进程 cwd 为当前工作区，4310 监听，8080 readiness 为 ready，8080 页面源码包含 Vite 热更新入口；未切换检出目录或发布快照。

尚未完成：Agent Creator 的插件隔离测试、资源解析、正式发布绑定闭环。目标公文智能体原有空工具发布没有被修改，原对话是否可生成文档必须在该闭环修复并重新发布后单独验收。

## 生产发布（用户授权，不备份数据库）

2026-10-12 14:24:54 +08:00 发布完成，镜像 `keeco:unified-plugin-20261012`，发布身份 `independent-execution-37e3801c4f61`，镜像摘要 `sha256:f6d5a76003f8779ea4319c7cb26b7c0b91d335627944ec23da2d1c9b11362545`。

以当时线上 `independent-execution-7e8d53a3a46b` 的 3077 个源码文件为基线，仅应用 16 个相关文件的变更（新增 1 个文件，共 3078 个源码文件）。app.ts 与 session-run-port.ts 只选取本轮补丁；未带入工作区其他尚未发布的改动。逐文件摘要和发布清单均已验证。没有数据库迁移文件变化，按用户要求未做数据库备份；只保留服务单元和边缘路由配置用于服务回退。

候选镜像完整后端/前端构建通过。在独立 Docker 网络及全新测试 PostgreSQL 上执行 Office 目录与会话 DOCX 验收，结果与本地一致；另通过已有 Creator 自动修复、发布后使用、问题续接回归（本地确定性模拟模型）。临时数据库、schema、附件、容器、网络和测试凭据配置均已清理。

线上切换先确认任务空闲，再短暂隔离入口、等待在途请求结束、更新服务镜像并恢复入口。公网 readiness 返回新发布身份及 ready=true；容器为 healthy，实际运行镜像摘要与候选一致；首页和 5 个前端 JS 资源（共 6 项）的 SHA-256 与镜像清单一致；未登录访问会话插件和商店目录仍为 401。浏览器无登录态，因此未声称已在用户原会话中重新验证生成，也没有为验收在生产创建账号或消息。

发布脚本：`scripts/maintenance/2026-10-12-deploy-unified-plugin.sh`。本地发布证据：`.local/unified-plugin-deploy-20261012/`；服务器证据：`/mnt/deploy/keeco-unified-plugin-20261012/`。Agent Creator 插件绑定缺口不在本次已完成范围内。

## Cordis 会话适配纠正（后续修复）

用户纠正后，以应用商店现有 Cordis 注册为权威，修复会话装载链路，未添加默认租户安装或 Office 专用插件协议。前次 `builtinCapability` 分支已删除。具体实现见 `docs/plans/2026-10-12-unified-plugin-catalog-design.md`。

本次确认的附加断点：主页没有选 Agent 时将插件列表清空；主页使用旧组合弹窗且只认识安装句柄；普通会话按工具操作展示插件；已发布 Agent 与调试输入协议拒绝会话插件；AgentStep 只投影发布节点依赖；新会话入口不保留插件草稿。现在统一为注册身份选择、后端绑定、Cordis Agent 作用域适配。

工作区验收：隔离 HTTP 返回 37 个 Cordis 目录项，3 个应用插件具备当前工具适配。默认助手、调试 Agent、已发布 Agent 都成功创建并持久化 DOCX；两个 Agent 的发布插件声明均为空，能力来自会话显式授权。临时数据库与附件目录已清理。使用本地模拟模型，不将它称为真实供应商推理验收。

170 项相关服务端测试通过；首页/会话相关 72 项前端测试通过，另有入口与草稿 12 项通过。原会话测试中 4 项旧场景快捷按钮测试依赖已移除的首页结构，与本轮无关，单独记录未纳入本次回归通过数。服务端构建与前端类型检查完成后，另执行候选镜像隔离验收，部署证据待追加。

补充回归：安装型 Cordis 插件的 12 项独立 PG 测试通过；共享输入组件 46 项、Agent 调试入口 5 项通过。每个 Agent 验收不仅检查 run 成功，还断言 DOCX 修订数增加且保存内容为真实 ZIP 文档。全仓 `tsconfig.tools.json` 仍报告其他测试中的既有类型错误；本次新增及修改的插件测试类型错误已修复，不将相关路径通过写成全仓检查通过。

## 最终部署结果：Cordis 会话适配

2026-10-12 15:58:00 +08:00 完成部署。镜像 `keeco:cordis-session-v2-20261012`，发布 `independent-execution-0ff95e551ebc`，镜像摘要 `sha256:0ec8dec471459448e5d671859ef57e60496fdca3728255652cc846c0861426aa`。

部署期间发现另一路网关请求体限制修复已发布，已基于其版本重新构建，没有覆盖该修复。最终发布清单相对于最新生产基线恰好变化 27 个源文件（新增 2 个）。最终镜像再次通过默认会话、Agent 调试、已发布 Agent 的真实 DOCX 持久化验收，以及 Creator 自动优化、问答续跑和个人资源隔离回归。所有模型均为确定性协议模拟；业务服务、Cordis、账本和数据库为真实实现。

发布前通过共同部署锁固定基线，排空运行任务和请求后重启；未备份数据库、未运行数据迁移、未向生产写入测试实体。候选验证使用的独立 PostgreSQL 容器、网络、临时数据库、附件和 cookie 已清理。启动探针的短暂连接失败由重试收敛，最终容器 healthy、公网 ready=true；7 个公网前端资源 SHA-256 与最终镜像清单一致，匿名访问插件目录继续返回 401。

证据：`.local/cordis-unified-correction/{image-validation.json,cleanup.json,unified-plugin-catalog-result.json,deployment-verification.json,final-release.log}`；服务器 `/mnt/deploy/keeco-cordis-session-v2-20261012/`。工作区构建和前端类型检查通过；此前列出的全仓旧测试限制仍保留，不将这些定向验收表述为整个仓库全部测试通过。
