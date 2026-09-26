# 插件运行中修订(revisePlugins)Cordis 原生重设计

2026-09-24 · 设计文档(非 ADR; KeeCo 不维护 ADR,按 dated plan 惯例入档)

## 0. 决策依据

- **2026-09-24 用户拍板**:Go 中原有插件体系除 Document 部分(并行智能体所有)外不做行为迁移,**Node 原生重新实现**,并"设计为更符合当前运行框架的 Cordis 架构"。
- 由此,Go 的"在途热修订"语义不再需要复刻;此前"绑定代际过渡"架构立项取消(见 verification/2026-09-24-runtime-session-aaas-data-migration.md 仍须完成第 2 条,已标注决策)。
- 本设计取代该边界:当前 `409 execution_configuration_immutable` 是诚实占位,按本方案重实现后替换。前端保持冻结不改。

## 1. 现状锚点(设计必须尊重的既有事实)

- **官方 Cordis 4.0.0-rc.10**(全部包与 apps 统一锁版;即 npm `latest` dist-tag 当前所指最新版)。核心模型为 v4 Fiber 架构:`ctx.plugin()` 返回 Fiber(独立子 Context + 六态状态机 + effect 清单 + `dispose()`),`fiber.update()` 为同实例配置刷新原语,`ctx.isolate()`/`ctx.intercept()` 提供服务命名空间隔离与代理;**v4 已无 `fork()`**。根 Context 组合属于应用启动入口:`apps/api/src/runtime.ts` 的 `createPlatformRuntime` 直接 `new Context()` 并以 `context.plugin(...)` 挂载 Monitor、agentContext,foundation effect 标记实际释放。**禁止**第二套 Context/DI/生命周期抽象。
- **三层插件模型**(docs/architecture.md):Cordis 插件 = 受信运行模块;Agent Plugins = 标准包格式(`packages/plugin-platform`);租户安装 = 业务授权记录。租户启停**不映射**为全局插件卸载。
- **E01 不变量**:执行绑定不可变——任何语义变更产生新 `bindingId`/`closureDigest`,持久行永不重写;审批摘要绑定租户、工作区、提交主体、执行闭包、能力版本、参数、副作用声明与运行代次(迁移 0089)。
- **agent-runtime 领域已有代次概念**:`run.leaseGeneration` 与 `run.binding`(store 层有 generation-conflict 乐观并发校验),无需新造。
- 现状 API:`apps/api/src/native-agent-executions.ts` 的 `revise` 处理器返回 409;同文件读接口已暴露绑定投影(`revision = leaseGeneration + 1`、`revisionToken = closureDigest`、items 为冻结发布快照)。**响应 wire 形状是冻结前端契约,保持不动**。

## 2. 核心概念:修订 = 派生下一发布(derive-next-publication)

```
ExecutionPublication(执行发布)—— 不可变快照
  publicationId, parentPublicationId?, baseExecutionId?
  binding: { bindingId, closureDigest, tools: [插件安装 + 操作白名单] }
  status: draft → approved → superseded
  审批记录引用(复用 0089 账本)
```

- 在途执行持有其**批准的发布**;其运行作用域生命周期与该发布一致,**永不改写**。
- `revisePlugins`(重实现)= 从指定运行中执行**派生 draft 下一发布**:校验变更集(增/删/改插件安装及操作白名单、提交者授权)→ 生成新 `closureDigest`(复用 E01 摘要算法,保证审批对账不断裂)→ 走既有审批流 → `approved` 后成为新 trigger 的默认发布。
- 复现/回滚 = 从任一历史发布再派生;历史行永不重写,superseded 发布保留供审计。

## 3. 为什么这"更符合 Cordis v4 核心"——基于 4.0.0-rc.10 实际 API 的映射论证

设计目标核心为 **cordis v4(4.0.0-rc.10)**——npm `latest` dist-tag 与仓库锁版一致;以下映射全部对应该版本 `node_modules/cordis/lib` 的真实导出,**不依赖 cordis v3 概念**(v4 已无 `fork()`,组合单元是 Fiber)。

- **组合单元 = Fiber 树**:v4 中 `ctx.plugin(plugin, config)` 返回 `Fiber & PromiseLike<Fiber>`;每个 Fiber 携带独立子 Context(`fiber.ctx`)、六态状态机(PENDING/LOADING/ACTIVE/FAILED/DISPOSED/UNLOADING)、effect 清单与 `dispose()`。**一次执行发布的运行时插件面 = 按批准 binding 在该执行自己的 Fiber 子树下组合出的受信作用域**,随执行结束 `dispose()` 释放。
- **v4 的原生"修订"原语是 `fiber.update(config)`,但它的语义是"同一插件实例的配置刷新"**(经 `Config` StandardSchemaV1 transform 与 `'internal/update'` 钩子,可配 `noSave`)。增/删插件、改操作白名单是**组合结构变更**,不是配置变更——v4 对结构变更的原生答案是 **dispose 旧 Fiber、以新发布配置重新 `plugin()` 组合**,而不是热改 ACTIVE 树。这正是本设计"派生下一发布"在 v4 里的落点:Go 的在途热修订是反 v4 结构模型的;放弃复刻它,语义落在框架强项上。
- **服务命名空间隔离**:`ctx.isolate(name, label?)` 把执行发布的插件服务名隔离进独立作用域,防止相邻发布的修订互相串扰;`ctx.intercept(name, config)` 可在作用域内按发布 pin 代理服务实现(如按 closureDigest 固定工具集视图)。两者都是 v4 公共 API,不需要自造注册表。
- **资源释放 = effect 的 Disposable 语义**:插件资源挂 `fiber.effect(() => disposable)`,Fiber 处置时逆序释放——直接落实 AGENTS.md"资源 owner 确认实际清理"的要求,处置后由既有 foundation effect 标记复核。
- **生命周期可观测性**:`'internal/status'`(Fiber 状态迁移)、`'internal/plugin'`(激活/处置)事件给 Monitor 插件消费;按架构约束,Monitor 保持 diagnostics 边界(观测,非执行权威)。
- 每次执行的运行时组合挂**既有隔离执行路径**(执行平面 worker)的 Fiber 子树;API 进程不执行不可信插件(AGENTS.md 约束不变)。
- 发布修订**不触碰全局插件挂载**:修订的是"本次执行配置引用的安装与操作集",三层插件模型保持正交;`fiber.restart()` 仅用于受信插件自身的故障恢复,不用于租户级修订。
- 无新概念立项:不引入"代际过渡"状态机,`leaseGeneration` 乐观并发校验原样复用。

## 4. API 语义(冻结前端兼容)

- 请求保持 `{ executionId }`;响应保持 wire 形状 `{ revision, revisionToken, items, availableItems }`。
- 语义重定义:`revision` = 新发布代次(基于 base `leaseGeneration + 1` 递增),`revisionToken` = 新 `closureDigest`,`items` = 派生后的新发布快照(复用现有读接口的投影代码)。
- 若该执行尚无可派生的批准发布(历史执行、无运行权威),维持现有的 400/503/409 分支语义不变。
- 新 trigger 默认绑定**最新 approved 发布**;可按 `publicationId` 指定历史发布复现。

## 5. 数据与账本

- 新迁移 `0120_execution_publications`:`publication_id` PK、`base_execution_id`、`parent_publication_id`、`binding` JSONB + `closure_digest`、`status`、`created_by`、审批引用、`created_at`。存量 run 行零重写。
- 每条发布走既有审批摘要(闭包、能力版本、参数、副作用声明、运行代次)——一条发布对应一代次,天然满足 0089,无需账本改造。
- 派生链只增不改;按执行查询取最新 `approved`。

## 6. 关键取舍(替代方案与否决理由)

| 方案                         | 结论 | 理由                                                                                                       |
| ---------------------------- | ---- | ---------------------------------------------------------------------------------------------------------- |
| A. 在途热替换(复刻 Go)       | 否决 | 违反 binding 不可变不变量;反 Cordis scope 模型;需执行中状态机 + 代际迁移改造,成本最高,收益仅对齐已废弃后端 |
| B. 修订直接改写 draft 配置行 | 否决 | `persisted rows are never rewritten`;派生链才能保审计                                                      |
| C. **派生下一发布**(本设计)  | 采纳 | 复用 E01 全部既有不变量与 `leaseGeneration` 并发设施,零新概念立项;语义对前端透明(wire 不变)                |

## 7. 风险与缓解

- **冻结前端可能假设"修订立即生效于在途执行"**:统一测试阶段用真实前端验证;若有此假设,以"新执行生效"的交互语义兜底,不改前端源码(AGENTS.md)。
- **digest 不一致**:`closureDigest` 必须复用 E01 既有摘要算法,否则审批对账断裂——实现时以现有 binding 的 digest 为准,不自造。
- **派生链增长**:superseded 行保留是审计要求;查询路径按执行 + status 索引,不扫描全链。

## 8. 实施切片（待用户确认后立项，统一测试阶段不阻塞）

1. 迁移 `0120` + `agent-runtime`/`plugin-platform` 发布派生领域方法与存储(含 generation-conflict 校验复用)。
2. `native-agent-executions.ts` 的 `revise` 处理器改派生实现,替换 409 占位(该占位属诚实边界,替换即本设计的授权范围)。
3. `trigger` 发布选择逻辑 + 执行侧 Fiber 组合接线:按批准 binding 在执行自己的 Fiber 子树 `ctx.plugin()` 组合受信插件面,资源挂 `fiber.effect()`;执行结束 `dispose()` 并由资源 owner 确认释放。
4. live 验收新增 p19 批次(派生 → 审批 → 新执行使用新发布 → 在途执行旧闭包跑完)。

无提交、无发布;本文件仅为设计定稿,编码待立项后进行。

## 9. 落地记录（2026-09-24，用户已拍板立项：仅 Cordis 插件体系）

**切片 1–4 全部完成（2026-09-24）。**

- **切片 1**：`migrations/0120_execution_publications.sql`；`packages/agent-runtime/src/execution/publication.ts`（`ExecutionPublication`、变更集 diff、审批摘要 `publicationApprovalDigest`、`ExecutionPublicationService.deriveFromExecution/resolveForTrigger`）；`packages/agent-runtime/src/store/pg-publications.ts`（`PgExecutionPublicationStore`，approved 创建与上一代 supersede 同事务；读回校验 `isBindingIntact` + 闭包摘要列一致，腐败即拒绝）。存储键为 tenant+agent+installation+generation，索引覆盖 trigger 默认选择与按执行查链。
- **切片 2**：`apps/api/src/native-agent-executions.ts` 的 `revise` 改派生实现，替换 409 占位（组合缺席时占位语义保留）；冻结 wire 不变（`revision = run.leaseGeneration + generation`、`revisionToken = closureDigest`、`items` 复用读接口投影）；历史执行维持 503，非所有者 403，解析拒绝按原因 409。
- **切片 3**：`apps/api/src/agent-runtime-sessions.ts` 的 trigger 默认绑定 latest approved 发布（提交时经同一 `SubmissionResolver` 以 `existing` 重验，漂移即拒绝），可加 `publicationId` 指定历史发布复现（approved/superseded 均可，draft 拒绝）；`packages/execution-plane/src/execution-plugin-scope.ts` 的 `createExecutionScopedTarget` 按封存摘要在执行自己的 `ctx.isolate` Fiber 子树组合作用域、`fiber.effect()` 登记释放回执、执行后 `dispose()` 并确认释放；API（挂 `runtime.context`）与独立 worker（自建组合根 Context）均已接线。作用域只拥有组合与生命周期，授权仍在封存绑定与绑定权威；释放失败为可见事件（F4），结算后释放失败不回写账本、不诱发盲重试。
- **测试**：`tests/execution-publications.test.ts`（领域 6 项 + 真实 PG 存储）、`tests/api-agent-executions-publications.test.ts`（revise 冻结 wire 全链路 + 占位分支，真实 PG 独占 schema）、`tests/execution-plugin-scope.test.ts`（作用域组合/直通/委托 3 项）；回归 `api-runtime-executions`、`cli-worker`、`api-office-http`、`agent-runtime*`、`automation-execution.pg`、`collaboration-office-target`、`office-execution` 共 136 项通过；`tsc -b`、ESLint、`check-boundaries` 通过；变更文件已 Prettier。
- **切片 4（完成）**：live p19 验收批次 46——`scripts/acceptance/p19-live-batch46-agent-execution-publications.mjs`（双跑 exit 0）。共享开发库停在 0111（0113/0114 UUID v7 数据重写迁移对 established schema 显式封锁，0116/0120 无法落入），故在同一服务器新建隔离 schema `keeco_p19b46` 全量迁移至 0120 起验收栈（`.local/p19-batch46.yaml`），验收账号以 system_admin 重建。活体验证链：安装 pin → launch 会话 → 真实触发（mock OpenAI provider 走真实管理面建链）→ 冻结读 → 派生 201（世代 +1、在途闭包不变）→ 二次派生 supersede → 新触发继承最新 approved 闭包（重验 digest 相等）→ 伪造 publicationId 404 → 自然终态收尾。历史账本澄清：batch16/18 的旧 pin wire 已在 fbbcef4 从代码移除、账本该两条本就标 partial/invalidated，本轮即其 business-effect 验收。详见 `docs/verification/2026-09-21-p19-round1.md` 第四十六轮。
- **门禁（2026-09-24 晚）**：lint ✅（0 error；4 条 warning 均属并行会话在途文件 flowgramNodeRegistries.tsx）；typecheck ✅（本线 3 个测试文件适配并行漂移——`ExecutionCommand/ExecutionReceipt` 移入 `@keeco/contracts`、`BoundAgent` 与 `buildExecutionBinding` 增 `compilerVersion`；并行会话 api-agent-center-list.test.ts 缺 `pool` 一并补齐）；vitest 3611 过 / 4 失败（全部在并行会话在途文件：collaboration-observations、collaboration-resources、api-collaborations、boundaries-api-coverage，与本线零交集）；test:client 3006 过 / 1 失败 + 1 加载失败（AgentPage、FlowgramNodeConfiguration，同为并行会话在途文件）；build ✅；本线变更文件 Prettier ✅。
