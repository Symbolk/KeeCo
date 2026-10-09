# 已保存模型响应与新用户修正协调

对应长运行设计 §9 的持久事实和用户修正保留，以及 §8.4 的恢复成本。此前成功模型回执已经提交、Session 尚无 assistant 消息时，如果又出现新输入，原生恢复会拒绝继续；不能把已执行请求重新发给模型，也不能让旧响应中的工具列表越过修正直接执行。

## 实现

新增 `nativeResponseRecoveryPlan`：先验证原输入领取、原模型调用边界、entered 请求封存、成功回执及全 Run 效果均已确定，再将响应补记为历史事实。原始分块回放函数从派发桥接中抽到共享模块；校验分块与文本、推理和工具聚合结果一致后，复用 Harness 的流组装器生成会话消息。

补记消息带 `native-model-receipt-v1` 标记，绑定原 callId 和请求摘要。这里保存的是已落账响应的重建流；标记明确区分它与当时未能保存的原始上游逐片时序。原调用及其实际费用和计时账本不改写。

修正可能已被接受为 Session 用户事件，时间上早于补记的 assistant 消息。因此后续工具/轮次恢复不能简单把 assistant 前最近一条用户消息当作原模型边界；现在通过回执标记复核原请求，并区分原模型已看到的输入和之后到达的修正。

旧响应包含的未派发工具走上一轮的混合批次恢复：记录未执行证明后重新规划，不在补记阶段调用工具。纯文本响应补齐原轮收尾，再处理修正。真正的后续模型请求使用当前 Context 并重新检查权限；原响应成为历史事实并不授予新动作权限。

恢复事务仍由未发布 Agent 的持久句柄和 writer fence 管理。修复了一个测试暴露的问题：缺少 step/end 时，结束辅助函数以前直接传入包含 Set 等字段的恢复计划；现在只写入 turn 和 step 两个事件字段。

## 验证

原先拒绝的 model-receipt-new-input 用例更新为成功接续，并验证原回执、attemptId、writerFence 不变，后续新调用独立计量。新增 9 项真实 SIGKILL 用例覆盖：

- 纯文本和工具响应；修正仅进入 Run inbox 或已经接受到 Session 两种状态。
- 恢复补记提交后再次崩溃；来源撤销阻断后续请求，权限恢复后继续。
- 分块与聚合响应不匹配时拒绝；max-tokens 和多文本/推理块保留。

9 项新增用例已通过。测试修正要求不执行剩余动作；旧工具执行次数为零，原响应和修正都进入后续请求，两个用户 inputId 和补记响应均只出现一次。实际模型请求为两次；桥接 settlement 的合成账本不计为上游模型请求，也不计入新调用预算。

最终完整回归 8 个文件、160 项全部通过，其中真实 SIGKILL 故障套件 73 项通过。后端构建、工具/测试 TypeScript、改动代码 ESLint、Prettier 和改动范围 diff 检查通过。

```sh
npx vitest run tests/native-process-recovery.pg.test.ts tests/native-model-recovery.test.ts tests/native-live-input-refresh.test.ts tests/dsh-f04-stream-result-replay.test.ts tests/v35-v60-tools-models-context-agent.test.ts tests/v39-v59-tools-pipeline-agent-lifecycle.test.ts tests/native-tool-receipt-replay.test.ts tests/dsh-f01-session-persistence.pg.test.ts
```

测试使用真实 PostgreSQL 隔离 schema 和真实 AgentLoop；模型和工具为计数实现，没有请求真实模型或修改用户业务数据。

## 剩余边界

当前协调能力针对确定成功的模型响应；失败/取消回执与新输入、只在未来工具边界投递的修正、未知效果对账，以及缺少原始证明的历史尾部仍需独立处理。材料自动采用、派生来源治理、跨用户共享、完整组件替换和质量/成本基准仍需按整体设计推进。

本地运行核验：API PID 24878 由既有 watch 55730 管理，cwd 为当前 KeeCo；8080 ready 返回 development 且数据库正常，首页包含 Vite 客户端。本轮未修改运行配置、迁移共享数据库或进行新的浏览器交互验收。
