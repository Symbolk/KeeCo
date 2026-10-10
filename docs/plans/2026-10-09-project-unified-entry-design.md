# KeeCo 项目与统一 Chat / Work / Coding 入口设计

日期：2026-10-09。状态：方案与实施依据；具体功能通过测试后另记验收状态。

实施边界：本轮先交付第 8 节第一阶段的个人项目组织能力。保存的项目说明目前用于界面展示，不自动进入模型；明确资料与跨会话检索属于第二阶段，Coding 执行闭环属于第三阶段。详见 [本轮验收记录](../reviews/2026-10-09-personal-projects.md)。

用户决定：增加项目；统一入口和运行时同时承接 Chat、Work、Coding；首个使用范围为个人空间；项目共享说明和明确加入的资料，其他会话历史按需检索。优先复用内核，基础能力不要求安装 Cordis Coding 插件。

## 1. 产品判断

推荐“一个入口、一个 Session 身份、一套执行事实，按任务组合能力”。

Chat、Work、Coding 表达当前任务性质，不作为三个互斥的会话类型。一次会话可以从解释概念开始，继续分析材料、形成方案、改代码并验证；不用迁移历史、换会话或换引擎。界面可按实际资源打开文档、表格、文件、Diff、命令输出等面板，输入位置与停止控制保持一致。

统一不要求所有场景使用同一个模型、提示词、工具全集、运行环境或预算。尤其普通聊天不应冷启动容器；已经发布的工作流仍可以在同一运行账本中按图执行；编码需要的环境也可以被数据分析任务复用。

```mermaid
flowchart TD
  Entry[统一输入入口] --> Session[中性 Session]
  Project[个人 Project] --> Session
  Project --> Sources[说明与显式资料引用]
  Session --> Context[按权限和任务组合上下文]
  Sources --> Context
  Context --> Run[Run：模型、能力、权限与预算绑定]
  Run --> Loop[既有 Agent 循环与执行账本]
  Loop --> Reply[直接回答]
  Loop --> Work[文档、检索及其他工作工具]
  Loop --> Code[文件、Git 与命令工具]
  Work --> Environment[按需获取执行环境]
  Code --> Environment
  Environment --> Receipts[可核验的产物、差异与执行回执]
  Receipts --> Session
```

图中是目标结构。当前已交付的项目组织能力、后续上下文与执行环境的边界见验收记录，不能将图中的节点全部视为现有功能。

## 2. 项目与现有身份的关系

| 对象 | 回答的问题 | 不承担的职责 |
|---|---|---|
| 账号 / 个人空间 / 企业成员关系 | 谁拥有数据，当前以何种身份使用资源 | 不用企业身份覆盖个人身份 |
| Project | 长期在推进什么，哪些资料与会话属于它 | 不等于 Git 仓库、操作系统目录、容器或一种 Agent |
| Session | 这一条连续交流与共同工作的上下文是什么 | 不随着 Chat / Work / Coding 切换身份 |
| Goal / 工作项 | 期望完成什么，是否需要继续推进 | 不强制每句闲聊拥有计划和目标 |
| Run | 一次受理推进，使用什么权限、工具、预算与环境 | 不把进程退出等同于任务成功 |
| ExecutionEnvironment | 文件与程序在哪里运行，实际限制是什么 | 不成为项目数据或权限的最终所有者 |
| Resource / Artifact | 使用或产出了哪个可验证版本 | 加入项目不自动复制原文或转移所有权 |

现有 backend workspaceId 是既有运行/存储分区，不直接改名为 projectId。二者分别保留。项目可关联多个会话和多种资源；一个会话首版最多归属一个项目，避免资料、权限和历史检索边界不明确。

可以不建项目直接聊天。临时研究或一次性文件制作不强迫用户建项目；之后可以将适合持续推进的会话归入项目。归档项目保留资料和会话；归档不是删除文件或停止运行的暗号。

个人项目由个人所有；后续企业项目需显式建立其资源与成员边界。用户加入、退出企业不能自动改变个人项目。切换界面空间也不能改变企业文件自己的访问策略。

## 3. 三种结构方案

| 方案 | 收益 | 代价 | 决策 |
|---|---|---|---|
| 一个入口，背后分 Chat / Work / Coding 三个引擎 | 可分别调优，短期拼接直观 | 中途转场需要转移状态，取消、权限、上下文和产物分裂 | 不采用 |
| 一个全能 Agent，始终加载全部工具并常驻沙箱 | 概念简单 | 聊天延迟与成本上升，工具噪声大，权限和故障范围过大 | 不采用 |
| 中性 Session + 受控能力选择 + 按需环境 | 保持连续体验，复用账本，按任务控制成本 | 需要明确能力准入与领域适配 | 采用 |

“不新增可安装 Coding 插件”不等于去掉已有 @keeco/cordis 内部服务装配。领域模块继续使用当前生命周期与工具桥接；只有独立分发、替换、安装治理确有收益的扩展才进入插件目录。

## 4. 开源项目对照

前三个项目的固定提交、源码入口及 Coding 差距见 [前序报告](../research/2026-10-09-coding-agent-gap-analysis.md)。本轮额外阅读 DeerFlow、PilotDeck、OpenClaw 和 OpenHands Software Agent SDK；不把 README 的效果数字当成 KeeCo 的测量结果。

| 项目 | 可借鉴的具体责任 | 在 KeeCo 中的采用边界 |
|---|---|---|
| DeepSeek Harness | 工具/文件 provider/策略分离；项目与会话分开；指令有目录作用域 | 借鉴接口和生命周期；不用安装插件来替代项目领域、ACL 与持久化 |
| ZCode | 内置 Coding 工具经领域端口执行；文件版本检查；进程输出与工作台 | 支持内置模块路线；编码面板按需出现，不要求整个产品变成 IDE |
| Codex | 核心编辑与执行、权限/沙箱编排、真实差异 | 使用受控执行与可验证结果；不将开源 CLI 视为完整桌面产品 |
| DeerFlow | 一个 lead agent 组合工具、中间件、skills 与子任务，覆盖研究/生成/代码；执行环境按需获取 | 通用工作也可使用文件系统与执行环境；按需环境不等于按模式换引擎。其 thread 数据目录不直接作为 KeeCo 跨会话 Project |
| PilotDeck | WorkSpace 为长期工作边界，背景任务与 workspace provider 分离；支持 worktree/snapshot provider | 借鉴长期项目与短期工作副本分离；不照搬全部记忆模型或营销成本数字，也不直接复制不同许可代码 |
| OpenClaw | 多渠道输入按 binding 路由，Agent、Session、workspace 分开 | 渠道成为同一产品 Session 的来源；不采用默认共享私聊上下文来替代 KeeCo 多用户 ACL |
| OpenHands SDK | Conversation 与 BaseWorkspace 分开；本地/远端实现提供命令、文件、Git 接口 | 借鉴可替换执行后端。LocalWorkspace 直接访问宿主，抽象名称“workspace”本身不意味着 OS 隔离 |

补充版本和源码：

- PilotDeck：cae218220e6b7c8df05c695a7888c13869bde900；[WorkspaceProvider](https://github.com/OpenBMB/PilotDeck/blob/cae218220e6b7c8df05c695a7888c13869bde900/src/always-on/workspace/WorkspaceProvider.ts)、[后台任务协议](https://github.com/OpenBMB/PilotDeck/blob/cae218220e6b7c8df05c695a7888c13869bde900/src/task/protocol/types.ts)。
- OpenClaw：79354e397d15c03fe1f10cb02d8fcaf60347e565；[多智能体与 workspace 说明](https://github.com/openclaw/openclaw/blob/79354e397d15c03fe1f10cb02d8fcaf60347e565/docs/concepts/multi-agent.md)、[输入路由](https://github.com/openclaw/openclaw/blob/79354e397d15c03fe1f10cb02d8fcaf60347e565/src/routing/resolve-route.ts)。该说明明确 workspace 默认是 cwd，不是硬沙箱。
- OpenHands Software Agent SDK：e00da77d776d5dc5394d7c6ecbbc6be0605c09ee；[Workspace 契约](https://github.com/OpenHands/software-agent-sdk/blob/e00da77d776d5dc5394d7c6ecbbc6be0605c09ee/openhands-sdk/openhands/sdk/workspace/base.py)、[本地实现](https://github.com/OpenHands/software-agent-sdk/blob/e00da77d776d5dc5394d7c6ecbbc6be0605c09ee/openhands-sdk/openhands/sdk/workspace/local.py)、[Conversation 工厂](https://github.com/OpenHands/software-agent-sdk/blob/e00da77d776d5dc5394d7c6ecbbc6be0605c09ee/openhands-sdk/openhands/sdk/conversation/conversation.py)。
- DeerFlow：本机目录 /Users/zhpeng/workspace/opensource/deer-flow 是没有 Git 元数据的源码副本，不虚构 commit。阅读 lead_agent/agent.py、sandbox/middleware.py、community/aio_sandbox/aio_sandbox_provider.py，均位于 backend/packages/harness/deerflow 下；[官方仓库](https://github.com/bytedance/deer-flow)。middleware 的说明与 release 调用需结合 provider 复用实现理解，不能单凭注释承诺环境不释放。

这些项目证明不同的可用模式，不证明“行业已经统一采用同一超级入口”，也不提供一套可以原样替代 KeeCo 个人/企业治理的实现。

## 5. 项目上下文策略（用户已选定）

默认进入上下文的只有有边界的项目说明、明确选择的资料索引、当前会话及本次输入。大文件正文按需读取；另一会话的完整历史不自动拼接。

建议的组合顺序：

1. 平台系统约束、当前真实能力与授权事实。
2. 用户本次要求，以及用户可管理的项目说明；项目说明不能提高系统权限。
3. 当前会话的相关历史、未完成事实和已经验证的执行回执。
4. 用户明确加入项目的资料引用：版本、来源、可见性，必要时读取正文。
5. 按问题检索其他项目会话，返回可定位的来源片段；使用时复核当前权限。

“加入同一项目”本身不自动给另一位参与者授权。资源同时满足项目可见、源资源可读、当前 Session 的输出受众允许，才能采用。私人项目资料不能因将一个会话分享给别人而在后续回答中自动泄露。

项目历史检索应区分用户要求、模型建议、实际执行和验证结果。早期草稿或失败测试不能被检索成当前结论；更正与新版本要保留来源关系。上下文容量不足时保留用户硬约束和精确回读入口，而不是把全项目历史压成无法核验的一段记忆。

## 6. 运行时如何同时服务三类场景

能力选择可以有自动建议，但实际准入由宿主决定并记录。名称可描述为 Chat / Work / Coding，权限不能仅凭名称获得。

| 场景 | 默认投入 | 何时扩展 | 验证结果 |
|---|---|---|---|
| Chat | 当前会话与必要参考材料，直接模型响应 | 确有检索或文件任务时调用工具 | 回答符合问题，来源可核验 |
| Work | 文档/表格/检索等领域工具，必要的任务状态与产物版本 | 长任务、子任务或计算需要时获取执行资源 | 可打开的实际产物及相关检查 |
| Coding | 已授权项目目录、文件与 Git、可运行工具链的环境 | 长命令、预览、额外依赖、远端仓库按需授权 | 实际补丁、命令状态、测试证据 |

初期复用现有工具清单与静态准入，不假称已经实现动态工具发现。增加能力需经过新的合法执行绑定或已定义的受控续跑机制；不允许模型在进行中直接扩宽封存权限。

同一执行循环仍需支持不同停止原因：回答完成、待用户输入、待授权、后台任务运行、验证失败、可恢复中断、结果未知。只有真实验收满足时才把目标标成完成。

长期 Work 与 Coding 需要超出单次 HTTP 请求的任务记录、租约和取消；即时 Chat 不因此必须经过额外的完整规划流程。模型选择可按任务需要变化，但保持请求版本与计量事实；尚未验证的模型自动路由不作为本轮实现承诺。

## 7. 用户体验示例

一个“个人产品发布”项目可以这样推进：

- 会话一：“研究目标用户与竞品。”留下资料、来源及结论。
- 会话二：“根据已确认结论写发布方案。”读取加入项目的结论版本，按需引用会话一。
- 同一会话继续：“把方案做成演示网页。”获得项目代码环境，生成并运行项目。
- 用户追问：“为什么采用这个信息架构？”仍在同一会话解释，不进入另一产品。
- “运行测试并修改移动端布局。”查看真实命令结果与 diff。
- 会话三：“根据最终页面整理发布文案。”读取已确认产物；需要对外发布时遵循该外部操作的授权。

用户始终知道正在使用哪个项目、哪些资料、当前实际执行什么。工具名称和内部模块名不成为主要用户流程。

## 8. UI 与实现顺序

第一阶段交付中性个人项目：创建、编辑说明、归档/恢复、项目内会话、从项目开始新会话、将现有个人会话归入项目。项目页和全局新会话复用同一输入组件；不新增三个顶层聊天产品。

第二阶段完成明确资料引用与跨会话检索：版本固定、原始来源、撤销复核、共享会话受众约束，并通过真实模型请求验证资料的进入与排除。

2026-10-09 第二阶段首片已实现（当日验证轮通过隔离 PG 测试与单测；真实模型请求验证仍留待统一验证阶段）：`project_materials` 版本固定资料实体与 API/UI、项目说明+资料索引经 `keeco.project-context` contributor 进入模型上下文（仅会话属主解析，共享参与者为空）、原生工具 `project.material.read`（固定版本按需读取，来源修订/删除如实上报）与 `project.sessions.search`（可定位跨会话片段检索）。验收记录见 [实现范围与验收记录（资料）](../reviews/2026-10-09-project-materials.md)。

第三阶段接入 Coding 纵向闭环：文件/搜索/条件修改、受控进程树、Git、测试与 diff。执行环境对需要代码的数据分析任务同样可用，不命名为只能服务 Coding 的第二引擎。

2026-10-09 第三阶段首片（工作包 2：文件检索与可靠修改）已实现（当日验证轮通过隔离 PG 测试与单测，含并发创建竞态收敛为 200/409）：`project_files` 项目文件工作区（数据库内 per-project 文件树，路径约束、单文件 1 MiB / 2000 文件 / 32 MiB 配额、软删除墓碑保持版本单调）、原生工具 `project.files.list/read/search/write/edit/remove`（读取 20k 字符分页；写入按 expectedVersion 条件 CAS，冲突返回当前版本而不是覆盖；edit 锚点唯一或 replaceAll）、同一 API 面向属主（`/api/v1/projects/:id/files*`）。每次调用按会话→属主项目复核，不缓存工作区句柄；归档项目拒绝写入、保留读取。验收记录见 [实现范围与验收记录（文件）](../reviews/2026-10-09-project-files.md)。

2026-10-09 第三阶段其余工作包（执行环境、Git、代码上下文收尾、工作台投影）已实现（当日验证轮通过隔离 PG 全链路测试、单测、客户端测试与 lint）：`projects.workspacesDirectory` 配置显式开启本地执行工作区；`ProjectWorkspaceManager` 以数据库为文件权威做懒物化与逐命令同步回写（per-path 版本 CAS，冲突如实上报，prepare→run→sync-back 全程 advisory lock 串行）；受控进程 spawner（argv 无 shell、env 白名单、进程组整树终止、首尾输出分段）；`project.process.run` 与 `project.git.status/diff/log/commit`（首次物化建立 git 基线提交，受控 stage/commit 只触显式路径，前后脏文件数为基线）；`keeco.project-workspace` contributor 提供 AGENTS.md 索引与分支/脏文件/最近命令事实；属主 API `/api/v1/projects/:id/workspace*` 与项目页文件浏览器、工作区面板。网络未隔离、容器沙箱、依赖获取、后台任务账本与真实模型 M1 验收未交付，如实见 [实现范围与验收记录（工作区）](../reviews/2026-10-09-project-workspace.md)。

第四阶段根据实际任务再加入并行 worktree、开发预览、远端设备与第三方扩展。项目与会话 API 从第一阶段就保持中性，不为未实现能力展示虚假的“可运行”按钮。

## 9. 关键决策与代价

- ADR-1：Project 与 Session 分离。收益是长期资源组织；代价是增加关联、归档、移动与授权规则。
- ADR-2：Session 不增加 chat/work/coding 类型。收益是转场连续；代价是 UI 按真实状态呈现能力，不能依赖模式字段驱动所有行为。
- ADR-3：领域内置，执行后端可替换。收益是最小首版路径；代价是团队负责基础实现与发布；插件收益出现后再使用现有插件机制。
- ADR-4：项目资料显式共享，历史按需检索。收益是质量、权限与容量可控；代价是需要引用、检索和来源失效处理。
- ADR-5：执行环境懒获取，目录/文件/Git 同环境。收益是聊天轻量且执行一致；代价是处理环境准备、故障及恢复。
- ADR-6：个人闭环先于企业协作。收益是无需管理员开始；代价是不得把首版个人项目误标成企业协作已经完成。

## 10. 验收要求

- 不创建企业即可创建项目并开始普通会话；无需代码目录、仓库或沙箱。
- 同一 Session 中完成问答 → 文件任务 → 编码任务时，身份、停止控制、授权和执行记录连续。
- 普通聊天没有执行需求时不启动环境，不加载完整工具全集。
- 项目创建及第一次会话提交可重试；不产生重复项目或有会话无关联的半状态。
- 归档保留内容，恢复可继续；移动会话不改写已启动任务的项目与来源绑定。
- 第二个用户、其他项目、离开的企业成员不能通过搜索或资源引用越权。
- 项目说明及明确资料可在后续会话使用；未选资料和无关历史不会默认注入。
- 资料失权、修订或删除后有明确结果；不能使用旧摘要绕过原文权限。
- 并发编辑遵守版本条件；运行中的环境与项目修改不静默改变已受理任务。
- 测试使用独立数据库临时 schema、附件目录与 cookie，清理完整；真实模型评测与模拟接线测试分开报告。

代码证据起点：[Session 中性身份](../../packages/session/src/domain.ts)、[统一准入](../../packages/session/src/service.ts)、[原生工具桥接](../../packages/execution-plane/src/harness/native-tool-bridge.ts)、[现有项目缺口](../research/2026-10-09-coding-agent-gap-analysis.md)、[隔离验收约定](../../scripts/acceptance/README.md)。
