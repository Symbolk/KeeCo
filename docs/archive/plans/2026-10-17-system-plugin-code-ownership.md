# 系统插件的代码归属与统一入口

状态：按用户 2026-10-17 最新要求整理的目标结构；本文不代表代码迁移已经完成。

## 决策与原因

内部系统插件使用 `@keeco/plugins/builtin/<模块>` 入口，实际代码也归入 `packages/plugins/src/builtin/<模块>/`。插件定义、业务服务、工具处理、资源权限检查、配置及模块专属适配与装配实现放在同一模块，不在旧业务包保留实现后仅增加转发入口。插件相关的源代码与装配均归属 plugins，不继续散落于应用启动文件和 execution-plane 的业务工具聚合器。

`packages/plugins` 与 `packages/cordis` 在目录层级平级；依赖方向为插件依赖 Cordis，Cordis 不依赖 KeeCo 业务插件。`@keeco/plugins/builtin/knowledge` 是 `@keeco/plugins` 的子路径导出，不是独立 npm 包名。builtin 表示随 KeeCo 提供的插件来源，不是更高的权限级别；内置与外部插件使用同一 Cordis 生命周期和受信工具调用机制。

## 目标结构

```text
packages/
  cordis/                     # 通用插件框架
  plugins/
    src/
      builtin/                # KeeCo 内置插件的完整实现
        catalog.ts            # 明确的内置入口映射，按需加载
        knowledge/
          index.ts            # 公共入口
          plugin.ts           # Cordis 声明、内部装配及释放
          config.ts           # 本插件配置
          service.ts          # ctx.knowledge 对应服务
          tools.ts            # 工具定义、说明和处理函数
          repository.ts       # 本模块数据访问，按需要拆分
        directory/
        projects/
        sessions/
        browser/
        computer/
        office/
        memory/
        websearch/
        agents/
        skills/
        workflows/
        automation/
      composition/            # 跨插件装配、依赖组合与发布恢复
        profiles/             # API、Worker 等宿主的插件组合
```

公开入口约定：

```text
@keeco/plugins/builtin/knowledge  → 单个内置插件
@keeco/plugins/builtin            → 内置插件目录与按需解析
@keeco/plugins/composition        → 插件组合与装配
```

builtin 根入口不通过全量静态导入提前加载所有插件和可选驱动。第三方插件仍来自已授权、已校验的安装包，通过同一个 composition 装配；不把第三方源码复制进 builtin，也不另建 builtin 专用执行器。

示意目录不是强制每个模块采用相同文件数，也不要求能力目录的每一个分类对应一个插件。大模块可以在内部细分多个 Cordis 插件，插件之间通过明确服务契约协作。交互界面、研究等能力同样需要在迁移清单中指定实际模块所有者，不能留在没有所有者的聚合工具数组中。

## 运行与调用边界

- API 与 Worker 只创建宿主、读取环境配置并调用 plugins/composition 提供的组合入口。哪些插件组成该宿主、插件间如何连接由 composition/profiles 管理，单个插件内部怎样组装由对应 builtin 模块管理；应用入口不再逐个手工连接业务插件。
- 插件负责服务和工具注册、就绪条件及生命周期内的释放。使用现有 Cordis 依赖与 scope 机制，不新建第二套插件加载器。
- 应用 API 和智能体工具复用同一业务服务。工具定义与实际处理代码随业务插件归属，逐步撤除 `nativeAgentTools` 对业务工具的集中转接。
- 智能体继续通过统一 ToolRuntime 调用工具；`ctx.approval` 仍是唯一授权确认入口，资源访问权限仍由业务服务校验。移动文件不改变授权语义。
- 多安装实例通过账号权限、任务绑定及执行版本选择。`ctx.xxx` 是作用域内服务入口，不能被当成全局默认安装实例，亦不通过模型参数指定受信身份。
- 保留通用底座：Cordis、通用工具运行时、数据库连接、密码学、ID 和稳定协议契约等不因业务插件收拢而搬进某个业务模块。它们不得反向依赖系统插件实现。

## 迁移顺序与约束

1. 补齐逐项所有者清单，以现有 146 项目录为基线，同时标注插件依赖、源码位置、运行条件和资源权限入口。
2. 建立 builtin/*、builtin 和 composition 的明确子路径 exports，将当前装配实现归入 composition，API/Worker 组合归入 composition/profiles。避免业务插件通过包根入口反向导入整套装配代码；不要先引入无实际职责的空目录。
3. 按业务模块搬迁真实实现、工具定义与相关测试，更新 API、Worker 和其他消费者的导入；先从依赖简单的知识库等模块验证完整模式。
4. 会话、项目等被底层执行代码引用的模块须先拆清稳定契约，不能简单把现有 `execution-plane` 工具搬到 plugins 后继续依赖整个 execution-plane。当前 execution-plane 已依赖 plugins，否则会形成循环。
5. 浏览器与电脑的现有对象及模块专属实现归入对应模块，补齐真正的 Cordis 注册、依赖、就绪与资源释放。保留现有驱动隔离边界，不因目录统一改成无隔离执行。
6. 每迁移一个模块即移除旧的重复实现与完成迁移的旧入口。已发布代码归档、安装 ID、版本绑定、能力 ID、授权记录和数据 ID 必须保持可恢复；导入路径变化不能直接重写历史执行绑定。历史任务仍按原固定代码运行。

## 取舍与验收

统一代码所有权可以消除插件入口与业务实现长期分散的问题；代价是 `@keeco/plugins` 成为更大的包，构建与发行版本可能更集中。使用明确子入口和模块依赖检查避免加载全部可选驱动；子路径本身不提供独立 npm 版本。既有任务仍须固定实际发布代码与配置，新任务按既有版本策略解析，不能静默使用移动后的最新代码。

验收包含：无新增循环依赖、各子入口可解析、模块拥有实际服务和工具实现、启动与停用正确注册/撤回工具、账号与任务绑定正确选择实例、撤销即时生效、资源权限无扩大、历史绑定可恢复。业务验收仅使用独立测试数据库临时 schema、附件目录与 cookie，结束清理；日常开发服务始终运行当前工作区。

## 迁移进度（2026-10-17，第一批）

已完成结构性步骤 1–3 的第一片，未宣称全部模块迁移完成：

- `packages/plugins/src/composition/`：全部组合、发布、Profile 装配实现迁入；`profiles/index.ts` 为 API/Worker 组合表。包根入口只再导出 composition。
- 子路径 exports：`@keeco/plugins/composition`、`@keeco/plugins/builtin`、`@keeco/plugins/builtin/*`，均指向 `dist` 的显式入口。
- `builtin/catalog.ts`：17 个内置模块行，合计 146 项基线；`migrated` 行由模块自身拥有实现，`pending` 行明确记录当前实现所在旧包，加载器按需解析且对未迁移模块明确拒绝（`builtin_module_not_migrated:<module>`）。
- 首个完整纵向迁移 `builtin/knowledge/`：配置（复用 `@keeco/config` 的 `knowledgeConfigSchema`）、引擎/仓储构造、`KnowledgeHost`（`ctx.knowledge`）、3 个能力定义与工具处理、插件定义（含 30s 摄取状态轮询，随 fiber 释放）。
- 第二个纵向迁移 `builtin/directory/`：2 个能力定义、`DirectoryService`、`DirectoryHost`（`ctx.directory`）与工具处理。
- 依赖方向：新增中性契约 `builtin/permissions/`（`CapabilityPermissionPort`、`permissionDigest`、`permissionSource`、共享 `authorizeContexts`）与 `builtin/types.ts`（`BuiltinToolContribution`）。execution-plane 反向引用模块拥有的能力定义与中性契约，builtin 不导入 execution-plane，未新增循环。
- 旧重复实现移除：删除 `packages/execution-plane/src/business-tools.ts` 及其导出；`CapabilityPermissions` 的 5 条知识与通讯录定义改由模块提供，ID、标题、描述与授权匹配语义保持不变。
- 消费者更新：`apps/api/src/app.ts` 通过模块工厂构造服务并挂载 knowledge/directory 插件，工具由模块工厂产出；`packages/execution-plane/src/worker.ts` 与 `apps/cli/src/worker.ts` 改用模块入口。知识轮询随插件 fiber 释放。
- 测试：`tests/plugins-builtin-modules.test.ts` 覆盖目录基线、模块归属、历史能力 ID/模式与工具的授权前置边界；`tests/capability-authorizations-isolated.pg.test.ts` 改用 `knowledgeTools`。

剩余：projects、sessions、interactions、session-management、office、project-files、workflows、skills、agents、browser、computer、research、websearch、memory、automation 仍为 `pending` 行，按步骤 4–6 逐模块迁移；本批次未运行构建、类型检查、lint、测试或服务，验收待统一验证授权后执行。

## 迁移进度（2026-10-17，第二批：research / websearch / memory）

在第一批模式下继续纵向迁移，仍未运行构建、类型检查、lint、测试、探针或迁移：

- `builtin/research/`：工具定义、处理与报告渲染（`report.ts`、`tools.ts`）从 execution-plane 迁入；`ResearchTools`、`researchNativeTools`、`researchReportSchema`、`renderResearchReport`、`REPORT_MEDIA_TYPE`、`reportLinks` 的 ID、描述、模式、报告 HTML 与幂等键保持原样。旧 `packages/execution-plane/src/research-tools.ts`、`research-report.ts` 已删除，`packages/execution-plane/src/index.ts` 不再导出；API、Worker、creator-platform、artifacts/reports 路由与 `tests/agent-research.test.ts` 改从模块入口导入。
- `builtin/websearch/`：`web.search`、`web.fetch` 的工具定义与处理（租户/工作区/主体绑定、错误码与截断语义不变）迁入；`native-agent-tools` 改为调用 `websearchTools`。
- `builtin/memory/`：`memory.read`、`memory.write` 工具定义与处理、`readAgentMemory`、`agentMemoryContributor`、`memoryWriteContributor`、写策略上下文与写入模式迁入；`CoreMemoryHost`、`createMemoryPlugin`、`memoryConfigSchema`、`KEECO_MEM_PLUGIN_NAME` 由 `@keeco/memory` 迁入本模块，`@keeco/memory` 只保留引擎与中立契约并移除其对 Cordis 的依赖。旧 `agent-memory-context.ts`、`memory-write-context.ts` 已删除。
- 消费者更新：`native-agent-tools.ts` 不再内联上述六个工具的实体；execution-plane 的 core-memory 输入/证据、historical-run-contexts、worker、capability-modules 与 API 启动文件改从模块入口导入；相关测试入口同步调整。
- 目录：`research`、`websearch`、`memory` 行改为 `migrated`，共 5 个模块、11 项操作拥有模块实现；其余 12 个模块仍为 `pending`，加载器继续明确拒绝。
- 历史可恢复性约束（重要发现）：发布恢复的 `archivedWorkerCapabilitySources` 只按包根解析第一方包（`importModule` 忽略子路径 exports）。因此 `@keeco/websearch` 的 Cordis 构造器暂时保留在原包，避免新旧发布在恢复时无法解析；`memory` 的构造器未被任何发布恢复路径按名加载，故已迁入模块。是否把 websearch 构造器也迁入，取决于恢复加载器是否支持子路径 exports，届时需同步验证旧发布可恢复。
- `@keeco/plugins` 新增 `@keeco/artifacts`、`@keeco/contracts` 依赖及对应 project reference；`package-lock.json` 的 workspace 条目同步更新。未新增循环依赖：artifacts/contracts/memory/agent-context/agent-runtime 均不依赖 plugins。

## 迁移进度（2026-10-17，第三批：automation）

继续纵向迁移，未运行构建、类型检查、lint、测试、探针或迁移：

- `builtin/automation/creator.ts`：三个操作（`automation.catalog`、`automation.list`、`automation.create`）的定义、`conversationAutomationSchema`、`AutomationCreationPort`、`AutomationCreatorHost`、`createAutomationCreatorPlugin` 从 `@keeco/automation` 迁入。ID、描述、`sideEffect`、输入模式、Cordis 插件名与释放语义未变。
- `builtin/automation/session-tools.ts`：`createSessionAutomationTools` 从 execution-plane 迁入；保留安装版本解析、`source: 'automation'` 主体、研究范围摘要比对与幂等键（`runId:callId`）以及全部错误码。
- `builtin/automation/tools.ts`：`automationCreatorNativeTools` 改产出中性 `BuiltinToolContribution`，不再依赖 `NativeAgentToolContribution`。
- 旧实现删除：`packages/automation/src/creator.ts`（含 index 与 `./creator` 子路径导出）、`packages/execution-plane/src/session-automation-tools.ts`、`automation-creator-tools.ts` 及根导出。调度器、`AutomationDispatcher`、`createAutomationPlugin`、`NativeAutomationExecution` 仍属原包——迁移只改变模型可调用创建面的归属，不复制任务/运行所有权。
- 消费者：API、Worker、`NativeSessionCapabilities` 类型与两个测试文件改从模块入口导入。
- 目录：`automation` 行改为 `migrated`（6 个模块、14 项操作），其余 11 个模块仍 `pending`。
- `@keeco/plugins` 新增 `@keeco/agent-platform` 依赖及 project reference；agent-platform 不依赖 plugins，未新增循环。

## 迁移进度（2026-10-17，第四批：interactions）

继续纵向迁移，未运行构建、类型检查、lint、测试、探针或迁移：

- `builtin/interactions/tools.ts`：`session.question`、`genui.catalog`、`genui.publish` 从 execution-plane 的会话工具聚合器迁入；模块内重建只读的运行上下文（租户/工作区/主体/会话/调用键），宿主通过 `interactionNativeTools(resolve)` 注入，仅要求 `{ genui }` 端口，因此不需要引入 execution-plane 的任何类型。
- 交互顺序与内容未变：问题账本 `blocking:'run'`、子任务禁止直接向用户提问、`user.prompt` 卡片的 `blocking:'none'` 与自然语言回复指引、协议目录与发布回执字段均按原样保留。
- 目录：`interactions` 改为 `migrated`（7 个模块、17 项操作），其余 10 个模块 `pending`。
- `@keeco/plugins` 新增 `@keeco/genui` 依赖与 project reference；genui 不依赖 plugins，未新增循环。

## 迁移进度（2026-10-17，第五批：project-files 纵向）

继续纵向迁移，未运行构建、类型检查、lint、测试、探针或迁移：

- 归属核对：以 `docs/reviews/2026-10-17-capability-provider-inventory.md` 的提供方分组为准。`@keeco/project-workspace` 共 7 项 = 6 项 `project.files.*` + 1 项 `project.process.run`；`project.git.*` 4 项属于 `@keeco/projects`（15 项）分组，`workflow-authoring.*` 5 项属于 `@keeco/workflow-authoring` 分组。四个分组不因代码相邻而合并。
- `builtin/project-files/tools.ts`：6 项文件操作的 ID、描述、模式、默认值（`offset ?? 0`、`limit ?? 20`、`replaceAll ?? false`）、版本 CAS 语义与 `project_file_tools_unavailable` 错误迁入；新增 `projectProcessNativeTools` 承载 `project.process.run`（`external-unknown`、argv 模式、`timeoutMs` 默认与 `project_process_tools_unavailable` 不变）。端口为结构声明（`Promise<unknown>` 用于返回具体结果接口的方法），模块不导入 execution-plane。
- 宿主：`native-agent-tools.ts` 以 `...projectFileNativeTools(resolve)` 与 `...projectProcessNativeTools(resolve)` 注入；`NativeSessionCapabilities.projectFiles` / `projectProcess` 在结构上满足模块端口。
- 未迁移：`project.git.status/diff/log/commit` 保留在宿主聚合器内，随 `projects` 模块（15 项）一起迁移；`workflows` 仍为 `pending`，其真实内容是 `workflow-authoring.*`（`packages/execution-plane/src/authoring-tools.ts`），不包含项目执行或 Git 操作。本批曾误建 `builtin/workflows/` 承载 5 项项目执行/Git 操作，核对提供方清单后已删除并按分组撤回，未把错误归属留在目录里。
- 目录：`project-files` 改为 `migrated`（7 项，合计仍为 146 项基线）；`workflows` 保持 `pending` 并修正其 owner。
- 测试：`tests/plugins-builtin-modules.test.ts` 迁移清单加入 `project-files`，新增 7 项操作 ID/副作用、无会话上下文前置失败与 `project_file_tools_unavailable` / `project_process_tools_unavailable` 断言。

## 迁移进度（2026-10-17，第六批：session-management + projects 纵向）

继续纵向迁移，未运行构建、类型检查、lint、测试、探针或迁移：

- 契约拆分先行（方案步骤 4）：`WorkManagement` 服务从 execution-plane 迁入 `builtin/work-management/service.ts`，以中性端口表达外部依赖——`CapabilityPermissionPort`（`builtin/permissions/`）与结构化的 `WorkManagementDocumentsPort`；文档读取不再引用 `@keeco/document` 的具体 `DocumentStore` 类型。全部 SQL、错误文案、授权范围校验、私有/共享会话判定与版本冲突语义逐字保留。
- `builtin/work-management/specs.ts`：19 条项目/会话能力声明（ID、标题、目的、输入模式、`read` 标记、指引文案）按原样迁入，`workManagementSpecsFor(domain)` 按前缀切分，`workManagementToolsFor(domain, resolve)` 生成中性 `BuiltinToolContribution`（`display`、`sideEffect`、无服务时 `项目与会话管理暂不可用。`）。
- `builtin/session-management/`：10 项会话管理操作（`session.current/search/read/messages.read/status/create/update/archive/restore/project.assign`）由模块行自持，宿主以 `...sessionManagementTools(() => …management)` 注入。
- `builtin/projects/`：9 项项目 CRUD/资料操作复用同一服务；`project.material.read`、`project.sessions.search` 与 4 项 `project.git.*` 由 `tools.ts` 以结构端口承载（无宿主端口时 `project_tools_unavailable` / `project_process_tools_unavailable`，无会话上下文时 `session_tool_context_required`）。至此 `projects` 分组的 15 项与 `@keeco/project-workspace` 分组按提供方完全对齐。
- 旧实现删除：`packages/execution-plane/src/work-management.ts`、`work-management-tools.ts` 及根导出。消费者改指模块入口：`apps/api/src/app.ts`、`packages/execution-plane/src/worker.ts`、`capability-permissions.ts`、`capability-presentation.ts`、`native-agent-tools.ts`。
- 共享而非重复：`builtin/work-management/` 是同一业务服务的共享支撑，不是目录行、不计入 146 项基线；两个模块行各自持有自己的模型可见操作集合，服务只被构造一次。
- 目录：`session-management`（10）与 `projects`（15）改为 `migrated`，合计 10 个模块、49 项操作；`sessions`、`office`、`workflows`、`skills`、`agents`、`browser`、`computer` 仍为 `pending`，加载器继续拒绝。
- `@keeco/plugins` 新增 `@keeco/session` 依赖、project reference 与 lock 条目；`@keeco/session` 只依赖 contracts/ids/agent-protocol，不依赖 plugins，未新增循环。
- 测试：`tests/plugins-builtin-modules.test.ts` 迁移清单加入 `session-management` 与 `projects`，新增两个域的操作 ID 顺序/副作用、Git 工具副作用、无服务与无宿主端口时的 fail-closed 断言；`tests/work-management-discovery.test.ts`、`tests/work-management-isolated.pg.test.ts` 改从模块入口导入。

## 迁移进度（2026-10-17，第七批：workflows 纵向）

继续纵向迁移，未运行构建、类型检查、lint、测试、探针或迁移：

- `builtin/workflows/`：`workflow-authoring.list/read/create/update_draft/validate` 五条定义、描述、模式、`sideEffect`、`display` 与幂等键 `system-authoring:<runId>:<callId>` 从 execution-plane 的 `authoring-tools.ts` 迁入；`createWorkflowAuthoringTools({pool, permissions})` 由模块自行构造 `PgAgentPlatformStore` 与 `WorkflowAuthoringService`。
- `builtin/authoring/gate.ts`：智能体/工作流共用的受信执行者门禁（身份解析、`agent.manage` 授权、私有资源受众检查、调用后复验）从 `authoring-tools.ts` 原样迁入，依赖接口缩短为 `AuthoringIdentityPort`（`identity(source) → {contexts}`），宿主 `CapabilityPermissions` 结构上满足；`authoring_call_required`、`authoring_user_required`、`authoring_context_revoked`、`authoring_permission_required`、`authoring_private_resource_audience`、`authoring_resource_audience_denied` 全部保留。
- 宿主：`authoring-tools.ts` 只保留智能体侧五条定义（`agent-authoring.*`，仍属待迁移的 `agents` 模块），末尾以 `...createWorkflowAuthoringTools({pool, permissions})` 接入模块，`authoringTools(pool)` 的调用点（API、Worker、测试）不变；不再有第二份工作流实现。
- 目录：`workflows` 改为 `migrated`（5 项），现共 11 个模块、54 项操作；146 项基线不变。
- 依赖：`@keeco/plugins` 既有 `@keeco/agent-platform`、`@keeco/identity` 依赖即满足，未新增包或循环。
- 测试：`tests/plugins-builtin-modules.test.ts` 迁移清单加入 `workflows`，新增五条操作 ID/副作用/提供方、无 `callId` 时拒绝创建、读取后复验失败即拒绝三条断言。

## 迁移进度（2026-10-17，第八批：sessions 纵向）

继续纵向迁移，未运行构建、类型检查、lint、测试、探针或迁移：

- `builtin/sessions/tools.ts`：17 项会话运行操作迁入——4 项 `agent.*` 与 13 项 `session.*`。ID、描述、模式、默认值、`sideEffect`、排序与错误码逐字保留；`interactions` 仍拼接在 `session.evidence.read` 与 `session.delegate` 之间，模型可见顺序不变。
- `builtin/sessions/discovery.ts`：`searchToolCatalog` 从 execution-plane 迁入，`agent.capabilities` 的按名称/关键词发现语义与 `Only tools approved for this run can be discovered.` 文案不变；模块不导入 execution-plane，避免循环。
- 宿主端口（结构声明）：`SessionRuntimeHost`（`genui`、`intentRouter`、`delegations`、`resources`、`titles`、`media`、`embeddings`、`attachments`、`evidence`）、`SessionLedgerPort`（`listCalls` + 可选 `listNativeToolResults` / `readToolEvidence`）、`CapabilityCatalogPort`（`describeCapability`）。`NativeSessionCapabilities` 与 `NativeAgentTools` 结构上直接满足，无需适配副本。
- 惰性授权：Office 证据与核心记忆证据的授权函数由宿主按调用时解析（`officeRunEvidence()`、`memoryEvidence`），保留 `office_run_evidence_unavailable` / `core_memory_evidence_unavailable` 以及读回收据不得重放的判定。
- 旧实现删除：`native-agent-tools.ts` 中的会话工具聚合器与 `packages/execution-plane/src/tool-discovery.ts`；宿主以 `agentRuntimeTools({ store, catalog: this, … })` 与 `sessionRuntimeTools({ resolve, interactions: interactionNativeTools(resolve) })` 注入。`tests/work-management-discovery.test.ts` 改从模块入口导入。
- 目录：`sessions` 改为 `migrated`，现共 12 个模块、71 项操作；`office`、`skills`、`agents`、`browser`、`computer` 仍 `pending`，加载器继续拒绝。
- `@keeco/plugins` 新增 `@keeco/intent-router` 依赖、project reference 与 lock 条目；intent-router 不依赖 plugins，未新增循环。
- 测试：`tests/plugins-builtin-modules.test.ts` 迁移清单加入 `sessions`，新增 16 条会话/交互操作顺序、4 条 `agent.*` 顺序与副作用、无宿主/无媒体/无标题服务 fail-closed、空计划读取、未知结果与未授权工具名的断言。

## 迁移进度（2026-10-17，第九批：agents + skills 纵向）

继续纵向迁移，未运行构建、类型检查、lint、测试、探针或迁移：

- 共享支撑先行：`packages/execution-plane/src/creator-tools.ts` 与 `optimization-tools.ts` 不是智能体或技能独占的实现，因此一次迁入 `builtin/authoring/creator.ts` 与 `builtin/authoring/optimization.ts`（与 `gate.ts` 同级的共享支撑目录，不是目录行、不计入基线）。`creatorModelPins`、`creatorModelJob`、`creatorModelReceipt`、`creatorSessionOwnedTools`、`creatorMcpTools`、`createCreatorMcpServer`、`optimizationTools`、`optimizationSessionOwnedTools`、`createOptimizationMcpServer` 的 ID、描述、模式、`sideEffect`、测试超时（15 分钟）与回执投影逐字保留；`creator_command_unavailable`、`creator_command_mismatch`、`creator_job_required`、`optimization_kind_mismatch` 等错误码不变。
- 命令绑定：`createCreatorNativeTools(options, commandNames)` 与 `createOptimizationNativeTools(host, commandNames)` 接收模块声明的命令集合，并先与注册表求交集——组合只挂载部分命令时，未挂载命令贡献 0 条工具且不构造失败（原实现按注册表全量生成，直接给命令名会让未挂载命令抛 `creator_command_unavailable`）。`builtin/agents` 绑定 `agent-creator` / `agent-optimize`，`builtin/skills` 绑定 `skill-creator` / `skill-optimize`。
- `builtin/authoring/optimization.ts` 以结构化 `OptimizationHost`（`registry.list()` + `service.get/list/recordRequirements/configure` + `catalog`）替代对 execution-plane 服务类型的依赖；`OptimizationStrategy` 结构上满足，执行面在宿主侧原样传入，无需适配副本，也未新增循环。
- `builtin/agents/`：`agent-authoring.list/read/create/update_draft/validate` 五条定义从 execution-plane 迁入（`display.provider = 智能体设计`、幂等键 `system-authoring:<runId>:<callId>`、读取前后各复验执行者），`createAgentAuthoringTools({ pool, permissions })` 由模块自行构造 `PgAgentPlatformStore` + `AgentAuthoringService` + `createAuthoringActorGate`；`agent_creator_*`（7 项）与 `agent_optimize_*`（4 项）由本模块绑定。
- `builtin/skills/`：`skill.read` 与 16 项 `skills-admin.*` 从 `native-agent-tools.ts` 原样迁入（`skill_revision_required`、`skill_not_in_binding`、`skill_authority_unavailable`、`skill_reference_unavailable`、`skill_bytes_missing`、`skills_admin_unavailable`、`skill_session_required` 全部保留；Hub 内容的不可信包装文案不变）；`skill_creator_*`（7 项）与 `skill_optimize_*`（4 项）由本模块绑定。
- 旧实现删除：`packages/execution-plane/src/authoring-tools.ts`、`creator-tools.ts`、`optimization-tools.ts` 及 `src/index.ts` 的对应导出；`session-messages.ts`、`creator-platform.ts` 改从 `@keeco/plugins/builtin/authoring` 导入回执投影与 pin 投影。
- 宿主：`native-agent-tools.ts` 以 `...skillTools({ instructions?, skillsAdmin?, skillSession? })` 在原位置（`websearchTools` 之后、`sessionRuntimeTools` 之前）注入，模型可见顺序不变；API 与 Worker 的贡献数组改为 `[...agentCreatorTools(opts), ...skillCreatorTools(opts)]`、`[...agentOptimizerTools(host), ...skillOptimizerTools(host)]`、`[...createAgentAuthoringTools({pool, permissions}), ...createWorkflowAuthoringTools({pool, permissions})]`，装配条件（服务存在才挂载）不变。
- 目录：`skills`（28 项）与 `agents`（16 项）改为 `migrated`，现共 14 个模块、115 项操作；146 项基线不变；`office`（17）、`browser`（10）、`computer`（4）仍为 `pending`，加载器继续拒绝。
- 依赖：`@keeco/plugins` 新增 `@keeco/authoring-guidance`、`@keeco/creator-runtime`、`@keeco/optimization-runtime`、`@modelcontextprotocol/server` 依赖及三个 project reference；四者均不依赖 plugins 或 execution-plane，未新增循环。
- 测试：`tests/plugins-builtin-modules.test.ts` 迁移清单加入 `skills` 与 `agents`，新增 17 项技能工具顺序、pin 列表不读字节、未固定修订/缺修订拒绝、Hub 包装与缺字节、无会话/无管理服务 fail-closed、智能体五条定义与复验、两个模块各自命令绑定与未挂载命令零贡献、会话缺失拒绝等断言；`creator-model-projection`、`creator-automatic-optimization`、`tool-narration`、`creator-skill-domain`、`creator-agent-domain`、`creator-worker-binding`、`interaction-capability-permissions` 改从模块入口导入。

## 迁移进度（2026-10-17，第十批：browser + computer 纵向）

继续纵向迁移，未运行构建、类型检查、lint、测试、探针或迁移：

- `builtin/browser/`（10 项）：`BROWSER_TOOL_WHITELIST`、`createBrowserUseToolAccess`（含 WP13 观察去重、逐工具 zod 校验、`browser_resource_required`、`tool_not_in_whitelist:*`）从 `packages/browser-use/src/tools.ts` 逐字迁入；`defineBrowserUsePlugin` 的装配（PlaywrightProvider 惰性导入、`playwright` 别名注册、ProviderRouter、InteractionAuthority、BrowserUseService、enterpriseAttach / remoteNodeEntitlement / capacity 选项）从 `plugin.ts` 迁入。服务、provider registry、router、RemoteBrowserProvider 与驱动仍留在 `@keeco/browser-use` / `@keeco/browser-use-playwright`，驱动隔离不变。
- `builtin/computer/`（4 项）：`COMPUTER_TOOL_WHITELIST`、`createComputerUseToolAccess`（`computer_resource_required`、`tool_not_in_whitelist:*`）与 `defineComputerUsePlugin` 的装配（CuaDriverCliClient + CuaProvider 惰性导入、`cua` 别名、ComputerUseService）从 `packages/computer-use/src/{tools,plugin}.ts` 迁入；驱动 `@keeco/computer-use-cua` 仍独立。
- Cordis 生命周期：`createBrowserUseCordisPlugin` / `createComputerUseCordisPlugin` 以 `Service` 注册 `ctx.browserUse` / `ctx.computerUse`，`ready` = 已装配且未释放，释放经 `ctx.effect` 归还给挂载它的 fiber；组合根在构造 bundle 后以 `composition.mount({ name: '@keeco/plugins/builtin/browser' | '…/computer', plugin })` 挂载。bundle 的 `close()` 改为幂等（同一 Promise，只真正释放一次），组合根既有的 `onClose` 关闭钩子保留且与 fiber 释放互不重复。
- 旧实现删除：`packages/browser-use/src/{plugin,tools}.ts`、`packages/computer-use/src/{plugin,tools}.ts`；两包 index 只导出服务/注册表/路由/远程与驱动相关类型。`@keeco/browser-use` 补导出 `RemoteNodeEntitlementResolver`（模块以结构类型声明该依赖所需，不复制实现）。
- 消费者改指模块入口：`apps/api/src/app.ts`（`defineBrowserUsePlugin` / `defineComputerUsePlugin` 与两个 Cordis 插件）、`apps/api/src/interaction-compose.ts`（白名单与 `BrowserToolContext` / `ComputerToolContext` / `ToolInvoke` 类型）、`apps/cli/src/worker.ts`（能力 ID 白名单）；`tests/capability-plugin-device-lifecycle.test.ts`、`tests/interaction/{compose-plugin,compose-adapters,frame-source-browser,browser-observe-dedupe,computer-compose,pre-run-gate}.test.ts` 同步改指模块入口。`preRunOpenError`、`verifyBrowserPreRun`、`BrowserHumanPort`、`BrowserFrameSource`、`RemoteBrowserProvider` 等仍从 `@keeco/browser-use` 导入。
- 目录：`browser`（10）与 `computer`（4）改为 `migrated` 并附显式能力 ID，现共 16 个模块、129 项操作；146 项基线不变；仅 `office`（17）仍为 `pending`，其加载器继续以 `builtin_module_not_migrated:office` 拒绝。
- 依赖：`@keeco/plugins` 新增 `@keeco/browser-use`、`@keeco/browser-use-playwright`、`@keeco/computer-use`、`@keeco/computer-use-cua`、`@keeco/interaction-contracts`、`@keeco/interaction-runtime` 依赖、六个 project reference 与 lock 条目；上述包均不依赖 plugins 或 execution-plane，未新增循环。
- 测试：`tests/plugins-builtin-modules.test.ts` 迁移清单加入两个模块，新增 10/4 项白名单顺序与读写副作用、白名单外工具与未打开资源的 fail-closed、Cordis 服务注册/`ready`/fiber 释放只调用一次 `close()` 的断言。

## 迁移进度（2026-10-17，第十一批：office 纵向，基线收口）

继续纵向迁移，未运行构建、类型检查、lint、测试、探针或迁移：

- `builtin/office/executor.ts`（17 项中的执行器投影）：`OFFICE_PLUGIN_KEY = 'keeco-office'`、`OFFICE_DEPLOYMENT_INSTALLATION = 'deployment:keeco.office.office'`、`isOfficeOperation`、`officePluginGrantVerifier`、`firstPartyOfficeAuthorizer`（pinned 安装身份 + `installationPrefixes` + `liveGrant` + `isLive` / `onRefused`）、`officeAttachmentsFromDocumentHost`、`createOfficePluginExecutor`、`createOfficePluginExecutorForHost` 与全部选项/运行时/绑定类型从 `packages/execution-plane/src/office.ts` 逐字迁入；16 项 `office.*` 操作仍以 `@keeco/office` 的 `OPERATIONS` 为单一来源，模型可影响的只有 JSON 参数，主体、安装身份、取消与幂等键一律来自核心封装的 `PluginOperationContext`。
- `builtin/office/plugin.ts`：`OfficeHost`（`ctx.office`）、`createOfficePlugin`、`createDocumentOfficePlugin` 从 `packages/office/src/plugin.ts` 迁入；`session.office` 会话面（嵌套 `office-session` 插件、`inject: ['sessionCapabilities']`）与 `createDocumentOfficePlugin` 的 `inject: ['document']` 语义不变；`renderAttachmentPages` / `understandAttachment` / `extractAttachmentText` 的属主限定读、派生材料二次校验、32 条有界 memo 与 `office-inspect-v2` 缓存摘要规则逐字保留；`close()` 先等在途调用结束后再释放有界 `ComputeHost`，`released` 供授权活性判断。
- 引擎留在原包：`OfficeService`、`FORMATS`、`ComputeHost`、附件文本与理解解析仍在 `@keeco/office` / `@keeco/office-kernel`；模块只拥有 Cordis 宿主、执行器投影与会话面，格式引擎与驱动隔离不变。
- 组合入口改名：`apiProfile`、`workerProfile`、`officeScopeProfile`、`officeRegistration` 与 `app.ts` 的 `composition.mount` 的 entry 名由 `@keeco/office` 改为 `@keeco/plugins/builtin/office`（与 knowledge/directory 一致）。`packageNameOf()` 对 entry 名做 workspace 包解析：改名后发布/恢复 pin 覆盖的是真正持有实现的 `packages/plugins`，而不是已不含插件的 `packages/office`；Cordis 插件身份（`name: 'keeco-office'`）、安装 ID `deployment:keeco.office.office`、能力 ID 与持久化数据均不变。
- 旧实现删除：`packages/office/src/plugin.ts`、`packages/execution-plane/src/office.ts` 及两包 index 的对应导出；`collaboration-office.ts`、`session-artifacts.ts`、`session-approval-policy.ts` 改指模块入口。
- 消费者改指模块入口：`packages/plugins/src/composition/rows.ts`、`packages/execution-plane/src/{worker,session-attachment-reader}.ts`、`apps/api/src/{app,office-invoker}.ts`；测试与夹具 `tests/{core-capability-plugins,person-document-execution.pg,api-office-http,office-execution,p12-office-ownership}.test.ts`、`tests/office/{office-cordis-plugin,attachment-text}.test.ts`、`tests/helpers/{cordis-office-mount,retired-execution/collaboration-resource-projection}.ts` 同步改指；`ComputeHost`、`OfficeService`、`AttachmentsPort`、`OfficeInvocationContext`、`attachmentTextFromInspection` 等引擎符号仍从 `@keeco/office` 导入。
- 目录：`office`（17 = 16 项 `office.*` + `session.office`）改为 `migrated` 并附显式能力 ID，现共 17 个模块、146 项操作，与 146 项基线相等；`pending` 行清零，`pendingBuiltinModules()` 返回空集，`builtin_module_not_migrated:*` 不再有生产者（状态类型与查询函数作为台账形状保留）。
- 依赖：`@keeco/plugins` 新增 `@keeco/document` 依赖、project reference 与 lock 条目；`@keeco/document` 只依赖 ids/cordis/pg，不依赖 plugins 或 execution-plane，未新增循环。
- 测试：`tests/plugins-builtin-modules.test.ts` 迁移清单加入 `office` 并区分其 owner（模块 + `packages/office` 引擎），新增 16 项 `office.*` 能力顺序 + 单一 `session.office`、`isOfficeOperation` 边界、pinned 安装身份与插件键、`OfficeHost` Cordis 注册（`released` 在 fiber 释放后置真）断言。

## 接手收口（2026-10-17）

前面各批次是原迁移记录，不能作为最终验收结论。后续审查发现发布子路径、服务实例、生命周期、新增测试以及真实目录缺项的问题，现按以下结构收口：

- 模块专属服务、引擎、驱动、Creator/Optimizer 的实际代码已归入 `packages/plugins/src/builtin`，共 23 个内部编译单元；原目录没有保留第二份源码或转发软链接。公开入口使用 builtin 子路径，内部私有包身份为依赖边界与历史恢复保留。详细目录见 `packages/plugins/README.md`。
- 这是对“单模块可内部细分”的具体实现：没有把所有业务压成一个 TypeScript 编译单元。底层组件可依赖中立内部契约，而不用反向加载全部插件；Cordis、受信执行、存储、身份和协议仍是通用底座。
- API/Worker 共享 `createBusinessToolContributions`、`mountBusinessCapabilities`；基础工具组合由 `createCoreToolContributions` 提供。NativeAgentTools 保留受信调度与权限检查，各模块工具由 Cordis 子 Fiber 管理。知识库、通讯录直接使用其服务插件拥有的工具。
- 两层及更深子路径贯通可信归档与恢复，恢复读取归档内 exports；归档扫描覆盖模块内部 workspace，旧顶层、development-runtime 归档仍可恢复。
- 实际 API 核验发现原迁移漏装配 13 项项目材料、项目会话、Git、文件和命令操作，已补齐；验收入口增加基线逐项对照。
- 本次不修改能力 ID、用户授权语义、任务绑定选择、数据 ID 或历史发布记录。宿主的执行调度与会话授权适配继续留在 execution-plane；插件业务实现和工具组合在 plugins 中。

验证与限制以 `docs/reviews/2026-10-17-plugin-migration-takeover.md` 为准，不将全仓并行研发中的其他修改视为本轮已验收范围。
