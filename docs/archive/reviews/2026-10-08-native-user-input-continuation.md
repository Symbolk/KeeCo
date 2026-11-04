# 原生恢复期间的新用户输入接续

日期：2026-10-08。

## 行为

原生 Agent 中断时若还有未处理的原要求，恢复期间新增的修正现在可以一并进入
接续调用。前提是账本证明旧模型请求仍为 `prepared`，没有模型回执，也没有其他
未知工具或模型效果。已进入模型的请求不适用此协议。

旧输入完整保留并标记 `superseded`；新调用使用新用户事实对应的稳定边界。
旧记录的 `entry.supersededBy` 与新记录的 `entry.continuedFrom` 形成双向关系，
保存原调用摘要与新 inputId。替代记录没有伪造的模型输出、用量或成功回执。

这与参考材料修订不同：材料更新沿用同一逻辑调用，新用户输入构成新的逻辑
调用。原记录计数不退还，新记录正常占用调用和尝试预算；Run 原始期限不重置。

## 分层实现

- Harness 定义可选 `native-input-continuation-v1` 能力及结构校验：原执行事实
  必须保持完整顺序、内容和身份，新事实必须逐项等于已接收用户事件。模型、
  工具声明等请求配置保持一致；Context 可以为新要求重新生成材料快照。
- PG 账本从自己的输入表和 Session 事件读取接收证据，拒绝遗漏后续已接收
  修正、未接收输入、修改历史或伪造内容。在同一个事务中检查当前授权、writer、
  旧摘要、未发送状态、其他未决效果、预算与原期限，然后创建新调用并替代旧调用。
  任一步骤拒绝时保留旧记录。旧调用随后不能进入模型、重放成功结果或写入回执。
- Execution Plane 在恢复前证明完整输入批次，接收新增输入后重新组装 Context，
  在替代前复核当前来源；实际进入模型仍走原有授权和持久 entry gate。
  不支持新能力的 ledger 继续拒绝混合恢复，不能静默忽略接续参数。
- 恢复批次统一进入下一步骤，原要求与新修正同轮领取和确认。原来的逐条
  next-turn 调度会造成两次模型调用，此处改为一个有来源证明的恢复批次。
  中断后遗留在 next-turn 的该批次输入也会重新归入下一步骤。
- 读取恢复证据时，只排除具有有效双向关系的 superseded 记录。创建接续调用
  后再次中断，按新记录恢复；在领取输入后、事务前中断，则仍从旧记录证明并接续。
- 前端调用状态显示“已由新输入接续”，不将未发送记录表示为执行中或结果未知。

没有新增数据库迁移，也没有改变 Memory 存储或调用外部记忆服务。

## 验证

后端 8 文件 121 项通过：

```sh
npx vitest run tests/native-input-continuation.test.ts tests/dsh-f02-run-claim-exclusivity.pg.test.ts tests/native-model-input.test.ts tests/native-model-recovery.test.ts tests/native-live-input-refresh.test.ts tests/dsh-f04-stream-result-replay.test.ts tests/v35-v60-tools-models-context-agent.test.ts tests/v39-v59-tools-pipeline-agent-lifecycle.test.ts
```

- 真实 AgentLoop 配合持久化测试存储，覆盖新要求、完成工具后的修正、同时更新
  参考材料、不支持协议、领取后中断、接续事务后中断。原用户事件和新事件各一次，
  接续仅一次实际 provider 调用，已完成工具不重复执行。
- 隔离 PostgreSQL 覆盖同 holder 和新 holder 接续、双连接竞争、entered、未知
  工具、预算、取消、期限、未接收/遗漏/伪造输入、原历史修改和旧摘要冲突。
  验证原请求不可再次进入/写回执，新请求才能产生实际回执；成功创建接续本身
  不确认任何输入已处理，Run 结算仍等待真实处理完成。
- 前端 `callPresentation.test.ts` 20 项通过。
- 后端构建、工具/测试 TypeScript、前端 TypeScript、改动代码 ESLint、格式与
  `git diff --check` 通过。

本地 4310 API PID 80141 的 cwd 是当前工作区；8080 live/ready 返回 200，
数据库 ready、release 为 development，页面包含 `/@vite/client`。
没有发送真实模型请求，也没有向用户会话注入测试输入。

## 尚未完成

故障用例重建了真实 AgentLoop，但退出点通过测试存储快照和新实例模拟，
不是独立 OS 进程 kill。PG 事务和 AgentLoop 分别验证，仍需跨进程整链路故障验收。
本协议处理恢复期间的新输入；正在运行的 Agent 继续使用已有输入交付边界。
无旧采用证据的材料更新、完整派生失效/共享治理、模块替换组合以及生产质量和
Token 成本评测仍需后续实现，不能将本轮视为整体设计完成。
