# 外部智能体状态语义与事件更新审查

日期：2026-10-28。状态：统一方案已在当前工作区实施，Codex 真实模型隔离验收通过；其他提供方、安装包及故障恢复边界见下文。

## 结论

截图中的命令在 Codex 原始事件中已经是 `failed`，退出码为 `1`；KeeCo 没有把这一次原本为成功的 Codex 命令改成失败。该命令最后执行 `rg`，退出码 1 对应搜索没有匹配，并非 Codex 服务异常，也不证明整轮任务失败。原始记录显示同一 turn 在它之后继续执行命令。

需要整改的是结果语义和同步完整性：保留对端原始事实，分开表示工具结果、任务终态和同步状态。统一契约、归并与投影由现有领域负责，协议差异通过 Cordis 管理的适配插件接入；不把 Codex 判断写进 Cordis 内核，也不在 UI 对命令字符串做特殊放行。

## 实例证据

只读核对用户截图对应的 Codex 本机记录与 KeeCo 日常数据库；未写入业务数据，未重放命令，未调用模型。

| 证据           | 观察                                                                                                                                                                                                |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Codex 原始记录 | `2026-10-28 18:50:55.345 +08:00` 的 `event_msg/item_completed`，命令项 `exec-a2eaf475-ce60-4de9-88e4-a9c49e7a2fe1`，`status=failed`、`exit_code=1`。                                                |
| 命令结构       | 两条 `sed` 后执行 `rg -n 'AdminSitePreferencesContext.Provider\|AdminSitePreferences' src/client --glob '*test*'`。输出只有读取的源码，没有搜索命中或错误诊断。结合 `rg` 退出码，最后一步为无匹配。 |
| 后续行为       | 同一 turn 此后仍有 18 条命令完成记录；不能从这一项推导 turn 失败，也未据此断言 turn 最终成功。                                                                                                      |
| KeeCo 活动     | `01a18222-e960-706b-8ba4-e38a04cf5486`，`revision=1`、`status=failed`，`external_call_id` 为空，属于原生历史导入路径。                                                                              |
| 同一导入 turn  | 已保存 11 条正文和公开摘要均为空的 reasoning 活动；当前快照没有 final_answer。空摘要不代表整轮没有答复。                                                                                            |

原始日志位置：`~/.codex/sessions/2026/10/28/rollout-2026-10-28T17-57-48-01a181f1-c90b-7283-86b1-fb5b3ec2c07d.jsonl`。仅记录定位所需的协议引用和结果，未复制私有推理、凭据或整段会话。

本机 Codex 源码快照 `57d57df60` 的 `codex-rs/core/src/tools/events.rs` 中，命令完成分支按 `exit_code == 0` 选择 Completed，否则 Failed；App Server item builder 保留该状态与退出码。该源码是辅助证据，实际案例以当次原始事件为准，未把源码快照当作当前二进制的版本证明。

外部协议依据：[Codex App Server](https://developers.openai.com/codex/app-server/) 分别提供 item 完成和 turn 完成；[ripgrep 维护者记录](https://github.com/BurntSushi/ripgrep/blob/master/CHANGELOG.md) 明确区分无匹配的退出码 1 与错误退出码 2。此次没有核验 Codex 桌面 UI 的颜色或措辞，不能声称其 UI 将本例显示为成功。

## 修复前的链路与问题

### 1. 统一状态压缩过早

`packages/plugins/src/builtin/external-agents/codex-presentation.ts:155` 把 `failed/declined`、非空 error、`success=false`、MCP `isError`、任何非零 exitCode 合并为 failed。`ExternalAgentActivity` 只保留单一 status，没有退出码、原始状态或失败类别；投影后 `callPresentation.ts:874` 对 failed 一律显示“执行失败”。

这一次映射符合 Codex 原始状态，但表达不够准确。其他情况还存在混淆：拒绝执行与运行错误合并；取消信号若伴随非零退出码，会先进入 failed 分支。不能以全局忽略退出码 1 修复，因为不同程序的退出码 1 含义不同，复合 shell 还可能隐藏前置命令失败。

### 2. 实时执行与原生历史只有部分共用

KeeCo 发起的 Codex turn：`CodexConnection.turn` 内订阅通知，按 thread/turn/item 归并，约 80ms 合并完整快照，先 saveActivity，再 projectExternalActivity，进入 Session 事件、投影和 SSE。turn/completed 单独决定外部调用结果，单个工具 failed 不直接令整轮失败。

原生会话导入：会话详情接口 → `NativeAgentCatalogLinks.history` → `CodexNativeLibrary.history` → thread/read、thread/items/list → 同一活动存储与 Session 投影。截图走的是这条路径。其差异包括：

- 历史按需读取，缓存 15 秒；缓存过期本身不触发读取。
- 读取最近 100 项，有截断标记，但本次读取没有传递 turn 的实际终态或完整覆盖范围。
- 运行中的 item 转成 unknown，能够避免伪造成功，但丢失“对端仍在运行”和“观察暂时不完整”的区别。
- 当前 `useSessionView` 的 3 秒详情补读主要针对 KeeCo 的等待执行/结算状态，不是所有原生运行中会话的内容订阅。
- 原生运行状态探测存在，但不能据此声称正文与工具输出已经持续订阅。

因此既有 SSE 能可靠传送已经进入 KeeCo 的事件，却不能自动补上没有被原生观察端采集的事件。单纯调整前端 SSE 无法解决上游观察缺口。

### 3. historical 被当作已经结束

`timelinePresentation.ts:482` 在没有 KeeCo runId、全部条目带 historical 时将回合视为 settled。historical 在这里实际上说明内容来自导入，不能证明源 turn 已终止。正在 Codex 执行的 turn 也可能被按需导入。

需要以源 turn 的明确终态或可信终态快照判断结束；没有依据时保留待同步/待核对。不能用“历史来源”“没有新事件”“已经有一个失败工具”来代替终态。

### 4. 空 reasoning 被渲染为无回复

Codex 没有公开摘要时仍可能出现 reasoning item；适配器目前保留空 text，投影为 agent_message。`SessionTimeline.tsx:728` 的空消息兜底会显示“本轮没有文本回复”。本例同一 turn 实际已有多条空 reasoning，代码路径能解释截图中的占位文字；尚未重新进行浏览器重放。

空 reasoning 不应产生可见消息。只有明确结束、同步完整、确实没有用户可见答复的 turn 才能给出对应提示；不要为单个空 item 作整轮结论。

### 5. 已有更新保障应保留，尚需补源端顺序

已有按协议引用保持同一实体 UUID v7、内容相同时不递增 revision、外部快照旧 revision 拒绝覆盖、事件幂等和 SSE 游标恢复。无需新建第二套 Session 或事件总线。

但存储 revision 是本地接收版本，不是源端序号。并发的历史读取/实时接收若没有来源版本或采集代次约束，后到的旧内容仍可能获得更高本地 revision；这是代码层面的风险，此次没有并发复现。Codex 内部另有 80ms 发布代码，而其他连接使用 ActivityPublisher，也应收口以免恢复策略分叉。

## ADR：统一契约与 Cordis 适配分工

决策状态：用户批准，已实施下述最小闭环。沿用现有 ExternalAgentActivity、Session 事件和执行账本演进，不新增平行执行权威。

| 层                            | 职责                                                                                                          |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 浏览器安全契约                | 表达来源、对象层级、执行结果、同步完整性、版本/覆盖范围；不依赖 Codex 或 Cordis 运行时。                      |
| 协议适配插件                  | 将 Codex item/turn、Claude tool_result、ACP 更新、A2A task 分别解释为统一事实；声明版本与能力，保留原始语义。 |
| 现有活动所有者与 Session 投影 | 幂等归并、快照补齐、终态防回退、持久化和恢复；保留授权、来源及账号隔离。                                      |
| Cordis                        | 装配依赖、管理插件实例、订阅/轮询生命周期和卸载清理；不定义具体协议的退出码含义。                             |
| 共享会话 UI                   | 消费统一事实，区分工具项与整轮状态，按同步完整性呈现；不识别外部命令字符串或生成实体 ID。                     |

设计维度（以下完整范围不等于所有提供方已实现）：

1. **作用层级**：task/turn、tool/item、transport/observation 分开。工具失败不提升为任务失败；断线不等于任务失败或取消成功。
2. **执行事实**：保留 nativeStatus、exitCode、signal、结构化错误和结果类别；生命周期结束不自动代表业务成功。拒绝、取消、执行异常、结果非零分别表达。
3. **观察事实**：同步中、最新已观察、存在缺口、截断、结果未知；标明 snapshot/delta、来源版本或本地采集代次与覆盖范围。
4. **证据来源**：对端报告、KeeCo 观察、KeeCo 强制执行继续分开，不把展示同步变成外部控制保证。

命令展示先采用可靠的中性事实，例如“命令结束 · 退出码 1”，保留原始 failed 供审计。只有结构化执行计划或可靠命令解析能证明搜索工具及退出码语义时，才显示“未找到匹配”；不能仅匹配字符串含 rg，更不能把所有非零结果改成 succeeded。未知命令、复合命令保持事实，不猜成功。

事件归并原则：

- 以 provider + 原生 thread/turn/item 引用定位同一条目，实体 ID 继续由数据所有者分配。
- 增量更新正文；完整快照替换相应覆盖范围。重复忽略，迟到增量不得覆盖终态；终态补充与纠正须有明确版本依据。
- 对没有源端序号的协议，单一作用域采集所有者串行化快照与实时消费，以采集代次拒绝过期响应；不能把本地递增 revision 当作源端新鲜度证明。
- 断线后标记观察不完整，使用只读协议补快照，再继续订阅。不得为了订阅历史调用 resume/start，不得重发用户任务。
- 原生协议可订阅时优先订阅；否则在声明能力后使用可见/活动会话的有界轮询与退避，退出页面、撤销授权或卸载时释放资源。协议失败不静默换成私有数据库/CLI 接管。
- task/turn 终态与 item 终态独立；终态未到、不完整历史或空 reasoning 都不生成“本轮没有文本回复”。

取舍：仅改 UI 成本最低，但无法恢复丢失的退出码与源 turn 状态；把所有协议分支放进 Cordis 内核会使框架承担业务语义。共享契约加适配插件能复用现有投影和恢复机制，代价是需要逐协议验证状态及增量/快照能力，不承诺所有协议具有相同实时性。

## 已实施

- 统一契约增加 `result.nativeStatus/outcome/exitCode`、独立 `kind=turn` 和 `observation`。执行结果区分 success、nonzero_exit、error、declined、canceled、unknown；不改写对端 failed 审计事实。
- Codex 映射保留退出码、优先识别取消，发布独立 turn 状态；其他实时适配器通过共享 AgentPresentation 发布独立 turn 结果。协议判断保留在 Cordis 管理的 external-agents 适配实现中，Cordis 内核与 UI 不识别命令字符串。
- Codex 实时发布收口到 ActivityPublisher；同一账号／会话的历史读取合并在途请求、串行采集，在持久化前重新排除已由 KeeCo 接管的 turn。实时所有者数据优先于历史导入，终态不得被迟到 running/unknown 覆盖；终态补充仍可更新。
- Session SSE 在授权复核后调用已挂载插件的只读观察端口，采集结果沿用持久化、投影和 SSE。关闭流后停止触发新采集；插件卸载关闭协议客户端。Codex 按源状态采用 2 秒／5 秒缓存，失败保留上次内容并以 10 秒间隔重试；一次已开始的读取可在关闭页面后结束。
- Codex 历史通过 `thread/turns/list` 独立读取 turn 状态，`thread/items/list` 最多读取 500 项；受限内容标记 partial。预算先保留最新记录，避免旧大输出持续挤掉最终答复。该路径不调用 resume/start。
- 共享会话以明确源终态判断 settled，不再把 historical 当作结束。同步缺口与执行结果分别呈现，partial 不会掩盖已确认失败；空公开 reasoning 和空外部消息不再生成“本轮没有文本回复”。未改写旧活动数据。

### 真实验收发现的 Codex 特例

独立 App Server 读取另一个运行实例的历史时，会将未加载的 `inProgress` turn 归一为 `interrupted`。实际二进制验证了此现象；本机源码 `app-server/src/request_processors/thread_processor.rs` 的 `normalize_thread_turns_status` 是辅助解释。适配器仅在存在有限数字 `completedAt` 时认可此历史取消状态；缺少结束证据时映射 unknown。历史读取不能声称掌握执行所有者的实时状态。真实 `turn/interrupt` 后出现 completedAt，确认取消可正常同步。

## 验收与边界

入口：`scripts/acceptance/external-agent-events-real.mjs`。最终证据：`.local/external-events-real-05/report.json`，`passed=true`、`cleaned=true`、`errors=[]`，含 1440px／390px 真实页面截图。Codex 版本 `0.164.0-alpha.11.1`；模型 `sophnet/qwen3.7-max`。四次实际模型请求均成功且各有一条网关计量回执。

验收使用独立 SQLite、附件、cookie、浏览器和 Codex HOME／CODEX_HOME；模型借用现有宿主授权网关，不复制供应商密钥、不修改日常模型配置。验收专用 Responses→Chat Completions 转换器只转换真实请求／结果协议，没有固定模型回答或伪造工具结果；原生 web_search 未参与此验收。临时宿主、浏览器、协议进程和数据目录均已清理。

真实通过：搜索无匹配 exit 1、显式 shell exit 2、两次非零后模型继续并完成 turn、最终回复无需刷新到达共享会话、无空回复占位、刷新后实体 ID 稳定、实际运行中取消及取消确认同步、窄屏无横向溢出、键盘展开收起、匿名读取拒绝。exit 2 是真实执行的指定退出值，不等于覆盖启动失败或所有程序错误。

纯协议／存储检查：三份后端文件 20 项通过，覆盖取消优先、拒绝分类、无结束证据的 interrupted、分页／预算、并发观察合并、观察失败保留内容及迟到 running 不回退终态。共享会话四份测试 235 项通过，ProcessDisclosure 另有 7 项通过，包括执行结果与同步状态并列。此类测试不调用模型，不能替代上述真实验收。

API 构建、客户端类型检查及本次文件 ESLint 通过。全仓 `tsconfig.tools.json` 检查仍被未涉及文件中的类型错误阻挡，涉及 desktop-companion-window、mac-signing、meeting-task、native-tool-visibility、session-default-plugins 测试；不宣称全仓检查通过。

后续已补齐浏览器断连、观察进程中断、后端 SIGKILL 重启、源仍离线的组合故障及 Codex 执行进程中断后的恢复，见 [真实恢复验收](2026-10-28-external-agent-recovery-real.md)。同时修复最后成功观察快照在重启后丢失的问题，复用现有所有者隔离的持久化表。

仍未验证：其他提供方的真实模型路径、真实拒绝／启动失败、安装包与 Windows。当前原生内容观察仍为有界快照轮询，不承诺逐 token 同步或超出快照覆盖范围的恢复；旧活动没有退出码时仍保持原结果，不猜测成功。未发布、未改动日常运行配置。

此前真实尝试的失败报告保留在 `.local/external-events-real-01` 至 `04`：分别发现验收身份读取错误、不支持的 web_search 转换、独立读取的 interrupted 特例、未携带 final_answer phase 的实际回复。每轮均已清理，未以失败尝试冒充通过。
