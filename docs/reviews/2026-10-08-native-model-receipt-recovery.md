# 原生模型回执的消费恢复

日期：2026-10-08。

## 问题与结果

实际 SIGKILL 测试复现了一个窗口：模型回执已经提交，原生 Session 尚未收到
最终 assistant/message，恢复入口却只识别 prepared 请求，因此报
`input_reconciliation_required`，无法消费已经完成的模型输出。

现在，若没有其他未决效果、当前稳定边界正好对应这条已完成模型调用，且
原输入身份和完整事实得到证明，恢复入口可以重新排入原输入并精确重放该
回执。原回执、原 attemptId、原 writerFence、尝试计数及用量保持不变；
恢复进程不再次调用 provider，也不生成替代模型调用。

成功输出、工具调用、失败和取消仍通过既有流重放路径消费。已有工具调用的
成功模型回执可以驱动尚未开始的工具步骤，工具仍经过当前绑定和派发授权；
这不等于本轮已解决“工具本身完成但 Session 工具结果缺失”的窗口。

## 边界和实现

- `native-model-recovery.ts` 在没有未决调用时，按 Session 当前事实边界找到
  唯一的已完成原生模型记录。检查 entered、已记录回执、标准结束原因、结果
  结构和原输入包含关系。没有充分结果证据的成功回执不能自动恢复。
- 新用户修正不能把已执行模型请求重新解释成未发送请求。存在这类新输入时
  保持阻止，既不替代完成记录，也不静默执行旧回答中的工具调用。
- Host 持有本次恢复的 callId 和请求摘要。重新组装必须与原输入一致；账本
  必须返回 completed。消费回执前复核当前 Context 来源，并再次检查请求未
  被异步修改。该路径不会走新的模型 entry 或 provider 调用。
- `resumePending({ recoveringInputs: true })` 仅改变首个恢复步骤的准备失败
  处理：Context/前置决策失败记录 blocked，原 claim 保持未处理。它不授予
  派发权限。修复了恢复组装失败被通用 error 结束误当作输入完成的情况。
- 模型回执写入保留空结果的终止信息。空文本的 `max-tokens` 不再因省略结果
  而在重放时退化为默认 stop。旧版无部分输出、带明确原因的 failed/cancelled
  回执仍可按失败/取消消费；不会解释成成功。

没有数据库迁移，没有重新执行用户任务或调用真实模型供应商。

## 验证

跨进程套件现在为 17 项，最终完整运行全部通过。新增 8 个场景：

| 场景                               | 证据                                                          |
| ---------------------------------- | ------------------------------------------------------------- |
| 成功模型回执提交后 SIGKILL         | 第二个进程消费原结果；provider 总调用数为 1                   |
| 含工具调用的模型回执提交后 SIGKILL | 原模型不重调，工具首次执行一次，后续模型正常推进              |
| 失败模型回执提交后 SIGKILL         | 原失败继续作为失败结算，不重试 provider                       |
| 回执结果无效                       | 拒绝消费，不确认输入完成，不创建新调用                        |
| 完成回执后新增用户修正             | 保留两份未处理输入；不执行旧回答中的工具                      |
| 恢复组装期间来源撤权               | 无 assistant 输出、claim 未完成；授权恢复后新进程可消费原结果 |
| 组装完成、消费前来源校验拒绝       | 不采用旧输出；授权恢复后可恢复，provider 不重调               |
| 旧版省略空 result 的失败回执       | 仍按原失败结算，不伪造成功                                    |

恢复后核对原模型记录的回执、attemptId、writerFence 完全未改变，逻辑调用和
尝试用量没有因为重放而增加。新增流回放回归验证空输出 `max-tokens` 原样保留。

```sh
npx vitest run tests/dsh-f04-stream-result-replay.test.ts tests/native-model-recovery.test.ts tests/native-live-input-refresh.test.ts tests/v35-v60-tools-models-context-agent.test.ts tests/v39-v59-tools-pipeline-agent-lifecycle.test.ts tests/native-process-recovery.pg.test.ts
```

分批合计 6 文件 87 项通过；其中最终跨进程完整运行 17 项约 52 秒。
后端构建、工具/测试 TypeScript、改动代码 ESLint、格式和 `git diff --check`
通过。4310 API PID 93048 的 cwd 为当前工作区，8080 live/ready 返回 200、
database ready、release development，页面包含 `/@vite/client`。

## 剩余工作

工具回执提交后、Session 工具结果尚未提交，以及模型输出已经出现在 Session
但该轮尚未完成的窗口仍待补齐。完成回执与新增修正并存的场景当前明确阻止，
还不能自动协调旧结果消费与新要求。未知外部效果对账、其余材料重组、完整
共享/派生治理、组件替换以及生产质量与 Token 成本验收也尚未完成。
