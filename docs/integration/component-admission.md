# 组件接入与授权

## 安装和发布

| 组件         | 接入方式                                                                                                                     | 安装后如何使用                                                                                                                                                                                                            |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 标准插件     | 通过 `POST /api/v1/standard-plugins/imports` 校验并导入包，通过 `POST /api/v1/standard-plugins/installations` 安装具体修订。 | 宿主准备受支持的组件。用户在插件设置中管理启停、连接和授权。[导入接口](../../apps/api/src/standard-plugin-import.ts) · [插件生命周期](../../packages/plugin-platform/src/standard-service.ts)                             |
| 技能         | 技能模块验证并发布指定技能版本。Agent Plugins 包中的技能由标准导入器解析。                                                   | 会话选择绑定已安装的技能修订，读取指令和资源沿用技能所有者的权限。[技能发布](../../packages/plugins/src/modules/skills/publication.ts) · [安装与会话选择](../../packages/plugins/src/modules/skills/installation-host.ts) |
| 已发布智能体 | 智能体模块校验发行版本及其技能依赖，发布到插件资源目录。                                                                     | 会话选择绑定具体安装和发行版本，由智能体宿主验证执行条件。[智能体发布](../../packages/plugins/src/modules/agents/publication.ts) · [安装宿主](../../packages/plugins/src/modules/agents/installation-host.ts)             |
| 模型         | 模型路由模块将选中的模型发布为资源，校验当前来源和路由。                                                                     | 调用沿用模型网关和已有凭据。[模型发布](../../packages/plugins/src/modules/model-routing/publication.ts)                                                                                                                   |
| MCP          | 用户在 MCP 设置中注册服务，也可导入含 MCP 声明的插件。                                                                       | 用户配置连接和允许的工具，宿主按实际发现结果及当前权限调用。[注册与连接入口](../../apps/api/src/standard-plugin-import.ts)                                                                                                |
| 飞书日历     | 桌面飞书插件通过自身安装入口配置日历来源。                                                                                   | 读取、修改和删除分别校验已绑定账号及日历范围。[日历来源](../../packages/plugins/src/modules/feishu/calendar-source.ts) · [安装宿主](../../packages/plugins/src/modules/feishu/calendar-installation-host.ts)              |

共享插件资源接口提供版本查询、安装计划、配置、安装控制和会话选择。业务模块负责校验可发布的来源。安装、会话选择和调用均按所有者校验。更新通过原安装 ID 创建新修订，已绑定的会话继续引用所选修订。[资源接口](../../apps/api/src/plugin-resources.ts) · [安装与授权契约](../../packages/contracts/src/plugin-resources.ts)

## 原生格式与协议

- Agent Skills 保留 `SKILL.md`、frontmatter 和引用资源。`allowed-tools` 声明描述技能需求，实际权限由宿主决定。[技能解析器](../../packages/imports/src/local-preview/standard/skill.ts)
- Agent Plugins 导入器解析 `plugin.json` 及其技能和 MCP 声明，保存原始来源、组件和诊断。宿主只装配已支持的组件。[标准包解析器](../../packages/imports/src/local-preview/standard/package.ts)
- MCP 按实际协商的传输和工具 schema 执行。凭据、连接批准和每次调用的授权独立校验。[MCP 服务](../../packages/protocol-mcp/src/service.ts)
- ACP 智能体按握手协商的能力建立和恢复会话。A2A 智能体按获准的 Agent Card 和任务接口执行。厂商适配器沿用各自的配置、权限和取消机制。[ACP 客户端](../../packages/protocol-acp/src/client.ts) · [A2A 客户端](../../packages/protocol-a2a/src/client.ts)
- 本机可执行扩展通过 Cordis 装配。宿主拥有资源并在停用时释放。DSH 历史发行格式由导入模块识别。[DSH 格式解析](../../packages/imports/src/formats/dsh.ts)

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

证据：[发现目录](../../packages/plugins/src/modules/external-agents/discovery.ts)、[原生 ACP 配置](../../packages/plugins/src/modules/external-agents/native-acp-config.ts)、[WorkBuddy 原生路径](../../packages/plugins/src/modules/external-agents/workbuddy-native.ts)、[HTTP 传输](../../packages/plugins/src/modules/external-agents/workbuddy-http.ts)。这些是实现事实核对，本次没有登录或运行用户的第三方智能体。
