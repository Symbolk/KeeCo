# E01 第七轮独立验收：取消主链通过，边界尚未闭环

2026-09-19。仅只读业务源码，新增 `/tmp` 探针和本报告；没有修改业务代码，没有 PG、全仓检查或秘密读取。结论：**不建议把第七轮标记完整收口后无条件释放到 H1/R；以下边界应连同后续目标一次性交回原编码者。** P07-L 已由 Cursor 独占，修复不得进入其 isolated/process/workspace 写入窗口。

## 已通过证据

固定 Node 24 PATH 下，执行一次五文件回归：

```sh
PATH=/Users/zhpeng/.nvm/versions/node/v24.18.0/bin:$PATH node node_modules/vitest/vitest.mjs run tests/execution-binding-authority.test.ts tests/skill-instruction-bytes.test.ts tests/dispatch-model-client.test.ts tests/model-bound-client.test.ts tests/artifact-byte-reader.test.ts
```

退出 0，**100/100 passed，5 files passed**。日志 `/tmp/keeco-e01-review7-independent-tests.log`，12:31:34 开始。这包括真实 FsBlobStore 临时文件读/取消回归，但不包含下面新增边界。

独立探针通过真实 `ArtifactService.put → SkillService.publishRevision → artifactsSkillAccess → ArtifactService.openReader → blob.openByteRead` 路径；仅 metadata 等待点和字节 IO 所有者是可控 gate。使用新 `next/close` 契约，未复用过时 AsyncIterable fake。

- pending next 的普通取消能自行结束，无需放行原 gate；实际调用 close 一次并等待确认，返回 skill_read_canceled，之后放行 late gate 没有新增拉取。
- close 显式 reject 被保留为 skill_bytes_missing/release failed，没有伪造成功。
- 读取自己的 deadline 不会 abort 借用 caller signal；正常结束后 caller abort listeners 归零。
- 真实领域字节链接入 runtime 后，普通取消使 submit 返回，Run=canceled、failure=null，模型请求 0。

## 1. P1：取消发生于 open 返回前时，拿到的 reader 没有 close/释放确认

`packages/skills/src/instruction.ts:297` await openArtifact；其后 `:306` 在 guard.aborted 时直接 throw，尚未进入后面的 close 路径。

探针 `open-after-abort`：字节 owner 已收到取消，pending next 不会再投递字节；open 在 signal abort 后返回有效的新契约 reader，close 保留独立的可确认释放 gate。结果读立即返回 skill_read_canceled，**close 调用数=0**。这证明没有确认所有者释放；不能用 signal 已触发代替 close 确认。探针中的 closed=false 指未确认释放，不声称已测得真实内核 FD 泄漏。

```text
before_release mode=open-after-abort settled=true outcome=skill_read_canceled opens=1 nexts=0 closes=0 closed=false
```

修复要求：拿到 reader 后立刻进入拥有资源的 finally；包括 open 完成与取消/截止竞态，任何退出都等待/报告其实际释放结果。若 open 本身因取消 reject，也要保持取消原因并由实际 owner 确认其未交接资源已回收。

## 2. P1：proof/open 等待不受声明的整体 deadline 约束

`instruction.ts:263` 的 proof 与 `:297` 的 open 直接 await，仅在 await 返回后检查 guard。当前代码注释也承认了此限制；报告上“整体读取有界”比代码实际保证更强。

真实适配链的 metadata proof gate 或 blob open gate 保持关闭，deadlineMs=25，等待 60ms：**read 尚未 settle**；手动放行后才报告 skill_read_timeout。open-pending 放行后同样出现 close=0。

```text
proof-pending before_release settled=false opens=0 callerAborted=false callerListeners=1
open-pending  before_release settled=false opens=1 nexts=0 closes=0 callerAborted=false
```

这些是慢/故障 owner 的控制变量，不是旧接口 fake。默认 production deadline=10s，而探针把它缩短以便复现同一控制流。不要简单 race 后丢弃可能晚开的资源：metadata/IO owner 需要可取消或可确认结束的上下文；迟到 open 的 reader 必须接管并释放。

## 3. P1：close 挂起没有界限，完成字节后跨 deadline 仍返回成功

`instruction.ts:385` 直接 await stream.close。guard 定时器仍会触发，但 close 完成后没有复验 guard。`close-normal` 探针先完整交付合法字节，再在 close gate 等待：25ms deadline 已过，60ms 时 read 未完成；放行 close 后，**结果是 success，正文正常返回**。

```text
close-normal before_release settled=false nexts=2 closes=1 closed=false callerAborted=false
close-normal after_release outcome=success closed=true
```

这里等待 close 确认本身是正确的，问题是没有有界的释放失败/未确认状态，也在超过整体 deadline 后改判成功。不能用超时后返回“已释放”解决；应显式报告关闭未确认并保持可追踪的 owner 清理，同时拒绝超时字节结果。

## 4. P2：先发生的 caller cancel 被较晚 deadline 改写为 timeout

guardRead 的 deadline 定时器即使已经由 caller cancel 中止仍会设置 deadline=true。错误码在 close 返回后再读取 deadlineFired，丢失首次中止原因。

`close-abort-reason`：caller 先主动取消，close 等待超过25ms，然后确认关闭；读结果从本应保留的取消变成 skill_read_timeout。应锁定第一次终止原因，后续清理失败/超时另附信息，不能顶替主因。

## runtime 独立证据及解释

第二探针复用测试文件里的权威 fixture **声明**，通过 AST 去除顶层 describe 调用并写入 `/tmp/*.mts`；未改业务文件、未运行 fixture 断言来冒充独立结果。Agent release 绑定真实发布的 skill revision/sourceDigest，skills authority 使用生产 `skillAuthorityOf`，执行实际 AgentRunService.submit/cancel 与内存持久账本契约。

```text
pending-read: cancel=canceled runStatus=canceled failure=null submissionSettled=true closed=true modelRequests=0
close-abort before_release: cancel=canceled runStatus=canceled failure=null submissionSettled=false closed=false modelRequests=0
close-abort after_release:  runStatus=canceled failure=null submissionSettled=true closed=true modelRequests=0
```

这证明正常取消主链已闭环，也证明 close 挂起时 Run 虽已 canceled，submit 仍悬挂、资源关闭尚未确认。后者是当前资源边界的证据，不把业务 canceled 状态本身判为错误，更不能拿它作为资源完全释放证明。

## 可复现文件与命令

```sh
PATH=/Users/zhpeng/.nvm/versions/node/v24.18.0/bin:$PATH node --import tsx /tmp/keeco-e01-review7-independent.mjs
PATH=/Users/zhpeng/.nvm/versions/node/v24.18.0/bin:$PATH node --import tsx /tmp/keeco-e01-runtime-cancel-probe.mjs
```

两命令退出 0（探针打印反例结果，退出 0 不代表被测边界通过）。日志分别为 `/tmp/keeco-e01-review7-independent.log` 和 `/tmp/keeco-e01-runtime-cancel-probe.log`。所有 gate 最后放行；未连接真实数据/供应商。runtime 探针临时 fixture 必须使用 `.mts`，首次 `.ts` 被 /tmp 默认 CJS 模式误解造成 exports resolution 错误，已改为 `.mts` 正确重跑；该加载错误不计为业务失败。

建议把上述修复与 H1/R 的后续任务合并发回原会话，但阶段验收仍保留本报告所列未通过项。P07-L 的进程隔离工作由 Cursor 独占，不能以本报告扩大 E01 的写入范围。

## 追加 P1：真实 FsBlobStore 的 close IO 错误被报告为成功

新增独立故障注入探针 `/tmp/keeco-e01-fs-close-failure-probe.mjs`，日志同名 `.log`。使用真实 FsBlobStore、真实临时目录与 1MiB 文件，读第一片后调用 reader.close。仅在该调用窗口包装 Node 的 fs.close：先真正关闭 FD，再向 callback 注入 EIO 错误；finally 恢复原函数并删除自己创建的临时目录。没有修改业务源码，也没有遗留真实 FD。

```sh
PATH=/Users/zhpeng/.nvm/versions/node/v24.18.0/bin:$PATH node --import tsx /tmp/keeco-e01-fs-close-failure-probe.mjs
```

退出 0，实际结果：

```json
{
  "firstChunkBytes": 65536,
  "closeFaultInjected": 1,
  "closeResult": "resolved",
  "nextAfterClose": { "done": true }
}
```

这不是只读源码推测：底层 close callback 实际收到 EIO，但 reader.close 仍 resolve。`packages/artifacts/src/blob.ts` 当前闭合 promise 只监听 close 事件，惰性 error listener 不记录释放错误。close 事件表示流关闭，不能单独证明关闭过程没有错误。

修复要求：区分预期取消/销毁错误与真实 IO/释放失败，保存并通过 next/close 的恰当终态暴露；重复 close 返回同一个失败 settlement。补真实 FsBlobStore 故障注入回归，不能仅用 CountingByteStore 自己 reject 的测试证明生产实现会拒绝。
