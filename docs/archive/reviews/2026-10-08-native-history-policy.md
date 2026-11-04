# 原生 Harness 共用历史上下文策略

日期：2026-10-08。范围：原生 Session 历史组装、模型输入绑定、多轮与恢复、API / worker 入口。此记录补充此前 Office v1/v2 的普通 Run / Graph 接线，不代表整体记忆系统已验收完成。

## 分层与运行链路

`AgentHistoryComposer` 单独提供历史投影和采纳复核端口。`AgentContextService.projectHistory` 复用原有严格配对、领域策略和采纳清单实现；普通 assemble 在它之外组合引用，原生路径调用它时不重复检索 Memory。完整请求、参考资料、模型路由和持久记忆不被塞进一个替换接口。

原生历史原来是整个 Session sections 的 JSON 快照，不是直接送入模型的工具消息对。新增 `nativeSessionHistoryContext` 从服务端 Run 读取当前身份和原封存快照，检查绑定、Session 授权与运行状态，再把规范历史交给同一个投影端口。领域策略使用当前原生工具声明决定能否回源；没有精确回源能力时沿用原回退规则。

采用投影时，结果作为明确标注的历史数据段进入原生 runtime context。`ContextPack` 保存原策略、证据采纳记录和整个数据段的摘要；它不复制大段正文。发送前同时验证实际数据段、内部调用/事实投影、当前 Run 与原始证据。Office 投影所依赖的回源工具及 schema 摘要也进入清单，按最终模型请求核验；原生插件在组装后移除工具或收窄 schema 时拒绝发送。schema 对象键重排不改变摘要。超时、取消、身份/快照变化、来源撤销、校验器缺失和重复清单都会拒绝发送。摘要不授予访问权。

API 的原生 Run 启动与重建入口，以及 worker 的自动化路由和启动恢复扫描，均传入同一宿主历史适配器。历史上下文只在所属 agent scope 生效，子作用域不自动采用父 Run 的封存历史；任意正文中的模板占位符不被插值。原始 Run / Session 历史和执行事实仍完整保存。

## 动态快照与回退

原生日志保存每次动态快照，且快照协议明确声明新快照覆盖旧快照。模型映射现在只采用**最新的宿主 `runtime-context` 快照**，而不是随每次工作状态更新重发所有旧快照。普通用户消息、assistant 消息、工具调用/回执及持久日志不因此删改；不根据文本相似度或字符数裁剪历史。

这一规则也用于 `full`，以免从压缩策略回退后继续携带旧压缩快照及旧引用。默认 full 仍完整携带当前封存的 Session 历史；原生完整策略版本改为 `native-complete-v2`，表明动态快照映射规则发生变化。普通执行的 full 策略没有改动。

恢复不依赖前一进程留下的校验闭包：新宿主从原 Run / Session 重建投影、清单与实时校验器。已有执行回执的重放机制及调用身份不被替换，也不通过重新执行工具恢复原始内容。

## 验证

分批 12 文件 131 项通过：`native-history-context`、`context-history-adoption`、`context-strategies`、`context-pack`、`reference-context-port`、`native-context-identity`、`office-history-facts`、`production-execution-wiring`、`v35-v60-tools-models-context-agent`、`dsh-f04-stream-result-replay`、`dsh-p06-f07-lease-and-cleanup`、`model-trace-timing`。

- 同一封存证据经过普通与原生端口，v1/v2 内部投影和证据条目一致；历史投影不调用独立 Memory 贡献器。
- 真实原生 AgentLoop、持久 Session 夹具、RunLedger、治理模型适配器跑两轮，随后重建运行器并回退 full，再完成第三轮。每次模型输入只有当前动态快照；回退后没有遗留压缩事实，用户修正与原始参数完整保留，日志保留三轮用户输入和三次快照。
- 子 agent 的组装不采用父 Run 历史；正文中的 `{{...}}` 保持原样。
- 覆盖来源撤销、Run 停止、快照变化、数据段篡改/重复、重复采纳清单、缺少校验器、最终回源工具缺失/schema 改变、恢复后策略撤回、卡住的授权读取与预先取消。
- API/worker 装配、引用隔离、模型流式映射、回执重放、租约与清理回归通过。

后端构建、工具 TypeScript、改动文件 ESLint 和架构边界检查通过，保留既有 Fastify / plugin-loader 基线提示。

## 尚未完成

真实供应商的质量、回源轮次、token/缓存/费用和 P50/P95 对照仍未完成。上一份审查的 36.94% 是普通输入字节的离线结果，不能当作原生路径或生产费用收益。原生来源复核仍会读取当前 Run、Session 与领域证据，读取批量化和延迟优化需要后续实测。

本批没有新增迁移，没有操作远端服务或绕过共享数据库 runtime owner；本地在线端到端验收仍未完成。
