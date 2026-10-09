# 原生恢复时的参考材料输入修订

日期：2026-10-08。对应整体设计 §7、§9，承接原生 prepared 调用恢复。

## 本次实现

新 writer 恢复尚未进入模型的原生调用时，Agent 重新组装的材料可能已经
更新。此前完整输入摘要会拒绝这种变化；现在增加受约束的输入修订路径。

1. 当前原生 Reference Composer 的采用证据附带进程内校验能力，存放在
   WeakMap 中，不写入快照，也不从请求对象上的普通字段恢复能力。
2. 恢复发现输入不同后，使用原 Composer 契约校验旧材料。只有可信
   `ReferenceMaterialChangedError` 才能请求修订；撤销、来源丢失、普通
   错误和超时均阻止修订。校验有取消和时限，即使替换实现不响应取消，
   宿主也会结束等待。随后再次校验完整的新组装结果。
3. 共享纯策略验证原/新宿主输入：模型、配置、工具、用户/助手/工具事实、
   其他 Context 证据与检索身份不变；仅允许追加格式正确的参考材料快照，
   其他命名贡献保持不变。引用摘要与实际快照正文必须相符。
4. PgRunLedgerPort 在 Run 锁与 writer 锁下执行输入 CAS：旧摘要匹配、
   prepared 状态、无回执、当前持有者、当前授权、原 Run 期限、剩余尝试
   预算及持久 Session 锚点均复核。修订限两次，完整旧输入和 sourceId
   保存在账本 entry.revisions 中，不追加工具执行或模型请求。
5. 修订成功后仍走原 beginDispatch/enterModelDispatch，沿用 callId，
   由接管产生新 attempt。修订本身不增加 callsCreated/attemptsCreated，
   也不重置 Run 期限。没有替换存储能力时保持原有拒绝行为。

只在恢复未完成输入时读取旧调用以判断是否需要修订，正常后续模型步骤
不增加这次证据查询。每个候选版本都保留在原生日志；校验竞态可能留下
未发送的中间快照，后续恢复允许这些合法参考快照继续保留，但模型映射
仍只采用最后一个通过校验的运行时快照。原输入、用户要求和完整工具回执
不会被覆盖或删去。合法清空材料也走同样流程，模型不再收到旧材料原文。

## 验证证据

后端构建、工具/测试 TypeScript、涉及代码 ESLint 通过。
10 文件 141 项测试通过：

```sh
npx vitest run tests/native-model-recovery.test.ts tests/native-reference-revision.test.ts tests/dsh-f02-run-claim-exclusivity.pg.test.ts tests/native-model-input.test.ts tests/native-context-identity.test.ts tests/reference-reassembly.test.ts tests/reference-context-port.test.ts tests/native-history-context.test.ts tests/dsh-p06-input-handoff.test.ts tests/v35-v60-tools-models-context-agent.test.ts
```

- 真实 AgentLoop/新 Orchestrator 恢复：版本更新、清空、授权失败、无响应
  校验器超时，以及校验期间再次变化后从日志继续恢复。模型只收到最终
  合法版本，未发送时不确认输入已处理，原 callId 与旧输入保留。
- 纯策略拒绝模型、工具、用户正文、检索身份、其他贡献、快照正文、
  历史顺序和来源 ID 的非授权变化；没有真实变化不能制造修订。
- 隔离 PostgreSQL：两个实例的同摘要 CAS 只有一次成功；第三次修订
  拒绝；entered、取消、期限过期、尝试预算耗尽、旧 writer 与错误来源
  拒绝。验证旧快照顺序和计数，修订后接管与进入模型仍须分别获得权利。

没有调用真实模型，没有迁移共享数据库。本地 scripts/dev.ts 自动加载
当前工作区；8080 返回 ready/database ready/development，页面包含
`/@vite/client`。本轮未修改运行配置。

## 仍需推进

此路径覆盖有旧采用材料、prepared 证明与可信版本变化信号的恢复重组。
同一进程内、尚未进入模型时的自动重新组装尚未接入；当前候选在最终
校验再次失效时保持未完成，后续恢复可继续。新增用户输入、没有旧采用
证据的新材料、旧无证明调用的接续也仍需明确的 continuation 协议，不能
将其偷偷拼入原模型输入。

entered 后结果未知的调用继续由原执行系统核对。独立进程故障验收、
跨层派生治理、组件替换矩阵、真实模型质量/成本评测仍在总目标内；本次
不代表完整长期运行方案已经验收。
