# 原生调用在当前进程内重组输入

日期：2026-10-08。对应整体设计 §7、§8.4、§9，承接恢复时的输入修订 CAS。

## 本次实现

已封存但尚未进入模型客户端的原生调用，在最终材料校验返回可信版本变化
时，可以在当前 Agent 内重新组装，不必先退出并重建 Orchestrator。

- Harness 的中立 `LlmInputRefreshRequired` 只要求重建输入，携带不透明
  接续对象。执行层用 WeakMap 将其绑定到 Run、callId、writer、attemptId、
  旧输入摘要、变化来源与首轮起算的重组时限；一次消费后即失效，不序列化，
  不发送给模型。普通字段、复制对象或同文案错误不能制造该能力。
- 适配器的错误仍按原流协议输出。新增进程内的原异常关联，让执行权威可
  识别真正的类型；持久回放或重建后的错误终止块没有这种关联。仅有可信
  材料变化、prepared 证明、尚无客户端进入、没有任何流输出、未取消且
  writer 未丢失时，才请求重组。已进入客户端的错误保持原失败语义。
- AgentLoop 在原 turn/step 内重新调用 Context 组装，追加新的上下文
  快照，并交回原派发路径；不重新领取用户输入，不重复执行工具，不把
  重组变成供应商重试。材料仍由独立 Composer 校验，Harness 不决定来源
  权限。组装失败或超过边界时使用 blocked，输入继续保持未完成。
- 输入 CAS 新增可选的确切 attemptId。同 writer 修订必须匹配该尝试，
  处于 in-flight/prepared 且无回执；无需再申请一个尝试。数据库复核
  当前授权、租约、原 Run 期限、旧摘要和参考材料限定策略。CAS 后仍必须
  通过进入模型的事务检查，旧摘要不能取得进入权利。
- 最多两次已提交修订，旧输入继续完整保留；当前进程的一组重组共用首轮
  起算的 60 秒上限，后续重组不重新计时。它是额外的输入重组等待上限，
  不替代或延长 Run 原期限，也不是供应商请求的超时配置。

同时把流迭代器的创建移入回执处理的 try/finally，确保同步构造失败也能
清理本次输入关联并执行原有失败收敛，不留下进程内封存状态。

## 验证

后端构建、工具/测试 TypeScript、涉及代码 ESLint 通过。
9 文件 126 项通过：

```sh
npx vitest run tests/native-live-input-refresh.test.ts tests/native-model-recovery.test.ts tests/native-reference-revision.test.ts tests/dsh-f02-run-claim-exclusivity.pg.test.ts tests/dsh-f04-stream-result-replay.test.ts tests/v35-v60-tools-models-context-agent.test.ts tests/v39-v59-tools-pipeline-agent-lifecycle.test.ts tests/native-history-context.test.ts tests/reference-reassembly.test.ts
```

真实 AgentLoop 用例覆盖一次/两次更新、持续变化达到修订上限、工具完成
后更新、模型进入后报同类错误、撤销、重新组装失败、来源谎报变化、只有
同文案的普通错误、重组时间耗尽。验证原 callId/attemptId 不变，模型只
收到当前合法材料，用户输入只落一条事件、turn 不重复、工具只执行一次。
同时验证接续凭据重用和伪造均被拒绝，没有额外模型调用。

隔离 PostgreSQL 用例在 maxCalls=1/maxAttemptsPerCall=1 下验证同尝试
修订成功且计数保持 1/1；两个实例并发 CAS 只有一次成功，错误尝试 ID、
旧摘要、取消、超期和 entered 状态不能修订或进入。此前新 writer 接管
的预算与原输入保留用例继续通过，流失败/取消回放和生命周期回归通过。

本轮没有真实供应商调用，没有共享库迁移，也没有修改运行配置。
scripts/dev.ts 保持当前工作区；4310 API PID 66958 的 cwd 为当前 KeeCo，
8080 返回 ready/database ready/development，页面包含 `/@vite/client`。

## 仍需完成

新增用户输入改变事实边界时不会混入原模型请求；它需要独立的 continuation
决策与证明。无旧采用证据的新材料、旧协议调用、跨进程 kill 验收也仍待
推进。跨层派生治理、组件替换矩阵及真实模型质量/成本评测仍在整体目标内。
