# 四模块分离开发代码审查

> **修复跟进（2026-10-09，同日）**：本报告 5 项发现与 6 个失败测试的夹具问题已完成产品代码修复并静态交接（未运行验证，按开发规则留待统一验证阶段 K07/F08）。逐项修复内容与对应测试见 `docs/plans/2026-10-08-harness-context-memory-model-module-design.md` 头部"审查修复实施记录"。本报告正文保留为原始审查证据，不作改动。

日期：2026-10-09（Asia/Shanghai）。审查对象为当前工作区未提交实现，对照 `docs/plans/2026-10-08-harness-context-memory-model-module-design.md` 的 M/C/D/H 增量。结论：**暂不通过；包依赖分离已有进展，但构建、可替换行为及恢复验收仍有阻断。**

本轮未修改产品代码或运行配置。执行了构建、类型检查、相关单元/loopback 测试及内存端口复现；未运行共享业务库写入、迁移或真实供应商调用。下述替身与内存账本复现不冒充 PostgreSQL/浏览器端到端证明。

## 1. P1：新增端口接线导致服务端无法构建

`npm run build:server` 返回 exit 2，错误均落在此次新增的接口使用处：

- `packages/agent-runtime/src/service.ts:374`：成员类型取自可选 `AgentRunServiceOptions['modelCapacity']`，允许 `undefined`，赋值却使用 `?? null`，触发 TS2322。
- `packages/execution-plane/src/harness/context.ts:170` 与 `harness/current-context.ts:58`：`sealedPrincipal` 在嵌套异步函数中赋值，调用处控制流分析仍将其真分支缩窄为 `never`，访问 tenantId/subject 触发 TS2339。
- `packages/execution-plane/src/native-agent-tools.ts:707–715`：工具要求返回 `Record<string, unknown>`，直接返回的 `MemoryCommandReceipt` 接口不满足该结构；`Record<string, unknown>` 直接断言为 `MemoryWriteTarget` 也触发 TS2352。

应补齐接口与边界转换，而不是跳过类型检查或降低编译选项。建议身份读取返回显式结构供调用方使用；工具先经现有 schema 解析输入，并把领域回执映射为工具返回对象。

## 2. P1：restart-only 仅覆盖过期 attempt，未封闭其他重启窗口

位置：`packages/agent-runtime/src/service.ts:3051–3058,3064–3095`；关联两种 RunStore 的 `claimDispatch` / `recoverExpired`。

恢复扫描对所有运行中的 restart-only Run 直接跳过，仅当 `recoverExpired` 返回过期 attempt 动作时才将 Run 终结。运行本身没有与原进程绑定的恢复所有权约束，dispatch 领取路径也未检查该声明。

本轮用实际 AgentRunService/InMemoryRunStore 重建 service 实例，复现两个持久状态窗口：

1. 旧实例已初始化 Run、生成 intended 模型调用但尚未领取。新实例 `recover()` 后 `dispatchAll()`，同一个 restart-only Run 最终 **succeeded**，仍按旧检查点推进。
2. 已经 `applyReceipt` 成功，但在 driver 消费回执之前中断。新实例 `recover()` 后仍为 **running / phase=model / call=succeeded / failure=null**；因为没有 in-flight attempt，过期扫描永远不会产生用于终结它的动作。默认预算无 deadline，也不存在自动收尾的保障。

此外，当前过期恢复先在 store 事务中重入 outbox，再由 service 在事务外 failRun，仍给并发领取者留下窗口。修复需要把恢复能力与可领取性、所有者生命周期和终结行为一起纳入权威状态/CAS，覆盖提交后、回执提交后以及两次调用之间的中断，不能只在扫描器中加 continue。

## 3. P1：Memory 虽可注入，来源校验仍硬编码具体 provider

位置：`packages/execution-plane/src/scoped-memory-lineage.ts:65,76–80`。

M-2 已把当前 reader 改为注入，但历史校验仍执行：

```ts
const id = source.provider === 'keeco.memory' ? source.id : '';
const now = available.get(id);
```

中立 `ResourceMemoryMaterials` 契约允许不同 provider，身份由 provider/resourceType/id/part 组合表达。替换实现只要返回自己的合法 provider 名称，历史采用在下一轮就必然被映射成空 ID 并拒绝；所以注入成功不等于运行期可替换。

本轮用实际 guard、相同已授权主体和完全一致的来源 id/revision/digest，注入 provider=`replacement.memory` 的合法读取端口。结果为 `memory_history_changed`，没有任何来源变化。该复现使用替身账本查询及 reader，不写数据库。

应按中立来源完整身份匹配，或通过来源所有者的明确复核端口验证。不能要求替换实现伪装成 `keeco.memory`；也不能只按 id 建 Map 而忽略契约允许的不同 part/provider。

## 4. P2：可选容量读取绕过上下文超时与取消机制

位置：`packages/agent-runtime/src/service.ts:1464–1493`；同类等待位于 `packages/execution-plane/src/harness/current-context.ts:53–60`。

`modelCapacity` 被直接 await，接口没有 signal，也没有在调用方与取消/截止时间竞速。它位于 `context.assemble` 之前，因此不受 Composer 的 contributorTimeoutMs 管理。端口快速抛错才会降级；持续不返回则把 advisory 能力变成整个输入组装的阻塞点。

本轮注入受控挂起端口后取消 Run：账本返回 canceled，但 submit Promise 仍未结束；只有手动释放容量端口后才收尾。实际数据库有单次查询超时，但这不能保证可替换端口、整个目录解析链及取消及时收敛。

应传播取消信号并限制本次解析的总时限；可选能力超时可按明确策略省略，用户取消则立即结束组装。

## 5. P2：API 初次注册的 native 当前上下文未接入容量端口

位置：`apps/api/src/app.ts:2828`。

启动时调用 `nativeCurrentRunContext(runStore, () => runtime.agentContext)`，没有传第三个参数。相同文件的目录热更新回调已经传入 `assemblyModelCapacity`，worker 与 native Session 历史也已接线。因此 API 冷启动后当前 Run 的原生工具上下文拿不到容量事实，只有目录热更新之后才具备该行为。

这不会绕过 Gateway 最终容量检查，但会让同一个容量感知策略在 API 冷启动、热更新后及 worker 中接收不同输入，不能算 C-1 的生产接线完成。应在初始注册使用同一 resolver，并验证真实组合入口，而不只单测桥函数。

## 本轮执行证据

### 构建与静态检查

- `npm run build:server`：失败，见发现 1。
- `npx tsc -p tsconfig.tools.json --noEmit`：失败。除 service 的 null 类型错误外，新增测试还包含：`now` 函数误传为 Date、插件缺少 config 参数、ScriptedTurn 缺少必填 toolCalls、ledger 初始化自引用的隐式 any。
- `node scripts/check-boundaries.mjs`：未出现四模块分离规则违规；整个命令仍因既有 websearch 环境变量规则失败，cordis loader 为登记基线。

### 相关测试：7 文件，50 通过、6 失败

```sh
npx vitest run tests/driver-recovery-declaration.test.ts tests/context-model-capacity.test.ts tests/memory-command-port.test.ts tests/native-executor-swap.test.ts tests/native-context-identity.test.ts tests/model-component-independence.test.ts tests/dispatch-model-client.test.ts
```

| 文件                        | 失败数 | 实际问题                                                                                         |
| --------------------------- | ------ | ------------------------------------------------------------------------------------------------ |
| driver-recovery-declaration | 2      | 给 claimDispatch 传入 `now` 函数，调用 getTime 即失败，未到恢复行为断言                          |
| context-model-capacity      | 2      | 工具轮没有成功；另一个用模型业务别名调用按 catalog ID 查询的接口，得到 Model not found           |
| memory-command-port         | 1      | 插件注册没有传 `{}` 配置，未到生命周期断言                                                       |
| native-executor-swap        | 1      | 取消测试以任何 dispatched 调用作为等待条件，并取第一个 call.settled 事件，未准确定位目标工具调用 |

上次失败的 `model-component-independence` 已改用当前读取端口，本轮通过。MemoryCommands 窄端口和组合根单实例注入已经落实，源代码中生产 `new PgCoreMemoryProvider` 收敛到 API/worker 两个组合根。native 排除证据及桥函数的容量传递用例也有通过证据，但不能抵消上面的生产接线缺口。

这些测试由 Vitest 执行了运行时断言；通过项不代表 TypeScript 构建通过。完整 PostgreSQL、多账号产品闭环、真实供应商、full 基线与全仓回归未在本轮执行。

## 与前次审查的关系

注入来源 reader 和修复独立性测试解决了部分旧问题，但 `scoped-memory-lineage.ts` 仍保留历史主体必须相同、所有历史来源版本必须不变的规则。因此前次“共享任务换人误拒绝”“本任务更正记忆后阻断后续输入”没有被此次端口重构修复。本轮按源码复核其仍存在，未重复执行之前的 PostgreSQL 场景；详见 2026-10-08 审查记录。

建议先修复构建与测试夹具，再封闭 restart-only 的恢复/领取边界、去除 provider 名称耦合，补齐容量取消和 API 冷启动接线；之后执行可替换矩阵与隔离生产装配验收。
