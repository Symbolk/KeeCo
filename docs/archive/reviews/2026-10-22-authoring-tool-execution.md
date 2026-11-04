# 创建与优化的工具执行升级

2026-10-23 更新，当前工作区实现与验收记录。本记录不代表全部插件或任意桌面应用已通过验收。

Agent Creator、Skill Creator 与两个优化器复用 `AuthoringExecutionPort` 和有界模型／工具循环。`authoringExecution` 保存所需工具、每样例动作上限及测试材料；其内容进入候选摘要和发布版本。无声明的旧 Skill 摘要保持不变。模型仍走受治理调用，每轮计算调用与 Token 预算；提案和评分模型不继承工具。候选正常路径要求宿主执行回执，模型文字不能替代动作证据。

本地宿主提供以下执行环境，按真实可用性返回目录：

| 能力         | 实际执行                                    | 自动回归范围                                                                                                          |
| ------------ | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Browser      | 现有 Playwright Provider、BrowserUseService | 独立浏览器资料目录，临时 loopback 页面；DOM 观察；HTTP/WS 只允许指定测试端口，屏蔽 Service Worker 和非代理 WebRTC UDP |
| Computer Use | 已校验原生驱动、ComputerUseService          | 可以使用本机。宿主创建固定源码的专用文本应用，AX 观察及 activate/set_text/select/scroll；不需要独立电脑或虚拟机       |
| Coding       | 现有 CodeSandboxPort                        | 每样例临时目录、写入／读取输入文件、禁网容器执行，返回 stdout/stderr；命令产物不回写输入快照或用户项目                |

本机 Computer Use 先校验驱动摘要与系统权限。宿主拥有测试进程及其关闭句柄；原生驱动继续拒绝终止非自身创建的其他进程。观察结果只保留测试窗口及其后代，系统菜单和最近使用项目不进入模型结果；动作必须引用最近一次该窗口的观察。没有可用驱动、系统授权或 Swift 编译器时，目录如实报告不可用。该自动回归执行器不提供整屏截图、全局按键、鼠标坐标操作或任意 appRef。

创建和优化的工具声明不等于对日常项目、业务应用或企业资源的授权。发布 Agent 的核心工具仍须存在于宿主的封存工具集合并经过原有运行授权。测试窗口和页面不是日常资源。Browser 的本地请求控制也不是整个宿主的 OS 网络隔离。

研究读取及 HTML 报告工具在显式 research 范围内可与其他工具组合；研究优化也校验实际执行器，不再把纯文本模型调用当成研究工具执行。每个样例单独追踪已读取 URL，报告不能引用尚未读取的来源。

## 第三方插件与 Agent 沙箱

四套创建／优化流程使用同一插件执行端口。标准插件包中的已授权 MCP 操作复用 `StandardMcpSession`、`ExecutionBindingAuthority`、`InstalledMcpOwner` 和正式 Run/Call/Attempt 调度，不直接从模型调用外部服务。每个测试有自己的工具会话，所有调用有确定的安装、操作、调用与尝试记录；结果带回账本关联 ID。

`authoringExecution.plugins` 支持 pinned 与 installed-latest。新任务解析当前生效安装；绑定封存后不自动改绑。创建候选的评价快照以及优化基线保存固定版本，基线、候选和保留样例不会混用不同版本。每次调用仍校验权限、操作、安装状态和版本；停用、撤销或版本变化不会绕过校验。Agent Creator 的 pluginSelections 也接入相同会话插件解析，而不是另一套安装绑定。声明和目录不授予权限。

需要单次授权的调用在原有审批账本等待。共享会话卡片读取本会话的待审调用，并使用已有审批接口提交请求摘要；拒绝和取消保持失败证据，不由创建器或优化器代批。

用户可以在创建卡片选择“受控本机运行”或“沙箱运行”。选择保存到同一草稿，刷新后恢复；修改会清除旧候选测试及发布确认。普通运行也受原有授权和审计约束。

沙箱 Agent 使用相同 GraphDriver 和 AgentStep 决策实现，在独立 OS 约束进程中推进图状态及模型／工具循环。模型凭据、数据库及资源执行器留在受信宿主，经原有调度和授权代理调用。发布后的普通会话入口、创建测试及优化均消费相同沙箱要求；没有可用隔离器时拒绝，不降级到宿主执行。优化采用新版本时也执行沙箱能力检查。

## 验证

- 后端 TypeScript project build、客户端类型检查及本次重点文件 ESLint 通过。
- 重点后端回归：8 个文件、56 项通过，覆盖真实 OS 图执行、MCP 账本调用、待审批／批准／拒绝、安装版本变更、停用、越权操作、用户运行方式保存及证据失效。
- 扩展回归：14 个文件中 387 项通过、4 个断言失败。失败来自 agent-runtime-service 的两个场景在内存及 PostgreSQL 上的重复断言：默认审批下仍预期外部副作用可直接认领，以及预期未受信工具无需审批即返回拒绝。将服务替换成未修改的 HEAD 实现后，相应两个内存用例仍以相同断言失败；本次未放松审批来让它们通过。
- 共享创建／优化卡片：25 项通过。
- 真实 Browser 临时页面、Coding Docker 容器、Computer Use 本机专用窗口：3 项通过，含读回、越界拒绝及清理。
- 完整隔离验收使用独立 SQLite、附件目录和 cookie：导入并安装真实 MCP 测试包，经当前会话创建 sandbox Agent、实际测试与审批、发布，再从普通会话调用已发布 Agent，运行绑定确认为 sandbox；随后使用 8 个开发样例和 8 个保留样例执行基线、提案、候选和保留集对比，经用户确认采用后发布新版本并验证重启恢复，保留原 Agent ID。模型由本地 HTTP 测试服务提供，MCP HTTP 服务、SQLite 调度及 macOS 沙箱均真实执行，未调用付费模型。
- 全仓 tsconfig.tools.json 仍有本轮范围外的图标模块声明、local-project-folders 和 native-agent-expansion 测试类型问题；不宣称全仓类型检查通过。
- 每个数据库与附件目录均为临时隔离资源；PostgreSQL 回归使用独立测试库中的临时 schema 并清理。没有向日常库写验收实体。

复验入口：

```sh
node node_modules/typescript/bin/tsc -b --pretty false
node node_modules/vitest/vitest.mjs run tests/local-authoring-plugin-sandbox.test.ts tests/authoring-plugin-execution.test.ts tests/authoring-sandbox-graph.test.ts
KEECO_AUTHORING_REAL_TESTS=1 KEECO_AUTHORING_NATIVE_TESTS=1 \
  node node_modules/vitest/vitest.mjs run tests/authoring-local-execution.test.ts
```

本机原生验收会短暂打开专用测试窗口。Node、Docker、已安装代码镜像及获得系统授权的 KeeComputerUse 驱动必须可用；测试不修改系统授权或下载镜像。

## 能力边界

- 本次完整运行验收覆盖 personal-local 的 macOS 宿主。Windows、Linux 和在线 Web 不因共享界面而获得已验收声明；未装配对应 OS 隔离适配器的宿主会报告不可用。
- Agent 沙箱隔离的是 KeeCo 的图与 Agent 执行逻辑。受信资源代理仍执行授权操作；远程 MCP 服务位于其自身环境，不能声称已被 KeeCo 进程沙箱隔离或能强制停止其全部活动。
- 插件包必须有宿主支持、已激活、经过授权的可执行贡献；包内任意脚本、任意工作流及任意桌面应用没有获得隐式执行权。此记录不代表所有第三方插件格式已逐一验收。
- 日常本地服务继续由桌面宿主和 scripts/dev.ts 运行当前工作区；4310 与 8080 的 readiness 均为 SQLite ready，localhost:8080 返回 Vite 页面，API 进程 cwd 为当前 KeeCo 工作区。
