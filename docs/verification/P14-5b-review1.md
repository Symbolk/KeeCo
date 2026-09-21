# P14-5b 里程碑一独立审查

2026-09-19 04:00，Codex 直接调用源码内存存储复现；未连接 PG。
原四类问题的修复方向成立，但以下新增反例阻止事务里程碑验收。
日志：`/tmp/keeco-document-milestone1-review.log`。

**执行边界补充：** `tests/document-authority.test.ts` 在
`.local/test-database.yaml` 存在时自动运行 PostgreSQL 10 项，并 TRUNCATE
Document 三表。当前该测试配置存在，直接运行此文件不是纯内存测试。
Codex 的三文件 49 项包含这 10 项及 Host 的 2 项 PG，由集成人执行；编码者不得再原样运行。
定向内存/Host/新增回归请使用
`vitest run tests/document-authority.test.ts tests/document-host.test.ts tests/document-transaction-fixes.test.ts --testNamePattern '^(?!.*PostgreSQL)'`，
Codex 实测该命令为 **37 passed / 12 skipped**，日志
`/tmp/keeco-document-memory-only-review.log`。核对 PG 被 skipped，
不可隐藏/改名/删测试或移动共享配置来绕过限制。

1. **失败后仍写入。** `transact` 内提交 v2，回调返回
   `{ok:true, fn:()=>1}`。`JSON.stringify` 成功，实际写入后
   `structuredClone(reply)` 抛 `DataCloneError`，外部最新版本已是 2。
   所有可失败的校验、克隆、状态构造必须在公布任何写入之前完成。
   返回值须按 PG JSON 响应语义规范化或提前拒绝，不能留下无回执修订。
   同时审查 `commitBatch` 的 response 克隆发生在写入之后这一相同路径。
2. **不能读取自己的历史暂存修订。** 一个事务依次 `commit(v2)`、
   `commit(v3)` 后 `revision(2)` 得到 `document_not_found`；只查当前修订
   不满足 read-your-writes。按版本读取全部事务暂存态。
3. **不能读取自己的最新提案状态。** 同一事务 `saveProposal(pending)` 后
   `saveProposal(committed)`，`proposal(id)` 仍返回 pending，最终持久态却是
   committed。`find` 查到首个暂存项；请维护当前提案投影，列表和单条读取一致，
   并匹配旧 PG 的排序、数量和终态过滤契约。重复状态改变必须在发布前报冲突。
4. **暂存写入仍持有调用者可变引用。** `tx.commit(revision)` 后在回调内
   修改原 `revision.content[0]`，事务成功，随后 `readDocument` 返回
   `document_invalid`。暂存边界复制内容、提案和 metadata；`tx.proposals()`
   返回值也不能泄漏暂存对象。行为测试应修改传入/传出值后验证摘要和内容保持一致。

`applyRevisionWrite/applyProposalWrite` 当前 `void` 调用可失败的存储方法，
不能以“同步调用”推导无失败提交。请先完成所有转换及冲突验证，构造完整新态，
最后一次同步替换；不要先写修订再忽略提案错误，也不要异步 reject 漏到进程。
无需新框架，保持现有 DocumentStore 端口。

请在当前 Office 编码动作的安全边界读取本文件，优先补回归并修好里程碑一，
再继续同一 P14-5b 任务；不重启、不交叉写入其他任务、不执行共享 PG。
测试应证明拒绝后修订/提案/时间/回执均未改变，以及有效多步事务的正向行为。

复核说明：首版探针用了非契约枚举 accepted；随后已改为合法 committed 独立
重跑，仍得到 `READ_STAGED_LEGAL_COMMITTED pending PERSISTED committed`。
上文结论以合法枚举复现为准，不要求支持 accepted。
