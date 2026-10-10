# KeeCo Coding Agent 差距评估与架构选择

日期：2026-10-09。状态：源码调研与设计判断，尚未实施 Coding 功能。

用户目标：让 KeeCo 自身具备类似 DeepSeek Harness、ZCode、Codex 的编码智能体能力；先完成 KeeCo 内的个人项目工作区。Cordis Coding Plugins 是待评估方案，不是前置要求；如果内核能够自然完成，不为 Coding 额外引入插件安装与运行链路。

## 1. 决策结论

**首版建议采用 KeeCo 内置 Coding 领域能力，复用现有 Agent 运行链路；不把基础 Coding 做成用户必须安装、选择和管理的 Cordis 插件。**

目前没有发现为了 Coding 而重写整套系统的必要。KeeCo 已有模型调用、Agent 工具循环、Session/Run、工具绑定、调用授权、执行记录、取消和上下文组合等底座。主要缺口集中于项目及其执行环境，以及让模型与用户可靠操作它们的领域能力。

这里必须区分三件事：

1. **使用已有的 @keeco/cordis 组织内部服务**：现有内核已经这样做。沿用生命周期和依赖注入，不等于新增一个 Coding 插件产品，也不需要把 Cordis 从系统移除。
2. **实现内置 Coding 模块**：普通领域代码与受信执行适配器，经现有原生工具桥接进入同一 Agent 循环。这是首版推荐路线。
3. **把 Coding 做成可安装、热升级的插件包**：会增加安装范围、配置、权限、版本、代次及恢复的组合。基础编码能力没有必要先承担这些成本。

推荐的长期边界是：项目、文件访问授权、执行环境、进程生命周期、基础 Git 和变更记录由 KeeCo 维护；GitHub/GitLab、特定语言工具、额外执行后端等有独立安装需求时，再考虑 Cordis 插件或已有连接器机制。

这是基于接口与源码的可行性判断，**不是编码效果已经达到三个参考项目的证明**。实际质量还必须用同一模型、同一项目任务验证。

## 2. 调研边界与版本

本轮以本地源码为主，官方在线资料作交叉核对。没有拉取或修改三个参考仓库；以下是实际阅读的检出版本，不声称代表上游最新提交。

| 仓库 | 阅读版本 | 本地位置 |
|---|---|---|
| KeeCo | 3e74deaae469c223f09753467d76fa3b103b6881 | 当前项目工作区；形成本文时的 HEAD |
| DeepSeek Harness | 5badb15009ae1756c3afe0ae0cef1faafc290ccc | /Users/zhpeng/workspace/opensource/deepseek-harness |
| ZCode | 29628c9acdb81b703bbd4080c207a0e7ce5e276e | /Users/zhpeng/workspace/opensource/ZCode |
| Codex | 57d57df60845f6f59e1c30c71210c8af5246b32d | /Users/zhpeng/workspace/opensource/codex |

本轮中 KeeCo 有其他工作提交，最终判断复核了上述 HEAD 的关键接入点。不能将之前的脏工作区清单视为当前状态。

Codex 对照范围是开源仓库的 Agent 核心、工具与执行机制，不把桌面产品的全部功能视为已经开源或可以直接移植。参考源码中的设计也有适用边界，并非全部都应照搬。

## 3. 三个项目分别说明了什么

### DeepSeek Harness：插件化可行，但插件不是编码能力本身

- 文件服务、文件工具、底层 provider 和编辑策略分离；文件工具依赖服务接口，并不自己决定实际存储位置。
- 文件修改支持版本条件与原子操作；观察策略用于阻止基于陈旧内容的覆盖。
- shell、subprocess 和 jobs 分离，进程退出、输出、任务归属及清理各有责任。
- Workspace 是持久项目与会话归属，不等同于单次 Session 或一个临时 cwd。
- 仓库指令按目录作用域读取；文件操作触达更深目录后，能刷新适用指令。

这些边界适合借鉴。**不需要为了得到这些边界，把每个组件都做成可安装插件。** 上游 tool-fs 的 peer dependencies 包含 DSH 文件、模型、沙箱、Session、tools、systemPrompt 等；KeeCo 自有类型、权威上下文和持久化接口不同，不能只改包名前缀就宣称兼容。

需要特别保留上游的限定：workspace-changes 的部分比较数据只活在宿主进程中；非 Git 目录的 shell 修改并不都被捕获；并发用户修改可能被归到本轮。这些不能直接作为 KeeCo 的持久历史和精确变更归属方案。

源码：[文件工具](https://github.com/deepseek-ai/deepseek-harness/blob/5badb15009ae1756c3afe0ae0cef1faafc290ccc/packages/fs/tool-fs/src/index.ts)、[文件系统契约](https://github.com/deepseek-ai/deepseek-harness/blob/5badb15009ae1756c3afe0ae0cef1faafc290ccc/docs/subsystems/filesystem.md)、[Workspace](https://github.com/deepseek-ai/deepseek-harness/blob/5badb15009ae1756c3afe0ae0cef1faafc290ccc/packages/workspace/workspace/README.md)、[指令加载](https://github.com/deepseek-ai/deepseek-harness/blob/5badb15009ae1756c3afe0ae0cef1faafc290ccc/packages/context/agent-instructions/README.md)、[变更记录的限制](https://github.com/deepseek-ai/deepseek-harness/blob/5badb15009ae1756c3afe0ae0cef1faafc290ccc/packages/deliverables/workspace-changes/README.md)。

### ZCode：基础 Coding 可以是内置工具与领域端口

- Read、Write、Edit、Bash、Glob、Grep、TaskOutput、TaskStop 在核心中作为内置工具注册。
- Write 经 FileSystemPort 操作文件，检查是否读过及读取后是否变化，并向写入端传递 expectedRevision。
- Git 状态、分支和近期提交形成有边界的上下文，而不是把完整仓库塞入提示词。
- Git 安全判断考虑 .git 文件、外部 gitdir、符号链接和配置等，不能只凭命令名判断是否只读。
- 产品层提供工具输出及后台命令视图；这些 UI 建立在执行数据之上。

这直接支持 KeeCo 的内置路线：**模块化、可替换端口与应用商店插件是不同选择。**

源码：[内置工具清单](https://github.com/zai-org/ZCode/blob/29628c9acdb81b703bbd4080c207a0e7ce5e276e/apps/zcode-cli/packages/core/src/tool/handlers/index.ts)、[Write](https://github.com/zai-org/ZCode/blob/29628c9acdb81b703bbd4080c207a0e7ce5e276e/apps/zcode-cli/packages/core/src/tool/handlers/write.ts)、[Git 上下文](https://github.com/zai-org/ZCode/blob/29628c9acdb81b703bbd4080c207a0e7ce5e276e/apps/zcode-cli/packages/adapters/src/context/git-snapshot.ts)、[Git 执行边界](https://github.com/zai-org/ZCode/blob/29628c9acdb81b703bbd4080c207a0e7ce5e276e/apps/zcode-cli/packages/core/src/tool/handlers/bash-git-runtime-safety.ts)。

### Codex：重点是工具执行、权限与真实结果的一致性

- apply_patch 是核心工具，补丁执行与具体环境、工具编排衔接。
- unified_exec 包含命令、环境、cwd、TTY、取消、沙箱与进程管理等事实。
- ToolOrchestrator 集中处理审批、沙箱选择及重试；这些职责不靠提示词完成。
- TurnDiffTracker 从已经提交的补丁变更累计本轮差异，并在无法保证精确时失效；不能将其误认为所有 shell 写入的通用审计。
- 基础执行工具位于核心，不以安装第三方插件为前提。

KeeCo 应重点借鉴明确执行状态、可靠编辑、变更呈现和受控进程生命周期；不需要再套一层 Codex Agent 来替代自己的运行链路。

源码：[apply_patch](https://github.com/openai/codex/blob/57d57df60845f6f59e1c30c71210c8af5246b32d/codex-rs/core/src/tools/handlers/apply_patch.rs)、[unified_exec](https://github.com/openai/codex/blob/57d57df60845f6f59e1c30c71210c8af5246b32d/codex-rs/core/src/tools/runtimes/unified_exec.rs)、[工具编排](https://github.com/openai/codex/blob/57d57df60845f6f59e1c30c71210c8af5246b32d/codex-rs/core/src/tools/orchestrator.rs)、[本轮差异](https://github.com/openai/codex/blob/57d57df60845f6f59e1c30c71210c8af5246b32d/codex-rs/core/src/turn_diff_tracker.rs)。

## 4. KeeCo 到底缺多少

以下为开始实施前的差距基线。后续本轮已补个人项目实体、会话组织和入口，尚未完成运行时项目封存、资料上下文和代码执行；当前状态见 [个人项目验收](../reviews/2026-10-09-personal-projects.md)。2026-10-09 追加：资料上下文首片（版本固定资料 + 项目说明/资料索引 contributor + 按需读取与跨会话检索原生工具）已静态交接，见 [资料验收](../reviews/2026-10-09-project-materials.md)；工作包 5 的项目资料部分由此起步，但不改变其整体完成判断。同日追加：工作包 2 首片（`project_files` 工作区 + `project.files.*` 六个原生工具 + 属主 API）已静态交接，见 [文件验收](../reviews/2026-10-09-project-files.md)；工作包 2 的真实文件系统 checkout 与进程侧文件访问随工作包 3 执行环境落地，不能据此将工作包 2 整体标成完成。同日再追加：工作包 3/4 主体（受控进程 spawner + 数据库权威的懒物化/回写工作区 + 本地 Git 基线/受控提交）、工作包 5 余项（`keeco.project-workspace` AGENTS 索引与分支/脏文件/命令事实）与工作包 6 首批（文件浏览器 + Diff/历史面板）已静态交接，见 [工作区验收](../reviews/2026-10-09-project-workspace.md)；网络隔离、资源配额、依赖获取、命令面板完整形态与真实模型 M1 验收仍未交付，不能据此将工作包 3、6 整体标成完成。不能据此将第 1 或第 6 个工作包整体标成完成。

按“用户能够创建个人项目，让智能体读代码、改代码、运行测试、查看修改并继续开发”的范围，归并为 **6 个必须交付的工作包**。这是责任划分，不是完成率，也不代表只需新增六个文件。

| 工作包 | KeeCo 当前证据 | 首个可用版本必须补齐 | 规模判断 |
|---|---|---|---|
| 1. 个人项目与运行绑定 | 有个人/空间/Session/Run 权威；Session 输入尚无 Coding 项目绑定 | 项目实体、存储归属、会话关联、运行时封存引用、操作授权、生命周期 | 大 |
| 2. 文件检索与可靠修改 | ACP 有受限 read/write 与路径边界 | 目录/搜索/分段读取，create/edit/patch，内容版本与条件写入，冲突反馈 | 中 |
| 3. 编码执行环境与进程任务 | 有 ACP 单程序终端、取消和输出限制；缺完整工具链环境 | 受控进程树、运行时/依赖、cwd/env/网络策略、输出分段、退出/超时/取消、重启后核对 | 大 |
| 4. Git 与可查看的变更 | 未发现当前 Coding Git 执行服务；有通用执行记录 | init/status/diff/log，受控 stage/commit，变更前后基线、已有脏文件保护、历史读回 | 中到大 |
| 5. 代码上下文 | 有上下文组合与可验证历史策略；生产领域适配不等于代码适配 | AGENTS.md 目录作用域、项目/分支/运行环境事实、文件版本、长输出与原文读回 | 中 |
| 6. 项目界面与真实闭环验收 | 有 Session 时间线和产物面板；Coding Agent 页主要是外部客户端接入 | 项目入口、文件与 Diff、命令日志/停止、结果定位、跨会话继续、真实模型任务验收 | 大 |

可继续复用的横向底座如下；“复用”不表示完全无需修改调用方。

| 能力 | 判断 | 接入边界 |
|---|---|---|
| 模型网关、模型选择 | 已有底座 | 使用既有受控模型路径；外部客户端接通不等于 KeeCo 自己会编码 |
| Agent 工具循环 | 已有底座 | 在当前循环中提供 Coding 工具，不再实现第二个循环 |
| Session、Run、排队/继续、记录 | 已有底座 | 补项目与执行环境引用，继承已有授权与回执 |
| 原生工具注册 | 已有接缝 | NativeToolSpec / defineNativeToolDefinitions / ExecutionTarget 可承接独立 Coding 目标 |
| 权限、绑定与取消 | 已有通用机制 | 每次操作仍要检查项目权限；通用 run 取消还需落到整棵进程树 |
| 上下文策略 | 已有通用机制 | 增加 Coding 领域来源和原文读回，不能只套用 Office 的语义 |
| 可安装 Cordis 工具 | 有机制但非本次必需 | 当前安装执行路径有租户范围及代次绑定条件，不能当成个人项目已经接通 |

重要的反证边界：

- CodingAgentPage 的模型接入指南，证明有给外部编码客户端使用模型的入口，不能证明 KeeCo 内置了项目编程。
- collaborationInvocationGroups 中的 code_project_create / code_project_execute 文案不代表存在对应执行器。
- 历史 code workspace Docker 镜像、迁移字段、旧设计提案不能算当前产品能力。
- 缺少上游 PTC/run_code **不是**基础 Coding 的必然阻塞。文件编辑与命令工具足以构成编码循环；程序化工具编排可以以后独立评估。
- 不以代码行数、工具数量或“已完成 70%”估算差距。最重的风险在受信项目绑定、执行环境和失败恢复，而不是工具名字。

## 5. 为什么不优先做 Cordis Coding Plugins

| 维度 | 内置 Coding 模块 | 可安装 Cordis Coding 插件 |
|---|---|---|
| 个人用户开始使用 | 项目创建后即可使用 | 还需决定安装归属、默认配置和工具选择 |
| 复用现有循环 | 可以 | 可以；插件并没有独占这一能力 |
| 文件/命令隔离 | 由执行后端实现 | 同样要由执行后端实现；Context/Fiber 不是操作系统沙箱 |
| 项目、身份、权限、持久化 | 仍需增加 | 仍需增加，不能靠插件声明省掉 |
| 当前接入成本 | Coding 目标与现有桥接接线 | 还包括安装目录、权限范围、版本/代次与新旧运行 |
| 独立发布、热替换 | 首版随 KeeCo 发布 | 是插件的实际收益，但目前不是首版要求 |
| 第三方生态 | 先预留清晰端口 | 适合后续确有独立分发需求的扩展 |

当前源码的具体约束：

- ownedNativePlugin 和原生目录投影要求 scopeKind 为 tenant。它不能直接证明个人账号必须依赖企业，但说明“个人资源自己的 Coding 插件安装闭环”尚不能从这条路径直接获得。
- 执行器核对运行绑定与当前 effective version、publication、generation。新版本生效后，不能假定旧运行会自动获得旧版可执行实例。
- 作者文档仍有升级后重新选择插件的描述；这与 AGENTS.md 的产品要求不一致。若以后选择可安装路线，必须以固定版本/跟随生效版本、新任务解析、已启动任务保留绑定、撤销继续有效为验收标准，不能靠移除后重选解决。
- nativeHostServices 当前主要提供受控模型服务；即使使用插件，也仍需新增宿主侧项目/执行端口。
- DSH 观察策略中依赖 agent/session 的所有者关系，不能直接等同于 KeeCo 原生安装工具的 authority；必须适配实际受信 Run/Session/Project。

因此，插件方案能改变分发与替换方式，**不能省掉六个工作包中最重的部分**。首版没有证据表明收益大于新增复杂度。

重新考虑可安装插件的触发条件：出现多个独立维护的编码后端、第三方语言/工具供应商、用户需要单独选择和升级实现，或者明确的企业发行治理需求。届时复用已有插件基础，不另造插件框架。

## 6. 推荐落地结构

逻辑上划分 Coding 领域服务、模型工具、执行后端和 UI；首版不必把每项拆成独立 npm 包。新增领域包的最终命名与目录在实施时按仓库现有约定确定。

~~~mermaid
flowchart TD
  UI["个人项目与 Session 界面"] --> Admission["既有输入准入与 Run 绑定"]
  Admission --> Loop["既有 Agent 循环与受控模型"]
  Loop --> Bridge["既有原生工具桥接"]
  Bridge --> Coding["内置 Coding 工具与领域服务"]
  Coding --> Projects["项目授权与持久化"]
  Coding --> Files["文件查询与条件修改"]
  Coding --> Jobs["命令任务与执行记录"]
  Coding --> Git["Git 与变更基线"]
  Files --> Env["同一个授权执行环境"]
  Jobs --> Env
  Git --> Env
  Coding --> Context["既有上下文组合的 Coding 来源"]
  Jobs --> Views["日志与 Diff 读模型"]
  Git --> Views
  Views --> UI
~~~

文件工具、shell 和 Git 必须看到同一个执行世界。同一个相对路径必须对应同一项目版本；不能出现编辑宿主目录 A、测试容器目录 B 的情况。

四处主要接线改动：

1. **输入与运行绑定**：在项目被后端授权之后，将项目、执行环境和权限快照绑定到 Session/Run；续跑、排队、派生任务不得通过更换模型参数扩大范围。
2. **工具与执行目标**：实现独立 Coding 目标，通过现有原生桥接注册；在 API 与 worker 的共同装配路径接入。不要将全部实现继续塞入 native-agent-tools.ts，也不要另建 AgentRunService。
3. **上下文来源**：通过现有组合根增加项目指令与代码事实。在设置 referenceComposer 的路径，不能直接调用 addContributor；应向其实际所属 composer 增加领域来源。
4. **API 与 UI 投影**：对真实项目、文件、进程和变更记录提供查询/控制入口，复用 Session 时间线，不让 UI 自己拼接宿主绝对路径或生成实体 ID。

项目是持久资源，可以关联多次会话；结束一次 Run、归档会话和删除项目存储是不同操作。个人项目不要求创建企业；加入或退出企业不能转移或删除个人仓库。

项目、进程任务等 KeeCo 实体使用后端 newEntityId() 生成的小写 UUID v7。Git commit/object ID 属于 Git 外部协议标识，内容版本摘要属于内容身份；二者不替代 KeeCo 实体 ID。

## 7. ACP 终端为什么不够

WorkspaceTerminalService 当前是提供给受授权 ACP 场景的终端能力，接收 argv，绑定 session/turn，限制 cwd 与环境变量。宿主可以启动获准程序；程序运行后受 Seatbelt 策略约束，包括禁止 process-fork、只准特定 process-exec、默认禁止网络。

它适合权限范围很小的单程序工具。npm test、npm run build、常见测试 worker 和构建工具通常会派生其他程序，因此不能将这个终端直接视为完整 Coding runner。不是所有 Git 子命令都需要派生进程，但带 hook、filter、远程传输等流程可能需要。

建议新增明确的 Coding 执行环境契约，保留原场景的约束。首版可以评估受控 Linux 容器后端，或支持进程树的系统沙箱；本地 Docker 可用只是环境条件，不能证明部署形态、安全边界或工具链已经就绪。

首版后端必须真实兑现：

- 只挂载授权项目及必要工具缓存；不把宿主整个工作区、主目录、数据库凭据或 Docker socket 暴露给项目代码。
- 执行文件工具、Git 与命令时使用同一环境身份与路径映射。
- 支持必要的进程树；任务取消和限时结束后确认子进程清理，不能只停止父进程。
- 区分 started、running、exited、timed_out、cancelled、lost/unknown；输出出现或流结束都不自动代表成功。
- 限制 CPU、内存、进程数、磁盘和输出；不宣称底层无法实际执行的配额。
- 日志支持有界读取和偏移续读；超过模型上下文不等于丢弃完整执行证据。
- 首版使用明确的运行时与预置依赖范围；真实用户项目还需要受控依赖下载或导入路径。无网络演示不能冒充通用工程支持。
- 宿主重启后依靠持久任务标识和执行器实际状态进行核对。未知的外部副作用不能被标成成功或盲目重新执行。

现有原生目标桥接包含 30 秒 deadline 的默认值。长时间构建需要任务句柄和后续查询，或明确扩展 deadline 契约；不能把一次长命令硬塞进一个短调用后声称完成。

## 8. Git 与编辑的完成标准

文件编辑应先读取已有内容，再以版本条件写回；两个会话或用户同时修改时必须返回冲突，不能悄悄覆盖。新增文件需要“仅不存在时创建”的语义。原子写入与陈旧内容检测缺一不可，单纯先检查 mtime 再写存在竞争窗口。

基础 Git 首版应包含本地 init、status、diff、log，以及明确授权范围内的 stage/commit。GitHub PR、远程 push、凭据接入属于后续外部服务能力，不妨碍首先完成本地 Coding。

仓库最终 diff 与“本轮智能体造成的差异”需要区分。首版可以用串行写入与运行前基线降低复杂度；仍须保存用户原有未提交内容，展示并发变更冲突，并覆盖 shell 生成/修改文件。不要把最终 git diff 全部标成智能体本轮修改。

回退应对确定的文件版本与当前内容进行条件核验；不可承诺任意 shell 命令或外部效果都可撤销。不使用 reset --hard 或 clean 来实现无条件“恢复”。

worktree 可以降低多个任务改同一份文件的冲突，但共享 Git 元数据，**不是安全沙箱**。首版单项目串行执行即可；并行工作树放在基本闭环稳定之后。

## 9. 分期与验收

### M1：个人用户可完成一次真实编码任务

交付六个工作包的最小纵向切片：个人项目、文件读写/搜索、受控命令、基础本地 Git、项目指令、文件/Diff/日志视图。限定一个已明确支持的运行环境与语言工具链，使用真实模型通过既有 Session 输入入口运行。

验收任务：创建或导入一个带测试的小型 TypeScript 项目 → 用户提出 bug → 智能体定位并复现失败 → 修改文件 → 测试通过 → 用户查看准确 diff → 新会话继续该项目。模型的“已修复”文字不能代替命令 exit code、测试输出和实际文件。

### M2：可持续开发

补齐依赖获取、长命令日志、执行环境重建、进程重启核对、历史变更读回、精确冲突提示和有条件恢复。根据首轮任务评测优化检索、编辑失败恢复和上下文增长。个人项目跨会话与服务重启保持可用。

### M3：成熟开发工作台

按需求扩展多任务 worktree、交互终端/PTY、开发服务预览、远程授权设备、GitHub/GitLab、PR、LSP/索引及调试。这里可以引入具有独立价值的插件，不将整套 IDE 能力列为首版前置条件。

| 必须覆盖的验收类别 | 判定标准 |
|---|---|
| 个人闭环 | 没有企业与管理员介入也能创建项目、编码、继续 |
| 工具真实可达 | 模型经正常 Session/Run 调到真实文件与命令，不使用测试专用捷径 |
| 修改正确性 | stale revision、未读取覆盖、新文件竞争、部分 patch 失败有明确结果 |
| 路径与身份 | 越界路径、符号链接、另一用户项目、被撤销授权均被实际执行端拒绝 |
| 构建与取消 | 能运行有子进程的测试/构建；停止后确认整棵进程树结束 |
| 输出与失败 | 长输出可续读；非零退出、超时、取消、失联不被混为成功 |
| Git 与脏文件 | 用户已有未提交内容不丢失；命令修改和文件工具修改均可查看 |
| 恢复与重复 | 重复请求不重复产生已确认效果；重启后核对任务而非伪造结束 |
| 上下文 | 适用目录指令、分支及文件版本正确；压缩后的内容可以回读原始证据 |
| 授权继承 | 排队、续跑、派生任务保持原项目边界，撤销仍生效 |
| 用户身份关系 | 加入/离开企业不改变个人项目归属；企业资源限制不因切换个人空间失效 |
| 扩展版本（采用插件后） | 新任务解析版本，运行保留绑定，升级无需移除重选，撤销不失效 |

实施规模为跨领域的中等到较大新增能力，不是几天内补两个工具，也没有证据要求推翻整个内核。本轮没有完成纵向执行环境原型，不给看似精确的人日、完成百分比或性能承诺。M1 真实闭环跑通后，再根据接口改动和失败用例更新排期。

## 10. 现有验证与局限

2026-10-09 在当前工作区执行：

~~~text
/Users/zhpeng/.nvm/versions/node/v24.18.0/bin/node node_modules/vitest/vitest.mjs run \
  tests/native-tool-receipt-replay.test.ts \
  tests/cordis-plugin-composition.test.ts \
  tests/cordis-native-services.test.ts \
  tests/acp-workspace-access.test.ts

Test Files 4 passed (4)
Tests      20 passed (20)
Duration   3.67s
~~~

覆盖现有工具意图/回执重放、扩展组合与生命周期、安装工具模型权限，以及 ACP 授权文件/终端边界。测试采用内存设施和临时文件目录；没有向日常共享数据库写入验收实体。

这不是新 Coding 功能测试；部分包导入解析到现有构建产物，本轮未执行全量重编译。未运行三个参考项目的完整测试、未做跨项目性能对比、未做 KeeCo Coding 浏览器端到端验收。

未来数据库与浏览器验收必须遵循 scripts/acceptance/README.md，使用独立测试数据库临时 schema、独立附件目录与 cookie，结束清理。本轮未改变本地运行配置或切换服务目录。

## 11. KeeCo 证据索引

| 编号 | 源码/文档 | 用于判断 |
|---|---|---|
| K1 | [原生工具桥接](../../packages/execution-plane/src/harness/native-tool-bridge.ts) | NativeToolSpec、Run 解析、ExecutionTarget 投影、30 秒默认 deadline |
| K2 | [API 装配](../../apps/api/src/app.ts) | 原生工具注册与实际运行链路接线 |
| K3 | [Worker 装配](../../packages/execution-plane/src/worker.ts) | 同一能力在 worker 中的装配及上下文来源 |
| K4 | [Session 执行端口](../../packages/execution-plane/src/session-run-port.ts) | nativeTools、prepareSessionExecution、继承执行绑定 |
| K5 | [Session 输入契约](../../packages/contracts/src/session-inputs.ts) | 当前输入未提供 Coding 项目绑定 |
| K6 | [默认原生工具](../../packages/execution-plane/src/native-agent-tools.ts) | 当前工具清单、运行/权限复核及取消 |
| K7 | [工作区授权](../../packages/agent-runtime/src/execution/workspace-access.ts) | 每轮权限、路径与撤销 |
| K8 | [ACP 文件服务](../../packages/agent-runtime/src/execution/workspace-files.ts) | 现有受限 read/write，不等于完整编辑器 |
| K9 | [ACP 终端服务](../../packages/agent-runtime/src/execution/workspace-terminals.ts) | argv、cwd/env、内存终端句柄与输出限制 |
| K10 | [隔离策略](../../packages/agent-runtime/src/execution/sandbox-policy.ts) | process-fork 禁止、特定 exec、网络与资源约束 |
| K11 | [插件执行器](../../apps/api/src/cordis-native-executor.ts) | tenant 范围、live generation 与绑定校验 |
| K12 | [插件目录](../../apps/api/src/cordis-plugin-catalog.ts) | 当前安装可见范围 |
| K13 | [安装宿主服务](../../apps/api/src/cordis-native-services.ts) | 受信调用范围与模型服务，尚非 Coding host |
| K14 | [HarnessBootstrap](../../packages/execution-plane/src/harness/bootstrap.ts) | 安装 hostServices 与原生工具注册接缝 |
| K15 | [上下文实现](../../packages/agent-context/src/index.ts)、[说明](../../packages/agent-context/README.md) | 领域策略和 configured composer 的来源归属 |
| K16 | [Session 页面](../../src/client/app/session/SessionPage.tsx) | 当前面板，没有完整项目/Git/终端工作台 |
| K17 | [Coding Agent 页面](../../src/client/app/pages/CodingAgentPage.tsx) | 外部编码客户端的模型接入入口 |
| K18 | [调用文案](../../src/client/app/pages/collaborationInvocationGroups.ts) | code_project 标签不能充当执行器证据 |
| K19 | [插件选择契约](../../packages/contracts/src/session-plugins.ts)、[作者文档](../../runtime/CORDIS-PLUGIN-AUTHORING.md) | 版本语义及文档需要校准之处 |
| K20 | [隔离验收入口](../../scripts/acceptance/README.md) | 后续真实验收的数据库与资源隔离要求 |

官方项目入口：[DeepSeek Harness](https://www.deepseek.com/harness/en/)、[ZCode](https://github.com/zai-org/ZCode)、[Codex](https://github.com/openai/codex)。借鉴或移植具体实现时须按对应提交保留许可与来源记录；本轮仅研究，没有复制上游实现进入生产代码。
