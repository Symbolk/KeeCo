# 原生上下文身份、输入计量与历史回源性能

日期：2026-10-07。范围：P1 性能增量与 P2 的身份/计量切片。完整统一 Composer、结构化工作状态及长期记忆生命周期尚未实现。

## 改动

### 按需回源

Session projection 的 `listItems` 增加 `itemIds` 筛选，PostgreSQL 与内存实现一致，继续应用租户、Session 与分页边界。`ContextRunPort.createContextReader` 支持限定 Run/call 对，空列表不读取任何调用。账本 `loadCorrelations` 同时支持调用筛选；省略参数仍保留恢复路径的整 Run 行为。新参数是缩小读取量的条件，不构成授权。

`SessionEvidenceReader` 的前后两次 projection 读取都只加载请求的引用；回执只加载选中的调用。仍逐项核对封存 snapshot、原始回执、来源政策，并在返回前重新核对当前成员与条目。没有新增跨次缓存，没有移除授权步骤，也没有扩大超时。

### 原生参考内容按次读取

原生 `SystemPrompt` 允许异步 context provider，每次组装并发读取后保持原贡献顺序。可信 system section 保持原契约，参考资料仍进入 user-role context。

执行平面的 `nativeReferenceRequest` 从原生 agent/session 经现有数据库映射解析当前 Run；要求运行中、已封存 binding、输入 principal 与绑定及作用域一致。API 和独立 worker 的 memory contribution 都使用该入口。缺少 agent 或 scope 不一致时拒绝读取，模型不能通过参数指定身份。传给贡献方的身份和 reference 为独立副本。

移除原来注册时、registry-change 时以只有 signal 的伪 request 读取并缓存内容的实现。改为逐次组装读取，包含身份解析的整段读取受到截止时间约束；不响应取消的 provider 也不能无限阻塞调用。可选来源失败时记录诊断并贡献空文本，必需来源失败则中止组装；不会返回上一次缓存内容。显式取消或贡献/generation 卸载都会结束未完成组装，并撤下注册项。

检索端口 `AgentReferenceRequest` 仅包含 Run、principal、scope、reference、Session 和 signal，不要求 memory provider 理解模型 transcript、工具协议或轮次。Context strategy 继续持有其完整组装契约。

本次不改写原生 Session 已持久化的历史 context，也不承诺对已有派生资料完成全链路失效传播；后者属于后续统一 Composer 与记忆生命周期工作。

### 模型输入归因

网关 trace 的 `requestSummary.inputSize` 使用现有 `measureModelInputSize`，在请求开始时计算一次，开始/结束记录复用；失败请求也保留同一统计。原生 Harness 经 `GovernedLlmAdapter` 转换后的中立输入与普通路径使用相同口径。

统计仅含标准化 `{transcript,instructions,tools}` 的 UTF-8 JSON 字节归因，不含私有正文、原始工具参数或指令文本。既有 `transcriptChars` 保留兼容。`measureAssembly` 的文本/schema 统计也修正为 UTF-8 字节，但其范围排除了 framing 和工具名称，不能与模型请求总字节直接混用。

这不是 tokenizer、协议 wire 大小或供应商费用；未经过 trace wrapper 的客户端没有新增持久计量。没有新增数据库表或第二份事实存储。

## 同环境只读对照

使用原指定 Session `01a11244-38a8-713e-ab82-4bbf669872a0` 的最后一次已审查模型调用。连接池 `max=1`，连接级只读事务配置。对照分支仅省略新增筛选参数，保留相同的批量来源授权和最终复核；没有重放模型或工具写入。

| 指标                      |    未筛选 | 按引用/调用筛选 |
| ------------------------- | --------: | --------------: |
| 第一次组装                |  8,962 ms |        4,701 ms |
| 第二次组装                |  8,315 ms |        4,768 ms |
| 每次数据库查询数          |        34 |              34 |
| 每次返回记录数            |     1,017 |              74 |
| 返回行 JSON 的 UTF-8 字节 | 4,747,149 |       2,484,199 |
| 成功投影回执              |        16 |              16 |
| 投影后中立输入字节        |   631,372 |         631,372 |

原始输入为 947,759 字节，减少约 33.38% 的输入字节结论不变。数据库返回字节包括所有读取对象，是 I/O 规模代理指标，不是 PostgreSQL wire 抓包。耗时仅是同一连接条件下的两组样本，不是生产 P50/P95，也不证明真实 token/费用下降。仍需正常连接池及更长任务的质量、回源轮次和实际 usage 验收。

可复现实验脚本与聚合证据位于本地忽略目录 `.local/token-memory-review-20261007/compare-office-history.mjs` 及 `office-history-{filtered,unfiltered}-{1,2}.json`。不在这些汇总中保存会话正文。

## 验证与剩余范围

19 个测试文件、170 项通过，包括真实 PostgreSQL 的筛选边界、普通与原生回执、空筛选、跨租户/Session、权限撤回、来源漂移、并发原生身份隔离、无身份诊断、身份副本、超时、取消、卸载、原生模型映射后 trace 大小及原有生命周期/恢复测试。

后端构建、工具/测试 TypeScript 检查、本次改动代码 ESLint、`git diff --check` 和架构边界检查通过；边界检查仍保留仓库既有的 Cordis loader YAML 基线例外。

本地仍由现有 `scripts/dev.ts` 管理当前工作区。构建期间 watch 曾提前重启导致一次启动失败；构建完成后触发同一 watcher 重启并恢复。已核验 API 进程工作目录为当前 KeeCo，4310 存活接口返回 200，8080 就绪接口返回 development/ready，8080 页面含 Vite 客户端。没有切换服务目录或运行快照。

默认策略仍为 `full`，本机实际配置和测试站策略未修改，已有 Run binding 不扩权。

下一阶段：统一原生与普通 Context 的工作集及来源清单，再建立由确认事件驱动的任务工作状态；长期记忆仍需版本、来源、冲突、更正、遗忘和派生失效的产品闭环。不能将本次身份适配等同于整个记忆系统已完成。
