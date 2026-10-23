# 桌面标准插件 Skill 与 stdio 验收

2026-10-24，当前工作区。完成个人本地 SQLite 宿主导入、安装、启用 Agent Plugins 1.0.0 混合包，并在同一共享会话加载包内 Skill、发现并调用标准 stdio MCP 工具。

## 实现

- StandardSkillOwner 的资产校验、发布、重放、排空及撤销继续共用；新增 SQLite 持久化端口，保留 PostgreSQL 适配。SQLite 的运行写入触发器校验 owner 与安装状态，关闭接纳后拒绝新任务，已绑定的运行排空后再撤销 Skill。
- 本地装配注册 agent-skill owner，并提供技能发布摘要。商店目录、精确版本预检、安装管理、就绪状态和共享会话目录支持 Skill/MCP 混合包。
- 标准 stdio 使用 command/args/env/cwd，不要求修改第三方 mcp.json。宿主从校验过的 Artifact 资产复制包文件，检查路径、类型、大小和摘要；文件先完整写入再原子落位，避免中断留下半文件。
- PLUGIN_ROOT 为该安装的版本目录；PLUGIN_DATA 为跨版本保留的安装数据目录。args/env/cwd 单次展开两个标准变量；未知占位符保持原文，command 不展开。cwd 限于包目录或安装数据目录。程序公开环境与审批保存的加密环境组合，禁止覆盖保留变量，不继承宿主环境。
- 程序准备不启动进程。审批绑定包、配置、解析后的程序及程序内容摘要；启用、重启和每次实际启动重新校验。现有身份、工具授权、租约、输入、取消及释放链路继续生效。
- 桌面默认提供当前后端 Node 作为 node 程序；其他裸命令须由宿主 executables 显式配置。包内相对可执行文件受资产边界校验。未配置的运行时明确拒绝，不自动安装依赖或下载程序。既有 executableId/isolationProfile 为历史兼容路径，不计入标准包验收。
- 连接授权页面展示标准参数和工作目录，说明实际以当前系统账号运行。进程管理与包路径校验不代表完整 OS 文件/网络沙箱。

## 隔离验收

入口：`tests/local-agent-plugin-mixed.test.ts`。默认验证独立 Chromium + 本地宿主；设置 `KEECO_TEST_AGENT_PLUGIN_DESKTOP=1` 验证实际当前工作区 Electron、私有宿主通道、系统钥匙串和受管后端。两种模式都经真实 HTTP、共享页面及正式会话/运行/调用链路执行。

- 浏览器界面选择完整插件目录，导入、安装、保存连接授权并启用。
- 包内 Skill 的指令真实进入模型请求；模型先经共享工具发现，再调用 MCP。协议调用关联标识各自独立。
- 真实 stdio Node 子进程完成 echo，并把调用写入自己的 PLUGIN_DATA。每组确认为首次、完整重启后、升级后共三次实际调用。
- Skill 发布摘要在重启后保持；升级产生新绑定、保留原安装数据目录。
- 撤销审批后共享会话组合拒绝旧选择；停用后 Skill 不再可选，确认 stdio 子进程退出。
- pageErrors=[]；临时 SQLite、附件、cookie、浏览器目录及桌面测试钥匙串均清理，两个报告均 passed=true、cleaned=true。

证据：`.local/agentplugins-acceptance/` 与 `.local/agentplugins-desktop-acceptance/`，各含 report.json、mixed-management.png、mixed-session.png；桌面组另有 backend.log。旧失败诊断文件保留，不当作最终通过证据。

定向测试还覆盖格式/目录边界、安装状态机、MCP 审批与受控进程、SQLite Skill 重放/排空/撤销、PostgreSQL Skill 与商店链路、程序字节篡改、数据目录符号链接越界、保留环境变量拒绝、包内相对可执行文件以及升级数据保留。PostgreSQL 使用独立 TEST 库中的临时 schema，连接上的 transaction_timeout=30s 只作用于测试连接。

最终后端及浏览器回归 14 文件 89 项通过；另外实际 Electron 桌面隔离验收 1 项通过。共享 UI 定向 4 文件 42 项通过。后端构建、本轮后端文件及 StandardPluginManagement.tsx 的 ESLint 通过。完整运行日志保留在 `.local/agentplugins-acceptance/` 的 regression.log、client-tests.log、build.log 和 desktop-tests.log。全仓工具类型检查仍有其他文件的前端别名/SVG 类型、local-project-folders 和 native-agent-expansion 错误；客户端全量类型检查仍报 OfficeWordSettingsDialog.tsx 的 boolean 值类型错误。本轮未改这些无关实现，不声明全仓类型检查通过。

模型是本机确定性 HTTP 协议服务；真实宿主、SQLite、MCP SDK、子进程、浏览器均实际执行。该结果不代表真实模型效果、在线 Web、Windows、EXE/DMG 安装或任意第三方依赖已验收。

## 协议版本

核对上游官方 README：当前发布版为 1.0.0，1.1.0 标为 Working Draft。继续使用现有 1.0.0 schema，不提前开放草案版本，也不把上述本地执行补齐称为升级到 1.1.0。

- https://github.com/agentplugins/agent-plugins-spec#status
- https://github.com/agentplugins/agent-plugins-spec/blob/main/spec/1.0.0.md
- https://github.com/agentplugins/agent-plugins-spec/blob/main/spec/1.1.0.md

## 日常环境

只读核验 4310 后端 cwd 是当前 KeeCo 工作区，运行工作区 apps/api/dist/local-entry.js，由桌面宿主通过私有通道管理；8080 页面含 /@vite/client，/health/ready 返回 ready=true、database=sqlite。未切换发布快照或云端库，未向日常库写入验收实体。未发布、提交或推送。
