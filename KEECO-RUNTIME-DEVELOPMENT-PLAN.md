> 2026-09-29 CR01—CR07 修复与统一验证结果见 [修复交付记录](KEECO-RUNTIME-REPAIR-20260929.md)。最终整批修复及回归 17 套件、80 条通过；完整后端按最后执行结果仍有 7 条助手会话失败。CR01—CR05 的本轮缺陷已验证；CR06 必需交互路径已补，但完整 P14/F06/B08 与全 V/A/S 覆盖仍部分完成。旧 P16 文件级 PASS 不作为全规格验收依据。新迁移尚未在业务库部署。

# KeeCo Runtime 研发执行计划

> 2026-09-28 文档审查版。本文安排开发，不证明任何工作包已经实现。
> 目标与范围：[主规格](KEECO-RUNTIME-HANDOFF.md)；行为：[契约](runtime/KEECO-CONTRACTS.md)；实际进度：[状态总账](KEECO-RUNTIME-STATUS.md)；审查依据：[审查报告](KEECO-RUNTIME-DOCUMENT-REVIEW.md)。
> 用户确定的顺序：**完整核心 → 完整业务适配 → 统一验证**。开发期间不运行测试、构建、类型检查、lint、服务、探针、数据库迁移。可以阅读源码、编写实现/用例/迁移、检查文本差异和依赖声明。禁止用历史通过记录替代新版本验收。

## 1. 本轮结论与实施约束

现有工程有可保留的 PG Session、Run 领取/派发账本、模型适配、配置解析、宿主管理和图执行器。当前问题是上游服务依赖尚未替换，若干持久与切换边界不完整，业务尚未全部接通。工作不应重新起一套框架，也不应恢复被撤回的 23 个镜像包。

1. 保留五个本地基础目录：cordis、cordis-plugin-loader、cordis-plugin-include、cosmokit、schemastery。其余优秀算法可选择性吸收，写入现有职责包，不继续扩展 DSH 应用包闭包。
2. 源码、接口形状、Profile、工具控制动作、事件逻辑均可复用。只因原实现来自 DSH 而重新设计函数名或重写算法，没有必要。
3. 最终生产源码、声明、动态解析、发布闭包不引用或转发 DSH 模块。历史迁移、许可证、来源与受控旧数据解码可以保留原名字；不能通过删除这些证据制造“零字符串命中”。
4. 单进程单一 Cordis 身份；同一 Run 单一决策驱动、单一持久执行权威。Agent 对话循环和 GraphDriver 是按执行模式选用的不同驱动，不互相同时推进一个 Run。
5. 最小依赖替换先覆盖全部消费者，业务深度适配随后完成。旧 DSH Agent 不能被注入新 Cordis Context；禁止交付新旧内核混合运行的中间版本。
6. 维护共享工作区：不 reset/checkout 整树，不恢复被删除的工程指令，不重启此前停止的开发会话。本计划供后续研发采用，本轮没有启动它。

## 2. 冻结的实现决定

| 决定     | 本轮明确的边界                                                                                                            |
| -------- | ------------------------------------------------------------------------------------------------------------------------- |
| 服务归属 | 运行时通用服务放在现有 packages/harness；领域适配留在 execution-plane/领域包；PG 放在 plugin-platform；应用只做装配       |
| 公共出口 | 先沿用 @keeco/harness 根出口；只有确有资源或浏览器边界需求才增子路径。全部出口必须引用同一实现，不能复制类或注册表        |
| 源码复用 | 引用固定源码版本，逐项记录采用逻辑、本地符号、删去的上游依赖、许可；不用旧备份路径作为构建输入                            |
| 配置语义 | 采用现有 Include/Loader 行为，预览不执行；元数据用版本化 keeco.runtime，旧 dsh 字段只在解码入口转换                       |
| 输入接收 | recordInput 表示账本接纳；acceptInput 表示 Session 事件和输入确认同一 PG 事务提交；循环推进/业务完成是第三种事实          |
| 写者     | Run 绑定会话使用该 Run 的 fence；独立会话使用自己的持久 lease，不能伪造 runId。可产生副作用的调用必须另经可信执行准入     |
| 发布切换 | candidate 隔离准备，持久 CAS 确定有效版本，再以版本校验准入；提交前失败保旧，提交后失败恢复已提交版本或发起新一次回退操作 |
| 数据升级 | 新增 SQL/数据迁移，维护窗口停止旧写者；历史迁移、业务 ID、原始摘要不改。实际执行留到统一验证/随后部署阶段                 |
| 核心边界 | C01—C12 的机制、默认 PG 接线、最小真实调用链及全部模块依赖替换先完成；所有业务入口的完整场景在第二阶段关闭                |
| 状态口径 | 文档明确不等于代码完成；静态交接完备只能记“实现待统一验证”                                                                |

## 3. 代码归属与目标文件

以下“拟新增”是默认落点，不表示文件已存在。现有文件若已经完整承担该职责，直接复用，不能再建同义模块。P01 必须记录最后采用的具体符号与出口。

| 落点                                                                                                           | 责任与约束                                                                              |
| -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| packages/harness/src/runtime/types.ts（拟新增）                                                                | 自有消息/事件/调用类型及受控版本解码；不依赖领域包和 PG                                 |
| packages/harness/src/runtime/tools.ts（拟新增）                                                                | 工具真实 registry、输入/输出校验、控制动作；持久派发通过注入端口完成                    |
| packages/harness/src/runtime/models.ts（拟新增）                                                               | 模型服务与流协议；供应商/计费/授权策略留在既有适配层                                    |
| packages/harness/src/runtime/context.ts（拟新增）                                                              | 上下文贡献、快照、pin 与预算；不复制 Skills/记忆领域存储                                |
| packages/harness/src/runtime/session.ts（拟新增）                                                              | Session 服务、事件物化、追加/恢复/fork；PG 后端继续使用现有实现                         |
| packages/harness/src/runtime/agent.ts（拟新增）                                                                | Agent 创建/恢复/输入/取消/关闭服务；调用单一循环                                        |
| packages/harness/src/runtime/agent-loop.ts（拟新增）                                                           | 对话决策算法及工具控制动作；不得形成第二套 Run/call 账本                                |
| harness/src/{host,scopes,capabilities,sessions,lifecycle,profile,packages,diagnostics,errors,index}.ts         | 在原位置补齐宿主、公开端口、资源、管理和出口；不把现有完整模块复制进 runtime 目录       |
| plugin-platform/src/{run-ledger,session-persistence,harness-port}.ts                                           | 真实持久事务与管理状态；不反向 import execution-plane                                   |
| execution-plane/src/harness/{bootstrap,runs,models,tools,context,invocation,run-orchestrator,recovery-scan}.ts | 领域治理接新服务，保留不可变 LiveHold/流归并/既有绑定                                   |
| agent-runtime/src/graph/{driver,run,plan,ports}.ts                                                             | 复用 GraphDriver、GraphRunDriver、GraphExecutionPort 及已有图计划/状态；不另写 DAG 引擎 |
| execution-plane/src/harness/workflow-runtime.ts（拟新增）                                                      | 工作流执行记录到既有图驱动/统一派发权威的适配；具体存储通过现有端口扩展                 |
| packages/plugins/src、apps/api/src、apps/cli/src                                                               | 发布、角色与进程装配；入口深度适配、取消/关闭协调                                       |
| migrations/（新编号）、tests/（原用例及新增）                                                                  | 升级与未来统一验证资产；开发阶段仅编写                                                  |

新增服务的名字可以沿用成熟实现；上表不授权移动所有文件或批量重命名。符号映射必须覆盖实际生产 import、type import、declare module、动态模块名和 manifest，而非只列类名。

## 4. 依赖顺序与阶段门槛

P 是本计划的细化工作包；K 是主规格里程碑；C/B 是能力范围；F 是历史缺口。只有状态总账记录完成度。

| 阶段           | 执行顺序                                                       | 对应里程碑                       | 结束时必须交付                                                         |
| -------------- | -------------------------------------------------------------- | -------------------------------- | ---------------------------------------------------------------------- |
| 第一阶段：核心 | P01 → P02；P03/P04 基于契约；P05 → P06；P07/P08/P09 配齐后 P10 | K01/K02/K03，含 K05 核心迁移代码 | C01—C12 实现、最小生产链、全部模块依赖替换、持久和故障分支、待运行用例 |
| 第二阶段：业务 | P11/P12/P13/P14 → P15                                          | K04/K05/K06                      | B01—B09 真实链路、数据/历史发布迁移、旧路径退役、全部交接与验证资产    |
| 统一验证       | P16                                                            | K07/F08                          | 冻结版本的构建/测试/集成证据和明确结论                                 |

P03、P04、P05 在端口冻结后可以由不同研发者分担；P06 必须等 P04/P05 的真实实现就绪。P07 与 P08 可分工，但共同的 publication/commit 数据只由指定整合负责人修改。P09 的迁移与协议随核心编写，不能留到业务完毕才决定字段。允许分工不等于本轮已创建智能体或授权自动启动任务。

P10 是唯一整批切换点，必须等所有服务和直接消费者都准备齐。切换以前新服务只是未接生产的开发代码；切换以后不得再回落到旧 DSH 服务。P11—P14 不应被迫补一个缺工具/Session/发布机制的“半核心”。

## 5. 第一阶段工作包

### P01 — 固定边界、符号和采用清单

- 前置：阅读主规格、契约、复用清单及本计划；以当前源码为事实，不执行旧文档中的迁移命令。
- 文件：runtime/ADOPTION-MAP.md、runtime/KEECO-CONTRACTS.md、runtime/LOCAL-CHANGES.md、runtime/upstream-lock.json；现有 harness/index.ts 与所有消费者只读盘点。
- 动作：逐个上游依赖列出引用文件/符号、现有行为、本地替代位置、直接消费者、许可及后续删除点。分别覆盖工具、模型、上下文、Agent、Session、Scope、Profile、工具函数及品牌类型。
- 冻结：公共参数/返回/错误/取消/异步 settle、事件 schema 与版本、模块增强目标；决定每个接口是保留、本地化或确需版本升级。禁止 any/stub/re-export 假解耦。
- 交付：符号级迁移表和带真实消费者的端口声明草案；每个待替换模块都有去向。先完善现有复用清单，不新增另一份长期状态总账。
- 后续验证：A02/A05/A06；本包仅静态审阅。

### P02 — 五个基础包的构建与单一身份

- 前置：P01；不先把业务 Context 切到本地内核。
- 文件：五包 package.json、src、必要 tsconfig；根 package.json/tsconfig/package-lock；消费者 manifest；scripts/check-boundaries.mjs 及既有发布构建脚本。
- 动作：区分运行 import 图、类型/模块增强图和 optional peer 图；peer 声明不直接等于 TypeScript project reference，避免制造循环。明确每包声明与 JS 输出、exports、资源复制、运行入口及同一内核解析规则。
- 处理已拷入源码的 .ts 相对导入和现有编译策略差异；方案要写入仓库配置/脚本，不能依赖开发机的临时编译工具或残留 dist。尽量接现有构建，不扩大成 DSH 的 28 包流水线。
- 锁文件在 P10/P15 的整合点统一收口。开发期不执行安装生命周期脚本；如无法在禁止执行工具的条件下可靠生成锁，显式记入 P16 首项解析工作，不能手工伪造 integrity 或提前称交付完整。
- 交付：完整构建接线源码及资源清单，单一包身份方案；实际安装/编译能力未验证。
- 后续验证：V01—V03/V12—V16、A01—A03/A12。

### P03 — Profile、元数据与包闭包

- 前置：P01/P02 的类型与入口确定。
- 文件：harness/src/{profile,packages}.ts；本地 include/loader 的配置实现；plugins 的组合/发布配置；插件 manifest 和 config/example.yaml。
- 动作：保留层序、insert 后 patch、无匹配告警、禁用/分组/注入/拦截/隔离；统一预览和激活所消费的编译计划。非法形状/未知版本明确拒绝。
- 落实 keeco.runtime.schemaVersion=1、bundle.patch、profile.bundles 数据格式及历史归一化；路径相对所属包，限制逃逸；新旧键冲突不能隐式优先。
- 保留原始资源摘要和语义版本。普通导入不执行插件和表达式；获准执行通道固定可信来源与阶段。包闭包校验内容、平台、宿主 peer 和资源；缺 DSH 模块直接报告不支持，不能自动补装。
- 交付：真实解析计划、旧格式数据解码、错误/来源样例和独立闭包 manifest；不新增 DSL。
- 后续验证：V04—V16/V100、A04/A11。

### P04 — Scope、工具、模型与上下文服务

- 前置：P01；P02 的本地服务身份已确定。
- 文件：第 3 节拟新增 types/tools/models/context；原 scopes.ts/capabilities.ts；execution-plane/harness/{tools,models,context,invocation,native-tool-bridge}.ts。
- 动作：本地 registry 同时拥有 descriptor 和 handler，精确 owner/disposer、父子 scope、重复键冲突、撤回后旧 lease 行为完整。可信上下文与模型参数分开。
- 工具保留 guard、schema 校验、控制动作、取消与延后上下文等成熟语义；持久调用经同一 beginDispatch/receipt 边界。拒绝不能被中间件重新放行。
- 模型复用既有 adapter 和 StreamAssembler 逻辑，统一 delta/block-end/finish/usage/error/cancel；流终局必须等 receipt 后才推进循环，重放不再访问 provider。
- 上下文按来源、顺序、预算、必需/可选贡献、pin 和撤回规则组装，保留历史固定内容；不重新实现领域记忆库。
- 交付：可供 P06 使用的完整本地服务；接口使用者和来源/许可记录齐备，不能仅有类型而无服务实现。
- 后续验证：V24—V25/V35—V56、F04、A05/A06。

### P05 — Session、持久输入与 fence 事务

- 前置：P01 的事件与端口冻结；迁移与 P09 协同。
- 文件：harness/src/sessions.ts、拟新增 runtime/session.ts；plugin-platform/src/{session-persistence,run-ledger}.ts；execution-plane/harness/runs.ts；新增迁移。
- 保留：当前 PG 后端的日志、fork、版本校验、空会话创建恢复；claimQueuedRun 的原子领取及不可变持有 fence。不因依赖替换重写数据库层。
- 修复：recordInput 对相同 inputId 比较 role 与规范化内容；相同返回原记录，不同拒绝。锁定 Run 后分配单调 inputSeq，明确旧行补序规则，不再把 created_at+随机 ID 当真实新输入顺序。
- 核心事务：acceptInput 校验租户/映射/有效 lease/expectedFence/预期 Session 序号；在同一 PG 事务内追加带 inputId 的用户事件并记录接收确认。唯一键阻止重放插入第二事件。事务提交后才交给循环；缓存和内存序号在事务后同步，不允许绕过 Session 句柄的序列管理。
- input 已接纳、Session 已接收、业务已处理分别表示；待恢复输入可由 Session 事件和驱动 checkpoint 恢复。副作用依靠 call/attempt/receipt 去重，不能把“输入只接收一次”扩大为外部系统 exactly-once 保证。
- 独立会话继续使用自身行租约；Run 绑定会话使用映射 fence。所有写操作、fork、flush、close 与接管互斥，不能从数据库取得新 fence 供旧对象续写。
- 交付：原 PG adapter 的本地服务适配、持久输入事务、类型化冲突、迁移及崩溃恢复协议。输入确认不再是无 fence 的 markInputDelivered。
- 后续验证：V57—V80，细分场景 S01—S05，A08—A11；F01/F02/F03。

### P06 — 唯一 Agent 驱动与清理闭合

- 前置：P04/P05 已提供完整服务。
- 文件：拟新增 runtime/{agent,agent-loop}.ts；harness/host.ts；execution-plane/harness/{runs,run-orchestrator,recovery-scan}.ts；agent-runtime 的现有驱动/账本端口。
- 动作：吸收成熟循环逻辑，保留 create/resume/followup/interrupt/close 的有效形状；对当前 bridge 逐项映射，去上游 Agent/Session 引用。
- 从 claim 成功起覆盖 preparing 阶段的租约维持，不能等 setup 和所有输入投递完才开始续租；false/异常立刻封闭旧派发并取消可取消工作。
- create/resume 以真实持久日志为依据，保留已有 F01 修复；Session 接收首输入前不得仅凭 idle 结算。审批、等待、unknown、未决调用、恢复工作都参与终态判定。
- 只选择一个 Run 推进器。对话由本地 Agent 循环，图由现有 GraphDriver；两者共享执行准入和回执语义，不能同时由旧循环兜底。终态投影失败只补投影。
- 初始化到结束每一步登记资源；异常逆序释放；timer/listener/句柄/lease 有具体 owner；失败保留 cleanup 记录和可达句柄，不先删 Map 再吞错。
- 交付：创建、恢复、取消、等待、失租、终态、关闭、故障回收全部实现；F07 不再以“有 finally”作为完成依据。
- 后续验证：V57—V80/V94、S01/S04/S05，F01—F04/F07。

### P07 — 候选切换、配置与持久 reconcile

- 前置：P03 和 P04/P06 的宿主装配接口；可提前编写控制状态机，提交前必须接真实服务。
- 文件：harness/src/{host,lifecycle,scopes}.ts；plugin-platform/src/harness-port.ts 及现有 control gate；execution-plane/harness/bootstrap.ts。
- 修复：没有活跃 association 的 configure 保存 desired/validated 后返回 pending，不标 effective。旧实例释放不能发生在候选准备以前。
- prepare 使用独立 candidate/generation 资源键，完整 ready 后提交；失败只回收候选。持久事务 CAS controlVersion、有效 revision/publication/association 和操作阶段；冲突者不得发布。
- 内存切换不是数据库事务：新准入检查已提交版本和本机 readiness；提交后进程崩溃由 reconcile 装载同版本，短暂未 ready 返回明确暂不可用，不能偷偷继续把旧版本当新版本。旧已授予 lease 保留固定绑定。
- 原位更新使用本地 Loader 对外的 update 通道及实际 volatile 分类；预校验、失败状态/effective 保持和副作用责任明确。不满足原位条件就如实 reload/restart-required，不能修改私有字段假装支持。
- retire 关闭旧准入后排空；清理失败持久重试，不逆转已成功的提交。后续回退是新管理操作，不复用旧 fence。
- 交付：prepare/commit/retire/reconcile 全部路径，pending/effective 如实，F05/F07 具备真实 adapter。
- 后续验证：V18—V34/V70—V80/V82—V84、S06/S07。

### P08 — 发布、角色和诊断机制

- 前置：P02/P03 的内容闭包及 P07 版本协议。
- 文件：plugins/src/{publication,published-recovery}.ts；plugin-platform/src/archive.ts；harness/src/{diagnostics,errors}.ts；现有 monitor/角色装配代码。
- 动作：发布固定代码、资源、配置、角色和契约版本，归档可独立还原；本地服务也必须进入真实产物。API/Worker 根据资源依赖决定 readiness，监控角色不领取执行任务。
- 旧发布 pin 保留，不从 workspace 最新内容补缺；存量升级见 P09/P15，不恢复上游模块作为永久兼容方案。
- 投影真实 generation/config/operation/cleanup/owner/lease 及脱敏错误；观察者失败不改变业务 outcome。浏览器协议只能导出可序列化类型，不传递 Cordis/Node/PG。
- 交付：C11/C12 的核心机制与默认查询接点；完整业务入口及管理状态的后端适配由 P11/P14 继续完成。此包不能拖到业务完成后才开发。
- 后续验证：V16/V69—V80/V85/V96—V97、A01/A11/A12。

### P09 — 核心数据库与持久格式升级代码

- 前置：P01/P05/P07 的数据协议；与这些包同步设计。
- 文件：migrations/ 的下一个可用编号，相关 SQL/内存实现，harness 旧数据解码，Session/Run/能力关联记录；主规格第 9 节清单。
- 动作：dsh_session_id→runtime_session_id、dsh_call_id→runtime_call_id、相关对象名、execution_kind dsh→harness；重建部分索引谓词及默认值，盘点领取/排除/恢复全部 SQL。
- 合并 P05 新 inputSeq/持久确认和 P07 必要控制事实的迁移设计。历史已应用 SQL 不改；编号由整合负责人分配，禁止两任务撞号。
- 明确 header/event schema 版本、JSON 结构路径、旧新键冲突和未知版本；不全局替换用户内容、工具原文和模型名称。旧事件可由受控数据解码归一化，不能依赖旧类才能读取。
- 持久旧 ID、receipt、调用关联与权限映射不重铸；旧序列缺信息时按既有稳定顺序补序并记录规则，不捏造原先并发发生顺序。未知 executionKind 拒绝隔离，NULL/legacy 保留既定语义。
- 交付：新增迁移、解码、升级/回退脚本源码及操作顺序。开发期不连接数据库、不执行迁移；旧在途和归档清点/恢复方案在 P15 收口。
- 后续验证：V61—V80、A07—A11、S01—S05/S08。

### P10 — 核心整批接线与静态签收

- 前置：P01—P09 实现交付齐备；所有直接上游消费者的替代符号已就绪。
- 文件：harness/index.ts、host.ts；全仓生产 manifest/import/declare module/动态解析；bootstrap；API/Worker 最小默认入口；根构建/边界脚本；状态与复用清单。
- 一次整合：统一五包内核身份、本地服务及所有类型引用，移除 @deepseek-ai 生产模块与别名/转发；保留必要历史数据解码和许可。领域消费者先完成等价依赖替换，不在本包顺手重写业务逻辑。
- 静态追踪至少一条默认生产链：API 接纳输入→原子 claim→PG Session 接收→本地 Agent→模型/工具受控派发→receipt→Session/业务终态；再追踪 Worker 恢复路径和宿主管理候选提交。此处只阅读代码，不启动运行。
- 逐项核对 C01—C12、F01—F05/F07 与 I01—I18 有实现、消费者、失败/取消/恢复和待运行用例；残留空端口/假后端/第二循环阻止核心签收。
- 锁文件待解析等构建事实单列，不冒充可运行。若尚未完成模块消费者替换，不进入第二阶段。
- 交付：“核心实现待统一验证”；该状态不表示已经编译通过，也不表示全部业务入口已适配。
- 后续验证：A01—A06/A12 及核心 V 场景；本包禁止执行冒烟测试。

## 6. 第二阶段工作包

### P11 — API、Worker、CLI、ACP/A2A 完整接入

- 前置：P10。
- 文件：apps/api/src/{app,runtime,runs,a2a,agent-runtime-sessions,execution-binding}.ts；apps/cli/src/{worker,published-worker,acp-runtime,acp,index}.ts；相关协议与启动装配。
- 动作：每入口使用同一 publication/角色/可信主体/默认 Session 与单一执行准入；首输入、追加、流、取消、断开、审批继续、重启、关闭均贯通。没有输入不会假结算；后台恢复不扩大用户权限。
- standalone Session 与 Run 绑定模式显式选择，不为满足统一接口塞虚假 runId；开发内存模式显式隔离，不能被默认生产配置选中。
- 清除直接工具/模型工厂绕路，保持既有协议输出和错误语义；资源缺失明确 readiness 失败。
- 交付：入口整合清单逐行有实际文件/符号/调用链，不只填写“接了 bootstrap”。
- 后续验证：V57—V80/V94—V95/V98、A06/A11；B01。

### P12 — 市场、授权、模型与 Office

- 前置：P10；与 P11 共用可信上下文接口。
- 文件：plugin-platform 的安装/配置/管理端口，API plugin 路由；execution-plane/harness/{tools,models,native-tool-bridge,invocation}.ts；identity/模型治理/Office/文件/文档的现有适配模块。
- 动作：导入→校验→安装→配置→启用→发现→真实调用→停用/卸载形成闭环。有效能力与真实 registry 同源，不以安装记录代替已生效。
- 授权固定 tenant/actor/resource/capability/installation/publication，撤销在下一次派发重验；参数不能覆盖可信上下文。模型预算、路由、usage 和计费遵守回执幂等。
- Office 区分共享连接/租户贡献/单次资源，卸载一个安装不关闭其他资源；实际效果与释放失败分别记录。
- 交付：B02—B05 全链及错误/取消/恢复，保留已正确业务实现。
- 后续验证：V35—V50/V81—V87/V97、A05/A09。

### P13 — MCP、Skills、记忆及后台业务

- 前置：P10；P11 的恢复/主体装配接口确定。
- 文件：execution-plane/harness/{mcp-sync,context,tools}.ts；既有 MCP/skills/memory、collaboration、automation、channel 适配与 Worker 路由。
- 动作：MCP HTTP/stdio 发现、动态 schema、断连、退出、取消、重连按 owner 恢复；撤回旧能力不重复注册、不留孤儿进程。
- Skills/记忆启停撤回新贡献，旧 Run pin 保持固定字节与来源。协作父子/自动化触发/渠道重复事件遵守既有幂等、权限、预算和取消传播。
- 后台业务结果回写只投影已落定结果，失败重试不重做模型/工具效果。
- 交付：B06/B07 及 B08 的非工作流部分，明确逐入口场景与实际适配文件。
- 后续验证：V88—V94/V96、A05/A06/A11。

### P14 — 真实工作流执行与管理状态接入

- 前置：P10；图驱动与执行准入契约已冻结，P11 提供真实触发/恢复入口。
- 文件：apps/api/src/{app,workflows}.ts；拟新增 execution-plane/src/harness/workflow-runtime.ts；agent-runtime/src/graph/{run,driver,plan,ports}.ts；现有 workflow release/runtime revision/执行记录存储；管理 API；对应 src/client 页面只读核对既有协议，遵守当前不修改前端组件的工程边界。
- 工作流：复用 GraphDriver/GraphRunDriver 及 GraphExecutionPort，绑定封存 runtime revision/planDigest/授权/输入到稳定执行身份；workflow_executions 与 Run 的映射及领取使用持久幂等键和 CAS，不能因重复扫描创建多个 Run。
- 若原 GraphRunDriver 的派发入口仍依赖旧循环，将其端口接到新统一权威；保留纯图 reducer、checkpoint、节点请求键和已正确状态算法。不把每个图节点包装成一个无意义的聊天 Agent，不另建第二图引擎。
- 纯数据节点走确定性 reducer；模型/工具/effects 经真实治理与 receipt；signals/等待/审批/重试/分支/循环/取消按既有计划语义恢复。debug 与已发布执行的权限和版本边界都要实现，不能只关掉 tracked-pending 注释。
- 管理状态：以真实后端响应/事件适配既有 UI 的 desired/validated/effective、pending/restart-required、失败/cleanup、版本和恢复入口，事件乱序按版本收敛，不伪报生效。禁止借本轮底座改造重做页面；若既有前端协议确实无法表达某必要状态，列出具体缺口及最小协议调整，不能默默缩减要求或把前端改版混入本任务。
- 交付：B08/F06 的真实输出、失败/取消和重启链，B09 的状态展示；旧执行旁路退役。
- 后续验证：V81—V85/V93—V98、S09；现有 graph 系列行为断言继续保留并适配。

### P15 — 全量整合、迁移演练材料和交付冻结

- 前置：P11—P14 全部交付；P09 的迁移代码已随相关协议完成。
- 文件：各入口整合清单、全部新迁移/数据解码/发布升级代码、package-lock/部署脚本、状态/交付/验证文档及未来用例。
- 动作：盘点所有旧表列/JSON/能力键/默认值/动态解析/工厂；明确保留历史证据和受控解码的位置，移除实际旧执行权威。浏览器不得传递后端依赖。
- 为真实存量形成清单模板：旧发布、未决输入/call、unknown 效果、待审批/挂起 Run、Session header/events、pins/授权关联、内容归档。开发期只根据 schema/样本准备工具，不连接线上数据库；实际盘点在维护/验证准备时执行。
- 对每类历史记录列可无损转换、需重新发布、需人工对账的事实条件。不得为旧在途静默分配新身份或重做效果；无法自动转换的记录阻止相关切换，保留旧证据和明确处置任务，不能把它们标成成功迁移。
- 维护步骤：停止旧准入/调度→排空或记录交接→确认无旧写者→备份与迁移锁→事务升级→新角色恢复/readiness→放行。写入新数据后不得未经证明直接回退旧二进制；优先前向修复或经无损映射回退。
- 逐项补齐 V01—V100/A01—A12/S01—S09 的用例、关键断言、生产链与环境；可复用已有用例但不因标题相同而自动映射。准备隔离 PG、多进程、HTTP/SSE、故障注入和归档 fixture。
- 交付：所有 C/B/F 开发项静态关闭，全部用例和迁移资产“已编写/未运行”；只有必要验证时才生成的锁/产物身份如实标待生成。未完成源码不得以进入统一测试掩盖。

## 7. 统一验证阶段

### P16 — 全面开发结束后的统一验证

这是唯一执行项目检查的阶段。当前用户指令是制定计划，本轮不执行本节。

1. 保存包含共享未提交变更的冻结源码快照；记录环境和准备生成的依赖锁。若锁需要解析更新，在验证副本完成并记录唯一结果，不把生成依赖与复用历史 node_modules 混同。
2. 按真实 scripts 安装/构建/类型检查/lint，确认单一内核、资源与 exports。冻结实际锁与产物身份；后续修复记录版本变化。
3. 隔离 PG 上执行新装、旧库升级、冲突拒绝、失败回滚与可行回退；不能连接真实用户库。
4. 执行已有后端/客户端用例及新增契约用例；必要多进程、故障窗口、独立发布恢复和业务整链单独执行，不能靠普通 npm test 推断覆盖。
5. 严格核对 V/A/S 覆盖与真实断言；必要场景 skip、缺 PG 环境、只有 Memory adapter、只断言 import 字符串均不通过。
6. 失败按事实修复并针对受影响范围复验，最终证据引用一致源码/锁/迁移/产物身份；不为“全绿”删除断言或缩小规格。
7. 更新状态和交付报告，区分代码实现、实际运行结果、规格覆盖及遗留问题；全部必要条件成立才写“基座及业务验收完成”。

## 8. 用例资产与责任映射

下表是编写/适配任务，所有未来结果为未运行；不是现有测试已经满足新要求的声明。S 编号是 V/A 的故障窗口细化，不取代原 112 项。

| 工作包          | 优先检查的现有用例入口                                                                                                                                                                      | 必须补齐的覆盖                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| P02/P03         | tests/v01-v16-dependencies-packages-config.test.ts                                                                                                                                          | 本地内核/资源、成熟 Profile、未知版本与冲突、新旧元数据、独立闭包       |
| P04/P07         | tests/v17-v34-mount-registration-scope-updates.test.ts；v35-v60-tools-models-context-agent.test.ts；v39-v59-tools-pipeline-agent-lifecycle.test.ts                                          | registry/owner、控制动作、真实候选保旧、volatile 与 effective           |
| P04/P06         | tests/v43-v50-model-provider-local-http.test.ts；dsh-f04-stream-result-replay.test.ts                                                                                                       | 流增量/终局/usage/取消及回执重放保持，不重新请求 provider               |
| P05/P06         | tests/dsh-f02-run-claim-exclusivity.pg.test.ts；dsh-f02-input-settlement-order.test.ts；dsh-f03-holder-fence.test.ts                                                                        | 真实 PG 原子输入确认、冲突/顺序、初始化失租、独立 Session、接管后迟到写 |
| P08/P09/P11—P15 | tests/v61-v100-persistence-business-admin.test.ts；v90-mcp-dynamic-sync.test.ts；现有 graph/production-execution-wiring 系列                                                                | 真入口、多进程、schema/归档迁移、工作流节点/恢复、完整业务结果          |
| P15/P16         | 拟新增 tests/runtime-input-acceptance.pg.test.ts、runtime-candidate-reconcile.pg.test.ts、runtime-independence.test.ts、runtime-upgrade.pg.test.ts、runtime-workflow-integration.pg.test.ts | S01—S09 与 A01—A12 的实际断言；已有文件若足够则扩展，不为命名重复造测试 |

每个用例的负责人跟随对应 P 包；跨包故障场景由整合负责人汇总。文件名仍带 dsh 的历史测试可暂保留以追溯，测试代码的上游运行时引用必须替换；最终是否改名不影响覆盖判定。

## 9. 分工边界与交付模板

推荐按职责分工：核心契约/服务、持久化/迁移、宿主/发布、业务接入、最终整合。人员可一人多责；本计划不假定新增多少智能体，也不承诺未经估算的日期。

共享的根 package/lock/tsconfig、harness/index.ts、apps/api/app.ts、迁移编号、当前状态总账由一名整合负责人协调合入。其他研发者交付局部变更和精确接线清单，不能互相覆盖整个文件。只有代码就绪且接口稳定的任务可以重叠推进，不能用并行拆分绕过 P10 核心门槛。

每包交付填写：

- P/K/C/B/F 编号，责任人和基于何份源码快照。
- 实际变更文件/符号、采用源码及许可、保留/删除/替换项。
- 生产入口到真实消费者的调用链，公开类型及默认 adapter。
- 成功、失败、取消、崩溃、失租、接管、释放/恢复的责任与事务边界。
- 数据/事件版本、旧记录/发布处理、权限与不可变身份保持方式。
- 对应 V/A/S、已编写用例/断言/fixture、尚未运行和明确未覆盖项。
- 状态只选未实现/部分实现/实现待统一验证/验证通过；最后一种只在 P16 有证据后填写。

## 10. 最短完成路径与阻塞判断

主关键路径是 **P01 → P05/P04 → P06 → P10 → P11/P14 → P15 → P16**；P02/P03/P07/P08/P09 也是 P10 的必需输入，任何一项未完成都会阻塞核心签收。优先解决持久输入、单一驱动、候选切换与内核整批替换，能减少后续业务返工。

以下情况立即保持任务未完成并给出具体修复：需要恢复另一套 DSH 包才能编译/运行；核心接口只有空声明；输入确认不含有效 fence；候选失败破坏旧实例；工作流仍只落 pending；迁移需篡改历史 SQL；业务结果只能经旧执行器获得。不得把这些情况改写成“可接受边界”。

本计划已经给出研发排序与责任，下一次研发从 P01 的符号清单开始，以已有实现为基础完成 P01—P10，再做业务。当前仍是**核心未完成、业务未完成、统一验证未开始**。
