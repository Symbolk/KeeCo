# Harness 核心可靠性复核

日期：2026-10-28（Asia/Shanghai）。承接同日状态一致性修复，检查当前工作区实现；不将前次测试通过等同于全部状态交错均正确。

## 本次发现及修复

### 1. 结算使用了其他 Run 的活跃 fence

SQLite / PostgreSQL 的 `settleBridgedRun` 原先仅按 `writer_fence` 查租约，未约束 `run_id`。用两个正式提交、已领取的 Run 复现：向 A 的结算传入 B 的活跃 fence，A 被实际终结为 failed，而不是拒绝 writer-lost。这是内部持有权校验缺口；未声称已证明外部用户可直接利用该内部接口。

现同时校验 Run 与 fence。PG 在结算事务中锁定对应 mapping，释放或接管不能穿过已校验的租约；SQLite 的直接 claimWriter / releaseWriter 与结算、回执写入共用 Run 协调锁。新增 PG 行锁交错测试和 SQLite 释放交错测试验证提交顺序。

### 2. 旧 handle 重复清理删除了新持有者

在真实 Harness 中释放旧 run、恢复同一 Session 获得新 fence，然后再次执行旧 run.dispose，原实现按 Session ID 删除 holds，导致新持有者下一次输入交付返回 false。

现同一 run 的并发清理共享一个 Promise；成功清理后重复调用为空操作，失败仍可重试。删除 hold 时校验对象身份，drain 只刷新该 handle 自己的 Session，交付同时验证原 Run 与原 fence，禁止旧 handle 借用接管者权利。回归验证重复清理不影响新 run，恢复后的模型只执行一次。

### 3. disposed 保留输入时误唤醒下一轮

这是上一轮 followup 修复遗漏的分支。live driver 增加唤醒标记后，`cancel({kind:'disposed'}, {keepInbox:true})` 保留的待处理输入会在当前轮退出时再次启动。新增反例实际观察到两次模型调用，预期为一次。

现 driver 收敛时明确排除 disposed 原因：保留输入用于之后恢复，但不由即将销毁的执行者启动。正常 followup 微任务窗口的补唤醒、用户取消清空队列，以及恢复完成输入不重跑的用例继续执行验证。

### 4. 单独销毁 bridge 没有释放租约与续租计时器

原 bridge.dispose 只清理 agent 和注册表，没有调用 run 的 writer release 和续租计时器清理。反例中 bridge.dispose 返回后原 fence 仍可续租。此前 Orchestrator 通常先逐一释放 run，掩盖了 bridge 自身生命周期的缺口。

现 bridge 统一调用每个 run 的完整清理函数；进入关闭状态后拒绝新 start / deliver，等待尚未完成的 claim / setup 收敛，并释放其已取得的 writer。通过两个可控 preparing 窗口和并发重复清理测试，确认无模型调用、无可续租残留。

## 验证

本轮新增 10 项回归：状态测试文件增加 6 项；PG / SQLite 各增加 2 项。先执行失败断言，日志 `red.log` 记录前 3 类问题的 4 项失败，`bridge-red.log` 记录 bridge 租约遗漏。再执行完整相关文件，筛选运行中的 skipped 不计为通过。

本轮共 **19 个文件、298 项测试通过**，包含新增的 10 项回归；各组互不重复。最终微任务等待断言的单项重跑亦通过，不重复计入总数。

| 验证范围                                                                     | 文件数 | 通过数 | 日志            |
| ---------------------------------------------------------------------------- | -----: | -----: | --------------- |
| 状态一致性、两类数据库账本、fence、租约/清理、交付/结算、模型/工具重放及取消 |     10 |    101 | `core.log`      |
| portable 共享核心、工具审批、人工/统一决策、输入处理确认                     |      5 |     69 | `contracts.log` |
| 输入续跑、流结果重放、PG 真实进程恢复、PG 领取互斥                           |      4 |    128 | `recovery.log`  |

`npm run build:server`、相关测试与夹具的独立 TypeScript 检查、改动文件 ESLint、`git diff --check` 均通过。静态检查日志为 `build-server.log`、`types.log`、`lint.log`、`test-lint-final.log`。全仓 `tsconfig.tools.json` 仍报告此前的 8 条测试类型错误，分布于 `desktop-companion-window.test.ts`、`meeting-task.test.ts`、`native-tool-visibility.test.ts`、`session-default-plugins.test.ts`；详见 `full-tools-types.log`，不将全仓类型检查标为通过。

已读取 TEST 数据库元数据核验：本轮 `nativecrash_6d8aabce8ba3403aa78810f601faae62`、`harness_state_*`、`f02claim_*` 临时 schema 均无残留；本轮 SQLite 临时目录无残留，进程恢复子进程已退出。清理证据为 `cleanup.json`。

日志目录：`.local/harness-reliability-audit/`。

## 验证边界

检查与测试覆盖执行持有权、正常/取消/销毁收敛、输入处理证明、回执与未知副作用屏障、审批及人工决策、portable 共享核心和进程恢复。测试使用独立内存、临时 SQLite、独立 TEST PostgreSQL 随机 schema；模型与工具为确定性夹具。进程恢复套件实际终止并重建 OS 子进程。

没有把这些结果外推为任意第三方工具的全局 exactly-once，也没有验收真实供应商、长期生产负载或任意宿主故障。未知外部效果仍保留 unknown 并拒绝自动重发。未修改日常服务配置、未访问日常业务库进行测试，未发布安装包。
