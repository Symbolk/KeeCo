# 本机原生智能体运行验收

2026-10-21，macOS 本机当前工作区；使用已安装原生程序和真实模型服务。所有 KeeCo 会话、Run/Call、目录授权、审批与附件写入独立临时 SQLite 和目录，未向日常业务库写入验收实体。

## 接入与本机配置

| 智能体           | 实测版本                                                  | 执行入口                         | 登录与模型                                                                    |
| ---------------- | --------------------------------------------------------- | -------------------------------- | ----------------------------------------------------------------------------- |
| DeepSeek Harness | `@deepseek-ai/dsh` 0.2.1-rc.2                             | 原生 ACP `--profile acp`         | 沿用已有 DSH 配置                                                             |
| OpenClaw         | 2026.10.5，Node 24.18.0                                   | 官方 A2A，KeeCo 自有受限 Gateway | 原生 SecretRef 引用 Claude Code 已有连接；Sophnet `sophnet/claude-sonnet-4-6` |
| Hermes Agent     | `0dbaf33f67acf1f6d8e8e6c6efe8042ef8db98c4`，Python 3.14.3 | 原生 `hermes acp`                | 原生提供方 `key_cmd` 引用 Claude Code 已有连接；同一 Sophnet 模型             |

按用户明确选择设置 Sophnet。原 OpenClaw 火山 Coding Plan 实际返回订阅无效／过期，原 Hermes 未选模型。修改前保留原配置备份；KeeCo 不保存上述服务的明文密钥，也没有把它们配置为 KeeCo 默认模型。Claude Code 凭据文件访问权限收紧为 0600，供原生 SecretRef 验证。

本机 DSH 安装在 `~/workspace/ai-native/deepseek-harness`；OpenClaw 更新官方 npm 运行时并经官方 doctor 迁移配置；Hermes 使用原仓库锁定依赖恢复 venv，安装 ACP、Anthropic 和 MCP extras。原有账号状态保留。KeeCo 宿主配置仅声明受信启动器、解释器、原生配置目录和隔离所需路径。

## 实现与授权边界

接入统一由现有 Cordis 插件及连接管理。执行沿用共享会话、Run/Call、目录授权与逐次精确内容审批；没有单独任务系统、模拟模型或 KeeCo 默认模型协调调用。

- DSH 和 Hermes 协商 ACP v1，经每会话 HTTP MCP 使用 KeeCo 文件端口。Hermes 本版本接受 HTTP MCP，但初始化未报告该能力，兼容明确限定在 Hermes 适配中。
- ACP 仅允许当前活动会话已报告的 KeeCo 文件工具的一次性授权；原生 shell、未知工具和跨会话请求拒绝。文件端口仍单独执行 KeeCo 目录与内容审批。恢复优先使用原生 `session/load`，不因恢复失败创建新会话。
- OpenClaw 使用官方插件 API 注册 `keeco_read_file`、`keeco_write_file`；关闭托管实例的 Tool Search 和 Code Mode 包装，直接暴露这两个工具，并阻断其余工具调用。不修改原生程序代码，不接管用户既有 Gateway。
- OpenClaw A2A 查询间隔为 2.5 秒，适配其每分钟 30 次请求限制。发送任务只发生一次，错误不自动重发。
- OpenClaw 的 A2A COMPLETED 还须由官方 `agent_end` 钩子确认同一会话的原生成功结果，避免把提供方错误文本算成成功。钩子仅保存有界的生命周期标识与成功状态，不记录消息或凭据。
- macOS 系统隔离允许已授权项目读取，禁止原生进程直接写项目；写入只能经 KeeCo 文件端口。原生认证状态由对应运行时维护，允许其必要状态写入。

## 真实任务结果

| 场景                             | DSH  | OpenClaw | Hermes |
| -------------------------------- | ---- | -------- | ------ |
| 不使用 KeeCo 默认模型的真实回复  | 通过 | 通过     | 通过   |
| 批准创建文件，再批准修改代码     | 通过 | 通过     | 通过   |
| 拒绝创建，磁盘无文件             | 通过 | 通过     | 通过   |
| 待审批时取消，磁盘无文件         | 通过 | 通过     | 通过   |
| 待审批时撤销目录授权，磁盘无文件 | 通过 | 通过     | 通过   |

创建与修改任务最终核对 `export const answer = 2;`，批准前文件保持原状，错误审批摘要不能通过。拒绝后停止写入。取消／撤销场景检查待审批项已收敛、文件未生成；外部回执保留 `unknown`，不把取消通知当作原生停止证明。撤销导致的运行失败不触发重试。

真实结果保存在 `.local/external-agent-setup-live/tasks-<provider>-<scenario>.json`，其中 provider 为 `deepseek-harness`、`openclaw`、`hermes-agent`；scenario 为 `native`、`approve`、`reject-write`、`cancel-write`、`revoke-write`。本机证据目录不提交凭据。

回归：8 个测试文件、74 项测试通过，覆盖协议协商、恢复拒绝、工具许可、项目授权、精确修改审批、发现与配置。服务端构建与客户端类型检查通过。全仓工具类型检查另有既存模块声明／测试类型错误，不能计作全仓检查通过。

## 复现与限制

使用 Node 24 构建工作区，保持 5173 Vite 运行，启动 `node scripts/acceptance/external-agent-setup-live.mjs --native-providers`。依次执行 `node scripts/acceptance/external-agent-tasks-live.mjs --<provider>-only --native --project --file-scenario=<scenario>`。共享临时项目的文件场景必须串行；真实调用消耗本机原服务额度。结束对隔离宿主发送 SIGTERM，检查 `report.json` 的 `cleaned=true`。

验收通过共享会话及公开审批 API 完成，不计为本轮 Electron 原生目录选择器点击验收。Windows/Linux 未实测。初次验收时 OpenClaw 版本严格限定；后续最低版本与能力协商改造见 [模型来源验收](2026-10-21-native-agent-model-source.md)。OpenClaw 原生续聊尚不支持；DSH/Hermes 续聊协议有回归覆盖，但本轮真实任务为新会话。外部模型 HTTPS 内容没有经过 KeeCo 模型网关 DLP；原程序私有记忆和历史不因此全部纳入 KeeCo 管理，也不保证控制其他已运行的 Agent 进程。

本机日常服务核验：4310 后端工作目录为当前 KeeCo 工作区，使用 `~/.keeco-dev/config.yaml`；8080 返回工作区 Vite 页面，实际安装 API 返回三者均已安装。未切换发布快照或云端数据库。
