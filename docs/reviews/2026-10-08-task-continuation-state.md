# 跨 Run 提问续行的工作状态交接

日期：2026-10-08。范围：设计第 9 节“任务持续、Run 可重建”的首个跨 Run 切片，先覆盖独立账号的非共享个人会话提问续行。没有将普通新请求推断成旧任务，也没有修改执行账本或用户确认的 Session 摘要。

## 实现与职责

Session 接纳层在已验证的提问回答续行中，将精确前序 Run ID 写入服务端 `RunSessionContext.continuationRunId`。来源是持久化 input 的 delegation lane 授权上限，不从用户正文、模型历史计划或 Session 最新 Run 猜测。独立请求和委派子任务不封存该字段。旧记录不回填推断链。

轻量 `WorkingRunIdentity` 同时提供 answeringInputSeq、parentRunId、continuationRunId；内存与 PG 读取语义一致。这些字段留在中立执行事实中，不依赖 Memory Provider 或模型厂商。

`projectTaskContinuation` 接收经过授权的有序前序快照，输出版本化的 `task-continuation-v1`：

- 原始请求原文及 digest，保留字面内容。
- 已采纳修正和未采纳输入分开记录，保留原来的先后顺序。
- 每个前序 Run 的状态、代次、driverVersion 和事实 digest。
- 模型声明的计划，与所有未决调用和全部已结算调用身份分别记录；包含旧代次回执，不能认为取消/回退撤销了外部效果。
- 原生路径尚无输入采纳证明时明确标记 unavailable，不根据消息送达推断采纳。

交接不复制工具参数、结果正文、历史 transcript 或产物正文。调用成功只证明该调用报告成功，不证明目标完成或资源仍为原版本；需要精确结果时继续使用原有授权证据入口。

Execution Plane 的 `TaskContinuationAccess` 管理来源可见性；贡献器验证当前请求与封存身份相同，再沿精确链读取。每个前序必须属于相同账号、租户、工作空间、Session 和用户主体，已结束、非委派子任务，输入序号严格早于后续 Run，且满足当前历史可见范围。循环、丢失来源、未接入端口、身份变化均明确失败，不能悄悄丢掉一段链。

本批 PG 访问实现只允许个人空间、独立账号、唯一用户且无其他活跃成员的 owner 会话。自动化续行保留 automation 来源，不伪装成浏览器请求；其自身必须已有封存的前序关系。企业/共享目的地继续既有 full 行为，不注入这份个人交接。已经采用后才发生共享或撤权，发送前复核会拒绝旧交接。

读取完成后重查全部源快照与访问权限。终态 Run 的调用可能发生结果对账，因此不能只比较 Run 版本：调用事实也要比较。Context 的采用复核再次执行读取，避免初次读取获准成为永久通行证。空贡献按共用 Composer 的空字符串契约验证，独立请求不被误拦截。

API 与独立 worker 都注册同一贡献器，普通及原生 Harness 使用相同参考材料封装，不升级为系统指令。进程重启或更换执行路径后从账本重新生成，不依赖上次模型的私有状态。

## 验证

定向测试包括：

```sh
npx vitest run tests/task-continuation.test.ts tests/session-question-continuation.test.ts tests/task-working-state.test.ts tests/task-working-state.pg.test.ts
npx vitest run tests/task-continuation.pg.test.ts tests/production-execution-wiring.test.ts tests/personal-experience-context.test.ts tests/experience-evidence.test.ts
npx vitest run tests/task-continuation.test.ts tests/session-question-continuation.test.ts tests/session-context-projection.test.ts
npx vitest run tests/task-continuation.pg.test.ts tests/session-question-lifecycle.test.ts tests/consolidation-source.test.ts tests/consolidation-authority.test.ts
```

新增测试证明：两次续行后仍保留原始目标/修正/未知效果；25 个已结算回执不被 recent 列表上限省略；重建结果稳定；模型计划不被当成完成证明；独立请求无继承；不同主体/Session/空间、活跃前序、历史下界、输入序号、owner 和子任务被拒绝；循环/缺失前序拒绝；读取中对账和发送前变化拒绝；普通/原生封装一致且字面占位符不替换。

真实隔离 PG 使用注册个人账号、Session 成员、legacy 与 harness Run 和大正文夹具验证：轻量事实不传输工具正文、重启重建一致、历史权限收窄拒绝、共享会话不再提供交接、账号失效不再提供交接。真实 Session 提问接纳测试核对封存前序 ID，普通请求不封存。API/worker 实际执行回归覆盖空贡献兼容。

以上定向回归已分批通过；后端构建、工具 TypeScript、改动文件 ESLint、格式和架构边界检查通过。保留既有 Fastify 废弃配置和 plugin-loader 架构基线提示。测试中的本地模型夹具仅用于验证现有生产装配，没有向真实供应商重放用户任务。

## 未完成范围与成本说明

这不是完整的 WorkingStateSnapshot 持久化/增量恢复协议：尚未保存安全阶段检查点或增量游标，仍通过权威账本重建；也没有覆盖 goal 自动续行、独立任务的显式恢复、企业/多人共享、分支合并和产物版本交接。不能据此宣称所有跨阶段任务已避免重复动作。

当前 full transcript 保留，交接额外保留必要的前序目标和修正，因此可能增加输入体积；本批服务于正确恢复，不宣称 token 下降。后续 working-set 策略需要依据来源身份去重、覆盖证明和真实质量/总成本评测后才能替代历史。长链重读及 Session 授权查询的数据库成本尚待优化和测量。

没有新增迁移或外部模型请求。共享数据库迁移与 8080/4310 本地服务问题仍未解决，真实页面联调未验收。
