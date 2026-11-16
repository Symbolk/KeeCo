# 组件接入标准与实现核验

本文明确应用、智能体、插件、技能、MCP 和宿主组件的接入边界。统一应用契约以 [app.yaml 规范](../../packages/app-store/README.md)和共享 schema 为准；本文不创建第二种应用声明格式。

实现核验日期：2026-11-12。核验对象是当前工作区源码，包含尚未提交的应用体系改造。下文将现有实现与后续必须完成的要求分开；测试通过不等于已验证任意第三方服务或真实模型。

## 1. 核心定义

| 对象     | 定义                                               | 声明或协议                                             | 在产品中的职责                                         |
| -------- | -------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------ |
| 应用     | 有稳定身份、独立版本、安装生命周期的产品单元       | 根目录 `app.yaml`                                      | 分发、安装、更新、依赖与组件归属                       |
| 智能体   | 接受任务、维护执行上下文并返回结果的执行主体       | ACP、A2A 或明确版本的厂商接口                          | 会话与任务执行；协议名称不决定产品身份                 |
| 插件     | 分发扩展能力的包；需区分外部组件包和宿主可执行扩展 | Agent Plugins 等指定包规范；可执行扩展另需宿主运行契约 | 可以包含技能和 MCP；不等于任意 JavaScript 文件         |
| 技能     | 可按需加载的任务指令与配套资源                     | Agent Skills / SKILL.md                                | 为会话提供方法和参考，不自行授予工具权限               |
| MCP      | 向智能体暴露工具和上下文的服务协议                 | Model Context Protocol 的明确版本与传输 profile        | 用户单独连接服务、批准工具和管理调用权限               |
| 宿主组件 | 已由可信宿主装配的业务服务                         | KeeCo 服务注册与执行契约                               | 文件、文档、数据等业务能力；不接受包自行提升为宿主服务 |
| 协议目录 | 平台互操作能力的说明                               | 从实现与验收证据形成的支持说明                         | 只展示版本、角色、传输及限制，无安装生命周期           |

`app.yaml` 中的 `plugin` 驱动不等于 Agent Plugins 格式。后者 v1 标准化的组件是 Skill 和 MCP，接入时应保留这些组件类型；不得因为来源叫插件，就将整个包当作可执行 JS 入口。

应用是安装单元，组件是执行或内容单元，菜单分类是发现视图。一个应用可提供多个组件；跨分类展示仍须引用同一个应用、版本和具体安装，不得复制身份与授权记录。外部智能体目录当前仍有独立接入路径，尚未全部满足这一目标。

## 2. 当前实现矩阵

“已实现”指存在相应源码与测试；“统一接入”还要求真实组合根注册驱动、完成准备、会话绑定及实际调用，不能只依据 schema、卡片或文件存在判断。

| 类别          | 已有实现                                                                            | 接入统一 app.yaml 链路的现状                                                                                                       | 缺失或明确限制                                                                                                      |
| ------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 应用基础      | `parseAppPackage`、严格清单校验、字节摘要、版本/安装/连接记录、准备租约、撤销与恢复 | 已有 SQLite/PG 存储和 API；实际新组件宿主注册见个人本地组合根                                                                      | 有依赖的应用在准备阶段明确拒绝；不能宣称通用依赖装配完成。未找到 Web 组合根对应的新 `attachHost` 注册               |
| MCP           | SDK 客户端、stdio/Streamable HTTP、发现/调用、逐次授权、取消与恢复                  | 本地 ApplicationMcpRuntime 已注册；Agent Plugins 中的 MCP 声明也进入同一连接批准链路                                               | tools-only；resources/prompts 和旧 SSE 未桥接。导入不会自动连接或授予权限                                           |
| 技能          | 严格 Agent Skills 解析、原始资源和既有 Skill owner                                  | app.yaml 包解析执行 Skill 语义校验；ApplicationSkills 已注册，指令与资源读取绑定安装修订及字节摘要                                 | 指令/单次文本资源最多 64 KiB；不执行脚本；外部指令只可组合明确选择的同一安装修订 MCP 工具；其他应用及宿主能力仍受限 |
| Agent Plugins | 1.0.0 清单、skills/mcp.json 发现、原始字节与原始版本                                | 新增显式导入 API 和贡献入口，生成 app.yaml 并保留 upstream/ 文件；Skill/MCP 组件共享应用身份、安装和撤销；SSE 声明保留并报告不支持 | 未知扩展只保存和报告；旧 StandardPluginService 记录未自动迁移，不能宣称所有客户端扩展都可执行                       |
| 可执行插件    | Cordis 及既有插件平台有注册、资源拥有、执行和释放路径                               | 新 schema 支持 `plugin.entry`，新宿主尚未注册通用 plugin 驱动                                                                      | 单个 JS 入口不足以构成执行准入；缺少新应用体系中的插件加载、导出与执行绑定契约实现                                  |
| ACP 智能体    | v1 官方 SDK、Client/Agent、会话、权限、取消和恢复                                   | 新 ApplicationAgentAdapters 将已注册本机 provider 接入应用连接、准备和封存会话绑定，实际调用复用原执行器                           | 仅接通现有 provider 别名；任意 ACP endpoint 的应用接入仍未提供。原生会话入口保留                                    |
| A2A 智能体    | 1.0 Agent Card、JSON-RPC/HTTP、流式任务、取消、持久化和恢复                         | 原协议服务保留；任意 A2A peer 尚未进入新 agent-adapter 应用连接                                                                    | 不支持 push notifications、extended Agent Card；本次没有扩大这些协议承诺                                            |
| 宿主服务      | 本地新组合根注册 notifications、todos、files、documents、data 五项服务驱动          | 这五项有新应用准备和执行接线                                                                                                       | 其他预置 app.yaml 的存在不证明其服务驱动已经完成切换；移动端/Web 另需对应装配证据                                   |
| DSH 插件格式  | 历史 tlaic.plugin.release/v1 解析；已有 Harness 底层组件                            | 当前 DeepSeek Harness 插件接入按本轮范围暂缓                                                                                       | 目标是当前 npm/Cordis 包与 dsh 元数据；历史格式不代表当前规范兼容                                                   |

MCP 代码声明的协议 profile 为 `2026-07-28` 和 `2025-11-25`；SDK 版本与协议版本分开记录。当前依赖为 MCP client 2.3.0、core 2.0.0，ACP SDK 1.4.0，A2A SDK 1.2.0。这些依赖版本只提供复核线索，不是兼容性证明。

### 主要源码证据

- [共享组件 schema](../../packages/contracts/src/app-definition.ts)：五种驱动及能力、连接、权限引用。
- [包解析](../../packages/app-store/src/app-package.ts)：入口文件检查与摘要；[准备协调器](../../packages/app-store/src/application-preparation.ts)：依赖拒绝、驱动检查、租约、验证与释放。
- [应用服务](../../packages/app-store/src/application-service.ts)：预置字节准入与宿主注册；[本地组合根](../../apps/api/src/local-entry.ts)：实际 `attachHost` 和连接 authority。
- [MCP 应用驱动及准入](../../apps/api/src/application-mcp-runtime.ts)、[应用执行](../../apps/api/src/application-execution.ts)、[MCP 功能声明](../../packages/protocol-mcp/src/service.ts)。
- [Agent Skills 解析](../../packages/imports/src/standard/skill.ts)、[Skill owner](../../apps/api/src/standard-skill-owner.ts)、[SQLite Skill 装配](../../apps/api/src/local-skills.ts)。
- [Agent Plugins 解析](../../packages/imports/src/standard/package.ts)、[标准插件生命周期](../../packages/plugin-platform/src/standard-service.ts)、[旧接入 API](../../apps/api/src/standard-plugin-import.ts)。
- [ACP client](../../packages/protocol-acp/src/client.ts)、[ACP agent](../../packages/protocol-acp/src/agent.ts)、[A2A Card](../../packages/protocol-a2a/src/card.ts)、[A2A client](../../packages/protocol-a2a/src/client.ts)、[A2A server](../../packages/protocol-a2a/src/server.ts)。
- [DSH 发布格式解析](../../packages/imports/src/formats/dsh.ts)。`startMcpDshToolSync` 是已安装 MCP 到 Harness 工具目录的同步，不能作为 DSH 插件包运行支持的证据。

### 外部智能体目录核对

当前代码已列出 10 个 provider，而不是早期讨论的 8 个；列入目录不表示已安装、已授权或握手成功。

| Provider                                         | 源码体现的接入方式                                        | 本次结论                                                           |
| ------------------------------------------------ | --------------------------------------------------------- | ------------------------------------------------------------------ |
| Codex                                            | Codex App Server                                          | 厂商适配器，不应标为 ACP/A2A                                       |
| Claude Code                                      | structured print                                          | 厂商适配器，不应标为 ACP/A2A                                       |
| OpenCode                                         | ACP                                                       | 已有适配实现，实际可用性仍需本机连接与权限                         |
| Cursor、DeepSeek Harness、OpenClaw、Hermes Agent | 原生 ACP 命令入口                                         | 已有发现/启动/交互代码；不能由存在 executable 推断握手成功         |
| ZCode                                            | ZCode App Server                                          | 厂商适配器                                                         |
| WorkBuddy                                        | 按选中的配置路径显示 ACP · Streamable HTTP 或 A2A · stdio | 已修正发现结果的标签并加入两条配置路径的回归测试；标签不是握手证明 |
| Kimi Work                                        | 只读检测；configuration 返回 null                         | 安装后状态仍为 unsupported；当前没有可用运行适配器                 |

证据：[发现目录](../../packages/plugins/src/builtin/external-agents/discovery.ts)、[原生 ACP 配置](../../packages/plugins/src/builtin/external-agents/native-acp-config.ts)、[WorkBuddy 原生路径](../../packages/plugins/src/builtin/external-agents/workbuddy-native.ts)、[HTTP 传输](../../packages/plugins/src/builtin/external-agents/workbuddy-http.ts)。这些是实现事实核对，本次没有登录或运行用户的第三方智能体。

## 3. 统一接入规则

以下是后续新增接入和现有链路收敛必须满足的目标，不表示前述缺失已完成。

### 3.1 唯一入口与原生语义

1. KeeCo 应用 authoring/intake 的唯一入口是根目录 `app.yaml`，统一调用 `parseAppPackage`；不得增加 `agent.yaml`、`skill.yaml`、另一种应用 JSON 或前端私有解析器作为替代权威。
2. 原生 `SKILL.md`、`plugin.json`、`mcp.json`、Agent Card 与协议消息按各自规范解释。原生插件的核心元数据不得由 app.yaml 改写；app.yaml 管理 KeeCo 包身份、组件引用与治理要求。
3. 原生格式导入器可以生成 KeeCo 应用包，但必须保留源文件、摘要、来源及不支持项，并通过同一包解析流程。平台版本与原始版本分别保存；不能伪造上游 semver。
4. 原生 Agent Plugins 来源使用共享 `origin: { format: agent-plugins, specVersion: 1.0.0, manifest: upstream/plugin.json }`；原始版本保留在原始清单中。来源字段不是签名、授权或信任证明；私有包发布时从原始字节重新生成并核对完整包摘要。
5. 用户手动添加远程 MCP 或智能体时，可由接入服务生成清单；不要求远端服务维护 KeeCo 文件。此便捷导入路径需落到真实包与安装记录，不能成为第二套目录。

### 3.2 统一驱动生命周期

所有组件沿用现有 `ApplicationComponentDriver`：

```text
prepare(installation, lease, version, component, connections, files, signal)
  → handle { exports, verify(), dispose() }
```

- `prepare` 必须验证原生内容、宿主条件、连接及当前版本；返回实际可用导出，不能仅复制清单。
- `verify` 检查存活、连接修订、有效版本与所有权；凭据/授权变动后不得继续沿用过期能力。
- `dispose` 撤下导出并释放本次拥有的资源；取消、部分失败和重复释放均有明确结果。
- 准备接口不是执行器，也不是授权。实际调用必须携带可信安装/版本/组件/修订绑定，走共享 Session、Harness、资源授权与审计路径。
- Skill 的 instruction 消费、智能体的 session/task 执行需要各自的运行接线；不能全部伪装为普通工具，也不能只接 prepare 就宣称完整接入。

### 3.3 身份、授权与持久化

能力管理页授权的对象是当前用户的 KeeCo 系统，不是某个智能体。通过 `scope: system` 管理的权限统一保存到 `system:keeco` 策略：该用户的会话、智能体与自动化读取同一许可，调用记录仍保留实际执行主体。应用已有的资源级策略保持独立；系统授权不能扩大外部账号、资源范围、企业策略或任务绑定。

已有按执行主体保存的授权不自动扩大为系统授权，也不删除其历史记录。首次明确设置系统权限后，该能力以系统策略为准；设为未设置不恢复旧主体的持续授权。任务批准与系统策略修订分别校验，旧主体授权不能绕过新的系统禁用。

- 应用/版本/安装/连接等实体使用可信后端或宿主分配的小写 UUID v7；协议侧 session/task/tool 名称是外部引用，不代替 KeeCo 身份。
- 清单只声明权限需求。凭据、连接批准、实际资源授权、安装状态独立保存；已安装、已连接、已授权分别判断。
- 区分服务凭据与模型请求路径；厂商自有账号运行不能宣称经过 KeeCo 模型网关。
- 调用前验证授权仍然有效；撤销后停止新调用。未知执行结果保持 unknown，不自动重发可能有副作用的请求。
- 个人本地以 SQLite 和本地宿主为准；Web/PG 单独装配与验收，不能由一个环境的测试推断另一个环境可用。
- 收敛旧安装/连接时保留身份、引用、历史和恢复路径，以追加迁移实施；不得用清空记录实现“统一”。

## 4. 各类接入要求与验收

### 4.1 Skill

采用 [Agent Skills 规范](https://agentskills.io/specification)。入口必须是符合规范的 SKILL.md；名称与目录、frontmatter、正文和引用资源由共享严格解析器验证。保留 scripts/references/assets 原始内容，按需读取；`allowed-tools` 不可生成 KeeCo 授权。

ApplicationSkills 复用 `parseAgentSkill`，从当前所有者的不可变应用版本读取字节，并将 instruction 独立封存到会话绑定。`skill.read` 可以列出和按需读取这些指令及其 references/assets/scripts 文本；读取脚本不等于执行脚本。脚本执行另走受权执行路径。最低验收：合法/非法技能、引用文件边界、停用后新会话不可加载、已绑定版本可追溯、更新不串版本、脚本无授权被拒绝、崩溃后资源恢复。

### 4.2 MCP

采用明确 profile 的 [MCP 规范](https://modelcontextprotocol.io/specification/2026-07-28)。服务发现得到的真实工具 schema 是调用合同；工具变更需要更新发现结果及相关授权判断。声明支持 stdio/Streamable HTTP 不代表支持旧 SSE 传输；Agent Plugins 的 mcp.json 能解析某种 transport，也不代表运行时能够建立该连接。

延续现有连接 authority、凭据端口和逐次授权。最低验收：独立 stdio/HTTP peer、协议 profile、分页发现、参数和输出校验、取消、撤销、重启、连接修订漂移、多用户隔离、未知结果不重发。resources/prompts 如未实现，始终明确不支持；新增它们需独立能力映射及授权验收。

### 4.3 智能体

ACP 采用 [Agent Client Protocol v1](https://agentclientprotocol.com/protocol/v1/overview)，A2A 采用 [A2A 1.0 对应规范](https://a2a-protocol.org/latest/specification/)。对照规范时记录具体版本，不能让 latest 链接自动变更支持承诺。

ACP 以初始化与能力协商为准，按实际支持启用会话恢复、文件、终端和权限回调。A2A 以获准 Agent Card、接口和任务语义为准；Card 中的 skills 是智能体能力介绍，不等于可安装的 SKILL.md。

厂商接口允许独立适配，但必须标识接口与兼容版本，使用相同任务/会话/产物/取消/授权边界。最低验收：真实协议 peer 握手、会话隔离、流式更新、权限拒绝、取消、失联 unknown、恢复、安装停用和授权撤销。官方 SDK fixture 验证互操作；真实厂商连接与真实模型行为另外验收。

本地 `agent-adapter` 已复用现有九个可执行 provider（不含 Kimi Work），连接 authority 为 `keeco.external-agents`，reference 为 provider 别名。应用内导出为 `run`、`status`、`reconcile`；会话绑定保留安装修订，实际 dispatch 仍使用原 `external.<provider>.<operation>` 能力和权限。连接只关联已配置的 provider，不表示完成模型调用或第三方认证。

### 4.4 插件

外部包采用 [Agent Plugins 1.0.0 规范正文](https://agent-plugin.org/en/specification)（本次查阅标为 Working Draft）。以正文为准，不能只依据 SDK 或单篇指南作“完全兼容”结论。

保留 plugin.json、固定组件位置及原始扩展数据；按规范区分整个包失败、组件类型失败和单个条目跳过。未知扩展可以保存并报告不支持，不赋予执行语义。未知顶层字段及非对象 extensions 的处理以规范正文的例外规则为准。

Agent Plugins 包应生成对应 skill/mcp 组件并记录来源；仅当存在独立宿主扩展实现时，才使用 `plugin` 驱动。可执行插件必须有明确导出、依赖、受限上下文、资源拥有及释放协议，并复用 Cordis 和既有执行准入；不能 `import(entry)` 后直接信任包内代码。

最低验收：官方样例、坏清单、路径越界、混合组件、未知扩展、原始字节保留、缺失 owner 不假启用、更新回滚/恢复、停用卸载释放、跨分类共享身份。新导入入口为 `POST /api/v1/applications/imports/agent-plugins`；它只生成并校验应用包，不保存、安装、连接或授权。之后使用既有创建、发布、安装接口。现有 StandardPluginService 记录仍保持独立，不自动重新分配身份。

### 4.5 宿主服务和 DSH

宿主组件只允许注册的 service，由对应业务 owner 校验权限并执行。最低验收包括清单导出与真实工具一致、资源权限拒绝、停用撤下、不可用宿主拒绝及原业务引用保留。

DeepSeek Harness 当前插件使用 npm 包、Cordis 插件导出及 package.json 的 dsh.bundle/profile 元数据，依据[官方包指南](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cookbook/adding-a-package.md)和[官方 ACP bundle 清单](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/acp-app/package.json)核对。当前上游仍在快速迭代，本轮按用户调整后的范围暂不实现其插件装载。旧 `tlaic.plugin.release/v1` 仅作历史格式识别。DeepSeek Harness 智能体经 ACP 接入是另一件事，不证明其插件可在 KeeCo 执行。

## 5. 页面和支持声明

能力详情用于介绍、能力和来源；管理进入设置中的具体安装，右上角显示安装/启停/卸载，下方管理连接和权限。协议目录仅用于解释支持范围。A2UI 是交互界面协议，不属于五种安装组件驱动；本次未对其完整兼容性作验收。

当前 [协议页面](../../src/client/app/pages/applications/ProtocolSupportPage.tsx)是静态支持文案，[分类筛选](../../src/client/app/workspace/capabilitySections.ts)按组件 driver 匹配。它们不能充当运行时能力证明。后续应由同一份兼容性数据提供：协议版本、角色、传输、已实现功能、限制、可用宿主与验收依据；连接健康状态另由具体连接提供。

“插件”分类已同时读取 `origin.format` 与 plugin 驱动，因此原生 Agent Plugins 包即使只含 Skill/MCP，也可进入插件分类；各分类仍共享同一应用身份。智能体应用管理页提供关联/断开按钮，并复用原生 provider 权限页。

## 6. 接入操作与后续范围

- **Agent Plugins**：能力目录 → 添加/贡献入口 → 选择 Agent Plugins → 选择含根 plugin.json 的完整文件夹 → 填写 KeeCo 包标识和发行版本 → 检查 → 保存 → 发布 → 安装。原始版本和诊断单独显示；需要 MCP 时进入管理页显式配置、批准工具并连接。
- **Agent Skills**：根 app.yaml 声明 skill 组件，入口如 skills/review/SKILL.md，frontmatter name 必须为 review；能力声明 kind: instruction、export: instruction，并加入 use-in-session 入口。安装后在会话中选择指令；可同时选择同一安装修订中的 MCP 工具，每次调用仍须授权。`allowed-tools` 不产生权限。
- **本机智能体应用**：参考 [Codex 声明](../../tests/fixtures/app-definitions/codex/app.yaml)，adapter 与连接需求使用现有 provider 别名。安装后在管理页关联已配置的智能体，并在原权限页授权；不会创建第二个执行器或复制账号凭据。
- **MCP**：沿用 app.yaml 的 mcp 组件、连接需求与 discovery/allowlist；批准具体服务、工具后连接，变更和撤销沿用现有流程。

尚未覆盖：任意 ACP/A2A peer 的便捷应用导入、旧安装记录迁移、任意可执行 JS 插件、应用依赖装配、Web/移动宿主同等运行能力、MCP resources/prompts。DSH 当前插件按用户决定暂缓。不能把这些项目写成已兼容。

完成标准是“源格式验证 → 应用包 → 准备 → 当前连接与授权 → 会话使用 → 撤销与恢复”可验收；协议和驱动测试不替代真实第三方账号验收。

## 7. 本次验证记录

- Node.js 24.18.0、npm 11.16.0；执行 npm ci --ignore-scripts 和项目 postinstall，未引入新依赖版本。
- 新的 Skill / Agent Plugins 导入 / 本机智能体驱动 / 会话绑定测试使用隔离的临时 SQLite 和制品目录；测试适配器不调用真实模型。
- 后端相关 45 个文件累计 377 项测试通过，覆盖新驱动、导入、原有插件/技能、MCP 生命周期、执行绑定和 ACP/A2A 独立 peer 互操作。
- 最终执行入口回归 28 个文件、197 项测试通过（与上述测试有重叠）。补充核验应用 Skill 的桥接入口和模型入口：只有应用指令、没有旧 Skill 记录时仍加载；缺少指令 authority 时拒绝运行；外部内容保持为用户角色参考材料。
- 前端相关 5 个文件、61 项测试通过，覆盖原生导入选择、智能体显式连接、会话选择和应用页面。
- 服务端构建与移动可信包构建通过，后者验证无 Node 内置模块、pg 或动态模块加载进入可信包。
- npm run check 已执行，通过清单、公共源码、文档、ESLint、架构及样式 token 检查，在已有客户端组件边界 Node 测试失败（模型设置、资料、会议、白板等页面）；后续全量阶段未执行。
- 独立全量类型检查发现已有 vitest.config.ts 的 projects.extends 类型不兼容；受影响客户端的类型检查另行执行。
- PostgreSQL 全量、真实第三方账号、真实模型行为与移动端接入验收未执行；不根据确定性测试宣称这些场景可用。
