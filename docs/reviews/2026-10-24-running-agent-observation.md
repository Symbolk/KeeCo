# 首页执行智能体：统计与观察边界

更新：2026-10-25。目标是包含原应用直接启动的任务，按提供方显示数量，悬停查看会话，点击进入共享会话系统。

## 已实现

`GET /api/v1/running-agents` 合并 KeeCo 执行台账和桌面宿主对原应用的只读状态观察。原生运行按有效会话成员关系过滤；外部委托调用须同时匹配运行代次、dispatched 状态与当前账号的连接台账。原生包装运行和其外部执行不重复计数，独立子运行仍独立计数。

首页前台每 5 秒读取，重新聚焦时刷新；宿主共享并发读取并缓存 4 秒。每次读取有超时，失败不会继续返回上次的原应用执行记录。状态来自原应用运行接口（Codex 桌面 IPC 为版本限定的兼容适配），不使用历史日志、文件修改时间、进程存在或新建空实例推测执行。当前是轮询快照，不是全局推送保证。

| 来源        | 本轮读取能力                                                                                                | 实际范围与验证结果                                                                                                                                                                                                                                                                                |
| ----------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code | `claude agents --json`                                                                                      | 本机默认配置中的交互会话与后台会话；本机 2.1.302 已实际读通。交互 busy、后台 working 纳入；waiting、blocked、idle、完成/停止排除。后台 working 也可能包含自主等待 CI、下一轮等上游定义的工作状态。旧版本不识别接口或结构变化时显示未连接。                                                        |
| Codex       | 桌面 `~/.codex/ipc/ipc.sock` 的 owner discovery + 状态快照；同时保留既有 daemon 的 loaded/list、thread/read | 日常桌面实例已读通，实测 3→4 条 active 会话，按来源引用去重，排除等待审批/输入。daemon socket 拒绝连接是因为当前桌面使用 stdio app-server，默认 daemon socket 已失效。没有更改日常启动配置或重启原应用。覆盖已连接桌面本地主机及可连接 daemon，不代表任意独立 CLI。                               |
| DSH         | 本轮按用户要求不继续接入                                                                                    | 保留既有受托任务能力，原应用状态仍未连接。                                                                                                                                                                                                                                                        |
| ZCode       | `~/.zcode/server/run/control.sock` 的 ping、status、running-tasks                                           | 本机 Server 3.16.3、control protocol v1 已读通，当前返回 0 条任务。状态 ready、generation、前后计数与任务数组均需匹配；null、未知版本、断连不视为零。上游统计 turn.started 至 turn.terminal，接口未区分审批等待；仅覆盖该 Server 管理的运行时。任务标题尽量从已有目录补全，否则显示工作目录名称。 |
| 其他提供方  | 保留既有 KeeCo 受托任务计数                                                                                 | 原应用全局实时观察尚未装配，未接通不等于零。                                                                                                                                                                                                                                                      |

Codex 桌面兼容适配核对本机 0.154.0-alpha.1：owner discovery / following v1、state changed v11。以非归档的原生目录（最多 500 条，目录截断则不做完整桌面计数）发现拥有者；历史索引只提供候选引用，执行状态仅来自拥有者快照。非本地主机、非预期拥有者、未知状态/版本拒绝；没有任何可验证拥有者时显示未连接，不宣称已知零。发现过程约 10 秒，随后才读取快照，避免把等待前的执行状态返回给首页。

桌面 IPC 快照包含大块会话状态，适配只保留引用、标题、目录与运行状态，不记录其正文；单帧 32 MiB、单次连接 128 MiB 上限，超限失败。传输按帧一次分配，完成即取消订阅并断开。拒绝其他客户端的能力探测，始终不认领任务、不发送输入、不处理审批。两路 Codex 来源合并按 externalRef 去重；某一路失败而另一条可用时只报告已连接实例范围。

上述范围是当前适配和本机验证，不是上游产品能力的永久结论。Codex 默认 Unix 路径及长路径跳转都校验当前 OS 用户、目录权限、最终 socket 所有权；不读取私人认证令牌。Windows、非默认原应用配置目录、自定义 Codex socket 尚未实机验收。

## 账号、去重与会话跳转

桌面宿主已有本机原应用目录访问边界保持不变，云端 API 不装配观察器。当前账号已派发/待派发/未知的 KeeCo 外部调用通过 provider+thread_id 去重；其他账号拥有的受托会话不会通过原应用观察再次暴露。

读取首页不创建项目或会话。`POST /api/v1/running-agents/open` 要求登录、同源、当前账号最近实际观察过的来源引用；浏览器不能传任意文件路径或伪造未观察过的会话。点击时通过既有 NativeAgentCatalogLinks / SessionStore 关联单条会话，UUID v7 由后端分配，重复点击和已有目录同步复用同一权威 ID。任务刚结束仍可在两分钟观察窗口内打开；失败保留浮层并允许重试。

Claude Code 的状态来自 CLI；正文沿用显式启用的本地格式兼容读取，只读对应 `.claude/projects/*/<sessionId>.jsonl` 的有界内容。校验来源、所有者、路径和会话引用，歧义/符号链接拒绝；仅展示用户/助手文本，不把工具结果、思考或元数据展开为正文。超限标记截断，无法读取明确报错。Claude 原应用会话当前仍为只读，不宣称支持在 KeeCo 续聊。Codex 沿用现有只读历史适配；隔离 API 验收已实际走通发现→点击关联→读取日常原会话正文。ZCode 目前仅接通状态和会话关联；其 session/read 要求当前进程持有 runtime，尚未接通日常实例正文，进入共享会话后明确显示暂不支持读取记录。没有调用 session/open/resume 去加载或接管任务，也没有读取 Server 私人认证令牌。

## 验证

- `tests/native-desktop-running.test.ts`：独立临时 Unix IPC，Codex 分片帧、拥有者/主机过滤、执行→空闲、等待排除、取消订阅、未知版本/断连/超时/超大帧/无可验证拥有者拒绝；ZCode v1、零与未知、代次变化；退出清理测试 socket。

- `tests/native-running-agents.test.ts`：真实临时 Unix WebSocket 对端和 CLI 子进程；分页、状态切换、权限、命令约束、去重、账号/同源拒绝、伪造引用拒绝、完成后计数清除。
- `tests/running-agents.test.ts`：隔离 SQLite，53 个原生任务和确认的外部任务；旧代次、其他用户及未知记录排除。
- `tests/native-catalog-plugin.test.ts`：真实隔离 SQLite，会话关联幂等、UUID v7、已有来源复用和账号隔离。
- `tests/external-agent-library.test.ts`：有界目录/历史兼容读取，正文筛选、路径穿越、符号链接和重复来源拒绝。
- `scripts/acceptance/native-running-codex.mjs`：真实安装的 Codex、新建隔离 CODEX_HOME/Unix socket、本机 HTTP 模拟模型，无外部模型请求。任务由独立测试客户端启动，观察器只读，验证 active→idle；退出清理自有进程与临时数据。该隔离 daemon 验收与日常桌面 IPC 验收分别记录。
- 客户端：键盘/点击/退出焦点，原应用会话打开失败重试与成功跳转；独立浏览器沿用 `home-dashboard.mjs` 验证桌面及 320/390px 触控。智能体列表和打开响应是显式界面夹具，真实状态与关联由上述后端测试验证。

## 核查依据

- [Claude Code agent view](https://code.claude.com/docs/en/agent-view)：官方支持以 `agents --json` 读取跨会话状态，包含交互与后台状态字段。
- [Codex App Server](https://developers.openai.com/codex/app-server)：Unix 控制 socket、loaded/list 与 thread/read；当前实例运行状态不等同全局库存。
- [DSH session 子系统](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/session.md)；同时核查本机 `@deepseek-ai/dsh-api-session-controller` 的 `summaryFor` / `control` 实现与 Remote 授权过滤。
- Codex 本机桌面 bundle 的 IPC router/client、thread owner 和 stream 实现；与日常 socket 的只读交互验证。此入口不是官方 app-server 协议。
- ZCode 本机 `server/releases/3.16.3-darwin-arm64-0af9fa5ab356/runtime/server-cli.js` 的 control v1 schema / running-tasks handler；`server-core.js` 的 task activity tracker。旧桌面 `glm/zcode.cjs` 的 session/read 只查当前进程 runtime，不能以新建空 stdio 实例观察原任务。未修改安装目录。

本轮验证结果：后端相关 5 文件 24 项测试、客户端 2 文件 5 项测试通过；相关 lint、前端类型检查及最终全量服务端构建通过。工具/测试全量类型检查另有既存字符串类型迁移错误，本轮新增测试未报类型错误。日常原应用只读检查返回 Codex ready（观察期间 3→4 个任务）和 ZCode ready（0 个任务）。另起独立 personal-local SQLite / 附件目录 / cookie，真实首页 API 返回任务，点击关联后原生会话正文 ready（7 条消息）；测试数据已清理，未向日常库写入验收实体。ZCode 当前无活动任务，非零任务与状态切换只由独立协议对端测试覆盖，未宣称真实运行任务验收通过。

浏览器隔离验收最终 `passed=true, cleaned=true, errors=[]`，覆盖悬停/键盘/点击原会话入口及 320/390px；正文不支持提示在会话内容区显示，320px 几何检查和截图确认可读。工作区日常 API 进程 cwd 仍为当前 KeeCo 目录，8080 返回 Vite 页面；匿名运行状态接口为预期 401，真实授权接口链路在隔离宿主中验证。
