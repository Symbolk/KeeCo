# 原生模型输出收尾与结束钩子恢复

对应长运行设计 §8.3 的确定性完成检查、§8.4 的恢复成本，以及 §9 的事实落账和恢复生命周期。本轮处理模型输出已消费进入 Session、但 turn/end 或输入确认尚未提交的窗口。

## 实现

`nativeTurnRecoveryPlan` 用持久事实证明可以收尾：原输入领取、稳定模型边界、entered 请求封存、成功回执、Session 中完整流与 assistant 消息必须相互对应。检查文本、推理、结束原因和消息块；同 Run 的其他副作用必须已确定，模型 supersession 必须具有互相对应的账本链接。存在后续调用或缺失证据时不跳过执行。

无后续工作时，只补齐缺少的 step/end、调用现有 turn-stopping 钩子并结束本轮。不再调用模型，不增加原调用的预算或尝试次数，保留原 max-tokens 结束原因。空输出以及流中分散的文本/推理块也用同一证明处理。原始输出只是已发生的历史事实，收尾不把它重新采用到新模型输入。

结束钩子可以补充上下文。恢复期间 Agent 尚未发布，维护入口暂存唤醒请求；待宿主持久输入对账完成后，显式 resumePending 才启动驱动。钩子报错则拒绝本次恢复，不将原输入确认完成。钩子可在未提交的恢复重试中再次调用，本轮不提供任意钩子外部副作用的 exactly-once 保证。

已保存的用户修正和钩子消息作为后续工作保留。若下一次组装失败，仍保留未完成输入；下次恢复从持久 inbox 事件恢复已取出但尚未进入历史的上下文，再经过正常 Context 检查。只有新工作完成后才确认对应输入。原轮已经完成的输入与后续被阻塞的输入分别处理。

工具结束路径也改用相同的结束钩子流程。新增故障测试发现：工具结束钩子补充的上下文不在工具回执 contextIds 中，组装失败后原恢复器会拒绝继续。现从工具模型输出之后的持久 next-step inbox 事实恢复这类消息，避免把工具的 concludesTurn 标志当作已无后续工作的证明。已取消的消息不恢复，已排队或已进入历史的消息不重复加入。

## 验证

跨进程套件在真实 PostgreSQL 隔离 schema 内运行真实 AgentLoop 和账本，以 SIGKILL 终止子进程并等待数据库租约实际过期。模型和工具使用记录执行次数的测试实现，没有调用真实模型或外部工具。

新增模型消费窗口 13 项：普通/空/分块输出、max-tokens、回执或消息不匹配、新用户输入、收尾提交后再崩溃、结束钩子失败、钩子 steering、steering 提交后再崩溃，以及新增工作遇到来源撤销和恢复。新增工具结束钩子 4 项：回执未消费和已消费两种窗口的 steering、钩子失败、来源撤销后恢复。

新增工具撤权用例先在未修复代码上复现 input_reconciliation_required；修复后 4 项通过。最终完整回归 8 个文件、138 项全部通过，其中真实跨进程故障套件 51 项通过。原模型/工具的执行次数、原回执、attemptId、writerFence、预算计数及输入去重均有断言。

```sh
npx vitest run tests/native-process-recovery.pg.test.ts tests/native-model-recovery.test.ts tests/native-live-input-refresh.test.ts tests/dsh-f04-stream-result-replay.test.ts tests/v35-v60-tools-models-context-agent.test.ts tests/v39-v59-tools-pipeline-agent-lifecycle.test.ts tests/native-tool-receipt-replay.test.ts tests/dsh-f01-session-persistence.pg.test.ts
```

后端构建、工具/测试 TypeScript、改动代码 ESLint、格式及改动范围 diff 检查通过。本地 API PID 13193 的工作目录为当前 KeeCo，父进程为既有 watch 55730；8080 ready 返回数据库正常和 development，首页含 Vite 客户端。本轮没有修改运行配置、迁移共享数据库或进行新的浏览器交互验收。

## 剩余边界

模型达到 token 上限但消息中仍有工具调用的尾部、早先步骤达到 token 上限后由工具结束的原因继承、混合未开始/未知工具批次、已经派发但尚未消费的模型结果与新修正协调、缺少消费证据的历史数据，以及任意外部副作用的人工对账仍不是本次恢复能力。来源失效后的全面重组、自由文本派生治理、跨用户共享和替换组合、质量与成本基准仍需按整体设计继续验收。

后续验证：输出上限工具片段已通过真实故障测试，跨步骤结束原因继承已修复，见[输出上限恢复](2026-10-08-native-output-limit-recovery.md)。其余剩余边界继续保留。
