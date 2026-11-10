# Harness、Context、Memory 与 Model 四模块落地设计

初稿：2026-10-08。状态：**阶段一、阶段二及阶段三的 §8 验收测试已实施，2026-10-09 审查修复轮（5 项发现 + 失败测试夹具）已完成代码修复（代码完成、静态交接，未运行验证）**；`full` 基线测量报告与 D-3 真实供应商验收按统一验证阶段（K07/F08）执行；其余仍为设计提案。本文依据[四模块分离方向](../archive/plans/2026-10-07-harness-context-memory-model-separation-design.md)与 2026-10-08 当前工作区源码核对编写，是该方向文档的"怎么做"：给出四个模块的职责边界、现有资产映射、最小契约增量、组合接线与验收设计。方向文档回答"为什么分离、分到什么程度"，本文回答"每个模块具体长什么样、改哪些文件、怎么验收"。

**审查修复实施记录（2026-10-09，针对代码审查（历史引用：`2026-10-09-four-module-separation-code-review.md`，原文件不随当前仓库分发） 5 项发现，静态交接，未运行验证）：**

- **#1 构建失败（P1）**：三处类型错误已修——`AgentRunService.modelCapacity` 字段显式 `| null`（TS2322）；两个 native 桥的 sealed 身份从闭包赋值改为 `current()` 返回值（`{facts, modelCatalogId, principal}`），控制流分析可在使用点收窄（TS2339，`harness/context.ts` 与 `harness/current-context.ts`）；`memory.write` 工具输入改 `z.strictObject` schema `.parse`、按字段构造 `MemoryWriteTarget`、领域回执映射为普通对象字面量返回（TS2352/TS2322，接口无索引签名不能直接当 `Record<string, unknown>`）。
- **#2 restart-only 恢复边界（P1）**：`restart-only` 检查点现钉入**每服务实例**执行器身份 `strategy.executor`（构造时 `newEntityId()`，与配置 workerId 无关，仅 `recovery === 'restart-only'` 时写入；其他驱动 state 保持字节不变）。三处守卫封闭审查复现的两个窗口：`acceptDriver`（覆盖回执消费路径）与 `executeClaim`（直接领取）对非本执行器身份的 restart-only 检查点显式失败 `recovery_unavailable`；`recover()` 采纳扫描将外来/不可归属的 restart-only 运行收敛失败而非静默跳过。已死持有者的已落定回执无人消费的窗口由 recover 收敛；`recoverExpired` 重排与失败竞争由所有权守卫 + 既有回执栅栏界定（本轮不做 store 级 CAS 重设计，如实记录）。`tests/driver-recovery-declaration.test.ts` 新增三用例：重建服务拒绝执行外来 restart-only 检查点、未消费回执经 recover 收敛、review 的"recover 后 dispatch"复现路径不再续跑。
- **#3 记忆血统 provider 硬编码（P1）**：`scoped-memory-lineage.ts` 的当前源查找键改为中立身份组合 `JSON.stringify([provider, resourceType, id, part])`（与 `parseResourceMemoryMaterials` 去重键一致）——替换实现以自己的 provider 名保持采纳历史有效，同名不同 part 不视为同源。新增 `tests/scoped-memory-lineage-port.test.ts` 三用例（替换 provider 同身份通过、同 id 不同 part 拒绝、revision 变化拒绝）。
- **#4 容量读取无界（P2）**：capacity 端口调用现可有界可取消——端口入参加可选 `signal`（协作式取消）；`AgentRunService` 以 `AbortSignal.any` 组合上下文取消与上游信号，默认 5s（`modelCapacityTimeoutMs` 可配）超时记 `context.model_capacity_unavailable` 后省略字段继续；两个 native 桥共用新导出 `resolveNativeCapacity`（5s 上限，取消/超时返回 null）。`tests/context-model-capacity.test.ts` 新增超时与提交期取消两用例（取消立即结束组装等待，submit 承诺落定）。
- **#5 API 冷启动漏接（P2）**：`apps/api/src/app.ts` 初始 governed routes 注册的 `nativeCurrentRunContext` 现传入与目录热更新路径同一个 advisory capacity 解析器。
- **测试夹具修复（审查报告 6 个失败）**：`claimDispatch` 断言补 `now: Date`；memory 插件 `ctx.plugin(createMemoryPlugin({ core }), {})` 第二参；工具准入（BoundTool `test.echo` + submit `tools`）；模型目录 id 而非别名（`resolveAuthorizedModelById` 传 `model.id`）；工具轮等待改为等待 tool call 进入 dispatched、事件序断言锚定该 tool 的 `call.settled`；`ScriptedTurn.toolCalls` 必填；native 取消用例 `runStatusOf` 注记。

**阶段三实施记录（2026-10-09，§8 验收补齐 + 阶段二遗留项，静态交接，未运行验证）：**

- C-2 已实施：native 参考材料贡献者失败不再静默丢弃——`packages/execution-plane/src/harness/context.ts` 将 optional 贡献者的失败记为 `keeco.context-exclusions` 证据（空文本 + `{source, reason}`）并进入组装结果 evidence；`tests/native-context-identity.test.ts` 断言失败贡献者成为排除证据、永不静默空丢。取代下方阶段二记录的"C-2 延后"决定。
- native 桥 capacity 已接线：`nativeSessionHistoryContext`/`nativeCurrentRunContext` 增加可选 `capacityOf` 解析器，从账本 sealed `run.binding.model` 身份解析 advisory 能力事实传入投影请求；解析失败省略字段、组装继续。`tests/context-model-capacity.test.ts` 的 native describe 覆盖传递/失败省略/未接线三种形态。取代下方"显式待办"。
- H-1 已实施：`AgentDriver.recovery?: 'restart-only'` 契约，`AgentRunService` 每个检查点把 `strategy.recovery` 钉入持久 driver state（默认驱动字节不变）；`recover()` 对 restart-only 运行不伪装续跑——采纳扫描不推、租约确证丢失时显式失败 `recovery_unavailable`，后续 Run 从标准 Session 历史开始。`tests/driver-recovery-declaration.test.ts` 五用例固化。
- §8 矩阵新增验收测试全部写完（文件见 §8 表格"新增测试"列）：
  - 换模型：`tests/context-model-capacity.test.ts` 新增"每次重组装重新解析 capacity"——工具轮隔开同一 Run 的两次模型调用，第二次组装携带新解析的容量事实，第一次的事实不沿用；D-2（换协议重试被拒）由 `tests/dispatch-model-client.test.ts` 固化。
  - 换 Context 策略：`tests/context-history-adoption.test.ts` 显式断言采纳记录携带 `strategy: {id, version}`（策略版本入采纳记录）。
  - 换 Memory：`tests/memory-command-port.test.ts` 扩展单实例生命周期——close 同步拒绝新准入、drain 等待已准入调用落定且只等一次、Cordis host `release()` 即 close→drain 组合（§6.1 关闭顺序）。
  - 换 Harness：`tests/native-executor-swap.test.ts`（新）——H-2 同 Session 后续 Run 普通↔native 双向互换（Session 快照为身份链、`history_` 前缀回执映射、私有循环状态不跨界）；H-3 取消收敛（普通运行中途取消后半途回执落位为事实、分歧迟到回执归档不复活、`cancelBridgedRun` 释放 fence 且耐久事实保留）。
- 显式 run-gated（非静默跳过）：§8 的 `full` 基线测量报告与真实供应商验收（D-3）需要运行真实进程与外部模型，按用户开发规则留待统一验证阶段（K07/F08）执行；本阶段交付为代码与测试用例。

**阶段二实施记录（2026-10-08，契约增量 D-1/C-1/D-2，静态交接，未运行验证）：**

- D-1 `contextModelCapacityOf` 已抽为 `model-gateway/src/context-budget.ts` 的导出纯函数（`checkModelContextBudget` 内部改为复用，语义不变）；组合助手 `createAssemblyModelCapacity({ store, policy })` 落于新文件 `model-gateway/src/assembly-capacity.ts`——每次调用对 sealed catalogId 做**新鲜**完整解析（`resolveAuthorizedModelById`）后派生能力事实，不做 memo：目录/路由变化在下次组装即生效，派发时预算检查仍是可拒绝调用的权威。
- C-1 `AgentContextAssemblyRequest.capacity?: ContextModelCapacity` 已加入 `agent-protocol/src/context.ts`（advisory，注释明确派发复核权威）。普通与 graph 两条路径共用一个接线点：`AgentRunServiceOptions.modelCapacity` 可选端口（`{ modelCatalogId, principal }` → `ContextModelCapacity | null`），在 `assembleModelCall` 组装前调用，解析失败记 L2 观察 `context.model_capacity_unavailable` 后**无 capacity 继续组装**；无 sealed model 时端口不被咨询。五个组合根全部接线（app.ts 普通/workflow、execution-plane worker 普通/workflow、acp-runtime），目录（secrets 门控）缺失时省略端口。
- 覆盖：新增 `tests/context-model-capacity.test.ts`（端口传递/未咨询/失败 advisory/网关派生四断言）；`tests/dispatch-model-client.test.ts` 新增"可恢复失败后路由轮换 → 重试重验 seal 拒绝，绝不落到另一路由/协议"用例（D-2 的 recovery 侧固化；计划级翻译拒绝已有 `provider_native_required` 用例）。
- C-2（组装结果 `exclusions`）**明确延后**（2026-10-09 已实施，见上方阶段三记录）：原判断"当前没有任何策略产出排除事实"被 native optional 贡献者的失败路径取代——排除事实已随 `keeco.context-exclusions` 证据落地。
- 显式待办：native 桥（`nativeSessionHistoryContext`/`nativeCurrentRunContext`）的 `projectHistory` 请求尚未带 capacity（2026-10-09 已接线，见上方阶段三记录）。

**阶段一实施记录（2026-10-08，方向文档优先级二：收敛实际耦合）：**

- M-1 `MemoryCommands` 窄写端口已落于 `packages/memory/src/commands.ts`（`MemoryWriteTarget`/`MemoryCommandReceipt`/`MemoryCommands`），`PgCoreMemoryProvider` 同时实现读取与写入两个中立端口；`native-agent-tools.ts` 的 `memoryCommands` 改为 `() => MemoryCommands | null` 惰性端口引用，不再导入具体实现类型，运行期不可用时报 `memory_commands_unavailable`（与 `memory_unavailable` 对称）。
- M-2 `scopedMemoryLineageGuard(pool, runs, memory)` 改为组合层注入同一 `ResourceMemoryProvider`，守卫不再自建实例；`pool` 参数仅保留给账本历史采纳只读查询。
- M-3 每进程单实例收敛：全仓 `new PgCoreMemoryProvider` 仅剩 `apps/api/src/app.ts`（API 组合根）与 `packages/execution-plane/src/worker.ts`（worker 组合根）及测试夹具；`capability-modules.ts` 的自建实例改为 `memoryCommandsHolder` 惰性持有者，经 `bindNativeRefs`/`NativeToolRefs.memoryCommands` 由 worker 绑定其单实例。
- 有意的行为收敛：trusted-local worker 此前经 capability 行内自建实例仍可执行 `memory.write`；收敛后与 `memory.read` 同规则——引用能力未绑定时工具在运行期明确报 `memory_commands_unavailable`，不再绕过组合层的排除策略。
- 验收：`tests/memory-command-port.test.ts`（新增，端口边界 + 替换实现可满足窄端口）；`tests/core-memory.pg.test.ts` 血缘守卫改为共用同一 provider 实例（注入语义）。按开发规则未运行，待统一验证。
- 包级依赖核对（2026-10-08）：`agent-context` 仅依赖 agent-protocol/config/cordis；`harness` 仅依赖 cordis 系；`memory` 仅依赖 contracts/ids/cordis/pg；`model-gateway`→`model-adapters`→`agent-protocol` 不含执行引擎。四模块在包级别互不依赖，组合全部在 execution-plane 组合层。

依据链：[统一记忆系统设计](../archive/plans/2026-10-08-unified-memory-system-design.md)（Memory 基线）、[四范围实施结果](../archive/plans/2026-10-08-four-scope-memory-implementation.md)、[个人优先与统一模型网关设计](./2026-10-07-personal-first-model-gateway-design.md)、[Context/Memory 分阶段计划](../archive/plans/2026-10-07-context-memory-implementation.md)（历史过程记录）。

## 0. 结论摘要

| 模块    | 现有基础                                                                   | 本设计的核心增量                                                                   | 明确不做                                                |
| ------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Harness | 双执行路径共享 Context 端口、账本权威、取消收敛                            | 用现有账本/事件/检查点契约定義"第二执行器"验收面；恢复能力显式声明 `restart-only`  | 不新建巨型 `HarnessAdapter` 接口；不做执行中热迁移      |
| Context | 中立三端口 + 策略注册 + 采纳复核已完备                                     | 组装请求接入 `ContextModelCapacity`；组装结果显式 `exclusions`；策略演进仅经注册表 | 不建各范围召回服务；不先做语义筛选（先测 `full` 基线）  |
| Memory  | `CoreMemory` 四范围引擎 + `ResourceMemoryProvider` 读取端口                | 抽取窄写端口 `MemoryCommands`；血缘守卫与原生工具改为注入；每进程单实例            | 不抽存储/事务端口（等第二种实现需求）；不恢复旧记忆链路 |
| Model   | `agent-protocol` 契约 + `model-adapters` 协议 + 网关 prepare/generate 语义 | 从绑定派生中立能力事实供组装消费；native 跨协议禁止重放固化为测试                  | 不重建记忆所有权规则；不承诺跨模型重放私有状态          |

方向文档 §6 的五条契约中，三条已有实现（`AgentContextComposer.assemble`、`ResourceMemoryProvider.readMaterials`、prepare/generate 对应 `resolveAuthorizedModel` + `createDispatchModelClient`/`validateModelDispatch`）；本设计只补两条缺口（`MemoryCommands`、能力事实前置到组装），并为 `HarnessAdapter` 给出"以现有账本契约为验收面"的替代方案。

## 1. 设计原则（继承方向文档，落地为约束）

1. **路线 A**：进程内职责与契约分离，不拆服务。四模块 = 四类职责，不是四个部署。
2. **只补缺口**：现有工作契约不改名、不重包装。每处改动必须指出对应的现有耦合点。
3. **组合层注入**：四部分不得通过导入应用启动代码（`apps/api/src/app.ts`、`apps/cli/src/worker.ts`、`packages/execution-plane/src/worker.ts`、`packages/execution-plane/src/harness/capability-modules.ts`）取得彼此实例；实例由组合根创建、以端口类型注入。
4. **每进程单权威实现**：同一运行选择单一权威实现；替换验证不通过双发真实模型或双执行外部工具获取差异。
5. **遵守开发规则**：本轮为设计交付；实现阶段不运行测试/构建/迁移（用户明确指令），静态交接后统一验证。

### 1.1 分层与依赖方向（现状保持，不新增边）

```
apps/api, apps/cli                （组合根：创建实例、注入端口、注册路由/插件）
        │
execution-plane                   （组合与适配：HarnessBootstrap、AgentRunOrchestrator、
        │                          native 桥、PgCoreMemoryProvider 实现）
        ├──► agent-runtime         （执行账本：runs/calls/attempts/checkpoints、租约、取消收敛）
        ├──► agent-context         （Context 策略服务：AgentContextService、策略注册）
        ├──► memory                （Memory 引擎 + 中立读写端口 + Cordis host）
        ├──► model-gateway         （目录/凭证/解析/派发/计量/外发治理）
        │        └──► model-adapters（供应商协议实现）
        └──► harness               （宿主与原生运行时契约）
                 ▲
agent-protocol ───┘（中立契约：context 三端口、ModelClient、ContextModelCapacity、
                    ContextBudgetAssessment；被上述所有包消费，不依赖它们）
```

边界守卫已强制：`packages/**` 不得导入 `apps/**`；`contracts`/`agent-protocol` 保持底层中立。

## 2. Harness 模块设计

### 2.1 职责（继承方向文档 §4）

负责：循环控制、工具执行协调、暂停取消、恢复、运行事件。
不拥有：个人记忆、模型凭证、产品 Session 的唯一历史。

### 2.2 现有资产

| 资产                | 位置                                                                                                  | 作用                                                                                                                                                    |
| ------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 原生循环            | `packages/harness/src/runtime/agent-loop.ts`                                                          | 原生执行路径的模型循环                                                                                                                                  |
| SystemPrompt 注册表 | `packages/harness/src/runtime/context.ts`（`AssembleContext`、`SystemPrompt`）                        | 每次 generation 的单一 assembly 入口；section/context/variable 三类注册                                                                                 |
| 共享桥              | `packages/execution-plane/src/harness/context.ts`                                                     | `nativeSessionHistoryContext`、`nativeCurrentRunContext`、`registerReferenceComposer`、信任分类 `PromptSourceTrust`、required/optional contributor 语义 |
| 执行账本            | `packages/agent-runtime`（runs/calls/attempts/checkpoints、事件日志、租约、取消收敛、Run 级回滚屏障） | 唯一权威运行状态；进程内状态从不权威                                                                                                                    |
| 组合层              | `packages/execution-plane`：`HarnessBootstrap`、`AgentRunOrchestrator`                                | 业务关注点与运行宿主的交汇处                                                                                                                            |

两条执行路径（普通 driver 与原生 harness）已消费同一 Context 端口：普通路径走 `AgentContextComposer.assemble`；原生路径经 `AgentHistoryComposer.projectHistory`（`nativeSessionHistoryContext` / `nativeCurrentRunContext` 两处适配），身份均从运行账本解析（`nativeReferenceRequest(createLedgerNativeRunResolver(...))`），不由模型参数提供。

### 2.3 目标设计：以账本契约为"第二执行器"验收面

方向文档 §6 的 `HarnessAdapter`（运行规格、工具执行端口、Context/Model 接口和账本端口 → 标准运行事件、最终状态、版本化检查点及恢复能力声明）**不落成新接口**。理由：`agent-runtime` 的提交→步进→派发→回执循环与事件日志已经就是该契约的事实形态；再包一层同名 API 会制造方向文档明确反对的"统一管理所有事情的巨型接口"。替代方案——第二执行器直接满足以下既有契约，验收逐项检查：

1. **提交面**：消费 `RunSubmit` + 执行绑定（`binding`，含 principal、closureDigest、技能 pin），产出标准运行事件与 `agent_calls` 回执（普通路径已有 `kind:'model'`/工具调用记录；原生路径经 `agent_call_correlations` 映射——见 `scoped-memory-lineage.ts` 的双路径 SQL）。
2. **取消面**：复用 `agent-runtime` 租约与取消收敛端口，不新建取消通道。
3. **检查点面**：版本化 checkpoint 沿用账本结构；执行器在驱动描述中声明恢复能力。

### 2.4 缺口与改动（H 系列）

- **H-1 恢复能力显式声明**：当前 checkpoint 记录没有"该执行器的恢复兼容性"声明字段。设计：在驱动/绑定描述中增加 `recovery: 'checkpoint-compatible' | 'restart-only'`。`restart-only` 的执行器在进程重启后不得从自身私有检查点续跑，只能显式结束旧 Run 并从标准 Session 历史创建后续 Run（方向文档 §7"恢复不兼容"的落地）。同版本/兼容实现继续原 Run。验收口径：不能把"能读历史"表述为"能恢复私有检查点"。
- **H-2 同 Session 后续 Run 换执行器验收**：现状机制已支持（后续 Run 从 `RunSessionContext` 快照 + `sessionContextTranscript` 重放开始，`continuationRunId` 精确前驱；前一执行器的私有循环状态不入快照）。缺的是固化测试：同 Session 用执行器 A 完成 Run 1，后续 Run 2 换执行器 B（普通↔原生互换），断言标准事件齐全、工具回执映射正确、身份链连续。对应替换矩阵"换 Harness"行。
- **H-3 取消与回执映射分别验收**：取消收敛已有（`native-context-identity.test.ts` 覆盖停止 Run 的身份隔离）；补第二执行器场景下的取消传播与半程工具回执的账本落位断言。

### 2.5 不做

- 执行中热切换/跨引擎私有状态迁移（SEP-04：只承诺后续 Run 可替换）。
- 外部 harness 接入（路线 C，按需再启；接入时按方向文档 §3 列为受限兼容能力逐项证明）。
- 新建并行运行时抽象或第二个插件注册表（CLAUDE.md 明令禁止）。

## 3. Context 模块设计

### 3.1 职责

负责：本轮材料选择、角色与信任层级、排序、预算、摘要/引用、来源说明。
不拥有：原始历史、记忆正文、成员权限。Context 是派生视图：审计快照合理，但不替代源数据、不授权未来再次使用。

### 3.2 现有资产

| 资产       | 位置                                                                                                                                                                                                                                           | 作用                         |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| 三端口     | `packages/agent-protocol/src/context.ts`：`AgentContextComposer.assemble`（整包组装）、`AgentHistoryComposer.projectHistory`（历史投影 + `validateHistory`）、`AgentReferenceComposer.assembleReferences`（参考资料，含 `validateReferences`） | 中立契约；普通与原生路径共用 |
| 组装事实   | 同文件 `AgentContextAssemblyRequest`（账本 transcript、技能 pin、principal/scope、工具描述、historicalEvidence、signal）与 `AgentContextAssembly`（transcript、instructions、来源清单 references、采纳 historyAdoption、策略版本、估算）       | 请求/结果封装                |
| 策略服务   | `packages/agent-context/src/index.ts`：`AgentContextService`（contributor/strategy/inputGuard 注册、超时与撤销传播、`ReferenceMaterialChangedError` 驱动的整组重取）                                                                           | 策略注册表 + 复核循环        |
| 现有策略   | `full`（默认）、`original-first-v1`、`working-set-v1`（`working-set.ts`；app/worker 各自注册）                                                                                                                                                 | 已实现的选择策略             |
| 采纳保护   | `context-references/history/evidence/pack`（digest、隔离对、`contextPack` 派发复核、readback 工具 schema digest）                                                                                                                              | "采用即复核"的执行边界       |
| 原生信任桥 | `execution-plane/src/harness/context.ts`：`PromptSourceTrust` 四级；`authorized-reference` 拒绝进入系统段，只能作为 CONTEXT 用户侧快照                                                                                                         | 信任层级不由内容决定         |

### 3.3 目标契约增量（C 系列，最小改动）

- **C-1 组装请求接入模型能力事实**：`AgentContextAssemblyRequest` 增加 `capacity?: ContextModelCapacity`（复用 `agent-protocol/src/context-budget.ts` 的现有中立类型：`contextWindowTokens`、`maxOutputTokens`、协议标识等）。来源见 D-1。策略消费能力事实选择材料，**不**根据模型名散落编写规则。`full` 策略默认忽略该字段（保持现状行为）。
- **C-2 组装结果显式排除与预算口径**：`AgentContextAssembly` 增加 `exclusions?: readonly { source: string; reason: string }[]`。可选来源被策略排除时必须列明来源与原因（方向文档 §6"排除原因"；现状 optional contributor 失败只进诊断日志，组装结果不可见）。三态预算判定（fits/exceeded/unknown）仍由网关在派发时权威给出（`ContextBudgetAssessment`），组装结果只报告"本策略按 capacity 估算的余量"，两者不混用。
- **C-3 策略演进仅经注册表**：语义筛选、工作集分阶段、容量驱动选择等一律作为新 `AgentContextStrategy`（`agent-context` 的 `addStrategy`）或新版本号落地，driver 与两条执行路径不改。`strategyVersion` 已入组装结果与采纳记录，回退与比较据此进行。

### 3.4 基线先行（方向文档优先级三的落地顺序）

任何新筛选策略合入前，必须先有 `full` 基线测量：指定会话的输入字节/条目、组装耗时、额外模型调用次数、任务质量口径。已有先例：`original-first-v1` 首版测得只读离线输入字节约 -33.38%（验证记录（历史引用：`2026-10-07-office-history-context-validation.md`，原文件不随当前仓库分发）），且明确未做真实费用评测。新策略沿用同一测量框架；不得把"更少字节"宣称为"更低 Token 费用"。

### 3.5 不做

- 不为各范围建召回服务；Memory 读取条件的演进在现有 `ResourceMemoryProvider` 请求参数上扩展。
- 不把组装快照当作可再次使用的授权（快照留存遵循独立保留规则）。
- 不改原始 transcript；投影产物全部带 digest 与回源。

## 4. Memory 模块设计

### 4.1 职责

负责：四范围（global/team/personal/agent）持久记录、授权检索、版本、纠正/遗忘与使用限制。
不拥有：当前模型的完整输入、执行循环检查点。Session 任务记录、执行检查点和原始文件留在各自领域。

### 4.2 现有资产

| 资产            | 位置                                                                                                                                                                                                                           | 作用                                                                                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 引擎            | `packages/memory/src/core-memory.ts`：`CoreMemory<Actor>`                                                                                                                                                                      | 单记录/版本/命令事务：CAS（`expectedRevision`）、`commandId` 幂等（`memory_commands` 表）、advisory lock、事务前后双重 authority 复核、墓碑 + 版本清除 |
| 权限端口        | 同文件 `MemoryScopeAuthority<Actor>`（`scopes(db, actor, write)`）                                                                                                                                                             | 组合根注入的身份/资源权威；四范围判定在 authority 边界                                                                                                 |
| 读取端口        | `packages/memory/src/materials.ts`：`ResourceMemoryProvider.readMaterials` + `parseResourceMemoryMaterials`                                                                                                                    | 中立读取；材料带 provider/resourceType/id/part/revision/digest，原文保留、完整性校验                                                                   |
| Cordis host     | `packages/memory/src/plugin.ts`（`KeeCoMem`）                                                                                                                                                                                  | 引擎生命周期归 Cordis；close 先于 drain                                                                                                                |
| 读取实现 + 写入 | `packages/execution-plane/src/core-memory-provider.ts`：`PgCoreMemoryProvider`                                                                                                                                                 | `readMaterials`（含个人/团队/智能体范围的目的地政策：private 任务判定、team audience、agentIds 归属）与 `command()`（写入目的地政策 + 引擎调用）       |
| 消费点          | `agent-memory-context.ts`（读贡献者）、`native-agent-tools.ts`（`memory.read`/`memory.write` 工具）、`scoped-memory-lineage.ts`（血缘输入守卫）、`core-memory-input.ts`/`core-memory-evidence.ts`（证据授权）、app/worker 接线 | —                                                                                                                                                      |

### 4.3 现存耦合点（2026-10-08 源码核对，本设计要收敛的对象）

1. **写入依赖具体类型**：`packages/execution-plane/src/native-agent-tools.ts:49` 声明 `memoryCommands?: import('./core-memory-provider.js').PgCoreMemoryProvider` —— 消费者绑定 PG 实现类型，替换实现必须改此文件。
2. **血缘守卫自建实例**：`scoped-memory-lineage.ts:11` 内部 `new PgCoreMemoryProvider(pool)` —— 每个守卫私有实例，绕过组合层的生命周期（`CallGate` 准入与 drain 互不协调）。
3. **多实例**：API 进程 `app.ts:2101` 一份、`scoped-memory-lineage` 守卫内部一份；worker 进程 `execution-plane/src/worker.ts:1082` 一份、`harness/capability-modules.ts:296` 又一份（`memoryCommands: new PgCoreMemoryProvider(pool)`）。每份实例有独立 `CallGate`，关闭排空无法统一。
4. **引擎直接用 `Pool/PoolClient`**：方向文档已定调——只有出现第二种实际存储需求才抽事务/存储端口，本设计不抽。

### 4.4 目标契约增量（M 系列）

- **M-1 抽取窄写端口 `MemoryCommands`**（方向文档 §6"待抽取端口"的落地）。新文件 `packages/memory/src/commands.ts`，与 `materials.ts` 并列：

  ```ts
  import type { MemoryScope } from '@keeco/contracts';
  import type { ResourceMemoryRequest } from './materials.js';

  /** Four-scope write target. Write permission is checked at the owner
   * boundary, separately from read authorization. */
  export interface MemoryWriteTarget {
    readonly scope: MemoryScope; // 'global' | 'team' | 'personal' | 'agent'
    readonly scopeId?: string;
    /** Existing record id for correction/forget; omit to create. */
    readonly id?: string;
    readonly expectedRevision: number;
    readonly title?: string;
    readonly body?: string;
    readonly forget: boolean;
  }

  export interface MemoryCommandReceipt {
    readonly id: string;
    readonly revision: number;
    readonly replayed: boolean;
  }

  /** Narrow write port: destination policy + one CoreMemory command
   * transaction. Implementations authorize per command; consumers never
   * receive the engine or pool. */
  export interface MemoryCommands {
    command(
      request: ResourceMemoryRequest,
      input: MemoryWriteTarget,
      commandId: string
    ): Promise<MemoryCommandReceipt>;
  }
  ```

  `PgCoreMemoryProvider.command` 的现有签名即此形状（参数逐字段一致），改为 `implements MemoryCommands`；`native-agent-tools.ts:49` 与 `capability-modules.ts` 的类型改为 `MemoryCommands`。写入权限与读取权限保持分开：写端口内部完成 `authority.scopes(db, actor, write)` + 目的地政策（personal 私有任务、team 范围、agent 归属），消费者拿不到引擎或池。

- **M-2 血缘守卫改为注入**：`scopedMemoryLineageGuard(pool, runs)` 改为 `scopedMemoryLineageGuard(runs, memory: ResourceMemoryProvider, pool: Pool)` —— provider 由组合层传入（同一个实例）；`pool` 仅保留给守卫内对账本历史采纳的只读 SQL（该查询属执行账本域，不动）。后续如 `RunStore` 扩展历史采纳读取端口，再去掉 `pool` 参数；本期不强制。
- **M-3 每进程单实例**：组合根（`app.ts`、`execution-plane/src/worker.ts`）创建唯一 `PgCoreMemoryProvider`，`memory`（读）、`memoryCommands`（写）、血缘守卫、`createMemoryPlugin({ core })` 的 Cordis host 共用同一实例；`close/drain` 由 host 的 `release()` 统一（先 close 准入再 drain 在途写）。`capability-modules.ts` 删除自建实例，经 `bindNativeRefs` 惰性持有者接收（该文件已有 `memoryHolder` 惰性注入模式，`memoryCommands` 改为同一方式）。
- **M-4 读取、写入、历史校验一起验收**：替换 Memory 实现（如果未来出现）必须同时满足 `readMaterials` 授权语义、`MemoryCommands` 版本/幂等/墓碑语义、血缘守卫的"历史采用材料仍被当前授权与版本覆盖"检查。只替换读取而留另一套写入权威不算替换成功（方向文档优先级二原文的验收化）。

### 4.5 失败语义（现有错误码即契约）

| 场景              | 现有错误码                                                            | 语义                                                |
| ----------------- | --------------------------------------------------------------------- | --------------------------------------------------- |
| 范围不可读/不可写 | `memory_denied`                                                       | 停止操作；不降级到更宽范围                          |
| 版本冲突/非法参数 | `memory_conflict` / `memory_invalid` / `memory_deleted`               | 明确回执；`commandId` 重放幂等                      |
| 写入目的地不允许  | `memory_write_destination_denied` / `memory_write_scope_required`     | 个人写入需用户私有任务；团队/智能体写入限本任务资源 |
| 历史采用材料失效  | `memory_history_changed`（血缘守卫，面向用户的中文提示）              | 后续调用重验权限与版本；已发送内容不承诺撤回        |
| 材料完整性        | `memory_material_integrity_invalid`（`parseResourceMemoryMaterials`） | digest 与原文不符即拒绝                             |

## 5. Model 模块设计

### 5.1 职责

负责：模型选择与能力、协议适配、凭证、授权、额度、用量。
不拥有：个人知识、任务计划、产品会话的唯一事实。

### 5.2 现有资产与 §6 契约的对应

| 方向文档契约            | 现有实现                                                                                                                                                                                                                                                                                      | 状态             |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `ModelGateway.prepare`  | `model-gateway/src/resolver.ts`：`resolveAuthorizedModel`（标识符 → 启用模型 → 策略检查 → 优先路由 → 活动供应商+凭证，typed 错误 404/403/503）+ `AuthorizedModelBinding`                                                                                                                      | 已有             |
| `ModelGateway.generate` | `model-gateway/src/dispatch.ts`：`createDispatchModelClient`（每次 generate：Run principal、单次精确解析、封存语义在出线前复核——路由/供应商/授权任何变化零上游请求拒绝、配额、计量、空补全有界重试）+ `agent-protocol` `validateModelDispatch`（每次 HTTP 尝试前复核 contextPack/invocation） | 已有             |
| 中立内容表示            | `agent-protocol/src/messages.ts`（`DriverTranscriptEntry`/`ModelResponse`）+ `model-adapters` 各协议适配                                                                                                                                                                                      | 已有             |
| 容量/预算               | `agent-protocol/src/context-budget.ts`（`ContextModelCapacity`、`ContextTokenCounter`、`ContextBudgetAssessment` 三态）+ `model-gateway/src/context-budget.ts`（`checkModelContextBudget`）                                                                                                   | 已有（派发时点） |
| 外发治理                | `model-gateway/src/security-policy.ts`（`GatewaySecurityPolicyService`、provider counting 需显式同意）                                                                                                                                                                                        | 已有             |

### 5.3 目标契约增量（D 系列）

- **D-1 能力事实前置到组装**：`checkModelContextBudget` 内部已有从绑定构造 `capacity()` 的逻辑；将其抽为纯函数 `contextModelCapacityOf(binding: AuthorizedModelBinding): ContextModelCapacity`（放 `model-gateway`，类型来自 `agent-protocol`），供编排层在**组装前**（而非派发时）取得能力事实，填入 C-1 的 `AgentContextAssemblyRequest.capacity`。要点：能力事实随绑定解析产生、随封存语义复核失效——绑定变化即重新校验与组装，不沿用旧预算（方向文档 §5 第 6 条）。
- **D-2 native 私有状态约束固化为测试**：`model-adapters` 的约束（native 透传不展平多模态/reasoning、失败 native 调用不得换协议重试、continuation 不可跨模型重放）目前以注释与实现存在（`index.ts` 头注、`native.ts`、`plan.ts`）。补协议级测试：同请求失败后换协议重试必须被拒绝；供应商私有 continuation token 只能作为标注供应商与版本的不可解释扩展保留（`preservedNativeFields`），不得伪装为通用文本。
- **D-3 真实供应商兼容验收（按需）**：替身协议测试（`tests/model-component-independence.test.ts` 等）不能替代真实供应商验收。替换矩阵"换模型"行的完整验收需用真实绑定执行：能力变化 → 重组装、工具消息映射、外发规则、私有状态隔离。列入验收清单而非日常 CI。

### 5.4 不做

- 网关不重建记忆所有权规则（个人/团队披露判定在 Memory 目的地政策）。
- 不在已封存调用中静默换模型；新选择以新的受治理绑定表达。
- 不承诺跨模型重放私有 continuation。

## 6. 组合接线设计

### 6.1 实例拓扑（目标态）

每个进程（API / worker）：

```
组合根创建（顺序即生命周期顺序）：
  PgCoreMemoryProvider ×1  ──► memory()（读，惰性holder）
                        ├──► memoryCommands（写，同一实例）        [M-3]
                        ├──► scopedMemoryLineageGuard(runs, 该实例) [M-2]
                        └──► createMemoryPlugin({ core: 该实例.core })
  AgentContextService ×1   ──► addContributor(agentMemoryContributor(memory))
                        ├──► addInputGuard(lineage guard)
                        └──► addStrategy(original-first / working-set)
  reference composer ×1    ──► 普通路径 assemble + 原生 registerReferenceComposer（现状保持）
  resolveAuthorizedModel   ──► contextModelCapacityOf → 组装 capacity [D-1/C-1]
                              └► createDispatchModelClient → validateModelDispatch（派发复核，现状保持）
```

关闭顺序反转：先停新派发 → 关闭记忆准入（host `release()`：`core.close()` 后 `drain()`）→ 释放 Context 服务（`release()` 撤销全部 contributor/guard 并中止在途组装）→ `HarnessBootstrap` 最后关闭。

### 6.2 调用流程（方向文档 §5 的现状对照）

| 方向文档步骤                     | 现状落点                                                                                      | 本设计增量                             |
| -------------------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------- |
| 1 服务端确定身份/归属/audience   | Run 提交准入：principal、scope、sessionContext 快照；原生路径 `createLedgerNativeRunResolver` | 无                                     |
| 2 网关解析绑定与能力             | `resolveAuthorizedModel`                                                                      | + `contextModelCapacityOf` 输出（D-1） |
| 3 Harness 请求 Context 组装      | `AgentContextComposer.assemble` / 原生 `projectHistory`                                       | + `capacity` 入参（C-1）               |
| 4 Context 从 Memory 等来源取材料 | 共享 reference composer → `agentMemoryContributor` → `readMaterials`（授权在所有者边界）      | 无（授权语义已达标）                   |
| 5 保存组装结果并派发前复核       | contextPack + `validateModelDispatch` + `checkModelContextBudget`                             | + `exclusions` 落组装记录（C-2）       |
| 6 处理结果/调度工具/下轮重组装   | 循环 + 账本事件                                                                               | 无                                     |

## 7. 失败语义映射（方向文档 §7 → 本设计）

| 方向文档要求                           | 落点                                                                                                                                                                                              | 状态                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| 授权失败即停，不降级                   | `memory_denied`、`memory_write_destination_denied`、`native_history_context_unauthorized`、`native_current_context_unauthorized`、`memory_lineage_destination_denied`；解析失败 typed 404/403/503 | 已有；测试保持                         |
| 可选来源不可用带诊断继续，必需来源阻止 | native contributor `required`/`optional` + 超时                                                                                                                                                   | 已有；C-2 使排除进入组装结果           |
| 记忆更新/成员退出后重验                | `ReferenceMaterialChangedError` 整组重取、血缘守卫 `memory_history_changed`、`memory_lineage_run_changed`                                                                                         | 已有                                   |
| 预算不足按策略取舍并记录遗漏           | 三态 `ContextBudgetAssessment`；确定超限拒绝派发（`ContextCapacityError`）                                                                                                                        | 已有（派发时）；C-1/C-2 后组装期也可见 |
| 工具调用与回执关系不得裁成无效消息     | 策略替换绑定 evidence + 隔离对检查（`context_history_source_invalid`、`context_history_pair_not_isolated`）、readback 工具 schema digest                                                          | 已有                                   |
| 模型重试归模型层，工具幂等归账本       | `generateWithEmptyCompletionRetry` / 账本 commandId+CAS                                                                                                                                           | 已有                                   |
| 恢复不兼容                             | H-1 `restart-only` 声明 + 后续 Run 从标准历史开始                                                                                                                                                 | **本设计新增**                         |
| 删除记忆后派生失效                     | 血缘守卫阻断；快照留存按独立保留规则                                                                                                                                                              | 已有；不承诺撤回已发送内容             |

## 8. 替换验收矩阵 → 测试设计

| 改动            | 现有测试（保留/扩展）                                                                                           | 新增测试（2026-10-09 已写，统一验证阶段运行）                                                                                                                                                                                                                                                         |
| --------------- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 换模型          | `tests/model-component-independence.test.ts`（两种协议、两种 Context 组合、来源撤销阻止派发、禁止导入执行引擎） | `tests/context-model-capacity.test.ts`：同 Run 工具轮后的第二次模型调用重新解析 capacity、旧容量事实不沿用（能力重估触发重组装）；D-2 换协议重试被拒由 `tests/dispatch-model-client.test.ts` 固化                                                                                                     |
| 换 Context 策略 | Context 策略套件（`full`/`original-first`/`working-set`）                                                       | `tests/context-history-adoption.test.ts`：采纳记录显式携带 `strategy: {id, version}`（策略版本入采纳记录）；`tests/native-context-identity.test.ts`：optional 贡献者失败成为 `keeco.context-exclusions` 证据（exclusions 断言）                                                                       |
| 换 Memory 实现  | `tests/core-memory.pg.test.ts`（四范围读写/权限/版本/遗忘）                                                     | `tests/memory-command-port.test.ts`：`MemoryCommands` 端口替身（M-1）+ 单实例生命周期（close→drain 一次、Cordis host release 组合）；`tests/scoped-memory-lineage-port.test.ts`：替换 provider 以自有 provider 名保持采纳历史有效（中立身份键 provider/resourceType/id/part，2026-10-09 审查修复 #3） |
| 换 Harness      | `tests/native-context-identity.test.ts`、`tests/production-execution-wiring.test.ts`                            | `tests/native-executor-swap.test.ts`：H-2 同 Session 后续 Run 普通↔原生双向互换、H-3 取消传播与回执落位/迟到回执归档/fence 释放；`tests/driver-recovery-declaration.test.ts`：H-1 `restart-only` 执行器不伪装恢复                                                                                     |
| 加入/退出企业   | 现有身份/授权测试范围                                                                                           | 企业授权增减后的材料可用性变化（按优先级一排序：先无企业个人闭环，再团队与撤销）；**未写**——依赖企业身份场景夹具，随优先级一推进                                                                                                                                                                      |

验收比较事实保留、权限与调用行为，不要求输出逐字相同；记录首片延迟、组装耗时、输入量、额外模型调用与恢复失败率，阈值先测基线再定。

## 9. 实施顺序

对应方向文档 §9 优先级，每阶段可独立静态交付：

- **阶段一（优先级二：收敛实际耦合）**：M-1 抽 `MemoryCommands` 端口 → M-2 血缘守卫注入 → M-3 单实例收敛（app/worker/capability-modules）。纯依赖方向修正，无行为变化；涉及文件：`packages/memory/src/commands.ts`（新）、`core-memory-provider.ts`、`native-agent-tools.ts`、`scoped-memory-lineage.ts`、`harness/capability-modules.ts`、`app.ts`、`execution-plane/src/worker.ts` 及对应测试。
- **阶段二（契约增量）**：D-1 `contextModelCapacityOf` → C-1 `capacity` 入参 → C-2 `exclusions`。默认策略 `full` 不变，无行为变化。**状态（2026-10-08）**：D-1/C-1 已实施（见头部阶段二记录）；C-2 与 native 桥 capacity 于 2026-10-09 补齐（见头部阶段三记录）。
- **阶段三（验收补齐，优先级一/三）**：§8 新增测试 + `full` 基线测量报告；真实供应商验收（D-3）按需单独排期。**状态（2026-10-09）**：§8 新增测试已全部写完（"加入/退出企业"行除外，随优先级一推进）；`full` 基线测量与 D-3 需运行真实进程/模型，显式 run-gated 至统一验证阶段（K07/F08），非静默跳过。
- H 系列与"按需扩展"（第二执行器完整验收、企业/个人混合资源任务）在阶段一、二落地后推进，不阻塞本期。

每阶段遵循：先代码与测试用例，静态交接（lint/类型/测试统一在交接后按用户指令执行）；不双发真实模型、不双执行外部工具；保留已生成事实及版本，回退只选兼容实现。

## 10. 架构决策记录（承接方向文档 ADR）

| ADR                      | 本设计的具体化                                                                  | 状态 |
| ------------------------ | ------------------------------------------------------------------------------- | ---- |
| SEP-01 进程内分离        | §1.1 分层不变、不新增依赖边                                                     | 设计 |
| SEP-02 中立契约+组合注入 | M-1/M-2/M-3（Memory 侧最后一处具体依赖收敛）；D-1/C-1（能力事实经中立类型流动） | 设计 |
| SEP-03 CoreMemory 单引擎 | 写端口只是窄化消费者视野，引擎与事务不变                                        | 设计 |
| SEP-04 后续 Run 可替换   | H-1/H-2 显式化，热迁移明确不支持                                                | 设计 |
| SEP-05 权限随材料与任务  | 目的地政策留在 provider 实现，端口不放宽；写入与读取权限分离                    | 设计 |
| SEP-06 不迁移旧记忆      | 无任何旧数据/旧 writer 复活路径                                                 | 设计 |
