# KeeCo 内置工具集与内部 MCP 统一设计

日期：2026-10-17。状态：源码核对与设计补充，未实施。本文统一已有工具定义、内部 MCP 和待接入业务能力，不建设对外开放平台。

上位方案：[内部智能体业务能力支撑设计](2026-10-17-agent-friendly-business-capabilities-design.md)；全域现状：[32 项业务盘点](../reviews/2026-10-17-agent-business-capability-inventory.md)。本篇负责工具集、协议适配、装配和迁移约定，不另起业务或权限体系。

权限专项：[系统能力授权与会话权限统一设计](2026-10-17-capability-authorization-design.md)。统一工具入口消费统一权限服务／`ctx.approval` 的判定；用户授权中心、会话权限框与企业管理页分别负责主动授权、按需决定和企业权限上限。

## 1. 核对结论

用户所说的既有设计确实存在。Agent／Skill 已有正式 MCP 工厂，并与原生工具共用操作定义；Optimizer 也采用同样结构。Workflow／Plugin 保留了旧创作链路中的 MCP 身份和操作约定，但本轮未找到当前内置 MCP server 注册实现。不能把这些情况统一写成“已有 MCP 已接通”，也不应重新设计一套与它们平行的原生业务工具。

统一采用：**领域 owner → 统一工具定义与注册 → MCP 标准工具接口 → 统一受信调用入口 → 领域执行与回执**。所有面向智能体的内置工具遵循同一套发现、调用、身份、权限、版本和结果契约，不再以“原生／内部 MCP”划分两套接入方案。同进程调用只是统一运行时内部的执行优化，不产生独立工具定义、注册或授权路径，也无需强制网络回环。

本文记录的原生工具和 MCP 工厂是迁移前现状；目标是收敛到统一工具机制。MCP 提供标准接口，KeeCo 在同一机制内补足面向任务的操作、资源自主发现与受信执行语义。

检查范围为当前工作区 `apps`、`packages`、`tests` 和历史设计文档。找到 MCP 工厂不等于生产宿主已经挂载；找到协议测试文件不等于本轮执行通过。本轮没有启动服务、调用模型或访问业务数据。

## 2. 已有设计与实现逐项核对

| 工具集                   | 已有操作／协议身份                                                                                                                                                              | 当前证据与接通程度                                                                                                                  | 统一处理                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Agent Creator            | `keeco-agent-creator`；`agent_creator_catalog/create/read/record_requirements/revise/test/prepare_publication`                                                                  | `creatorMcpTools` 同时供 MCP 工厂与原生贡献使用；有 SDK Client + InMemoryTransport 发现／调用测试；API／Worker 主要通过原生贡献装配 | 保留操作及创作任务语义，成为共享定义基线；不等同完整 AgentCatalog 管理                    |
| Skill Creator            | `keeco-skill-creator`；`skill_creator_*`，后缀同上，共 7 个                                                                                                                     | 与 Agent Creator 共用工厂与适配模式，有独立协议测试                                                                                 | 保留草稿、候选、测试、发布准备边界；模型工具不增加发布确认能力                            |
| Agent／Skill Optimizer   | `keeco-optimizers`；`agent_optimize_*`、`skill_optimize_*`，各有 `catalog/read/record_requirements/configure`                                                                   | `optimizationTools` 同时供原生与 MCP 工厂使用；未找到生产 MCP 工厂调用；协议等价性仍需专项验收                                      | 共用描述、错误和取消语义；真实实验启动及采用仍由已有宿主流程处理                          |
| Skill 低层管理           | `skills-admin` 的 16 项原生操作，覆盖目录、草稿、修订、评测、候选、优化及升级请求；另有 `skill.read`                                                                            | 当前 NativeAgentTools 有处理器与条件装配；未找到对应 MCP server 工厂；API／Worker 装配仍有差异                                      | 保留领域操作，提取共用定义；与 Creator 的任务编排分层，不能简单合并                       |
| 旧 Agent authoring       | `agent-authoring`；`list_agents/get_agent/get_agent_draft/create_agent/update_agent_draft`                                                                                      | conversion 身份映射与提示契约存在；未找到这些工具的当前内置注册处理器                                                               | 标为历史契约待核实；不能将 `create_agent` 直接别名到创建创作任务的 `agent_creator_create` |
| Workflow authoring       | `workflow-authoring`；`list_workflows/get_workflow/get_workflow_draft/create_workflow/update_workflow_draft`                                                                    | conversion 中保留约定；有 Workflows HTTP／领域执行能力；未找到对应 MCP 工厂；服务状态项不代表工具已注册                             | 从现有工作流 owner 补定义、装配与协议测试；创作、运行、运行结果分别建模                   |
| Plugin authoring         | `plugin-authoring`；`list_plugins/get_plugin/create_plugin/update_plugin_draft`                                                                                                 | conversion 保留约定；当前不能据此证明存在完整草稿工具或创建闭环                                                                     | 先核实领域草稿 owner，再接通；插件目录／安装管理与插件创作分开                            |
| Automation Creator       | `automation.catalog/list/create`                                                                                                                                                | 已有独立定义及原生贡献适配；未找到 MCP 工厂                                                                                         | 复用定义，接入统一注册与调用；补已有自动化详情、修改、启停与运行结果                      |
| Office                   | `session.office`；定义含 `capabilities/compose/confirm/create/export/generatepage/inspect/listproposals/open/propose/reject/render/startgeneration/transact/undo/updateoutline` | 当前通过 Office／Cordis 与执行适配接通；源码有旧 MCP 移植说明，但未找到当前 MCP 工厂                                                | 沿用 Office 定义及能力查询，不另写文档编辑工具；`confirm` 仍须消费真实审阅事实            |
| 任务、项目、记忆、Web 等 | 见下一节                                                                                                                                                                        | 已有大量原生能力，不是一个个独立 MCP server                                                                                         | 按领域提取定义并接入统一机制；保留宿主控制工具的入口约束                                  |

关键源码：[Creator](../../packages/execution-plane/src/creator-tools.ts)、[Optimizer](../../packages/execution-plane/src/optimization-tools.ts)、[Native tools](../../packages/execution-plane/src/native-agent-tools.ts)、[Automation 定义](../../packages/automation/src/creator.ts)、[Automation 适配](../../packages/execution-plane/src/automation-creator-tools.ts)、[Office 定义](../../packages/office/src/tools.ts)、[历史身份](../../packages/conversion/src/authoring.ts)、[历史操作约定](../../packages/conversion/src/brief.ts)、[Workflow API](../../apps/api/src/workflows.ts)。

设计与测试依据：[已有 Creator MCP 设计](2026-10-10-conversational-creators-design.md)、[Creator 实施记录](2026-10-10-conversational-creators-implementation.md)、[Agent 协议测试](../../tests/creator-agent-domain.test.ts)、[Skill 协议测试](../../tests/creator-skill-domain.test.ts)。旧设计中的拟议操作名与实际实现不同，以真实注册定义为准。旧设计涉及身份归属的表述以当前个人优先、统一 accountId 原则为准。

本轮搜索 `apps/packages` 内 `new McpServer` 只找到 Creator 与 Optimizer 两个工厂位置。该结论不涵盖用户另行安装的 MCP 服务，也不否定旧版本曾有其他实现。

## 3. 其他内置工具及统一工具集划分

这里的“工具集”是描述和装配分组，不要求每组一个服务、进程或插件安装。已有名称保留；“待补”是设计目标，不能展示为当前可调用工具。

| 统一分组                   | 现有内置工具／基础                                                                                                       | 待补的业务闭环                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| 能力与资源发现             | `agent.capabilities`、工具注册、安装及执行绑定                                                                           | 能力业务描述、可用原因；各域资源搜索；资源搜索与工具搜索分开                                |
| 账号、组织与团队           | identity／成员／团队业务 API                                                                                             | 当前账号关系、找人、找团队、成员读取、授权协作命令                                          |
| 知识                       | 指定库的 Session 检索、工作流检索节点                                                                                    | `knowledge.search/bases.search/sources.read/status`；不选库也能查，范围按任务与授权自动确定 |
| AgentCatalog 与 AgentGrant | 已发布 Agent 执行、Creator 目录                                                                                          | 已有智能体搜索、详情、授权状态、依赖与可用版本；创建／优化调用相应工具集                    |
| Skill                      | `skill.read`、`skills-admin`、Creator、Optimizer                                                                         | 已有技能发现与复用、来源和版本查询；区分创作任务与技能实体                                  |
| Workflow                   | 工作流定义、发布、调试、图执行及历史 MCP 契约                                                                            | 目录、定义／草稿、校验、调试、发布准备、运行与结果查询；管理权和运行权分开                  |
| Plugin 与连接器            | 安装治理、Cordis、已安装 MCP 调用                                                                                        | 可用／可安装资源与非秘密配置缺口查询、变更准备、安装／升级／停用；不因搜索而自动安装        |
| Session 与协作             | `session.title/question/delegate/delegations`、`intent.suggest`、附件／证据／资源读写关联                                | 授权会话搜索、参与者、分支、邀请与协作状态；委派 Agent 不等于邀请人                         |
| Project                    | `project.material.read`、`project.sessions.search`、`project.files.*`、`project.process.run`、`project.git.*`            | 项目搜索、详情、更新及资料组织；现有文件与执行工具继续受项目边界约束                        |
| 文件与文档                 | Office 16 项操作、`session.attachment.read`、`session.resource.read/link`                                                | 全局有权文件搜索、目录组织、文档批注／协作者查询；Office 格式能力按 capabilities 返回       |
| Memory                     | `memory.read/write`、既有上下文注入                                                                                      | 有权作用域、历史、治理查询；复用中立端口，不恢复 tl-memory                                  |
| Automation 与 Goal         | `automation.catalog/list/create`、宿主持久目标服务                                                                       | 已有任务调整、启停、结果读取、目标状态与控制；`agent.plan` 不等于持久目标                   |
| Model、Web 与 Research     | `session.model.media/embed`、`web.search/fetch`、`research.fetch/report.html`                                            | 模型能力、可用状态与预算的非秘密查询；不得将网关配置与普通模型调用混为一谈                  |
| 通知与渠道                 | 通知中心、渠道收发 owner                                                                                                 | 通知查询；明确授权的收件人解析、发送与真实回执                                              |
| 标签、精华与治理           | 标签／精华／Feedback、用量／配额／审计 API                                                                               | 任务相关查询、明确范围的管理操作；资源存在不等于允许操作                                    |
| 宿主交互与执行控制         | `session.prompt`、`session.continuation`、`genui.catalog/publish`、`session.surface.publish`、`agent.plan/finish/result` | 保留入口限定与兼容语义；不因统一 MCP 而向任意 Agent 开放宿主控制能力                        |

分组覆盖原盘点 B01—B32。Sandbox、运维和管理员动作按真实宿主依赖及 owner 状态单独准入；只记审计而没有实际执行的接口不可标记为执行成功。

## 4. 统一契约与调用结构

```mermaid
flowchart TD
  O[已有领域 owner 查询与命令] --> D[统一工具定义与注册]
  D --> M[MCP 标准工具接口]
  D --> C[能力描述与状态投影]
  M --> G[统一受信调用入口]
  G --> B[执行绑定、策略、调用账本]
  B --> P[领域权限与真实操作]
  C --> A[智能体按任务发现工具]
  A --> M
```

图中统一注册与调用链路为目标设计。现有 Creator／Optimizer 共用定义可作为迁移基础，其现存调用路径仍需收敛，补齐执行绑定、账本和取消行为，不能以共享处理器认定统一机制已经实现。

### 4.1 一份定义，按域扩展现有机制

以 `creatorMcpTools`、`optimizationTools`、Automation 与 Office 的定义模式为起点，统一工具接口，逐步提取 NativeAgentTools 内嵌业务操作。复用 Cordis 生命周期及现有执行目标、绑定和账本；`NativeAgentToolContribution` 仅作为迁移期兼容输入，最终由统一定义承接，不再成为新增业务工具的独立接入规范。能力目录从实际注册生成，不另建业务能力数据库。

定义至少表达以下信息；字段名在实施中对齐现有类型，不在本文建立第二套 SDK：

| 契约     | 必要内容                                                               |
| -------- | ---------------------------------------------------------------------- |
| 身份     | 领域、逻辑操作、提供方、接口版本；实际工具名及经验证的兼容映射         |
| 可理解性 | 名称、业务描述、使用条件、任务例子、中文检索词；输入／输出资源类型     |
| 数据     | 输入与输出 schema、权威对象引用、分页／覆盖／截断、来源及版本          |
| 执行     | 处理器、超时、取消、真实副作用类型、重试／幂等依据、结果查询方式       |
| 授权     | 所需能力、资源操作、适用入口、已有真人决定要求；主体只从受信上下文获得 |
| 生命周期 | owner 依赖、装配状态、配置缺口、版本绑定、停用／撤销行为               |

定义的逻辑操作标识是协议／契约标识，不是新业务实体 ID。实体引用继续使用 owner 分配的 UUID v7。

操作描述还需声明能力授权的操作映射、支持的资源范围、是否支持持久授权及必须逐次决定的条件。最终可申请范围和决定选项由统一权限服务结合企业策略实时生成，不能仅靠工具自声明放行。“以后都允许”保存的是给指定智能体的明确能力范围，不是对任意 MCP 调用的永久批准。

权限映射同时覆盖业务资源、文件路径、命令与参数、执行环境、网络目标及浏览器动作。统一权限机制在现有 `ctx.approval`／BridgeApprovalService 上扩展，复用现有调用账本、WorkspaceAccess 和沙箱执行约束。一个工具需要多个权限条件时统一求交；工具级授权不能绕过文件／命令／网站范围。具体接线与审批模式兼容见权限专项 §6.1—6.5。

### 4.2 统一注册、发现与调用

- 每个逻辑操作只维护一个权威定义和注册项，生成能力描述、输入／输出 schema 及执行目标；API／Worker 使用同一装配入口。
- 以 MCP `tools/list` 与 `tools/call` 为标准发现和调用接口；模型工具投影来自同一注册结果，所有调用进入统一受信入口。内置工具由宿主管理，不要求用户安装或手动添加服务器。
- 同进程执行可省去序列化和网络传输，但必须经过相同注册解析、参数校验、执行绑定、权限、账本、取消及结果校验。跨进程部署只改变传输，不改变工具身份或操作语义。
- 每个操作仅有一个模型可见身份；旧名称仅在兼容解析时映射。结构化结果和文字摘要从同一结果生成，不维护按调用方式区分的业务输出。

当前 [MCP runtime](../../packages/protocol-mcp/src/service.ts) 与 [MCP sync](../../packages/execution-plane/src/harness/mcp-sync.ts) 明确仅桥接 tools，未桥接 resources／prompts。知识来源读取先作为工具实现；无需等待新增 MCP resources 支持。外部已安装 MCP 继续走现有安装、版本和执行机制，不直接套用内置受信身份。

### 4.3 可信调用上下文与执行语义

账号、成员关系、会话、Run、调用 ID、有效授权、执行绑定与取消信号从宿主取得。模型参数中的目标账号只是查询／操作对象，不能成为调用主体。现有 actor 中的 `userId/tenantId` 兼容字段需通过权威身份解析适配，不能靠换字段名宣称已完成 accountId 迁移。

统一调用入口不得被协议入口、同进程优化或兼容入口绕过；所有工具都要经过准入、账本和领域权限。`readOnlyHint`、`destructiveHint` 是描述，不能替代授权或结果证据。

统一重点包括：

1. 读写能力、超时与取消按操作声明。Optimizer MCP 当前未转发取消信号，不能以工厂存在认定已等价。
2. 不把全部变更自动判为“幂等”。Creator／Optimizer 原生适配当前按 `mutates` 映射为 `idempotent`，应逐操作核对领域的实际重放保证；缺保证时补调用去重或使用真实副作用分类。
3. 可识别错误区分未找到、不可访问／不可披露、未就绪、版本冲突、取消与结果未知。Optimizer 当前通用错误文字需补可安全返回的错误码与恢复建议。
4. Creator 发布、Office 审阅、Optimizer 实验启动与采用仍消费宿主真实决定；统一工具协议不增加 `confirmed: true` 之类替代入口。
5. 对可能已生效但响应丢失的调用，先查状态／回执，不能盲目重试外发或非幂等操作。

### 4.4 能力发现和资源发现

能力地图回答“系统能做什么”；实际注册／绑定回答“当前任务能调用什么”；领域搜索回答“有哪些有权且适用的资源”。三个层次的状态可组合展示，但不能互相替代。

能力地图允许展示用户有权获知但尚未授予智能体的操作，并标记可申请或受限原因。缺少可申请权限时，统一权限服务持久化请求，使用共享会话权限框申请；用户选择“以后都允许”后写入持久授权、更新用户授权中心，再复核并恢复执行。企业禁止项不能通过用户确认放行。该闭环与 `ctx.approval` 共用判定和生命周期，不另建 MCP 专用授权表。

普通内部任务默认装配基础发现能力，按需加载详细操作。知识搜索无需先选知识库；找同事无需先知道组织或账号 ID；找技能／Agent／Workflow 无需先知道其工具名称。任务明确限定范围时必须保留限制。

未接通的域可显示产品能力说明和未接通原因，但不能返回伪造的工具名。能力状态还应分别记录：定义存在、注册完成、宿主已装配、当前绑定允许、领域依赖就绪、资源操作已授权。工厂存在或服务 `active` 均不能单独推导“可调用”。

## 5. 历史契约与迁移

1. 将当前 Creator、Optimizer、Office、Automation 和 Native 操作迁入统一定义、注册与调用机制，保持既有工具名的兼容解析及已开始运行的版本绑定。新增操作只走统一机制；迁移期兼容层不新增业务逻辑，逐域完成迁移后停止新运行使用旧入口。工具接口版本、MCP server 版本、安装版本、执行绑定版本分别管理。
2. 建立旧契约到现操作的语义对照，核对输入、结果、权限、草稿／任务对象及副作用。`create_agent` 与 `agent_creator_create` 语义不同，不能简单做字符串别名。旧 `PLUGIN_SKILL_AUTHORING = 'plugin_authoring'` 也是兼容事实，不能仅按名字推断业务类型。
3. conversion 构造提示前应校验真实工具注册与本次绑定。历史 `mcp:<identity>:*` 字符串和提示里的操作名不是可执行证据；缺处理器时明确返回缺口，不让模型反复尝试不存在的工具。
4. Workflow 补齐时先使用现有 owner 的定义／草稿／候选／运行能力；Plugin 缺草稿 owner 的部分先补领域闭环。不能为满足旧提示直接操作业务表。
5. 兼容别名只用于必要旧调用解析，普通发现不重复列出；已开始运行保持原版本绑定，撤权及停用实时复核。新版定义供新运行使用，不能要求用户移除重选插件。

## 6. 实施顺序与验收

| 顺序           | 交付                                                                                                                 | 验收结果                                                                                                 |
| -------------- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| U0 对应总体 P0 | 以 Creator／Optimizer 为样本建立统一定义、注册、MCP 接口与受信调用入口；记录内置工具装配状态；历史构造链路做工具预检 | 每项操作只注册一次；同进程优化不能绕过统一链路；未接通与不可用原因真实；新操作不走旧入口                 |
| U1 对应总体 P1 | 知识、组织、项目／文件发现使用同一契约；基础工具宿主自动装配                                                         | 不选库完成问答、找人、找资料；个人无企业也可用，组织资源按授权扩展                                       |
| U2 对应总体 P2 | Office／Automation／Session 等已有定义迁入统一机制，补协作及任务结果查询                                             | 复用原 owner；API／Worker 支持一致或有明确入口原因；产生可查询的真实结果；迁移完成的域停止新运行走旧入口 |
| U3 对应总体 P3 | AgentCatalog／Skill／Workflow／Plugin 的发现和生命周期闭环；完成旧 authoring 迁移                                    | 先复用后创建；Workflow 历史名字对应实际定义和执行；未实现 Plugin 草稿不宣称可用                          |

每阶段新增操作都按统一机制实现，知识与人员查询可在 U0 建立公共基础后交付，已有工具分域迁移。面向模型的宿主控制工具也使用统一契约，以入口与授权策略限制可见性；不面向模型的宿主内部函数不必工具化。统一接口不意味着所有操作向所有智能体开放。

验收包含：统一注册到 SDK 发现／调用的完整链路；同进程优化仍经过全部执行检查；schema 和结构化错误；无效／过期权限；跨账号及共享会话输出范围；版本冲突、重复调用和取消；真实人机决定；API／Worker 装配；兼容名解析与旧运行绑定；迁移后无第二套新调用入口；无库选择时的分页、部分失败和来源读取。测试必须使用独立测试数据库的临时 schema、独立附件目录和 cookie 名称，结束清理，不写日常共享库。

本轮仅修改设计文档，验证文档链接和源码引用；未执行上述业务或协议验收。已有 Creator 测试是后续复用入口，不计为本轮通过。
