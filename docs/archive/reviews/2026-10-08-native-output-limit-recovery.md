# 输出上限与跨步骤收尾恢复

对应长运行设计 §8.4 的恢复计量和 §9 的事实保留。上一轮留下两项待验收边界：token 上限时的工具片段，以及同一轮较早步骤达到上限、随后工具结束时的恢复原因。

## 当前行为与修复

检查真实 `BlockAssembler` 并运行故障用例后确认：`max-tokens` 会从执行消息中排除工具调用，但原始流和模型回执保留工具片段。这条现有规则同样适用于收尾恢复，不需要新建一套截断策略。新增用例分别返回完整工具参数和不完整 JSON 参数，均验证没有工具调用事件、工具账本或工具执行，模型也没有重新调用，原回执完整保留。

另一项实际复现了错误：第一步达到上限，结束钩子补充上下文后，第二步调用结束工具；在工具回执刚提交或工具结果已消费处 SIGKILL，旧恢复逻辑都将 turn/end 写成 completed，覆盖了 live loop 的 sticky max-tokens 语义。

`native-turn-recovery.ts` 现在统一从同一轮持久 assistant 事件计算结束原因。纯模型收尾使用这条规则，工具收尾在没有显式原因时也从原轮事实推导；后续普通完成步骤不能消除已有 max-tokens。没有追加模型/工具调用，也没有改动原调用的回执、尝试身份或费用记录。

## 验证

两个跨步骤用例先复现错误 ended reason，修复后通过；已有纯模型上限和完整工具片段用例同时通过。加入不完整参数片段后，最终 8 个文件、142 项测试全部通过，其中实际 SIGKILL 故障套件 55 项通过。

```sh
npx vitest run tests/native-process-recovery.pg.test.ts tests/native-model-recovery.test.ts tests/native-live-input-refresh.test.ts tests/dsh-f04-stream-result-replay.test.ts tests/v35-v60-tools-models-context-agent.test.ts tests/v39-v59-tools-pipeline-agent-lifecycle.test.ts tests/native-tool-receipt-replay.test.ts tests/dsh-f01-session-persistence.pg.test.ts
```

故障用例运行真实 AgentLoop、真实 PostgreSQL 隔离 schema，并杀死实际子进程后等待真实租约过期。模型和工具为计数测试实现；没有调用真实模型或写入用户业务资源。工具结束场景断言恰好 2 次模型请求、1 次工具执行及 3 次总调用/尝试，恢复不新增这些计数。

本轮仅校正恢复结束原因，不自动补全截断的参数，不将未执行工具声明当成成功动作，也不调整 token 上限。混合工具批次、未知效果对账和全设计其他验收仍需继续。

后端构建、工具/测试 TypeScript、改动代码 ESLint、Prettier 及改动范围 diff 检查通过。本地 API PID 14959 由现有 watch 55730 管理，工作目录为当前 KeeCo；8080 ready 正常、首页含 Vite 客户端。未修改本地运行配置，未迁移共享数据库，未进行新的浏览器交互验收。
