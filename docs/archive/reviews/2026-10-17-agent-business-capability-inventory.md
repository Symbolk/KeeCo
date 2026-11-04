# KeeCo 业务能力与智能体接通盘点

> 盘点后的实际进展见 [统一系统能力实施与验收](2026-10-17-unified-system-capabilities-implementation.md)：当前动态目录 127 项，Agent／Skill／Workflow 和浏览器已纳入统一权限。下表保留最初盘点基线，不能当作最新未接通清单。

日期：2026-10-17。性质：当前工作区源码盘点，包含未提交改动；不是部署验收报告。

对应方案：[内部智能体业务能力支撑设计](../plans/2026-10-17-agent-friendly-business-capabilities-design.md)。

补充核对：[内置工具集与内部 MCP 统一设计](../plans/2026-10-17-builtin-agent-tools-mcp-design.md)。Agent／Skill Creator 和 Optimizer 已有共用定义及 MCP 工厂；Workflow／Plugin 的旧 authoring 契约不能等同当前服务端已注册。原生装配与 MCP 工厂是现状分类；目标统一为工具定义、注册、MCP 接口及受信调用机制，不保留两套新增能力接入方式。

权限补充：[系统能力授权与会话权限统一设计](../plans/2026-10-17-capability-authorization-design.md)。现有 AgentGrant 安装／可见性和运行审批不能代表完整的用户能力授权中心；用户主动授权、会话“以后都允许”、企业成员使用与委托上限仍为待实施闭环。具体源码事实见该文第二节。

## 1. 结论

KeeCo 已有丰富的业务服务、应用页面和执行基础设施，但业务服务向智能体开放的程度不均衡。当前较强的是当前任务内的执行能力：文档操作、项目文件、记忆、工具调用，以及部分技能和智能体创建。主要缺口是跨业务对象的自主发现、关系查询和业务操作：找人、找团队、主动找知识库、查站内资源、组织协作、管理已有自动化、发现和使用整个供应链。

用户进一步明确：知识库不应要求用户先选择。智能体应根据任务，自主发现并检索其权限范围内的合适资源；手动选择只是缩小范围或指定重点。该原则适用于全系统相关业务能力。

范围澄清：本盘点服务于 KeeCo 内部智能体使用内部业务能力。表中 MCP、外部连接和渠道是现有系统能力及内部消费路径的事实，不表示需要建设面向外部调用方的开放平台或 MCP 服务。

本轮发现不能概括成“没有工具发现机制”。现有 `agent.capabilities`、原生工具贡献、Cordis session 组合、MCP 接入、执行绑定和领域权限提供了基础。缺的是各业务域完整、可检索、可组合的智能体接口，以及这些接口在不同入口的一致装配。

## 2. 范围与证据等级

盘点基线为分支 `test`、HEAD `be623cfd7c2236cd5097035f4591b29a49d86811` 上的工作区文件。盘点期间存在大量既有未提交修改，不能用该提交单独重现本报告；主要证据文件的读取快照见 [source manifest](evidence/2026-10-17-agent-business-capabilities/sources.json)。

检查范围：`apps/api/src` 业务路由和装配，`apps/cli/src/worker.ts`，`packages/execution-plane`，相关领域包、原生工具与插件适配，以及现有测试和设计文档。反向检查业务 API 和正向检查模型工具入口，避免只统计工具名称。没有读取业务数据库、账号配置或真实文档，没有运行共享环境验收或调用真实模型。

| 标记       | 本报告含义                                                                       |
| ---------- | -------------------------------------------------------------------------------- |
| 接通       | 找到模型工具、领域调用和装配代码；只针对表中列出的动作，不代表整个业务域全部开放 |
| 部分       | 有局部工具、上下文注入、特定入口或间接执行；不能完成整个自然语言业务闭环         |
| 未接通     | 已有业务实现，在本轮检查的内置工具及贡献路径中未找到对应通用入口                 |
| 需核实底层 | 某些页面或接口存在，但不能证明它执行了所宣称的业务操作                           |

以上均为静态证据。“接通”不保证当前安装、配置、授权或真实模型选择成功；“未接通”不排除用户额外安装的外部 MCP 提供类似能力。测试文件存在只作为后续验证入口，不计为本轮通过。

## 3. 业务能力接通矩阵

表内路径指向工作区源码；缺口以具体动作描述，不将一个已接入工具代表整个业务域。

### 3.1 人、组织与协作

| 编号 | 业务能力与已有基础                               | 智能体现状                                                                                          | 缺口与下一步                                                                                                          | 源码证据                                                                                                                                                                                                                           |
| ---- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B01  | 统一账号、账号参与的企业／团队、退出关系         | 未接通通用自我身份与资源关系查询；运行上下文携带执行身份                                            | 提供当前账号及可访问资源关系的安全投影；解析 accountId，不让模型猜 userId 或切换空间                                  | [account-contexts](../../apps/api/src/account-contexts.ts)、[account-identity](../../packages/identity/src/account-identity.ts)                                                                                                    |
| B02  | 企业成员目录、组织团队、成员姓名／邮箱／状态     | 未接通找人、查部门／团队入口                                                                        | 建立非管理型通讯录查询；同名消歧、分页、字段可见性和权威账号解析                                                      | [organization-directory](../../apps/api/src/organization-directory.ts)、[admin-surfaces](../../apps/api/src/admin-surfaces.ts)                                                                                                     |
| B03  | 团队创建、成员、邀请、角色和移除                 | 未接通普通业务工具                                                                                  | 区分组织下的团队与独立团队成员关系；查询优先，邀请与角色变更复用 owner 命令                                           | [team-spaces API](../../apps/api/src/team-spaces.ts)、[service](../../packages/identity/src/team-spaces.ts)                                                                                                                        |
| B04  | 会话、历史、项目关联、打开／新建去向             | 部分：`intent.suggest` 提供去向建议；`session.title` 改标题；项目内有会话搜索                       | 缺通用授权会话目录和跨会话内容检索工具；导航建议不等于读取目标正文或开始执行                                          | [intent-router](../../packages/intent-router/src/index.ts)、[native tools](../../packages/execution-plane/src/native-agent-tools.ts)                                                                                               |
| B05  | 会话成员、邀请／撤销／离开、分支与采纳、定向提问 | 部分：`session.question`、`session.delegate`、`session.delegations` 已接；成员／分支管理主要是 HTTP | 子智能体委派不等于邀请真人；补成员查询、明确对象的协作操作及历史可见性检查                                            | [session-members](../../apps/api/src/session-members.ts)、[native tools](../../packages/execution-plane/src/native-agent-tools.ts)                                                                                                 |
| B06  | 项目创建／更新、会话组织、固定版本资料           | 部分：`project.material.read`、`project.sessions.search` 和项目上下文；创建可通过路由建议交接       | 缺统一项目发现／详情／更新／资料组织工具；现有项目实现以 owner 查询为主，不能凭产品称谓假设有完整项目角色／负责人模型 | [projects API](../../apps/api/src/projects.ts)、[project tools](../../packages/execution-plane/src/project-tools.ts)、[projects owner](../../packages/session/src/projects-pg.ts)                                                  |
| B07  | 项目文件读写、搜索、进程与 Git                   | 接通这些动作：`project.files.*`、`project.process.run`、`project.git.*`                             | 局限于关联项目和宿主配置；不是所有个人文件目录的通用工具，也不能作为绕过业务接口的万能通道                            | [native tools](../../packages/execution-plane/src/native-agent-tools.ts)、[file adapter](../../packages/execution-plane/src/project-file-tools.ts)、[process adapter](../../packages/execution-plane/src/project-process-tools.ts) |

### 3.2 知识、文件与个人积累

| 编号 | 业务能力与已有基础                                       | 智能体现状                                                                                 | 缺口与下一步                                                                                                       | 源码证据                                                                                                                                                                                                                                       |
| ---- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B08  | 知识库目录、文档、分块、摄入与检索                       | 部分：用户传入 `knowledgeBaseIds` 后，Session 调用检索并注入结果；工作流存在配置化检索节点 | 首要缺口：无须先选库的自主发现、跨授权库检索、命中来源读取和后续追查；不是再加一个选择器                           | [knowledge service](../../packages/knowledge/src/service.ts)、[API](../../apps/api/src/knowledge.ts)、[session-run-port](../../packages/execution-plane/src/session-run-port.ts)、[graph plan](../../packages/agent-runtime/src/graph/plan.ts) |
| B09  | Word／Excel／PPT／PDF 等文档读取、编辑、生成、导出、版本 | 接通已声明操作：`session.office` 与 Office 工具；实际格式能力需查询 `capabilities`         | 会处理已知文档，不等于能在全部可访问文件中找到目标；格式保真、选区权限和各操作动态质量未在本轮验证                 | [Office definitions](../../packages/office/src/tools.ts)、[Office session plugin](../../packages/office/src/plugin.ts)、[execution target](../../packages/execution-plane/src/collaboration-office.ts)                                         |
| B10  | 我的文件、目录、移动／重命名／回收等文件组织             | 部分：会话附件及已关联资源可读／关联；通用文件目录操作未接通                               | 补个人文件及授权共享文件发现、读取和组织；与项目文件明确区分                                                       | [files](../../apps/api/src/files.ts)、[file operations](../../apps/api/src/file-operations.ts)、[native tools](../../packages/execution-plane/src/native-agent-tools.ts)                                                                       |
| B11  | 文档人机协作、批注与提案审阅                             | 部分：Office 有提案、确认／拒绝、选区等契约；文档协作 API 另有批注操作                     | 不把 Office 编辑认定为全部批注／协作者功能已开放；逐操作补齐并保留真人审阅事实                                     | [document-collaboration](../../apps/api/src/document-collaboration.ts)、[Office tools](../../packages/office/src/tools.ts)、[document context](../../packages/execution-plane/src/session-document-context.ts)                                 |
| B12  | 个人／项目等记忆及治理                                   | 接通当前授权记忆的 `memory.read`、`memory.write`，含遗忘参数和上下文注入                   | 历史、作用域管理等仍需逐项投影；不得把全部个人记忆加入共享搜索或企业输出                                           | [native tools](../../packages/execution-plane/src/native-agent-tools.ts)、[memory API](../../apps/api/src/core-memory.ts)、[core provider](../../packages/execution-plane/src/core-memory-provider.ts)                                         |
| B13  | 跨文件、知识、会话、能力等站内搜索                       | 未接通对应模型搜索工具；已有 `/api/v1/search/query`                                        | 可复用入口形态，但当前 SQL 分别读业务表且按 tenant/user 过滤；需复核归属、回收状态、历史权限，不直接升级成全域权威 | [workspace-search](../../apps/api/src/workspace-search.ts)                                                                                                                                                                                     |
| B14  | 标签与资源分类                                           | 未接通通用查询／变更入口                                                                   | 提供受权标签与关系查询，标签不能授予资源访问权限                                                                   | [tags API](../../apps/api/src/tags.ts)、[tags plugin](../../packages/tags/src/plugin.ts)                                                                                                                                                       |
| B15  | 精华、推荐、会话反馈                                     | 部分内部链路／业务 API；未找到通用管理工具                                                 | 支持按任务查可访问精华和反馈；用户评价不可由智能体伪造，推荐结果也不是执行授权                                     | [highlights](../../apps/api/src/highlights.ts)、[recommendations](../../apps/api/src/session-recommendations.ts)、[feedback](../../apps/api/src/session-feedback.ts)                                                                           |

### 3.3 智能体、技能、插件和工作流供应链

| 编号 | 业务能力与已有基础                       | 智能体现状                                                                                    | 缺口与下一步                                                                                                       | 源码证据                                                                                                                                                                                                                                       |
| ---- | ---------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B16  | 工具发现、绑定、执行回执                 | 接通：`agent.capabilities` 查询本 Run 已绑定工具，后续轮次装入定义                            | 关键词发现不等于业务对象发现；无全系统产品能力与不可用原因查询；已发布 Agent 与普通会话的发现策略不同              | [tool-discovery](../../packages/execution-plane/src/tool-discovery.ts)、[native tools](../../packages/execution-plane/src/native-agent-tools.ts)、[run service](../../packages/agent-runtime/src/service.ts)                                   |
| B17  | 技能读取、草稿、版本、创建与个人发布     | 部分：`skill.read`、`skill_creator_*`，以及条件装配的 `skills-admin.*`                        | 技能中心外部来源检索／获取与全生命周期尚非统一工具；API 与 Worker 的低层管理工具装配存在差异需验证                 | [creator tools](../../packages/execution-plane/src/creator-tools.ts)、[native tools](../../packages/execution-plane/src/native-agent-tools.ts)、[skill hub](../../apps/api/src/skill-hub.ts)                                                   |
| B18  | 智能体目录、草稿、候选、发布、安装与授权 | 部分：`agent_creator_*`、定时任务目录、已发布 Agent 执行                                      | Creator 目录偏个人创作；不是完整 AgentCatalog／AgentGrant 查询与生命周期工具。需支持先找现有能力，再决定使用或创建 | [creator platform](../../packages/execution-plane/src/creator-platform.ts)、[agent-center](../../apps/api/src/agent-center.ts)、[agent-lifecycle](../../apps/api/src/agent-lifecycle.ts)                                                       |
| B19  | 评测、优化、候选与采用                   | 部分：`skill_optimize_*`、`agent_optimize_*` 提供目录／读取／需求／配置；存在技能低层评测工具 | 高层优化工具不能代替用户启动付费实验或确认采用；不同工具路径的确认与预算语义需一致验证                             | [optimization tools](../../packages/execution-plane/src/optimization-tools.ts)、[optimization platform](../../packages/execution-plane/src/optimization-platform.ts)、[native tools](../../packages/execution-plane/src/native-agent-tools.ts) |
| B20  | Cordis 插件工具、MCP、会话组合与安装治理 | 部分：已安装且获准的实际工具可投影执行；插件管理主要是 UI/API                                 | 会用插件不等于会发现、安装、配置、升级插件；补供应链目录与变更准备，保持现有安装／治理 owner                       | [session plugins](../../packages/execution-plane/src/harness/session-plugins.ts)、[standard MCP catalog](../../apps/api/src/standard-mcp-catalog.ts)、[market lifecycle](../../apps/api/src/plugin-market-lifecycle.ts)                        |
| B21  | 工作流定义、候选、发布、调试和图执行     | 部分：图运行基础设施与特定 Agent 路径可执行；未找到通用工作流发现／创建／运行管理工具         | 不能将图执行引擎等同自然语言工作流管理；Creator 当前明确 `workflow: false`                                         | [workflows](../../apps/api/src/workflows.ts)、[workflow runtime](../../packages/execution-plane/src/harness/workflow-runtime.ts)、[creator catalog](../../packages/execution-plane/src/creator-platform.ts)                                    |
| B22  | 自动化／定时任务与运行结果               | 部分：`automation.catalog/list/create` 已接通                                                 | 缺工具化更新、启停、删除、运行明细与结果读取；当前创作端口明确不做外部通知                                         | [automation creator](../../packages/automation/src/creator.ts)、[adapter](../../packages/execution-plane/src/session-automation-tools.ts)、[API](../../apps/api/src/automations.ts)                                                            |
| B23  | 会话持久目标、唤醒和控制                 | 部分：宿主有目标 API 与延续机制，未找到对应模型管理工具                                       | `agent.plan` 是当前请求进度，不等于持久目标；补查询／控制时保留创建与停止语义                                      | [session goals](../../apps/api/src/session-goals.ts)、[native tools](../../packages/execution-plane/src/native-agent-tools.ts)                                                                                                                 |

### 3.4 外部能力、交互与治理

| 编号 | 业务能力与已有基础                           | 智能体现状                                                                              | 缺口与下一步                                                                           | 源码证据                                                                                                                                                                                                            |
| ---- | -------------------------------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B24  | 模型路由、媒体、向量、提供方与个人用量       | 部分：运行模型调用、`session.model.media/embed`，Creator 可查获准模型；后台配置另有 API | 补任务所需模型能力与配额状态的非秘密查询；模型调用不等于允许改网关或读取密钥           | [native tools](../../packages/execution-plane/src/native-agent-tools.ts)、[model catalog](../../apps/api/src/model-catalog.ts)、[usage](../../apps/api/src/usage-statistics.ts)                                     |
| B25  | 网页检索／获取与研究报告                     | 接通条件配置的 `web.search/fetch`；发布研究配置可用 `research.fetch/report.html`        | 普通会话与限定研究 Agent 工具不同；来源、预算和外网权限仍按既有契约                    | [native tools](../../packages/execution-plane/src/native-agent-tools.ts)、[research tools](../../packages/execution-plane/src/research-tools.ts)、[reports](../../apps/api/src/reports.ts)                          |
| B26  | 连接器、凭据、外部 MCP／A2A／ACP             | 部分：执行、连接和协议适配基础已存在                                                    | 缺统一可用连接发现与配置引导；协议接入不保证某个外部系统已连接，不向模型交付凭据原文   | [connectors API](../../apps/api/src/connectors.ts)、[credential owner](../../packages/credentials/src/connectors.ts)、[worker](../../packages/execution-plane/src/worker.ts)                                        |
| B27  | 渠道消息接入与回复，通知中心                 | 部分：渠道入站／出站链路与通知 API；未找到通用查通知、按指定收件人发送的内置工具        | 自动回复原渠道不等于主动给任意人发消息；找人和联系人的授权、对象解析、回执分开         | [channel conversations](../../apps/api/src/channel-conversations.ts)、[delivery](../../apps/api/src/channel-delivery.ts)、[notifications](../../apps/api/src/notifications.ts)                                      |
| B28  | GenUI、问题、成果与交互面                    | 接通 `genui.catalog/publish`、`session.prompt/question/surface.publish`、资源交付       | 交互表面不自带业务权限；继续使用宿主验证动作，不用任意 URL 或前端代码代替业务接线      | [native tools](../../packages/execution-plane/src/native-agent-tools.ts)、[GenUI API](../../apps/api/src/genui.ts)                                                                                                  |
| B29  | 用量、预算、配额、审计与追踪                 | 部分：执行期约束已消费；未找到面向用户的通用费用／预算／审计查询工具                    | 提供本人用量、失败原因和有权审计；不能把平台管理数据暴露给普通会话                     | [usage statistics](../../apps/api/src/usage-statistics.ts)、[quota API](../../apps/api/src/account-quotas.ts)、[traces](../../apps/api/src/traces.ts)                                                               |
| B30  | 运维、Sandbox、运行实例与容量操作            | 需核实底层；部分读接口存在，`ops.ts` 部分 action 仅记录审计并返回 accepted              | 未发现通用治理工具；实际处置未接通的操作不能包装成“可执行能力”                         | [ops](../../apps/api/src/ops.ts)、[sandboxes](../../apps/api/src/sandboxes.ts)、[menu](../../src/client/shared/menu/registry.ts)                                                                                    |
| B31  | 企业认证、目录同步、服务账号、品牌与管理配置 | 未接通通用智能体管理工具；HTTP 与后台实现存在                                           | 应提供可解释状态和适当管理接口，但不默认开放敏感变更；保留认证证明、密钥库和管理员控制 | [enterprise auth](../../apps/api/src/enterprise-auth.ts)、[org sync](../../apps/api/src/org-sync-source.ts)、[service accounts](../../apps/api/src/service-accounts.ts)、[branding](../../apps/api/src/branding.ts) |
| B32  | 历史事项／旧业务入口、导入与转换             | 部分保留读取／导入／转换 API，未发现统一智能体投影                                      | 先识别当前 owner 与历史兼容边界；不复活已退役的事项调度、旧记忆服务或旧业务命名        | [matter history](../../apps/api/src/matter-history.ts)、[imports](../../apps/api/src/imports.ts)、[conversion](../../apps/api/src/conversion.ts)                                                                    |

## 4. 关键断点与源码依据

### 4.1 “服务存在 → 模型可以用”之间有多个独立环节

现有链路是：领域服务 → 工具定义／贡献 → 宿主装配 → 准入与执行绑定 → 模型定义投影 → 调用时复核 → 领域回执。只增加提示词或在插件列表展示基础服务，不能补齐前面缺失的环节。

`packages/execution-plane/src/harness/session-plugins.ts` 使用私有工具注册表与 `SessionCapabilities` 投影，刻意避免装配一个服务就把内部全部操作暴露给模型。该边界应保留，各业务域需明确提供模型接口。

### 4.2 发现机制存在，但发现范围与业务语义不足

`agent.capabilities` 根据 Run 的 `binding.tools` 过滤；没有参数时返回工具名和版本，关键词匹配在 `tool-discovery.ts` 中按名称、说明和 schema 计分。它不会搜索成员、知识库或文档，也不会发现尚未注册的业务动作。

`agent-runtime/src/service.ts` 的初始化对普通非已发布 Agent 启用按需工具发现；发布 Agent 保留显式执行契约。新设计应统一业务描述和可用性解释，而不是强行把所有入口改成相同授权集合。

### 4.3 知识库目前以“先选后检索”为主要会话入口

`session-run-port.ts` 仅在 `input.knowledgeBaseIds?.length` 时通过 `options.knowledge.retrieve` 检索。API 装配了知识端口；[CLI Worker](../../apps/cli/src/worker.ts) 的 `afterWorkerRunPass` 也在配置存在时装配知识端口，不能因为 execution-plane Worker 本文件没有相同初始化就断言 Worker 全部缺失。

现有 `KnowledgeService.list` 依赖单 tenant 与 `self/tenant` scope，`retrieve` 针对一个 base；成员真实性和认证来源不能只靠模型提交 actor 字段。自主检索需要受信主体解析、跨可访问范围候选发现、分页／检索预算和逐源复核，不能简单对管理列表循环取全文。

### 4.4 供应链创作端口比底层供应链窄

`creator-platform.ts` 的 catalog 明确返回 `instructionSkills: true`、`agentSkillDependencies: true`、`agentRevision: true`，同时 `plugins/sandbox/workflow/webSearch: false`。不能向用户宣称 Creator 已经能够自动组合任意已安装插件和工作流。

`skills-admin.*` 在 API 经 `skillsAdmin` 条件注入；本轮未在 Worker 普通原生构造或 owner capability 构造找到同等注入。它属于需要入口一致性验证的具体缺口，不能用 Creator 已装配代替低层工具一致性证明。

### 4.5 入口限制会影响“明明有工具却用不了”

`session-run-port.ts` 对交心使用 `h2hAllows`；普通无 Agent 运行在有文档引用时存在只请求 `session.office` 的分支；继承执行使用已有绑定。应验证后续合并和能力投影的实际结果，不能仅根据全局注册表判断最终可用性。

交心保持交流／记忆／能力说明／路由边界合理；文档相关任务是否意外失去知识检索或找人能力，需要在新方案里按对象选区授权与业务查询能力分别处理。不能通过给 Office 选区任务完整文件读权限解决。

### 4.6 关系与身份不是一套通用模型

组织成员目录返回 `identity_users.id`；独立团队服务通过 `identity_account_memberships` 解析账号，但成员视图仍返回成员 ID；项目当前有 owner 与会话／资料关系。需要把账号、成员、团队、项目参与者的真实关系显式呈现，不能把成员 ID 改名为 accountId，也不能将项目 owner 推断为所有问题的业务负责人。

### 4.7 页面齐全或响应 accepted，不证明动作完成

`ops.ts` 的容量／运行事件 action handler 记录 `ops_audit_trail` 并返回 accepted，未在该 handler 中执行容量调整或运行处置。界面中也有 pending 项。此类能力应先补实际 owner 命令和结果对账，再开放执行工具。

## 5. 后续验证基线

现有可复用测试入口包括：`tests/on-demand-tools.test.ts`、`tests/native-agent-tools.test.ts`、`tests/unified-session-capabilities.test.ts`、`tests/session-worker-capabilities.pg.test.ts`、`tests/project-tools.test.ts`、`tests/api-knowledge.test.ts`、`tests/workspace-search.test.ts`、`tests/session-automation-tools.test.ts`、`tests/conversational-creators.test.ts`、`tests/conversational-optimizers.test.ts`。

本轮不修改实现，不运行这些测试冒充端到端能力验收。实施验收按 [隔离入口约定](../../scripts/acceptance/README.md) 使用独立测试数据库、临时 schema、独立附件目录和 cookie 并清理。静态接线、确定性业务闭环、真实模型任务完成率分别记录。
