# 2026-10-12 研究会话执行链路审查

审查对象：[原会话](https://platform.tlaic.ac.cn/session/01a12eda-5e85-708f-b1af-3546e4d6d48a)。本次覆盖执行时限、恢复调度、回退、审批、工具授权、网页证据、HTML 保存及会话状态投影；不是整个仓库的全量安全审计。

结论：原始超时与失效审批已有工作区修复；复审补上了回退计时和正文提取的遗漏。仍有两项已复现的 P1 恢复调度缺陷，不能把目前状态视为完整可靠性验收通过。没有发布生产、修改线上数据或重新批准原报告。

## 一、待修复的确认缺陷

### P1：单个图加载异常中断整轮恢复及后续派发

- 位置：`packages/agent-runtime/src/graph/run.ts:263`，`packages/agent-runtime/src/service.ts:3247`，`packages/execution-plane/src/worker.ts:2116`。
- 触发：较早的活动任务加载计划失败，例如持久计划无法解析、已安装 Agent 的计划不再匹配已绑定摘要，或加载依赖抛错。
- 原因：`GraphRunDriver.step` 的 `execution.load`、绑定校验和 rebase 位于局部错误处理之外；`AgentRunService.recover` 逐个 await，没有每个任务的异常隔离。worker 在 `recover` 成功后才进入派发及后续工作流处理。
- 结果：异常任务保持活动状态，下一轮继续抛错；同一通道的后续任务、该轮租约恢复及派发不能继续。拒绝执行变化后的计划是正确的，但不能因此阻塞其他任务。
- 复现：创建两个图任务，令第一个任务的 `load` 抛错；`recover()` 抛错，第二个任务完全未被访问。现有测试“refuses a changed graph plan on restart”也明确记录了拒绝后任务仍为 running 的行为。
- 建议：隔离每个任务的恢复错误，记录可检索的失败原因；按永久计划错误、暂时依赖不可用和未确定副作用分别收敛。租约回收和其他任务派发不应依赖全部任务恢复成功。不得通过忽略授权错误或替换已绑定计划解决。

### P1：恢复扫描固定取最早一批，长期等待任务使后续任务饥饿

- 位置：`packages/agent-runtime/src/store/pg.ts:1908`，`packages/agent-runtime/src/store/memory.ts:1033`，`packages/agent-runtime/src/service.ts:3243`。
- 触发：活动任务数超过恢复批量上限；排在最前面的任务持续等待审批、事件，或者不能由当前执行器处理。
- 原因：每轮都是 `ORDER BY created_at, id LIMIT 100`，没有分页游标或公平轮转；没有推进的等待任务始终占据下一轮的名额。审批暂停计时后，这类任务可以长期存在。
- 结果：后面的任务即使已持久化成功回执，在写入回执后、推进图之前发生重启，也可能一直不消费回执、不生成最终结果。这并不表示所有新提交都会卡住；直接派发和回执回调仍能推进未中断的任务。
- 复现：用 `recover(1)` 将窗口缩小，前面一个审批等待任务，后面一个已经收到模型成功回执的任务；连续恢复四轮，后者仍为 running。与默认窗口中前 100 个等待任务占满窗口属于同一问题。
- 建议：以持久排序键做公平扫描，或按需要唤醒的工作维护可消费队列；不能只增大常量。覆盖批量边界、不可服务任务、重启后已完成回执和多个执行器的情况。

## 二、复审发现并已补修的遗漏

### P2：回退到新代次后丢失已发生的审批等待时长

- 原实现仅统计当前代次，而回退增加 `leaseGeneration`、保留原 `createdAt`。因此等待十分钟期间正常，回退后立即重新触发 graph deadline。
- 修复：保留同一运行的旧代次已结束调用所记录的等待区间；仍排除其他运行、未来代次和旧代次未收敛的活动调用。重复/并行区间取并集，实际并行工作仍消耗预算。
- 位置：`packages/agent-runtime/src/graph/deadline.ts:15`。
- 验证：新增纯计时回归；内存和隔离 PostgreSQL 均验证“等待十分钟→回退→重新审批→完成”。测试见 `tests/graph-run-driver.test.ts:1282`。

### P2：正文提取删除文章标题、日期，或在自闭合 SVG 后停止

- `<article><header><h1>…</h1><time datetime="…">…</time></header>` 中的 header 也是文章证据；原过滤规则将整个元素删除。
- `<main><svg/><p>正文</p></main>` 中的 SVG 不需要结束标签；原扫描器寻找 `</svg>` 失败后直接停止，正文变成空白。
- 两种情况均可用最小 HTML 复现。前者返回仅剩段落、`truncated:false`；后者返回空白、`truncated:false`。研究工具会拒绝空白证据，但不能自动发现标题/日期已丢失。
- 修复：不再一概过滤 header；有 main 时仍优先 main 从而排除全局页头。自闭合 SVG 正确跳过后继续扫描。
- 位置：`packages/websearch/src/security.ts:203`；回归见 `tests/websearch.test.ts`。

## 三、原会话事实与修复边界

再次只读检查线上会话的全部关联运行和调用：一个 Run，五个 Call。两次模型调用、两次 research.fetch 都为 succeeded、error=null；report.html 为 intended / approval.pending。Run 为 failed / budget_exhausted，消息是 Graph execution deadline exceeded。

因此原会话并不是五个工具分别报错，而是几个问题叠加：

1. 五分钟图时限计算了人工等待时间，终止运行。
2. 运行终止后待审批调用没有收敛，用户继续看到失效卡片并收到 stale。
3. 原始 HTML 的 180,000 字节上限截断正文，模型只能获得不足的发布证据。

前一轮修复记录见 [图执行等待确认超时与研究正文读取](2026-10-12-graph-approval-deadline.md)。线上报告没有成功保存回执，不能把模型准备的参数当成已交付文件。

审批暂停只应用于调用账本里的工具审批。显式 Run、父运行和适配器绝对截止时间仍有效；原生工作流 Question / HumanApproval 仍有自己的持久等待记录及明确配置的超时。本次没有将所有等待机制改成无限等待，也没有取消 Agent 图默认 300 秒的实际执行预算。

## 四、审查矩阵

| 范围         | 检查与证据                                                                 | 结果/限制                                                         |
| ------------ | -------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| 图执行与重启 | 审批暂停、重启批准、重复批准、回退、并行调用、硬截止时间、工具仅执行一次   | 原始问题与回退遗漏已修；上述两项恢复调度问题未修                  |
| 审批边界     | 主体、租户、workspace、摘要、代次、终态、冲突和拒绝                        | 对应回归通过；不根据 UI 文案放宽后端授权                          |
| 网页访问     | 逐跳来源范围、DNS/私网限制、ACL 撤销、取消、字节上限、凭据反射             | 对应回归通过；不代表开放任意网址或绕过登录                        |
| 研究证据     | HTTP 错误、空正文、不支持格式、partial、日期、正文提取                     | 提取遗漏已修；两个 release 页面不足以证明所有相关研究报告均被调查 |
| HTML 交付    | 未读取来源拒绝、幂等保存、真实保存回执、模型字段转义、预览 CSP、跨用户拒绝 | 对应回归通过；本次未重新执行原会话、未生成新线上报告              |
| 会话 UI      | 终态待审批的历史读取投影、stale/conflict 文案、报告确认信息                | 相关测试通过；未做生产登录后的完整浏览器回放                      |
| 工作流等待   | 持久等待、重复回答、他人/其他租户拒绝、明确超时分支、未知副作用确认        | 对应测试通过；不能与工具审批暂停混为同一机制                      |
| 插件授权     | 封存版本与实时权限校验                                                     | 扩大回归有一项失败，见下；不宣称授权链路全通过                    |

## 五、验证结果与未通过项

- 后端扩大回归 10 个文件：355 通过，1 失败。
- 工作流交互与 HTTP 路由 2 个文件：15 通过。
- 报告审批展示与交互卡 2 个前端文件：15 通过。
- 合计常规回归：**385 通过，1 失败**。定向故障复现独立记录，不混进通过数。
- 新增边界回归和修改文件 ESLint、diff 空白检查通过；`tsc -b apps/api` 本轮通过。
- 前端全量类型检查未通过：检查时 `app/desktop/DesktopHome.tsx:265` 调用了未定义的 `setPluginSelection`，属于当前并行改动，未在本次审查中覆盖修改。
- 本地 8080 健康 API 返回 ready，页面源码使用 Vite，4310 服务进程工作目录为当前 KeeCo 工作区。未修改本地运行配置或切换到发布快照。

唯一常规回归失败为 `tests/execution-binding-authority.test.ts:1019` 的 Office 选择可用性测试：将 resolver 设为不可用后，预期 plugin_operation_revoked，实际返回 ok:true。测试仍使用旧 builtinCapability 选择，返回的 BoundTool 缺少新 sessionPlugin/cordis 标记；当前正式 resolver 会写入该标记，派发校验按标记识别需要重检的工具。因此目前能确认的是迁移契约/测试未对齐，尚不能凭此测试断言正式新绑定路径存在授权绕过。应核对历史绑定迁移与新的真实解析链路，再关闭这项失败。

测试写入仅使用内存或 `.local/test-database.yaml` 中的独立测试数据库临时 schema，fixture 在 finally/afterEach 清理。没有调用真实模型、写共享业务库、使用日常 cookie 或更改生产配置。

## 六、诊断留存与下一步

本地诊断目录：`.local/session-deadline-20261012/`。

- `session-audit-readonly.log`：线上只读运行/调用状态。
- `review-reproduction.log`：修复前三个执行边界的失败断言。
- `review-after-fixes.log`：回退问题通过，两个恢复问题仍失败。
- `review-recovery-backends.log`：两个恢复问题的内存及 PostgreSQL 定向复现。
- `comprehensive-regression.log`、`workflow-review.log`、`review-client.log`：本轮回归。
- `review-server-typecheck.log`、`review-client-typecheck.log`：构建与类型检查结果。
- `review-reproduction.test.ts`：诊断测试快照，原路径是 `tests/session-review-reproduction.test.ts`；复制回该路径后可用 `npx vitest run tests/session-review-reproduction.test.ts -t 'audit:'` 重现。它包含刻意暴露未修缺陷的失败断言，不纳入常规通过套件。

建议先修复两个 P1 恢复问题，再对齐插件迁移回归、完成全量类型检查，最后在独立测试环境做“真实会话→网页读取→长等待→重启/回退→确认→保存→打开报告”的端到端验收。本次代码和测试结论不能替代该最终验收。
