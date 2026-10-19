# 146 项系统能力：提供方与实际插件核对

核对日期：2026-10-17。目录采集时间：2026-10-17T09:13:45.945Z。

## 核对结论

- 当前代码在独立 TEST 数据库、临时 schema、临时附件目录和专用 cookie 中启动真实 API，返回 **146 项能力、18 个提供方标识**；146 项都有归属标记。
- **142 项已注册；电脑 4 项未注册**，只有不可用声明。注册成功不等于已获授权、运行环境就绪或每项操作均已完成真实调用验收。
- **18 个提供方不等于 18 个独立插件。** `builtinCapabilityProvider` 根据名称/展示字段做归属，`capabilityPlugins` 按此分组；`registerCapabilityPlugin` 注册工具和目录，并没有为每组创建独立的 Cordis 插件、安装记录或版本。
- **本文“独立交互插件”还不等于 Cordis 插件。** 浏览器、电脑目前由 `defineBrowserUsePlugin` / `defineComputerUsePlugin` 返回带 `service`、`registerTools`、`close` 的组合对象，API 手工装配和清理；尚未以 Cordis `Plugin.Object` / `Service` 形式提供 `ctx.browser` / `ctx.computer`。这两项 ctx 名称仅是统一设计建议。网页搜索则已经通过 Cordis `WebSearchHost extends Service` 提供 `ctx.websearch`。后续应明确区分插件名称、真正的 Cordis 生命周期和对智能体开放的工具。
- 实际装配：**115 项经 keeco-native-agent-tools，16 项经 Office executor，1 项经会话 Office target，10 项经 browser-use；另有 computer-use 的 4 项未启用声明。** 共 146 项。
- 该快照未安装第三方 MCP，所以这 146 项不含动态 MCP 安装的新增操作。多个安装同名工具的选择另走已实现的账号/任务绑定机制，不增加重复的逻辑操作。
- 本次检查核对目录、注册路径与业务处理函数；没有执行 146 个业务操作，不向日常数据库写测试实体。隔离资源已清理。

## 提供方汇总

| 目录提供方                                      | 项数 | 已注册 | 真正的插件或业务所有者                                                                                    | 接入形态                       |
| ----------------------------------------------- | ---: | -----: | --------------------------------------------------------------------------------------------------------- | ------------------------------ |
| 会话与任务协作 · `@keeco/session-runtime`       |   17 |     17 | keeco-native-agent-tools；RunStore、@keeco/session、模型网关、GenUI 等会话服务                            | 内置核心工具桥                 |
| 交互界面 · `@keeco/genui`                       |    2 |      2 | @keeco/genui（keeco-genui）                                                                               | 业务插件经核心桥暴露           |
| 任务建议 · `@keeco/intent-router`               |    1 |      1 | @keeco/intent-router                                                                                      | 业务插件经核心桥暴露           |
| 会话管理 · `@keeco/session-management`          |   10 |     10 | WorkManagement → @keeco/session 的 PgSessionStore、PgSessionAdmission 等                                  | 内置业务服务桥                 |
| 办公文档 · `@keeco/office`                      |   17 |     17 | @keeco/office（keeco-office）                                                                             | 独立 Office 插件与两种受信适配 |
| 项目文件与执行环境 · `@keeco/project-workspace` |    7 |      7 | ProjectFileToolsAccess、ProjectProcessToolsAccess → 项目文件、工作目录与沙箱                              | 内置业务服务桥                 |
| 工作流 · `@keeco/workflow-authoring`            |    5 |      5 | authoringTools → @keeco/agent-platform 的 WorkflowAuthoringService                                        | 内置业务服务桥                 |
| 技能创作与管理 · `@keeco/skill-authoring`       |   28 |     28 | @keeco/skill-creator、@keeco/skill-optimizer、@keeco/skills                                               | 多个真实插件和服务的合并归属   |
| 智能体创作 · `@keeco/agent-authoring`           |   16 |     16 | @keeco/agent-creator、@keeco/agent-optimizer、@keeco/agent-platform                                       | 多个真实插件和服务的合并归属   |
| 浏览器 · `browser-use`                          |   10 |     10 | @keeco/browser-use → @keeco/browser-use-playwright                                                        | 独立交互插件                   |
| 知识库 · `@keeco/knowledge`                     |    3 |      3 | businessTools → @keeco/knowledge 的 KnowledgeService                                                      | 内置业务服务桥                 |
| 研究 · `@keeco/research`                        |    2 |      2 | ResearchTools → @keeco/websearch、@keeco/artifacts                                                        | 内置业务服务桥                 |
| 网页搜索 · `@keeco/websearch`                   |    2 |      2 | @keeco/websearch（keeco-websearch）                                                                       | 业务插件经核心桥暴露           |
| 自动化 · `@keeco/automation`                    |    3 |      3 | @keeco/automation（keeco-automation-creator）→ 会话自动化服务                                             | 业务插件经核心桥暴露           |
| 电脑 · `computer-use`                           |    4 |      0 | @keeco/computer-use → @keeco/computer-use-cua                                                             | 独立交互插件，当前未挂载       |
| 记忆 · `@keeco/memory`                          |    2 |      2 | @keeco/memory（KeeCoMem）→ CoreMemory                                                                     | 业务插件经核心桥暴露           |
| 通讯录 · `@keeco/identity-directory`            |    2 |      2 | businessTools → 统一账号/成员权限、identity_users 与 teams 数据                                           | 内置业务服务桥                 |
| 项目管理 · `@keeco/projects`                    |   15 |     15 | WorkManagement、ProjectToolsAccess、ProjectProcessToolsAccess → @keeco/session、@keeco/document、工作目录 | 内置业务服务桥                 |

## 需要继续收敛的地方

1. **提供方标识与真实插件身份未完全统一。** 9 个标识没有同名独立包：`@keeco/session-runtime`、`@keeco/session-management`、`@keeco/projects`、`@keeco/project-workspace`、`@keeco/workflow-authoring`、`@keeco/skill-authoring`、`@keeco/agent-authoring`、`@keeco/research`、`@keeco/identity-directory`。它们目前是能力贡献分组，不能当成已安装插件实例。浏览器/电脑标识则是其真实插件定义中的别名，不是这类虚拟业务包。
2. **核心聚合插件仍承接大量能力。** 项目、会话、通讯录、知识库、研究和工作流草稿等已有真实业务实现，但没有各自独立拥有工具注册、释放、版本和就绪检查的插件边界。已有业务插件的工具，也有经该聚合层注册的情况。
3. **目录归属与实际依赖不是一对一。** Office 有两种受信适配；智能体/技能分别聚合创作、优化、管理服务；会话提问依赖 GenUI，会话媒体依赖模型网关。不能仅凭前缀决定真实依赖或启停行为。
4. **已注册不代表当前可执行。** 除明确禁用的电脑 4 项外，`project.process.run` 和 4 项 `project.git.*` 还依赖配置项目工作目录；知识检索依赖索引/引擎，媒体与嵌入依赖模型，浏览器依赖获准连接和任务绑定。目录的 `registered` 字段没有覆盖这些就绪条件。
5. **后续应让业务插件显式声明工具归属和依赖，并拥有对应注册的释放。** 保留原能力 ID、业务服务、统一 ToolRuntime 和 ctx.approval；将“来源插件”“是否已注册”“当前缺少的使用条件”分别表达。目录别名不应被当作安装实例去做授权匹配。

关键证据：

- [提供方分组规则](../../packages/execution-plane/src/capability-plugins.ts)
- [统一注册实现](../../packages/execution-plane/src/harness/bootstrap.ts)
- [API 实际组合](../../apps/api/src/app.ts)
- [核心工具插件](../../packages/execution-plane/src/native-agent-tools.ts)

## 逐项能力清单

### 会话与任务协作（17 项）

目录标识：`@keeco/session-runtime`。实际承接：keeco-native-agent-tools；RunStore、@keeco/session、模型网关、GenUI 等会话服务。

17 项共用核心工具插件，并非单独的 @keeco/session-runtime 安装包。

代码：[native-agent-tools.ts](../../packages/execution-plane/src/native-agent-tools.ts)。

| KeeCo 能力标识            | 页面名称             | 实际承接方                              | 注册状态 |
| ------------------------- | -------------------- | --------------------------------------- | -------- |
| `agent.capabilities`      | 发现可用工具         | keeco-native-agent-tools / 会话运行服务 | 已注册   |
| `agent.finish`            | 完成任务并交付结果   | keeco-native-agent-tools / 会话运行服务 | 已注册   |
| `agent.plan`              | 制定与更新任务计划   | keeco-native-agent-tools / 会话运行服务 | 已注册   |
| `agent.result`            | 读取任务执行结果     | keeco-native-agent-tools / 会话运行服务 | 已注册   |
| `session.attachment.read` | 读取会话附件         | keeco-native-agent-tools / 会话运行服务 | 已注册   |
| `session.continuation`    | 推荐后续会话         | keeco-native-agent-tools / 会话运行服务 | 已注册   |
| `session.delegate`        | 分派协作子任务       | keeco-native-agent-tools / 会话运行服务 | 已注册   |
| `session.delegations`     | 查看协作任务进度     | keeco-native-agent-tools / 会话运行服务 | 已注册   |
| `session.evidence.read`   | 查阅历史操作依据     | keeco-native-agent-tools / 会话运行服务 | 已注册   |
| `session.model.embed`     | 使用向量模型         | keeco-native-agent-tools / 会话运行服务 | 已注册   |
| `session.model.media`     | 生成和处理多媒体     | keeco-native-agent-tools / 会话运行服务 | 已注册   |
| `session.prompt`          | 了解你的偏好与目标   | keeco-native-agent-tools / 会话运行服务 | 已注册   |
| `session.question`        | 向你提问与确认       | keeco-native-agent-tools / 会话运行服务 | 已注册   |
| `session.resource.link`   | 关联会话资料         | keeco-native-agent-tools / 会话运行服务 | 已注册   |
| `session.resource.read`   | 读取会话资料         | keeco-native-agent-tools / 会话运行服务 | 已注册   |
| `session.surface.publish` | 展示会话交互内容     | keeco-native-agent-tools / 会话运行服务 | 已注册   |
| `session.title`           | 自动整理当前会话名称 | keeco-native-agent-tools / 会话运行服务 | 已注册   |

### 交互界面（2 项）

目录标识：`@keeco/genui`。实际承接：@keeco/genui（keeco-genui）。

真实 GenUI 插件提供服务；2 项工具由核心工具插件注册。

代码：[index.ts](../../packages/genui/src/index.ts)、[native-agent-tools.ts](../../packages/execution-plane/src/native-agent-tools.ts)。

| KeeCo 能力标识  | 页面名称     | 实际承接方                  | 注册状态 |
| --------------- | ------------ | --------------------------- | -------- |
| `genui.catalog` | 查找交互组件 | @keeco/genui（keeco-genui） | 已注册   |
| `genui.publish` | 展示交互界面 | @keeco/genui（keeco-genui） | 已注册   |

### 任务建议（1 项）

目录标识：`@keeco/intent-router`。实际承接：@keeco/intent-router。

真实任务建议插件；intent.suggest 经核心工具插件调用。

代码：[index.ts](../../packages/intent-router/src/index.ts)、[native-agent-tools.ts](../../packages/execution-plane/src/native-agent-tools.ts)。

| KeeCo 能力标识   | 页面名称           | 实际承接方           | 注册状态 |
| ---------------- | ------------------ | -------------------- | -------- |
| `intent.suggest` | 推荐会话与项目入口 | @keeco/intent-router | 已注册   |

### 会话管理（10 项）

目录标识：`@keeco/session-management`。实际承接：WorkManagement → @keeco/session 的 PgSessionStore、PgSessionAdmission 等。

目录别名，不是独立安装包；复用会话业务服务。

代码：[work-management-tools.ts](../../packages/execution-plane/src/work-management-tools.ts)、[work-management.ts](../../packages/execution-plane/src/work-management.ts)。

| KeeCo 能力标识           | 页面名称           | 实际承接方                      | 注册状态 |
| ------------------------ | ------------------ | ------------------------------- | -------- |
| `session.archive`        | 归档会话           | WorkManagement → @keeco/session | 已注册   |
| `session.create`         | 创建会话           | WorkManagement → @keeco/session | 已注册   |
| `session.current`        | 查看当前会话与项目 | WorkManagement → @keeco/session | 已注册   |
| `session.messages.read`  | 读取会话记录       | WorkManagement → @keeco/session | 已注册   |
| `session.project.assign` | 整理会话所属项目   | WorkManagement → @keeco/session | 已注册   |
| `session.read`           | 查看会话信息       | WorkManagement → @keeco/session | 已注册   |
| `session.restore`        | 恢复会话           | WorkManagement → @keeco/session | 已注册   |
| `session.search`         | 查找会话           | WorkManagement → @keeco/session | 已注册   |
| `session.status`         | 查看会话任务进度   | WorkManagement → @keeco/session | 已注册   |
| `session.update`         | 修改会话名称       | WorkManagement → @keeco/session | 已注册   |

### 办公文档（17 项）

目录标识：`@keeco/office`。实际承接：@keeco/office（keeco-office）。

office.* 16 项由 Office executor 注册；session.office 1 项由会话 Office target 注册，最终均使用 Office 插件。

代码：[plugin.ts](../../packages/office/src/plugin.ts)、[office.ts](../../packages/execution-plane/src/office.ts)、[collaboration-office.ts](../../packages/execution-plane/src/collaboration-office.ts)。

| KeeCo 能力标识           | 页面名称             | 实际承接方                         | 注册状态 |
| ------------------------ | -------------------- | ---------------------------------- | -------- |
| `office.capabilities`    | 查看文档处理能力     | @keeco/office / Office executor    | 已注册   |
| `office.compose`         | 编排文档内容         | @keeco/office / Office executor    | 已注册   |
| `office.confirm`         | 确认文档修改方案     | @keeco/office / Office executor    | 已注册   |
| `office.create`          | 新建办公文档         | @keeco/office / Office executor    | 已注册   |
| `office.export`          | 导出办公文档         | @keeco/office / Office executor    | 已注册   |
| `office.generatepage`    | 生成文档页面         | @keeco/office / Office executor    | 已注册   |
| `office.inspect`         | 读取文档内容与结构   | @keeco/office / Office executor    | 已注册   |
| `office.listproposals`   | 查看文档修改方案     | @keeco/office / Office executor    | 已注册   |
| `office.open`            | 打开办公文档         | @keeco/office / Office executor    | 已注册   |
| `office.propose`         | 提出文档修改方案     | @keeco/office / Office executor    | 已注册   |
| `office.reject`          | 拒绝文档修改方案     | @keeco/office / Office executor    | 已注册   |
| `office.render`          | 预览文档页面         | @keeco/office / Office executor    | 已注册   |
| `office.startgeneration` | 开始生成文档         | @keeco/office / Office executor    | 已注册   |
| `office.transact`        | 编辑办公文档         | @keeco/office / Office executor    | 已注册   |
| `office.undo`            | 撤销文档修改         | @keeco/office / Office executor    | 已注册   |
| `office.updateoutline`   | 调整文档大纲         | @keeco/office / Office executor    | 已注册   |
| `session.office`         | 处理会话中的办公文档 | @keeco/office / 会话 Office target | 已注册   |

### 项目文件与执行环境（7 项）

目录标识：`@keeco/project-workspace`。实际承接：ProjectFileToolsAccess、ProjectProcessToolsAccess → 项目文件、工作目录与沙箱。

目录别名；6 项文件操作和 1 项执行命令，未形成独立插件安装包。

代码：[project-file-tools.ts](../../packages/execution-plane/src/project-file-tools.ts)、[project-process-tools.ts](../../packages/execution-plane/src/project-process-tools.ts)、[native-agent-tools.ts](../../packages/execution-plane/src/native-agent-tools.ts)。

| KeeCo 能力标识         | 页面名称     | 实际承接方                | 注册状态 |
| ---------------------- | ------------ | ------------------------- | -------- |
| `project.files.edit`   | 修改项目文件 | ProjectFileToolsAccess    | 已注册   |
| `project.files.list`   | 浏览项目文件 | ProjectFileToolsAccess    | 已注册   |
| `project.files.read`   | 读取项目文件 | ProjectFileToolsAccess    | 已注册   |
| `project.files.remove` | 删除项目文件 | ProjectFileToolsAccess    | 已注册   |
| `project.files.search` | 搜索项目内容 | ProjectFileToolsAccess    | 已注册   |
| `project.files.write`  | 保存项目文件 | ProjectFileToolsAccess    | 已注册   |
| `project.process.run`  | 执行项目命令 | ProjectProcessToolsAccess | 已注册   |

### 工作流（5 项）

目录标识：`@keeco/workflow-authoring`。实际承接：authoringTools → @keeco/agent-platform 的 WorkflowAuthoringService。

目录别名；5 项仅覆盖工作流草稿的查询、创建、更新、校验，不等同于运行和发布完整工作流。

代码：[authoring-tools.ts](../../packages/execution-plane/src/authoring-tools.ts)、[workflow-service.ts](../../packages/agent-platform/src/workflow-service.ts)。

| KeeCo 能力标识                    | 页面名称       | 实际承接方                                                         | 注册状态 |
| --------------------------------- | -------------- | ------------------------------------------------------------------ | -------- |
| `workflow-authoring.create`       | 创建工作流草稿 | authoringTools → @keeco/agent-platform 的 WorkflowAuthoringService | 已注册   |
| `workflow-authoring.list`         | 查找工作流草稿 | authoringTools → @keeco/agent-platform 的 WorkflowAuthoringService | 已注册   |
| `workflow-authoring.read`         | 读取工作流草稿 | authoringTools → @keeco/agent-platform 的 WorkflowAuthoringService | 已注册   |
| `workflow-authoring.update_draft` | 修改工作流草稿 | authoringTools → @keeco/agent-platform 的 WorkflowAuthoringService | 已注册   |
| `workflow-authoring.validate`     | 校验工作流草稿 | authoringTools → @keeco/agent-platform 的 WorkflowAuthoringService | 已注册   |

### 技能创作与管理（28 项）

目录标识：`@keeco/skill-authoring`。实际承接：@keeco/skill-creator、@keeco/skill-optimizer、@keeco/skills。

创作 7 项、优化配置 4 项、技能读取 1 项、技能管理 16 项；没有独立的 @keeco/skill-authoring 安装包。

代码：[creator-tools.ts](../../packages/execution-plane/src/creator-tools.ts)、[optimization-tools.ts](../../packages/execution-plane/src/optimization-tools.ts)、[native-agent-tools.ts](../../packages/execution-plane/src/native-agent-tools.ts)。

| KeeCo 能力标识                         | 页面名称            | 实际承接方                   | 注册状态 |
| -------------------------------------- | ------------------- | ---------------------------- | -------- |
| `skill.read`                           | 读取技能说明        | @keeco/skills / 技能读取服务 | 已注册   |
| `skill_creator_catalog`                | 技能 · 查找创建资源 | @keeco/skill-creator         | 已注册   |
| `skill_creator_create`                 | 技能 · 保存创建草稿 | @keeco/skill-creator         | 已注册   |
| `skill_creator_prepare_publication`    | 技能 · 准备发布确认 | @keeco/skill-creator         | 已注册   |
| `skill_creator_read`                   | 技能 · 查看创建进度 | @keeco/skill-creator         | 已注册   |
| `skill_creator_record_requirements`    | 技能 · 记录创建要求 | @keeco/skill-creator         | 已注册   |
| `skill_creator_revise`                 | 技能 · 修订创建草稿 | @keeco/skill-creator         | 已注册   |
| `skill_creator_test`                   | 技能 · 测试创建草稿 | @keeco/skill-creator         | 已注册   |
| `skill_optimize_catalog`               | 技能 · 查看优化资源 | @keeco/skill-optimizer       | 已注册   |
| `skill_optimize_configure`             | 技能 · 配置优化任务 | @keeco/skill-optimizer       | 已注册   |
| `skill_optimize_read`                  | 技能 · 查看优化进度 | @keeco/skill-optimizer       | 已注册   |
| `skill_optimize_record_requirements`   | 技能 · 记录优化要求 | @keeco/skill-optimizer       | 已注册   |
| `skills-admin.create_candidate`        | 创建技能候选版本    | @keeco/skills / SkillsAdmin  | 已注册   |
| `skills-admin.create_evaluation_suite` | 创建技能评测集      | @keeco/skills / SkillsAdmin  | 已注册   |
| `skills-admin.create_skill`            | 新建技能            | @keeco/skills / SkillsAdmin  | 已注册   |
| `skills-admin.evaluate_candidate`      | 评测技能候选版本    | @keeco/skills / SkillsAdmin  | 已注册   |
| `skills-admin.get_candidate`           | 读取技能候选版本    | @keeco/skills / SkillsAdmin  | 已注册   |
| `skills-admin.get_evaluation_suite`    | 读取技能评测集      | @keeco/skills / SkillsAdmin  | 已注册   |
| `skills-admin.get_optimization_report` | 查看技能优化报告    | @keeco/skills / SkillsAdmin  | 已注册   |
| `skills-admin.get_skill`               | 查看技能信息        | @keeco/skills / SkillsAdmin  | 已注册   |
| `skills-admin.get_skill_draft`         | 读取技能草稿        | @keeco/skills / SkillsAdmin  | 已注册   |
| `skills-admin.get_skill_revision`      | 读取技能历史版本    | @keeco/skills / SkillsAdmin  | 已注册   |
| `skills-admin.list_evaluation_reports` | 查看技能评测报告    | @keeco/skills / SkillsAdmin  | 已注册   |
| `skills-admin.list_skills`             | 查找技能            | @keeco/skills / SkillsAdmin  | 已注册   |
| `skills-admin.optimize_skill`          | 启动技能优化        | @keeco/skills / SkillsAdmin  | 已注册   |
| `skills-admin.request_skill_upgrade`   | 申请技能升级        | @keeco/skills / SkillsAdmin  | 已注册   |
| `skills-admin.save_skill_draft`        | 保存技能草稿        | @keeco/skills / SkillsAdmin  | 已注册   |
| `skills-admin.update_skill`            | 修改技能信息        | @keeco/skills / SkillsAdmin  | 已注册   |

### 智能体创作（16 项）

目录标识：`@keeco/agent-authoring`。实际承接：@keeco/agent-creator、@keeco/agent-optimizer、@keeco/agent-platform。

创作 7 项、优化配置 4 项、草稿管理 5 项；没有独立的 @keeco/agent-authoring 安装包。

代码：[creator-tools.ts](../../packages/execution-plane/src/creator-tools.ts)、[optimization-tools.ts](../../packages/execution-plane/src/optimization-tools.ts)、[authoring-tools.ts](../../packages/execution-plane/src/authoring-tools.ts)。

| KeeCo 能力标识                       | 页面名称              | 实际承接方                                    | 注册状态 |
| ------------------------------------ | --------------------- | --------------------------------------------- | -------- |
| `agent-authoring.create`             | 创建智能体草稿        | @keeco/agent-platform / AgentAuthoringService | 已注册   |
| `agent-authoring.list`               | 查找智能体草稿        | @keeco/agent-platform / AgentAuthoringService | 已注册   |
| `agent-authoring.read`               | 读取智能体草稿        | @keeco/agent-platform / AgentAuthoringService | 已注册   |
| `agent-authoring.update_draft`       | 修改智能体草稿        | @keeco/agent-platform / AgentAuthoringService | 已注册   |
| `agent-authoring.validate`           | 校验智能体草稿        | @keeco/agent-platform / AgentAuthoringService | 已注册   |
| `agent_creator_catalog`              | 智能体 · 查找创建资源 | @keeco/agent-creator                          | 已注册   |
| `agent_creator_create`               | 智能体 · 保存创建草稿 | @keeco/agent-creator                          | 已注册   |
| `agent_creator_prepare_publication`  | 智能体 · 准备发布确认 | @keeco/agent-creator                          | 已注册   |
| `agent_creator_read`                 | 智能体 · 查看创建进度 | @keeco/agent-creator                          | 已注册   |
| `agent_creator_record_requirements`  | 智能体 · 记录创建要求 | @keeco/agent-creator                          | 已注册   |
| `agent_creator_revise`               | 智能体 · 修订创建草稿 | @keeco/agent-creator                          | 已注册   |
| `agent_creator_test`                 | 智能体 · 测试创建草稿 | @keeco/agent-creator                          | 已注册   |
| `agent_optimize_catalog`             | 智能体 · 查看优化资源 | @keeco/agent-optimizer                        | 已注册   |
| `agent_optimize_configure`           | 智能体 · 配置优化任务 | @keeco/agent-optimizer                        | 已注册   |
| `agent_optimize_read`                | 智能体 · 查看优化进度 | @keeco/agent-optimizer                        | 已注册   |
| `agent_optimize_record_requirements` | 智能体 · 记录优化要求 | @keeco/agent-optimizer                        | 已注册   |

### 浏览器（10 项）

目录标识：`browser-use`。实际承接：@keeco/browser-use → @keeco/browser-use-playwright。

真实浏览器插件及驱动；本次隔离配置挂载 10 项。

代码：[plugin.ts](../../packages/browser-use/src/plugin.ts)。

| KeeCo 能力标识        | 页面名称            | 实际承接方                                         | 注册状态 |
| --------------------- | ------------------- | -------------------------------------------------- | -------- |
| `browser.act`         | 浏览器 · 操作网页   | @keeco/browser-use → @keeco/browser-use-playwright | 已注册   |
| `browser.close`       | 浏览器 · 关闭浏览器 | @keeco/browser-use → @keeco/browser-use-playwright | 已注册   |
| `browser.diagnostics` | 浏览器 · 诊断页面   | @keeco/browser-use → @keeco/browser-use-playwright | 已注册   |
| `browser.files`       | 浏览器 · 接收下载   | @keeco/browser-use → @keeco/browser-use-playwright | 已注册   |
| `browser.observe`     | 浏览器 · 查看页面   | @keeco/browser-use → @keeco/browser-use-playwright | 已注册   |
| `browser.open`        | 浏览器 · 打开网页   | @keeco/browser-use → @keeco/browser-use-playwright | 已注册   |
| `browser.read`        | 浏览器 · 读取网页   | @keeco/browser-use → @keeco/browser-use-playwright | 已注册   |
| `browser.tabs`        | 浏览器 · 管理标签页 | @keeco/browser-use → @keeco/browser-use-playwright | 已注册   |
| `browser.upload`      | 浏览器 · 上传附件   | @keeco/browser-use → @keeco/browser-use-playwright | 已注册   |
| `browser.wait`        | 浏览器 · 等待页面   | @keeco/browser-use → @keeco/browser-use-playwright | 已注册   |

### 知识库（3 项）

目录标识：`@keeco/knowledge`。实际承接：businessTools → @keeco/knowledge 的 KnowledgeService。

真实知识库服务包，但当前没有独立的知识库插件工厂；工具贡献挂在核心插件。

代码：[business-tools.ts](../../packages/execution-plane/src/business-tools.ts)、[service.ts](../../packages/knowledge/src/service.ts)。

| KeeCo 能力标识           | 页面名称     | 实际承接方                                           | 注册状态 |
| ------------------------ | ------------ | ---------------------------------------------------- | -------- |
| `knowledge.bases.search` | 查找知识库   | businessTools → @keeco/knowledge 的 KnowledgeService | 已注册   |
| `knowledge.search`       | 检索知识     | businessTools → @keeco/knowledge 的 KnowledgeService | 已注册   |
| `knowledge.sources.read` | 读取知识来源 | businessTools → @keeco/knowledge 的 KnowledgeService | 已注册   |

### 研究（2 项）

目录标识：`@keeco/research`。实际承接：ResearchTools → @keeco/websearch、@keeco/artifacts。

目录别名；研究网页读取和 HTML 报告，不是独立 @keeco/research 安装包。

代码：[research-tools.ts](../../packages/execution-plane/src/research-tools.ts)。

| KeeCo 能力标识   | 页面名称     | 实际承接方                       | 注册状态 |
| ---------------- | ------------ | -------------------------------- | -------- |
| `report.html`    | 生成网页报告 | ResearchTools → @keeco/artifacts | 已注册   |
| `research.fetch` | 收集研究资料 | ResearchTools → @keeco/websearch | 已注册   |

### 网页搜索（2 项）

目录标识：`@keeco/websearch`。实际承接：@keeco/websearch（keeco-websearch）。

真实网页搜索插件；2 项工具经核心桥调用 WebSearchService。

代码：[plugin.ts](../../packages/websearch/src/plugin.ts)、[native-agent-tools.ts](../../packages/execution-plane/src/native-agent-tools.ts)。

| KeeCo 能力标识 | 页面名称     | 实际承接方                          | 注册状态 |
| -------------- | ------------ | ----------------------------------- | -------- |
| `web.fetch`    | 读取网页内容 | @keeco/websearch（keeco-websearch） | 已注册   |
| `web.search`   | 搜索互联网   | @keeco/websearch（keeco-websearch） | 已注册   |

### 自动化（3 项）

目录标识：`@keeco/automation`。实际承接：@keeco/automation（keeco-automation-creator）→ 会话自动化服务。

真实自动化创作插件，当前开放目录、创建、列表 3 项。

代码：[creator.ts](../../packages/automation/src/creator.ts)、[session-automation-tools.ts](../../packages/execution-plane/src/session-automation-tools.ts)。

| KeeCo 能力标识       | 页面名称                 | 实际承接方                                                    | 注册状态 |
| -------------------- | ------------------------ | ------------------------------------------------------------- | -------- |
| `automation.catalog` | 查找可用于自动化的智能体 | @keeco/automation（keeco-automation-creator）→ 会话自动化服务 | 已注册   |
| `automation.create`  | 创建定时任务             | @keeco/automation（keeco-automation-creator）→ 会话自动化服务 | 已注册   |
| `automation.list`    | 查看定时任务             | @keeco/automation（keeco-automation-creator）→ 会话自动化服务 | 已注册   |

### 电脑（4 项）

目录标识：`computer-use`。实际承接：@keeco/computer-use → @keeco/computer-use-cua。

实现存在；本次未配置经校验的电脑驱动，4 项仅保留不可用声明。

代码：[plugin.ts](../../packages/computer-use/src/plugin.ts)。

| KeeCo 能力标识     | 页面名称       | 实际承接方                                    | 注册状态                                     |
| ------------------ | -------------- | --------------------------------------------- | -------------------------------------------- |
| `computer.act`     | 操作计算机     | @keeco/computer-use → @keeco/computer-use-cua | 未启用：计算机驱动尚未配置或未通过宿主校验。 |
| `computer.close`   | 结束计算机连接 | @keeco/computer-use → @keeco/computer-use-cua | 未启用：计算机驱动尚未配置或未通过宿主校验。 |
| `computer.observe` | 查看计算机屏幕 | @keeco/computer-use → @keeco/computer-use-cua | 未启用：计算机驱动尚未配置或未通过宿主校验。 |
| `computer.open`    | 连接计算机     | @keeco/computer-use → @keeco/computer-use-cua | 未启用：计算机驱动尚未配置或未通过宿主校验。 |

### 记忆（2 项）

目录标识：`@keeco/memory`。实际承接：@keeco/memory（KeeCoMem）→ CoreMemory。

真实记忆插件；读写经核心工具桥与中立记忆端口调用。

代码：[plugin.ts](../../packages/memory/src/plugin.ts)、[native-agent-tools.ts](../../packages/execution-plane/src/native-agent-tools.ts)。

| KeeCo 能力标识 | 页面名称         | 实际承接方                            | 注册状态 |
| -------------- | ---------------- | ------------------------------------- | -------- |
| `memory.read`  | 读取已保存的记忆 | @keeco/memory（KeeCoMem）→ CoreMemory | 已注册   |
| `memory.write` | 保存与更新记忆   | @keeco/memory（KeeCoMem）→ CoreMemory | 已注册   |

### 通讯录（2 项）

目录标识：`@keeco/identity-directory`。实际承接：businessTools → 统一账号/成员权限、identity_users 与 teams 数据。

目录别名；查人和查团队在 businessTools 中实现，当前没有独立通讯录插件包。

代码：[business-tools.ts](../../packages/execution-plane/src/business-tools.ts)。

| KeeCo 能力标识               | 页面名称 | 实际承接方                                                      | 注册状态 |
| ---------------------------- | -------- | --------------------------------------------------------------- | -------- |
| `organization.people.search` | 查找同事 | businessTools → 统一账号/成员权限、identity_users 与 teams 数据 | 已注册   |
| `organization.teams.search`  | 查找团队 | businessTools → 统一账号/成员权限、identity_users 与 teams 数据 | 已注册   |

### 项目管理（15 项）

目录标识：`@keeco/projects`。实际承接：WorkManagement、ProjectToolsAccess、ProjectProcessToolsAccess → @keeco/session、@keeco/document、工作目录。

目录别名；管理与材料 9 项、材料读取/项目会话查询 2 项、Git 4 项，共 15 项。

代码：[work-management-tools.ts](../../packages/execution-plane/src/work-management-tools.ts)、[work-management.ts](../../packages/execution-plane/src/work-management.ts)、[project-tools.ts](../../packages/execution-plane/src/project-tools.ts)、[project-process-tools.ts](../../packages/execution-plane/src/project-process-tools.ts)。

| KeeCo 能力标识             | 页面名称         | 实际承接方                      | 注册状态 |
| -------------------------- | ---------------- | ------------------------------- | -------- |
| `project.archive`          | 归档项目         | WorkManagement → @keeco/session | 已注册   |
| `project.create`           | 创建项目         | WorkManagement → @keeco/session | 已注册   |
| `project.git.commit`       | 提交项目代码     | ProjectProcessToolsAccess       | 已注册   |
| `project.git.diff`         | 查看代码变更     | ProjectProcessToolsAccess       | 已注册   |
| `project.git.log`          | 查看提交历史     | ProjectProcessToolsAccess       | 已注册   |
| `project.git.status`       | 查看代码状态     | ProjectProcessToolsAccess       | 已注册   |
| `project.material.read`    | 读取项目资料     | ProjectToolsAccess              | 已注册   |
| `project.materials.add`    | 添加项目资料     | WorkManagement → @keeco/session | 已注册   |
| `project.materials.list`   | 查看项目资料目录 | WorkManagement → @keeco/session | 已注册   |
| `project.materials.remove` | 移除项目资料关联 | WorkManagement → @keeco/session | 已注册   |
| `project.read`             | 查看项目详情     | WorkManagement → @keeco/session | 已注册   |
| `project.restore`          | 恢复项目         | WorkManagement → @keeco/session | 已注册   |
| `project.search`           | 查找项目         | WorkManagement → @keeco/session | 已注册   |
| `project.sessions.search`  | 查找项目会话     | ProjectToolsAccess              | 已注册   |
| `project.update`           | 修改项目信息     | WorkManagement → @keeco/session | 已注册   |

## 复核方式

`node scripts/acceptance/capability-authorizations.mjs --inventory`

使用现有隔离验收入口，先构建当前工作区。输出 `.local/capability-inventory.json`（仅能力目录元数据，不保存账号会话或 cookie），随后自动清理临时 schema、附件和服务。本轮日志见 `.local/capability-inventory-audit.log`。
