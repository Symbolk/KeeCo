# 原生模型逻辑边界与未发送调用恢复

日期：2026-10-08。对应整体设计 §7、§9、§12；承接原生输入封存。

## 已实现

原生 AgentLoop 将本轮已采用的最后一条用户、助手或工具结果的 Session
事件序号作为逻辑边界。运行时上下文刷新、请求头和恢复用的 turn 事件不
生成新的业务调用。宿主仍保存完整输入摘要，位置相同但材料不同会明确
冲突，不能靠更换内容哈希新增调用。

只有真实 AgentLoop 请求与已准备的受治理适配器共同声明入口协议时，
才使用这条路径。能力通过进程内关联传递，普通请求对象上的同名属性不
赋予能力。PgRunLedgerPort 验证位置属于当前 Session、调用 ID 一致，
并逐内容核对输入内的锚点消息与持久事件。

已有 intent JSONB 新增账本独占的 `native-model-entry-v1` 证据：

- `prepared`：封存完成，适配器尚未取得进入模型客户端的权利。
- `entered`：即将进入模型客户端，之后崩溃一律不能推断没有发送。

适配器完成原有输入/来源检查后，在进入客户端前事务更新状态，并再次
检查输入未变及取消信号。进入事务复核 Run、当前 writer、尝试 ID、
原始期限、授权和输入摘要；并发调用只能有一个取得权利。调用方不能
直接提供 entry 证明；旧记录也不根据“没有流输出”自动获得该证明。

新 writer 可以接管明确处于 prepared 的同一调用，保留原输入和旧尝试
身份，增加尝试计数但不增加逻辑调用数；原始期限及 maxAttemptsPerCall
继续有效。entered、旧协议或不完整证明仍保持未知状态。存在旧未决
模型调用时，也不能换一个新 Session 位置绕过它。

恢复入口过去会无条件拒绝已经领取但没有完成的输入，这使账本接管路径
无法从真实 Agent 恢复到达。现在先校验整个输入批次与账本：所有未完成
输入均能对应原输入快照中的持久消息，只有一个有 prepared 证明的未决
模型调用，没有结果不明的其他模型或工具，且当前事实位置仍与封存一致。
通过后重新排入同一 inputId 的原消息，整批入队后才唤醒循环。已有用户
事件不重复追加，已完成的工具不重放；最终派发仍需通过账本事务复核。

派发未获准使用中立 `LlmDispatchBlockedError`。Agent 将对应 turn
记录为 blocked，输入继续 unresolved，避免恢复冲突被普通错误结束
误确认成“输入已处理”。数据库结算继续受未决调用和未处理输入约束。

## 验证

后端构建通过。9 文件 95 项测试通过：

```sh
npx vitest run tests/native-model-recovery.test.ts tests/native-model-input.test.ts tests/dsh-f02-run-claim-exclusivity.pg.test.ts tests/dsh-p06-input-handoff.test.ts tests/v35-v60-tools-models-context-agent.test.ts tests/dsh-f04-stream-result-replay.test.ts tests/native-history-context.test.ts tests/dsh-f03-holder-fence.test.ts tests/native-tool-receipt-replay.test.ts
```

真实 AgentRegistry/AgentLoop 的恢复测试保存派发边界处的持久日志，丢弃
随后正常清理产生的事件，释放旧 Orchestrator，再以新 Orchestrator 和
新 Agent 从日志恢复。内存持久后端与账本用于可控故障注入；这不是操作
系统进程 kill 测试。分别覆盖：未发送恢复；工具完成后中断且工具只执行
一次；entered 拒绝；新指令下保持原输入未完成；未决工具拒绝；有额外
新输入时拒绝混入原请求。成功恢复沿用 callId，生成新 attempt/fence，
原 inputId 只对应一条用户事件。

隔离 PostgreSQL 验证跨账本实例接管、并发进入只有一次成功、旧 writer
拒绝、尝试预算耗尽、取消、期限耗尽、伪造锚点或 entry 拒绝，以及存在
未决旧模型时不能另建调用。没有执行真实供应商请求，没有迁移共享库。

工具/测试 TypeScript、涉及代码 ESLint、Prettier 与 `git diff --check`
通过。本地 `scripts/dev.ts` 继续管理当前工作区；4310 API PID 57144 的
cwd 为当前 KeeCo，8080 返回 ready/database ready/development，页面
包含 `/@vite/client`。本轮没有变更运行配置或切换检出目录。

## 未完成的范围

本增量恢复的是原材料不变且有明确未发送证明的调用。指令/材料版本变化、
恢复期间出现额外输入、旧无证明记录，仍需输入修订与 continuation 方案；
不会把新输入直接并入旧封存请求。下一步应在原逻辑调用内进行有界重组与
输入 CAS，保留旧输入和来源复核，而不是删去当前冲突检查。

entered 后结果不明的调用仍需原执行系统核对，不能自动重放。完整原生
材料重组、独立进程故障验收、跨层派生治理、组件替换矩阵和真实质量/成本
评测均仍在总目标内；本记录不代表整体设计已完成。
