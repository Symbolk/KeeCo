# 桌面智能体模型来源与能力协商

2026-10-21。适用当前工作区的桌面 personal-local 宿主，统一由现有 Cordis 外部智能体插件装配，不新增任务执行系统。

## 行为

会话中指定 OpenClaw 或 Hermes 后，在输入区上方选择“沿用本机配置”或“使用 KeeCo 模型”，点击“应用”。前者默认复用原运行时的登录和模型；后者选择 KeeCo 已授权且具有 Anthropic Messages 或 OpenAI Chat 原生路由的本地目录模型。选择保存在 KeeCo，应用于该账号此智能体的新任务；运行中的任务保持原绑定。无需配置 KeeCo 默认模型，不新增配置弹窗。

应用版本只保留最低门槛：Claude Code 2.1.302、ZCode 3.15.3、WorkBuddy 5.8.3、OpenClaw 2026.10.5。更高版本不再仅因版本号被拒绝。Codex、OpenCode、Hermes、DeepSeek Harness 延续其协议检查，不新增任意应用版本上限。应用安装、最低版本通过、协议可用和资源授权是不同事实；更新后的原生协议仍须接受运行时核验。

ACP 协商协议版本、恢复能力和工作区文件端口；Hermes 未声明 HTTP MCP 但实现该能力的情况保留为明确的兼容适配。OpenClaw 验证 A2A Agent Card 的 JSON-RPC 接口、协议主版本、受信端点和目标技能，运行结果再经官方生命周期钩子核验。协议版本号本身不是应用发行版本号，未知协议不会自动降级或跳过审批。

## 模型接入

A2A/ACP 的模型选择不能统一表达任意供应商地址和凭据。Cordis 通过原生配置扩展提供任务级连接：OpenClaw 使用临时 `$include` 覆盖层；Hermes 使用官方 managed config 覆盖层，并要求 ACP 会话确认所选模型。遇到已有系统级 Hermes 管理策略时拒绝覆盖。

原配置不写回。KeeCo 模型模式下 OpenClaw 的生成模型注册表与状态置于本次任务目录；Hermes 原生配置保留，仅为受管进程指定临时策略目录。供应商真实密钥只由 KeeCo 已有模型网关解密使用。运行时仅收到绑定本任务、单一模型的短期回环凭证。每次调用重新校验运行授权、目录授权及目录模型权限，并经过现有模型网关治理和用量记录。结束时关闭转发端口并清理覆盖层。

macOS 系统隔离将 KeeCo 模型模式的模型网络访问限制在任务专属回环端口；不因配置失败退回原服务。Hermes 的本机回环请求显式排除系统代理，避免代理将其导向其他端口。目录读取授权和精确内容修改审批仍走现有 KeeCo 文件端口；智能体进程不能直接写项目。

## 验收

使用本机正式安装的 OpenClaw/Hermes 和 Sophnet Claude Sonnet 真实服务；测试配置由用户先前指定的本机 Claude Code Sophnet 连接在隔离库中建立。密钥不写报告或源码，未覆盖日常模型设置。每轮使用独立 SQLite、附件目录和 cookie，文件场景使用临时已有项目，结束清理。

六个真实场景通过：

| 智能体 | 模型来源 | 场景与结果 |
| --- | --- | --- |
| OpenClaw | 本机配置 | 批准创建、批准修改，最终文件 `answer = 2` |
| Hermes | 本机配置 | 批准创建、批准修改，最终文件 `answer = 2` |
| OpenClaw | KeeCo 模型 | 同一创建与修改闭环，存在真实网关成功回执 |
| Hermes | KeeCo 模型 | 同一创建与修改闭环，存在真实网关成功回执 |
| OpenClaw | KeeCo 模型 | 待审批时撤销目录授权，文件未生成；运行失败收敛，外部回执保持 unknown，不虚报任务成功或原生取消确认 |
| Hermes | KeeCo 模型 | 拒绝写入后停止写入，文件未生成 |

所有批准前内容保持原状，错误审批摘要被拒绝。四份原始配置／注册表 SHA-256 保持一致：OpenClaw 主配置及模型注册表、Hermes 主配置、Claude Code 参考连接配置。取消在网关请求传播与协议回归中验证；本轮未额外重跑两者全部真实取消排列。

10 个相关测试文件、112 项回归通过，覆盖最低版本、更高主版本、模型绑定确认、授权撤销、错误凭证／模型／协议、在途请求取消，以及真实 OS 对非任务回环端口的阻断。Hermes ACP `custom:keeco-model` 兼容修正后对应 11 项测试复跑通过。服务端构建、客户端类型检查及改动范围 lint 通过。

隔离浏览器已验证 `@OpenClaw` 后的内联模型来源、正确模型名称，以及切回本机配置并保存；不新增弹窗。创建和审批通过共享会话 API 验收，不计为本轮 Electron 原生目录选择器点击验收。日常 4310 进程工作目录为当前仓库，使用 `~/.keeco-dev/config.yaml`；8080 返回 Vite 页面、新模型来源组件及 SQLite ready API。

汇总证据：`.local/external-agent-model-source/report.json`；逐场景证据：`.local/external-agent-setup-live/tasks-<provider>-<source-and-scenario>.json`。报告不含供应商密钥。结束时已确认临时数据库删除、隔离宿主关闭、OpenClaw 临时覆盖层为零；日常服务继续运行当前工作区。

平台范围为 macOS 当前工作区。原生登录保留，原智能体私有记忆未因此全部纳入 KeeCo；既有运行中的其他进程不在这次启动隔离范围。OpenAI Chat 路由有接口适配，本轮真实服务使用 Anthropic Messages，不把两种线上协议均视为实测通过。云端 Web 外部智能体执行、Windows/Linux 安装版、OpenClaw 原生续聊不在此次验收范围。
