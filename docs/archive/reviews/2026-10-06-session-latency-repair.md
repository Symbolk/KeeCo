# Session 执行链路：已实施修复与验收

针对 `01a10cbb-f0e9-73af-8dd5-c43e08120952` 的故障诊断，本轮已修改源码并验证；**尚未部署到本地常驻 API 或测试容器**。共享工作区另有大量既有改动，不能将整个工作区未经审核直接上线。

## 已实现的修复手段

| 问题 | 修改机制 | 验证结果 |
| --- | --- | --- |
| 每条历史消息重复查询 Run、correlation、legacy call | 每次 buildSnapshot 创建独立 reader，按已鉴权 Run 复用一次读取；correlation 与 legacy 查询并行。缓存只活在一次构建内。单条 UI 查询仍限定 callId；不读取模型调用的完整 input | 原会话相同 40 条记录，120 次查询降到 3 次。旧版两次耗时 6103/5946 ms；新版 427/140 ms。去掉新增调用元数据后，结果逐项相等 |
| 工具结果作为 user 消息、重复 JSON 编码 | Snapshot 的 trace 改成对象，仅编码一次；读取真实 toolCallId/rawArguments 或已保存 intent，转换为配对 assistant tool_calls / tool result。历史 id 按 Run/call 隔离。结果完整保留；审计 envelope 留在 snapshot，参数放在 assistant call 中，不重复发送 | 原续跑请求 27 条工具证据恢复成 tool 消息，只有 2 条真正用户输入保持 user。正文字符 62748 → 52702；实际序列化请求体 126586 → 121821 bytes。没有截断搜索结果或文档内容 |
| 旧记录缺原始参数 | 兼容旧双重编码；缺少实际 invocation 时保留为明确标注的历史证据，不伪造参数或当前用户命令 | 旧格式、损坏 notice、Unicode/长结果尾部、不同 Run 重用 provider call id 回归通过 |
| 时间观测不能区分思考与正文 | 增加 response_snapshot.timing：traceStartWriteMs、firstReasoningLatencyMs、firstTextLatencyMs、firstToolCallLatencyMs；未观察到的类型记 null。修正 provider span 起止与 duration | 确定性时钟测试验证：trace 写入 1000 ms、provider 100 ms 被分开，span 起止之差与 duration 相等；不记录模型正文或凭据 |
| 前端误报“只思考、已自动重试” | 分开空完成、无法解析、提前中断提示；没有重试事实时不声称“已重试” | 前端 32 项测试通过，失败时保留部分正文、隐藏不适用的完成操作 |
| 现有空回复恢复代码没有验收 | 复验工作区已有的 empty-completion recovery：正常终止纯思考与提前 EOF 分类、有限额外 2 次重试、usage 合并、已有正文/工具片段不重试、取消有效 | model-empty-completion 套件通过；属于本轮验证的既有改动，不冒称本轮新增，也未宣称线上已生效 |

### 权限与读取一致性

先按 tenant/session/non-child 校验 Run，再读取其相关记录。上下文原有 audience、historyFromInputSeq、compaction/fork 边界仍决定哪些条目可以返回。新的 snapshot 使用新 reader，不复用上一次授权或旧回执。存在 fenced correlation 时，即便 in-flight/unknown 没有结果，也不回退到旧 legacy success。读取缓存没有改写执行账本。

### 真实模型验收与限制

最终修正后的原请求发给相同 SophNet GLM-5.2 路由进行生成验证，**没有执行返回的工具，也没有向用户会话写入消息**。

- 供应商接受了恢复后的 tool 消息配对，正常返回 `tool_calls` / `agent.plan`。
- 输入 token 为 **28208**，原事故同位置为 **31212**，约减少 **9.6%**。
- 本次首增量 **4382 ms**，首正文 **45237 ms**，整个模型调用 **48634 ms**。
- 这次仍生成 1856 个输出 tokens，并再次先调用计划。因此**尚不能宣称首正文或整任务延迟已解决**。单次实时数据也不能替代相同缓存状态、相同并发条件的统计验收。
- 已验证的直接速度改善是历史读取从约 6 秒降到 0.14–0.43 秒；不能把它外推成整轮从 24 秒降到某个保证值。

## 验证清单

- 服务端相关 10 文件 **74 项通过**，含隔离 PostgreSQL 的消息权限/上下文和 trace writer 测试。
- 前端 SessionTimeline **32 项通过**。合计 **106 项**。
- API 及依赖 TypeScript 构建通过；tools/tests TypeScript 检查通过；涉及文件 ESLint 通过。
- 验证了原会话 40 条记录的读结果一致性和请求重建；两次新旧读性能对照顺序为 old → new → new → old。
- 未运行全仓库套件，未把其他任务的所有 WIP 验证为本轮可发布制品。

证据位于 `.local/session-latency-repair-20261006/`：`benchmark.json`、`replay-summary.json`、`live-replay.json`、`tests-final.log`、`tests-client.log`、`build-final.log`、`typecheck-final.log`、`lint-final.log`。较早 `benchmark.json` 的 after 字符数对应中间实现，最终请求尺寸以 `replay-summary.json` 为准。

## 其余问题的明确修复设计（尚未实现）

1. **31 个工具每轮全量注入**：增加有明确返回契约的工具目录发现，初始只暴露当前 Agent 的基础工具和目录工具；目录调用返回已授权 schema，并把所选 schema 保存到 Run，后续请求与崩溃恢复从该记录加载。授权仍取 sealed binding，不因发现结果扩大权限。不能只从请求删掉 16 个 skills-admin 名称而使功能失联。
2. **“继续”先重新计划、反复搜索**：为明确的续跑保存上一任务的计划/产物/未完成步骤引用；只在同一任务的 continuation 关系下恢复，不靠中文关键词猜测。恢复时先执行未完成动作；记录工具参数摘要、结果摘要和计划状态变化，区分有新证据与重复无进展，向模型提供具体纠正证据。不能用固定 3 次搜索上限截断正常研究。
3. **首正文仍很慢**：在以上状态恢复修复后，以正常真实任务做相同缓存条件对照，记录提交→首可见反馈→首有效工具→产物写入→完成时间。若仍主要消耗在纯规划思考，再在模型明确支持、且尊重用户选择的前提下配置规划阶段的思考强度；不把关闭推理当作已经证明的通用修复。
4. **上线验证**：从包含本轮确切 diff 及所需空完成恢复依赖的独立版本构建，运行上述验收，再逐个切换 API/Worker；确认版本一致后使用新会话进行端到端验收。历史失败记录不改写，已有文档不自动重建。
