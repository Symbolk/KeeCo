# 原生工具回执的消费恢复

日期：2026-10-08。

## 问题与结果

真实 SIGKILL 测试复现：工具回执已经提交，而 Session 的 `tool/result` 尚未提交。
旧恢复入口只能生成结果未知的占位并拒绝恢复输入，即便数据库已明确记录工具结果。

现在，受支持的原生执行链能消费已完成的工具回执，经过当前工具契约和策略后追加
会话结果，再继续原目标。工具本体不再执行，原调用、尝试、writer fence、回执和
已用预算不被重写。工具批次全部有确定回执时，新增用户修正也能与原目标一起进入
后续模型输入。该能力不改变 Memory、Context 与 Model 的职责边界。

## 实现边界

- Harness 的 `ResumeAgentOptions.recover` 是可信宿主的恢复入口：在作用域安装
  完成之后、Session 发布与生成中断占位之前工作。不包含 KeeCo 账本或数据库逻辑。
  恢复结果、附加上下文及结束事件通过原持有者的 Session handle 一起追加。
- ExecutionPlane 的 `native-tool-recovery.ts` 将未处理输入、原模型输入与回执、
  assistant 工具声明、Session 原调用和账本工具意图逐项关联。不存在未决效果且
  当前工具批次的每个调用都有确定回执，才允许继续。后续已经执行的模型请求有
  自己的消费边界，不能用较早的工具结果跳过它。
- PG 账本声明 `native-tool-receipt-v1`，提供事务内 `replayOnly`：验证当前持有者
  和精确调用意图，只返回已有状态；缺失时不预留调用、不增加尝试或预算。宿主
  还限制本次允许消费的 callId，并禁止恢复处理链启动模型或其他工具本体。
- 工具的原始执行结果不是最终模型视图。恢复仍运行现有输出校验、投影和策略链；
  未实际消费原回执的拒绝不会写成已完成的工具结果。策略可以阻止输出，原领域
  回执仍保持原样。权限或契约不满足时保留原输入未处理。
- `native-tool-result-v1` 回执把工具执行期间 `deferContext` 的完整消息一并保存。
  相同消息身份只合并一次；持久化封装不会把其他 around-wrapper 的任意输出值
  标成已经通过契约验证。
- 最终 `tool/result.continuation` 保存最终策略决定的上下文 ID 与结束本轮标志，
  不进入模型消息。恢复必须确认这些上下文已经进入持久 inbox 或历史；若上下文
  已领取但组装失败、尚未采用，则按原消息重新排队。缺少原消息时保持拒绝，
  不以原始工具回执猜测最终策略产生了哪些上下文。
- 成功结束工具且没有下一步上下文时，可以完成原 turn；仍有上下文则继续处理，
  不提前确认原输入完成。已经持久化工具结果但尚未写入 turn/end 的结束工具也
  可按最终消费元数据收尾。原始失败、取消和未知效果不被转换成成功。

复用现有 JSONB，不新增数据库迁移。测试使用隔离 schema 与外部效果 fixture，
没有调用真实模型或重复执行用户任务。

## 验证范围

跨进程套件从 17 项扩展到 34 项。新增 17 个场景覆盖：

- 成功与失败工具回执；附加上下文；结束本轮；结束工具仍附带待处理上下文。
- 当前前置权限拒绝、工具契约变化、后置策略阻止输出；无效或未知回执。
- 新用户修正；修复提交后第二次 SIGKILL；下一条模型回执提交后第二次 SIGKILL。
- 当前来源撤销后保持未处理，恢复授权后继续；附加上下文在该过程中不丢失。
- 附加上下文修复落盘后再次终止；结束工具结果已落盘但 turn/end 尚未落盘。

每个可恢复场景核对工具本体计数、模型调用计数、原回执/调用/尝试/持有者身份、
用量、原输入处理状态、会话结果和来源链接。反例验证未知状态不重试、坏意图不
恢复；事务只读回放验证缺失回执不产生新调用和预算消耗。

另有 ToolRuntime 回归覆盖成功与失败的 deferred context 持久回放，以及
around-wrapper 非法输出不能借助回执捕获绕过输出契约。

最终完整回归 **8 文件、121 项全部通过**，其中真实进程故障套件 **34 项全部通过**。

```sh
npx vitest run tests/native-process-recovery.pg.test.ts tests/native-model-recovery.test.ts tests/native-live-input-refresh.test.ts tests/dsh-f04-stream-result-replay.test.ts tests/v35-v60-tools-models-context-agent.test.ts tests/v39-v59-tools-pipeline-agent-lifecycle.test.ts tests/native-tool-receipt-replay.test.ts tests/dsh-f01-session-persistence.pg.test.ts
```

后端构建、工具/测试 TypeScript、改动代码 ESLint、格式及 `git diff --check` 通过。
旧 F01 持久化套件补齐隔离 schema 内关联投影表的清理；故障测试改为按子进程
报告的 callId 定位原调用，避免依赖数据库时间排序。

本地 API PID 7060 的工作目录为当前 KeeCo 工作区，父进程使用 Node watch；
8080 `/health/live` 和 `/health/ready` 成功，database ready、release development，
页面包含 `/@vite/client`。未更改运行配置，也未使用发布快照。

## 尚未完成

一个模型工具批次中仍有尚未开始或结果未知的调用时，目前保持未解决；不能据
已经完成的部分推断整个批次完成。旧版缺少消费证明的尾部、最终上下文尚未保存、
未结束的纯模型输出、完成模型回执与新修正协调、未知效果对账仍需继续完善。

整体设计中的完整共享/派生失效治理、其他材料重组、组件替换组合、生产任务质量
与 Token/成本基准也未完成。本增量仅解决上述有充分持久证据的恢复窗口。
