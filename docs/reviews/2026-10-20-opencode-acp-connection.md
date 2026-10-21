# OpenCode ACP 连接实施记录

日期：2026-10-20。

后续同日补充：已提供 KeeCo 内的服务地址、API Key、模型配置，并用官方 1.19.3 程序完成本机模拟模型服务的共享会话任务链路。下文首次互操作的“未发送 prompt”仅描述当次检查；新增结果与真实远端服务的未验收边界见[配置验收记录](2026-10-20-external-agent-setup-acceptance.md)。

## 实现与协议选择

桌面内置 `keeco-opencode-connection` Cordis 插件，版本 `0.1.0`，复用既有 ACP 客户端及 SDK。通信使用 OpenCode 原生 `opencode acp` 的 stdio ACP v1；Cordis 负责服务装配、工具注册和释放。两者共同工作，不将 ACP 包装成 A2A，也不新增终端文本解析或私有记录读取。

共享工厂执行现有账号能力授权、Run／Call 绑定检查及运行期间撤权检查，三个工具为 `external.opencode.status/run/reconcile`。仅桌面受信宿主装配，云端入口不启用。共用现有会话界面与 SQLite 外部调用账本，按 provider 隔离；ACP 的内存协议事实只用于单次连接，不建立第二份持久运行账本。

程序由受信配置指定或只读发现；配置、模型、程序摘要及插件版本参与绑定。账号 profile 与账号／会话任务目录分别隔离；不复制既有 OpenCode 凭据或历史。模型必须显式配置，网络默认禁止。配置及使用方式见[连接说明](../../packages/plugins/src/builtin/external-agents/README.md#opencode)。

## 强制边界

- 复用 OS 隔离 stdio 宿主，macOS Seatbelt 限制文件根目录、进程 fork 和网络。缺少已支持的隔离适配时拒绝启动。
- 关闭项目配置、默认扩展、外部技能、MCP、LSP、格式化器及更新。文件工具默认只读，写入须由受信配置开放。ACP 权限请求默认拒绝，不提供客户端终端／文件能力。
- OpenCode 内部 HTTP 需要唯一的 loopback 端口例外。宿主选择端口、生成随机密码，派发前分别验证 401 与认证后 200；出口代理不处理这一内部地址，OS 仍拒绝其他端口。
- 仅恢复本调用所有者已有的会话映射；历史重放不当成本轮输出。返回文本有大小上限，结果标记外部自报来源。
- 已完成调用按请求摘要去重；断线、缺失终态或释放不确定记 unknown 并阻止盲目重发。`session/cancel` 通知本身不代表完成。ACP v1 无本适配可用的独立终态查询，reconcile 如实保留未知。
- 外部只得到明确任务上下文。没有自动导出全量会话或长期记忆，也未自动将文件产物入库。专用 profile 可写，工具只读不能等同整个运行时只读。

## 验证

隔离测试使用临时 SQLite、profile、任务目录及本地测试服务，结束清理，不写日常库。

- OpenCode 连接及隔离测试：21 项，覆盖授权门禁、账号目录分离／链接拒绝、重复与恢复、提权拒绝、取消／撤权／卸载、未知结果不重发、输出限额、内部端口认证及其他端口／目录拒绝。
- 与 Codex、Claude Code、原生工具合计：79 项。
- ACP 协议、配置、互操作及执行宿主回归：66 项。
- 服务端构建、工具 TypeScript 检查及定向 ESLint 通过。
- 全局边界检查仍有 6 个本轮前已存在的问题：3 个验收脚本导入 Electron，3 个会议浏览器入口的插件依赖闭包。本次未消除这些问题，不宣称全局检查通过。

另使用临时下载的官方 macOS arm64 OpenCode 1.19.3 二进制及空 profile，通过实际生产启动适配验证：ACP v1 初始化、内部认证、`session/new`、关闭后另一进程 `session/load`。启用精确网络来源配置验证内部通信兼容出口代理；未发送 prompt、未使用个人凭据、未调用付费模型。这是协议与启动互操作验收，不是完整模型任务验收。

本机日常 API 运行目录核验为当前 KeeCo 工作区，8080 readiness 返回 SQLite ready，页面包含 Vite 开发入口。未修改日常模型、能力授权或本地运行配置；扫描位置没有发现可直接使用的 OpenCode 安装，临时互操作二进制不作为日常安装启用。

## 尚未覆盖

真实已登录模型任务、完整桌面 UI 委托、多平台安装以及文件产物／长期记忆统一 owner 的端到端验收仍待完成。Linux／Windows 当前不提供本插件所需的 OS 隔离执行。命令工具与任意扩展不在首版支持范围；外部模型仍由 OpenCode 调用。不能因此宣称三个统一、全平台运行管理或任意第三方进程的完整防火墙已经实现。

## 协议资料

- [OpenCode ACP 官方说明](https://opencode.ai/docs/acp/)
- [ACP v1 初始化与能力协商](https://agentclientprotocol.com/protocol/v1/initialization)
- [OpenCode 配置](https://opencode.ai/docs/config/)
- [OpenCode 权限](https://opencode.ai/docs/permissions/)
