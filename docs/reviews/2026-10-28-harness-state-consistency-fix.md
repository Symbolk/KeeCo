# Harness 状态一致性修复与回归验证

日期：2026-10-28。对应同日 `2026-10-28-harness-state-consistency.md` 的三项问题和 followup 竞态；原报告描述的是修复前事实。本次只修改 Harness、运行桥接、账本及相关测试，保留工作区其他未提交改动。

## 修复结果

1. **未知副作用阻止最终结算。** SQLite / PostgreSQL 均以 `dispatch_state` 判断未决调用，不再因为已记录 `external-unknown` 回执而跳过屏障。恢复后同一个未知调用仍拒绝自动重发，早先成功回执不能覆盖未知事实。
2. **持有者观察持久化取消。** `RunLedgerPort.isRunCancellationRequested` 按 run、runtime session、writer fence 读取取消状态。桥接心跳在正常存储响应下至多每秒检查一次，短租期按三分之一租期检查；取消传递给当前 agent 和调用信号，禁止新交付。续租与取消分离，正在退出的调用仍能记录真实回执。心跳不重叠，晚返回的旧心跳不能改变已替换持有者。
3. **结算重试覆盖整个持久化阶段。** 每次重试重新等待 idle、flush Session、确认输入，再执行最终结算。等待前后校验 Session 序列；输入交付与最终提交按具体持有者串行。失败达到上限仍保留诊断，但允许后续重投或重新观察恢复监听。释放、取消和销毁清理旧计时器，旧 watcher 不能释放后继执行者。
4. **补齐 followup 唤醒。** live driver 也记录唤醒请求，覆盖 `turn()` 已检查空 inbox、`kick()` 还未结束的微任务窗口。只有队列中仍有待处理输入才重启，已经被当前轮消费的输入不重跑；取消清空 inbox 时同时清除唤醒请求。
5. **补齐取消时流提前关闭的回执。** async generator 的 `return()` 会跳过 catch；现在 finally 对尚无终态回执的提前关闭流记录中断结果及已观察用量。既有终态回执不覆盖，准备阶段的受控重试仍保留原语义。

## 新增回归

`tests/harness-state-consistency.test.ts`：12 项，使用真实 Harness / Orchestrator；持有者取消用例采用临时 SQLite 和正式 SessionPersistence，其余使用仓库的独立内存账本/持久化夹具。

- 未知副作用已有回执时仍阻止成功。
- 输入确认一次失败后自动恢复；重试耗尽后可重挂监听且不重跑模型。
- 实际 Session flush 失败后先恢复落盘与确认，再结算。
- 结算退避期间完成的 followup 获得处理确认。
- 最后一轮的微任务窗口 followup 不丢失，whenIdle 等待后续轮完成。
- 并发重投相同 inputId 只执行一次；最终提交期间排队的新输入被明确拒绝。
- 释放后以新 fence 恢复，旧结算计时器不再运行，已完成输入不重跑。
- 非持有者处理取消后，持有者中止调用、保存取消回执并自动释放；终态任务拒绝恢复。
- 取消清除排队 followup，不在退出时重启。
- 真实 ToolRuntime 执行中取消，副作用次数保持 1；未知回执保存后连续三次重放不再调用工具。

`tests/harness-state-ledger.pg.test.ts`：2 项，在独立 TEST 数据库的随机临时 schema 上验证未知回执屏障、接管后拒绝重发、按 fence 观察取消、取消后的晚到回执和重复回执读取。结束后删除该 schema。

## 验证记录

分批验证共 **16 个文件、244 项测试通过**（按最终版本去重计数），其中本次新增 14 项回归。没有将中间失败或按名称筛选时跳过的用例计为通过。

| 范围                                                                                                       | 通过数 | 日志                                                          |
| ---------------------------------------------------------------------------------------------------------- | -----: | ------------------------------------------------------------- |
| 既有取消、SQLite 账本、工具回执重放、模型恢复、结算顺序、输入交付、writer fence、准备期租约/清理，8 个文件 |     77 | `fix-regressions.log`（同批还运行了当时 9 项新增用例）        |
| 新增 Harness 状态回归，最终完整运行                                                                        |     12 | `fix-state-final.log`                                         |
| 新增 PostgreSQL 账本屏障                                                                                   |      2 | `fix-pg-ledger.log`                                           |
| 输入续跑、流结果重放、真实 PG 进程终止与恢复，3 个文件                                                     |     94 | `fix-recovery.log`                                            |
| 工具审批、人工决策及统一决策，3 个文件                                                                     |     59 | `fix-extra.log`（同批新增文件的中间失败已修复并另行完整重跑） |

静态检查：`npm run build:server`、本次变更的 ESLint、相关测试与夹具的独立 TypeScript 检查、`git diff --check` 均通过。全仓 `tsconfig.tools.json` 检查仍有 8 条错误，位于未纳入本次修改的 `desktop-companion-window.test.ts`、`meeting-task.test.ts`、`native-tool-visibility.test.ts`、`session-default-plugins.test.ts`；不将全仓类型检查描述为通过。

隔离清理：复查恢复套件的 `nativecrash_3b00ac792a314c41bad70a1652df261b` 和新增 `harness_state_*` schema 均已删除，本轮 SQLite 临时目录无残留，恢复子进程已退出。记录见 `cleanup-fix.json`。未修改日常运行配置，未写日常业务数据库，未调用真实模型或外部业务工具。

以上日志均位于 `.local/harness-state-audit/`。

验收边界：取消、恢复和重放的调用次数断言基于确定性模型/工具夹具；SQLite 取消采用两个独立 orchestrator 模拟所有者边界。PG 恢复套件实际终止、重建 OS 子进程。这里验证 KeeCo 控制点及回执协议，不将对端未确认的外部效果宣称为全局 exactly-once。
