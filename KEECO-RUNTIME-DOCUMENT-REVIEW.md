# KeeCo Runtime 文档全面审查

> 2026-09-28。范围：当前规格、契约、复用、状态、验证、交付、整合与纠偏材料，并对关键现有源码作定向静态核对。
> 本轮没有运行测试、构建、typecheck、lint、服务或迁移；没有实现运行时代码。**修正文档不等于修复代码。**
> 审查后的研发执行入口：[P01—P16 研发计划](KEECO-RUNTIME-DEVELOPMENT-PLAN.md)；完成度仍只查[状态总账](KEECO-RUNTIME-STATUS.md)。

## 1. 总体判断

路线正确：采用本地 Cordis 和成熟源码/语义，服务与业务由 KeeCo 自主维护，退出 DSH 模块依赖。现有工作不是全部作废，PG Session、原子领取、流与回执、配置解析、宿主资源机制和图执行代码均有复用基础。

原文档足以说明方向，但不足以让研发者无歧义地按顺序落地：阶段门槛相互矛盾，若干跨库表事务/进程状态没有明确责任，源码落点及整批切换顺序不够细。直接按原表逐项开发可能再次产生混合内核、形式性重写，或将输入“投递”错当“持久消费”。

本轮已经在主规格/契约中消除这些文档矛盾，并给出文件级工作包。**核心、业务和统一验收仍未完成**。当前证据不支持给一个精确完成百分比；按复制包数、文档数量或历史测试数计算会失真。

## 2. 文档覆盖与分工审查

| 文档                                                                 | 审查结论与处理                                                                  |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| KEECO-RUNTIME-HANDOFF.md                                             | 保留 C01—C12/B01—B09/I01—I18；修正 K 顺序、核心门槛、输入协议、单驱动与切换时点 |
| runtime/KEECO-CONTRACTS.md                                           | 补元数据 v1、可信调用区分、Session 模式、输入确认事务、历史事件和提交后崩溃责任 |
| runtime/ADOPTION-MAP.md                                              | 保留成熟实现；补输入残余缺口、候选先退旧问题、GraphDriver 复用与目标服务落点    |
| KEECO-RUNTIME-STATUS.md                                              | 保持唯一总账；F01—F04 历史修复不得自动签收，F02/F05/F07 补本轮代码证据          |
| KEECO-RUNTIME-VERIFICATION.md                                        | 保留 V01—V100/A01—A12；新增 S01—S09 子场景，明确全部待统一执行                  |
| KEECO-RUNTIME-DELIVERY.md                                            | 历史通过只归历史；追加本轮文档交付范围，不转化成研发通过证据                    |
| docs/integration/c10-persistence-dispatch-extension.md               | 细化输入接纳/接收/处理、准备阶段续租、独立 Session/图执行责任                   |
| docs/integration/section-18-4-integrator-audit.md                    | 改为按执行模式签收；纯图不强制伪造聊天 Session，修正文件定位                    |
| runtime/CORRECTION-HANDOFF.md、rollback-latest.json                  | 用作此前停止与可恢复回退的事实记录，不重新启动旧迁移路线                        |
| runtime/LOCAL-CHANGES.md、upstream-lock.json、THIRD-PARTY-NOTICES.md | 来源/许可与五包事实继续保留；不是自动获取整仓指令                               |
| CLAUDE.md                                                            | 当前路线与用户约束一致，补新审查/计划入口，不恢复已删除的 AGENTS/旧文档要求     |
| 旧 DSH 三文档、旧源码迁移和旧验证导航                                | 继续仅导航，不恢复另一套执行正文；原始内容仍在既有备份中                        |

主规格管“要完成什么”，契约管“跨模块怎么交接”，计划管“按什么顺序改哪些文件”，状态管“实际上完成什么”，验证/交付管“如何证明及已有什么证据”。本报告只保留审查依据，不成为第二份状态表。

## 3. 会阻塞研发的发现

P1 表示应在相关开发启动/核心签收前解决，P2 表示应在整合签收前解决。此处优先级不是对线上事故程度的推断。

### D01 / P1：核心与业务顺序自相矛盾

原主规格第 11 节要求 C01—C12 全部完成才进入业务，第 10 节却把 C11/C12 放在业务之后的 K06；同时“全部生产消费者”未区分最小接线与全面业务。

已修正文档：核心阶段完成 C11/C12 机制、默认 PG 与最小生产链，P10 整批替换直接模块消费者；第二阶段关闭 B01—B09 完整业务；K06 只负责整合/展示/交付收口。对应 P08/P10/P11—P15。代码仍待实现。

### D02 / P1：输入投递和持久接收未区分

代码依据：[runs.ts](packages/execution-plane/src/harness/runs.ts) 的待输入循环调用 followup 后再调用 markInputDelivered；[run-ledger.ts](packages/plugin-platform/src/run-ledger.ts) 的确认方法仅更新 delivered_at，没有传入 expectedFence。仅靠这些调用不能证明 Session 事件与确认原子持久。

同时 recordRunInput 的重复键分支直接返回已有 content，没有拒绝不同 role/内容；loadRunInputs 以 created_at、input_id 排序，缺显式 inputSeq。

已修正文档：P05 将输入账本接纳、Session 事务接收、驱动处理分开；补冲突拒绝、序号、租约/fence、Session 唯一事件和缓存同步。原 delivered_at 不能直接升级成持久确认事实。对应 S01—S03/S08。**这是已确认的源码缺口，不是已修复的功能。**

### D03 / P1：内核切换缺少完整前置条件

本地五包目录已经保留，但 [harness/package.json](packages/harness/package.json)、[host.ts](packages/harness/src/host.ts)、[profile.ts](packages/harness/src/profile.ts) 和现有业务仍有上游模块依赖。本轮基础包构建盘点也发现尚缺各包 tsconfig 接线，存在相对 .ts 导入与现有编译策略的衔接问题；未运行编译，不能断言具体编译报错。

原计划“先接本地 Cordis，再逐渐实现上游服务替代”容易造成类型/服务身份混合。已改为 P02 只准备，P01—P09 齐备且全部消费者替代就绪后由 P10 统一切换。peer、运行 import 与类型增强图分开处理，不能照搬旧整包构建图。

### D04 / P1：配置生效和候选切换仍与规格相反

代码依据：[harness-port.ts](packages/plugin-platform/src/harness-port.ts) 的 configure 在无 association 时调用 markRevisionEffective 并返回 applied；有 association 时先 releaseInstallation，再进入 prepare/mount。

本地 [Loader entry](packages/cordis-plugin-loader/src/config/entry.ts) 与 [tree](packages/cordis-plugin-loader/src/config/tree.ts) 已有 update/volatile 支持，现有管理路径关于“没有原位通道”的注释不能成为永久绕过理由。通道存在也不自动证明任意配置都可安全原位变更。

已修正文档：无运行实例返回 pending，候选 ready 后持久 CAS，旧版本退役最后执行；原位更新按真实 volatile 条件和失败责任实现。数据库提交后崩溃另走 reconcile，不能模糊承诺任何故障都“自动回旧”。对应 P07/S06/S07；代码仍待修复。

### D05 / P1：准备阶段租约与失败资源需要独立闭合

代码依据：[runs.ts](packages/execution-plane/src/harness/runs.ts) 中 renewTimer 在 create/resume、setup 和待输入投递之后创建。慢初始化期间不能仅凭“后面有续租 timer”证明整个持有期安全。

P06 明确从 claim 成功起覆盖 preparing，并为每次资源获取建立释放/恢复责任；P05 所有写入仍必须独立校验有效 lease/fence，不能仅依靠 timer。对应 F07/S04。

### D06 / P1：工作流任务可能被误实施为再造引擎

[app.ts](apps/api/src/app.ts) 与 [workflows.ts](apps/api/src/workflows.ts) 仍明确存在 tracked-pending/未装配 runtime 的路径；但 [graph/driver.ts](packages/agent-runtime/src/graph/driver.ts) 已有纯 GraphDriver，[graph/run.ts](packages/agent-runtime/src/graph/run.ts) 已有 GraphRunDriver/GraphExecutionPort。

已修正文档：P14 复用这些实现，完成 workflow_executions 与封存图/Run 的持久映射、单一派发和结果/恢复。对话与图按执行模式选择唯一驱动；“每条入口必须有 Session”改为按模式拥有正确持久状态，禁止为纯图伪造聊天 Agent。对应 F06/S09。

### D07 / P2：接口所有权有方向，缺文件级交付

原文只有通用逻辑名，不能回答上游 Agent/Tools/LLM/Context/Session 的本地代码放在哪里、谁拥有公开类型、谁注入 PG。容易演变为新增同名框架或领域包反向依赖。

研发计划第 3 节和 P01 明确现有 harness 内的服务落点、既有文件复用、根出口与符号级替代表；PG 留在 plugin-platform，业务留在 execution-plane，图留在 agent-runtime。上游函数名/形状可以保留，主规格原“也不照搬上游函数名”限制已删除。具体 TypeScript 声明仍须 P01 落地，不声称本文已实现 API。管理状态通过后端适配现有前端协议；依据当前 CLAUDE 的前端边界，本计划不授权重做页面或修改组件，无法表达的必要状态须明确列出。

### D08 / P2：独立 Session 与 Run 写者混为一谈

[session-persistence.ts](packages/plugin-platform/src/session-persistence.ts) 已有 Run 映射与独立会话行租约分支；原契约却笼统要求 run/fence，同时又说“只有适用字段才必填”。这可能让实现者随意省略授权字段，或破坏既有独立会话。

已明确可区分的身份模式，Run 绑定派发必需关联完整，独立会话有自身持久 lease；日志持有权不自动授权外部副作用。对应 P01/P05/P11/S05。

### D09 / P2：数据库改名要求充分，数据协议仍需补细

主规格已有物理列名、索引谓词、枚举、JSON、维护窗口和历史 SQL 不可改要求，应保留。缺口在 keeco.runtime 的具体新格式、header/event 版本、旧 delivered_at 的可信程度、归档摘要和在途记录怎样映射。

已补元数据 v1、P09 核心迁移与 P15 存量升级材料，冲突拒绝且用户原文不改。历史缺关联的输入/效果不得假设自动安全重投；未知格式和无法证明无损的记录保留待对账，不假装迁移成功。对应 A07—A11/S08。

### D10 / P2：验证清单完整度高，但还不是可执行覆盖证明

V/A 已列 112 项，原文仍缺研发包到现有用例、故障窗口、真实后端的映射。历史 F 修复日志和同名用例不能自动证明新实现；当前禁止开发阶段执行检查，更需把“待编写/已编写未运行/实际通过”分清。

计划第 8 节给出用例入口和责任，验证规格新增 S01—S09 细化。P15 必须补逐项实际断言和 fixture，P16 才执行。没有因用户暂缓测试而省略用例、迁移演练或最终验收。

## 4. 研发优先级和签收意见

1. 先做 P01 的符号/类型/数据协议映射，连同 P05 输入确认和 P07 候选提交的事务决定冻结；不再启动整包复制。
2. P02—P09 完成全部核心机制，尤其 Agent/Session 单驱动与资源恢复，然后 P10 整批切换默认装配。现有正确实现按清单保留。
3. P11—P14 才做全业务，工作流优先接既有图执行器；P15 收口旧数据/发布、旁路退役和全部待运行验证资产。
4. 全面开发结束后 P16 统一验证；必要场景未执行或失败不签收。

文档目前可作为研发基线交接。代码不能据此判定“基座完成”；剩余事项是明确的实现任务，而不是继续比较复制了多少上游包。详细顺序、文件、前置、交付与验证归属以研发计划为准。
