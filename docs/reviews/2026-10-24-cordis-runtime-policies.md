# Cordis 运行策略：首轮实现与验证

日期：2026-10-24。基于当前工作区及其未提交改动增量实现。没有迁移或写入日常业务数据，没有更改本地运行配置、发布或调用付费模型。

## 实际落地

| 能力         | 实现及接入                                                                                                                      | 边界                                                                                                    |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| 策略生命周期 | Harness 中立策略契约、显式 id/version、冻结输入、输入摘要、限时取消；注册跟随调用插件作用域释放                                 | 同进程受信插件，不能声称是安全沙箱；指定版本缺失明确失败                                                |
| 上下文选择   | ContextPolicyService 完整材料筛选、必需材料预算、中文／英文词项相关性、来源版本与选中／预算排除／策略排除记录                   | 字节预算，不冒充精确 token；当前策略不调用模型                                                          |
| 记忆适配     | 本地 API、服务器 API 和 worker 改为装配 createMemoryContextPlugin；继续调用原记忆 owner；选择记录随原参考快照保存并在发送前重验 | 默认保留全部现有记忆；配置 maxBytes 后才筛选。验证不重跑选择模型。没有新增存储或恢复旧记忆桥接          |
| 压缩策略     | 原压缩入口使用 Cordis 策略；正常预步与溢出恢复共享适配；策略绑定进入 Session 日志并在有持久宿主时先 flush                       | 原 65% 阈值、精简／摘要和来源提交约束保留；尚无真实长任务性能改善证据                                   |
| 模型选择     | ModelSelectionService 支持明确选择、角色偏好、能力／容量过滤、已知同币种费用及缓存收益判断；Session 新请求有可注入绑定前端口    | 默认生产入口尚未装配候选与幂等保留 owner，未开启自动换模型；已绑定任务、已发布 Agent 和目标续行不被改写 |
| 长任务恢复   | 原 DecisionService 仍是决策入口；三次连续相同完整失败步骤默认阻塞；新用户输入／成功／不同失败打断计数；重放沿用原记录事实       | 精确重复检测，不宣称通用语义进展识别；阻塞不会确认任务成功                                              |
| 诊断         | BridgedAgentRun.policyDiagnostics 从原 Session 事件派生主调用用量完整性、摘要请求引用、压缩与决策统计                           | 单个运行时 Session 范围；摘要实际用量需连接原 usage owner，不把缺失值当零或宣称整个目标费用             |

## 测试与构建

- `tsc -b packages/plugins packages/execution-plane apps/api`：通过。
- 13 个相关测试文件：235 项通过。覆盖新服务、策略卸载／取消、版本固定与重放、必需材料预算、来源伪造／变化／撤权、原记忆、模型绑定前调用、重复失败真实循环、压缩来源保护、溢出重启、写入租约及清理。
- 本轮涉及的核心、适配与测试文件 ESLint：通过。
- `node scripts/check-boundaries.mjs`：通过；保留原 loader YAML 配置一项已登记基线提示。
- `git diff --check`：通过。
- 全仓 `tsc -p tsconfig.tools.json --noEmit`：未通过，102 项诊断位于其他脚本／测试，主要涉及模型名称国际化、Agent 构造接口及现有测试参数。此次新增服务、适配和修改的三份测试没有出现在诊断中。未为本轮工作改写这些其他任务文件，不宣称全仓类型检查通过。

测试命令：

```sh
node node_modules/vitest/vitest.mjs run \
  tests/cordis-runtime-policies.test.ts \
  tests/unified-decision.test.ts \
  tests/native-run-compaction.test.ts \
  tests/session-goal-execution.test.ts \
  tests/native-context-overflow.test.ts \
  tests/native-context-overflow-restart.test.ts \
  tests/agent-memory-context.test.ts \
  tests/core-memory-input.test.ts \
  tests/core-memory-evidence.test.ts \
  tests/sqlite-core-memory.test.ts \
  tests/core-memory-plugin.test.ts \
  tests/dsh-f03-holder-fence.test.ts \
  tests/dsh-p06-f07-lease-and-cleanup.test.ts
```

运行使用 Node 24.19.0；测试依赖内存和独立临时 SQLite，未启动共享数据库验收。构建、确定性模型模拟和重启测试不等于真实模型任务质量或安装验收。

## 发现并修复的问题

策略注册最初将释放绑定在服务构造作用域，策略插件单独卸载后注册仍存在。现已让服务把当前调用插件的 Cordis Context 传给注册表；专门的插件卸载测试证明只移除该插件策略，默认服务和其他策略继续可用。

历史恢复决策原先重新生成事实视图。增加重复失败字段后，这会改变旧决策的请求摘要；现从已记录 request.state.facts 恢复原事实，避免格式演进导致恢复冲突。

## 首批结束时的后续范围

1. 共享会话的记忆选择／注入查看与纠错跳转界面。
2. 生产模型候选与持久选择保留适配、策略配置保存加载、影子评估后启用自动模型选择。
3. 跨目标／子任务的全量费用与效果聚合，以及真实模型的成功率、延迟和成本比较。
4. 记忆整理差异提案／条件提交、主动变化来源与持久等待插件。

上述为首批结束时的状态。模型路由产品配置与生产适配、记忆版本／召回预览／整理审阅、记忆变化主动任务已在后续批次实施，实际范围及隔离证据见 [用户路径与隔离验收](2026-10-24-runtime-user-paths.md)。逐次注入查看与全量费用效果聚合不能据此视为已经完成。

设计及后续阶段契约见 [运行策略设计](../plans/2026-10-24-cordis-runtime-policies.md)。
