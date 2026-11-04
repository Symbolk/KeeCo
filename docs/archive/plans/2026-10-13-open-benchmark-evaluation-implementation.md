# 开放基准评价首版：KeeCo 接入与能力补齐

日期：2026-10-13。状态：基于当前工作区源码核对的实施清单，尚未实现或运行真实基准。规范见[评价协议 v0.1](../evaluations/open-benchmarks-v0.1/README.md)。此前[开放评价体系设计](2026-10-13-open-agent-skill-evaluation-design.md)中的自建任务与完整跨宿主矩阵不再是首版要求。

## 1. 实施结论

**把开放基准评价内嵌到现有四个创建／优化 Cordis 插件中，由共享宿主端口提供评价能力。** 用户在原会话完成创建、执行、评价、反馈、修复／择优和确认；不要求导出资产、去外部运行再导入报告。

Skill 路径：Skill Creator／Optimizer → 冻结草稿或原版／候选 → 共享评价端口 → SkillsBench 适配器 → KeeCo 承载 Agent 实际加载 Skill → 原生评分 → 开发反馈回到同一优化插件 → 最终证据与确认。完整资产的物化、目录映射和摘要验证均为后台内部步骤。

Agent 路径：Agent Creator／Optimizer → 冻结图、模型、工具和依赖 Skill → 同一评价端口 → Terminal-Bench／匹配任务适配器 → KeeCo 实际 runtime 与任务容器 → 原生评分 → 同一父任务的反馈与采用。不能将工具任务简化成一轮文本回答，也不能用另一个 Agent 代跑后记为 KeeCo 成绩。

该入口首先服务有终端职责的 Agent。专业文档／研究 Agent 可在同一证据协议下使用 SkillsBench 中职责相符的现成任务；不要求所有目录 Agent 参加同一终端总榜，也不因此开发新题库。

首版交付必须包含现有插件闭环与原会话卡片接入。内部脚本／CLI 可用于维护与复现，不能替代用户路径。暂不建设排行榜网站、认证组织或新的用户评测入口。

## 2. 已有实现与缺口

“已有”表示本轮在源码或验收记录中看到相应机制，不表示已在开放基准环境验证。文件定位以本轮工作区内容为准。

| 能力 | 当前依据 | 可复用部分 | 首版必须补齐 |
| --- | --- | --- | --- |
| Cordis 插件贡献 | [Agent Optimizer](../../packages/development-runtime/agent-optimizer/src/index.ts)、[Skill Creator](../../packages/development-runtime/skill-creator/src/index.ts)及其对应插件 | 向 optimizationRegistry／creatorRegistry 注册独立策略与能力 | 四插件共用宿主评价端口；保留策略独立、版本固定与停用校验，不复制四套基准执行器 |
| 优化任务、预算与取消 | [优化运行层](../../packages/development-runtime/optimization-runtime/src/service.ts) | IO 前记录意图、token 预留、取消、未知效果不自动重放 | 将 benchmark evaluation/trial 作为父任务子执行，接入 evaluate → propose → select → final → review；统一预算与取消 |
| 创建与自动修复 | [CreatorService](../../packages/development-runtime/creator-runtime/src/service.ts)、[CreatorPlatform](../../packages/execution-plane/src/creator-platform.ts) | testArtifact 冻结与测试、repair 调用已绑定优化器、修订使依赖证据失效 | 增加基准开发／最终阶段；开发失败进入 repair，最终结果不得进入 propose；确认摘要绑定评价计划和证据 |
| Agent 评测执行 | [optimization-platform.ts](../../packages/execution-plane/src/optimization-platform.ts) 的 `requireGraph`、`execute` | 固定 Agent 与依赖、GraphDriver 执行受限图 | 该入口拒绝工具、沙箱、工作流和多 AgentStep，不能直接跑 Terminal-Bench；新增真实运行入口的适配 |
| 正式 Agent 运行机制 | [run-orchestrator.ts](../../packages/execution-plane/src/harness/run-orchestrator.ts)、[native-tool-bridge.ts](../../packages/execution-plane/src/harness/native-tool-bridge.ts) | 单运行路径选择、冻结 publication、工具调用回执及取消 | 提供无 UI、无个人历史的基准会话入口；确定并记录真实 runtime 路径，不允许实验中静默切换 |
| 终端与文件操作 | [project-process-tools.ts](../../packages/execution-plane/src/project-process-tools.ts) | 命令调用、终止、输出、文件变化事实 | 当前围绕会话所属项目及权威文件树；不能直接假定它会操作 Harbor 容器。增加受信任务环境绑定，确保文件、命令、服务均在该容器 |
| Skill 资产身份 | [manifest.ts](../../packages/skills/src/manifest.ts)、[publication.ts](../../packages/skills/src/publication.ts) | v1 内联／v2 资产闭包、文件摘要、版本与撤销检查 | 由领域所有者将冻结草稿／修订物化到任务环境，保留字节、依赖和路径；无用户手工导出步骤 |
| Skill 评测执行 | [optimization-platform.ts](../../packages/execution-plane/src/optimization-platform.ts) 的 Skill `capture`／`execute` | 内联指令对照 | 当前明确拒绝 assets/pluginKeys，执行为指令＋单次模型调用；补齐 KeeCo 候选的真实加载／工具执行。暂不支持的资产不得借外部宿主成绩冒充闭环完成 |
| 评分 | [内部 checks](../../packages/skills/src/optimization/types.ts)、[checkOutput](../../packages/skills/src/optimization/service.ts) | 文本、JSON 等内部回归检查 | 接收上游 verifier、原生 reward、日志与聚合结果；不能用 contains/exact 等文本检查替代实际文件或状态验收 |
| 创建检查与证据契约 | [creator-candidate-tests.ts](../../packages/execution-plane/src/creator-candidate-tests.ts)、[CreatorDomain](../../packages/development-runtime/creator-runtime/src/types.ts) | 需求样例、真实研究回执、现有发布门槛 | 保留需求验收证据，另存类型化基准证据并共同挂接候选；不能将基准结果塞成 examples 来绕过现有数量和摘要校验 |
| 版本与环境指纹 | [OptimizationEvidence](../../packages/development-runtime/optimization-runtime/src/types.ts)、[service.ts](../../packages/development-runtime/optimization-runtime/src/service.ts) | baseline、suite、model、scorer 摘要 | 当前 `environmentDigest` 不含完整镜像、工具、硬件、预算和宿主代码；增加完整实验锁与变化检测 |
| 模型身份和用量 | [model-gateway/dispatch.ts](../../packages/model-gateway/src/dispatch.ts)、[native-model-receipt.ts](../../packages/execution-plane/src/harness/native-model-receipt.ts) | 模型路由语义摘要、用量分项、回执恢复 | 路由摘要不能证明供应商权重未变；记录可见版本与未知项，计入工具／环境成本和诊断费用，冻结计价来源 |
| 原始证据 | [OptimizationTrial](../../packages/development-runtime/optimization-runtime/src/types.ts) | case、repeat、通过状态、`outputDigest`、token 和时延 | 新增原始产物与 verifier 引用、父任务／候选／用途、脱敏开发反馈、自动报告；导出仅用于复核 |
| 统计与采用政策 | [优化最终门槛](../../packages/development-runtime/optimization-runtime/src/service.ts) | 配对、开发择优与最终 gate | 原生评分与插件采用政策分开版本化；基准没有显著增益仍可记录。不能把现有 gate 当榜单评分，也不能为采用擅自放宽旧政策 |
| 最终评价使用账本 | [claimHoldout](../../packages/development-runtime/optimization-runtime/src/store.ts) | 内容摘要、持久化一次使用，防更名重用 | 扩展到基准 task／verifier 指纹、父任务与资产谱系，并贯穿 Creator；已暴露最终任务不能再次称为未用于调优 |
| 评价模块 | [packages/evaluation](../../packages/evaluation/package.json) | 已有包名可供后续架构决策参考 | 本轮目录仅见 package.json、tsconfig.json，未见 src；不能认为已有通用评价服务，更不能先让其他模块依赖不存在的导出 |
| 隔离与清理 | [acceptance 入口](../../scripts/acceptance/README.md) | TEST 临时 schema、独立附件与 cookie 的既有模式 | 基准容器、凭据、网络、日志与产物也纳入生命周期；异常退出后可清理，不接日常共享库 |

当前资产格式还有文件数、大小、类型和路径约束。首版先检查基准与候选 Skill 的兼容性；不支持的资产如实登记，不截断、不丢脚本后声称完整执行。确需扩展资产模型时另做明确变更，不为跑通题目全局放宽限制。

## 3. Cordis 装配与共享评价端口

以下是待实现的契约，不是当前已有 API。建议将中立类型和证据模型放入 `packages/evaluation`，宿主装配与实际执行桥接放在 execution-plane；运行层只依赖中立端口，不直接依赖 BenchFlow／Harbor。落点需遵守仓库依赖边界。

```text
agent-creator / skill-creator ── creatorRegistry ── creator-runtime ──┐
                                                                  ├─ EvaluationPort
agent-optimizer / skill-optimizer ─ optimizationRegistry ─ runtime ─┘
                                                                       │
                                                    BenchmarkRegistry
                                                                       │
                                         bench-skillsbench / bench-terminalbench 插件
                                                                       │
                                             KeeCo 实际执行 + 上游隔离环境／评分器
                                                                       │
                                             父任务证据 + 仅开发反馈 + 确认卡
```

每种 bench 独立实现为 Cordis 插件，向共享 `BenchmarkRegistry` 注册版本化 `BenchmarkContribution`。首版分别提供 `bench-skillsbench`、`bench-terminalbench`；BenchFlow／Harbor SDK 与上游适配代码封装在各自插件内。共享评价服务通过注册表调用 bench，四个创建／优化插件不按基准名称写分支。

共享评价服务和注册表作为 Cordis service 装配，不增加用户必须操作的独立评测入口。现有插件继续提供创建／优化策略，宿主在 `creator-platform.ts` 和 `optimization-platform.ts` 注入评价端口。所有新名称与接口均为设计，尚未创建对应实现包。

### 3.1 Bench 插件契约与扩展方式

| 层 | 负责 | 不负责 |
| --- | --- | --- |
| Creator／Optimizer 插件 | 创建与修改策略、候选生成、消费开发反馈 | 基准 SDK、任务解析、原生评分器 |
| 共享评价服务 | 父任务归属、计划、预算、调度、取消、证据、反馈隔离、采用政策校验 | 为某一基准专门改题或改分 |
| `BenchmarkRegistry` | 注册、能力发现、精确版本解析、启停与恢复 | 决定是否发布／采用候选 |
| 每种 bench 的 Cordis 插件 | 上游任务、环境与执行器适配、原生 verifier、结果解释和原生聚合 | 改写候选、自动加预算、绕过模型治理、自行发布资产 |
| 共享 KeeCo 执行桥接 | 冻结候选实际运行、受限工具和环境绑定、可信回执 | 根据基准答案替候选解题 |

建议首版 `BenchmarkContribution` 至少声明下列内容：

| 契约 | 最小内容 |
| --- | --- |
| `descriptor` | 稳定基准 key、名称、协议版本、支持的 Agent／Skill 轨道、任务领域、所需工具／环境能力、支持的评价用途、配置 schema、原生指标名／范围／方向、许可来源 |
| `pin` | 插件版本、代码／贡献／配置摘要，以及可恢复的代码和依赖引用；不是只有一个版本字符串 |
| `resolve` | 在固定上游版本与配置下解析任务、环境、评分器和数据，返回不可变锁及适用限制；不能按已观察成绩选题 |
| `preflight` | 检查环境、资产兼容、资源与许可条件，返回支持／缺失及预算估计；不承担任务求解 |
| `executeTrial` | 消费已冻结 trial、受限预算句柄、宿主 RunnerBridge、取消信号和进度端口，驱动上游执行器并产生原生记录；候选必须由宿主桥接执行 |
| `collect` | 按持久执行引用核对状态、取回原始产物和 verifier 结果，返回统一证据及来源；恢复时不自动重放未知效果 |
| `aggregate` | 按冻结的原生规则聚合 trial，保留指标名、范围、单位和未完成项；不输出通用“允许采用”决定 |
| `cancel` / `dispose` | 停止本插件拥有的子执行、归档必要记录并清理；幂等，不能删除其他任务资源 |

`executeTrial` 可以使用受控子进程和容器；跨进程记录必须包含可恢复的执行引用，而非仅内存对象。每个插件返回统一 trial 契约，原生差异放在带命名空间的扩展字段；无法无损映射时明确报不支持，不丢字段假装兼容。

注册方式沿用当前 registry 插件风格：贡献插件 `inject: ['benchmarkRegistry']`，在 `ctx.effect` 内注册并返回 disposer；共享注册表由独立宿主服务提供。基准 key 是目录业务别名，不是 KeeCo 数据实体 ID。数据库中的注册、计划、执行与证据实体仍由后端分配 UUID v7。

注册表须以插件所有者和 pin 区分版本，拒绝冲突注册；旧版本 disposer 不能移除后来生效的注册。新任务按明确策略选择固定版本或当前生效版本，任务启动后锁定插件代码、配置、数据和评分器。更新不要求用户移除再选；停用／撤销拒绝新增评价与后续受限操作，活动子执行按取消与证据保全流程收敛。取消、核对和清理属于受限收尾，不能借此继续求解。

旧版本要能从可信代码／依赖归档恢复；缺失时报告版本不可恢复，不换新版重跑。**插件版本、基准任务集版本、上游执行器版本是三个不同维度，都需进入证据。** 卸载插件不删除已有成绩和证据，但可能使重新运行不可用，应如实标记。

未来新增 bench 的步骤为：新建插件 → 声明能力与配置 → 实现贡献契约 → 使用上游 oracle／错误样例校准 → 通过注册与版本恢复验收 → 安装启用。共享服务发现后即可为适用任务提供计划，既有计划不自动添加新基准。正常扩展不修改四个创建／优化插件；若新基准需要尚无的 GUI、用户模拟或 GPU 执行能力，则补齐相应宿主能力并声明要求，不能仅靠安装插件宣称已支持。

默认允许选择多个 bench，但分别保存计划、预算、反馈和原生分数；不自动跨量纲平均，也不由 bench 插件裁定采用政策。首版的实际任务仍先选择一个匹配基准完成闭环，避免扩展设计迫使每次创建运行所有已安装基准。

| 端口职责 | 输入 → 输出 | 信任与生命周期 |
| --- | --- | --- |
| `resolvePlan` | 资产职责、可用执行能力、父任务预算 → 可用基准、开发／最终任务、对照、采用政策及版本锁 | 宿主验证并固定；模型只能建议匹配，不可自行改评分器 |
| `evaluate` | 父任务、冻结候选、计划、purpose、对照绑定、取消信号、预算预留 → 持久子执行与证据引用 | 先记录再 IO；可异步运行，归原任务拥有；不能直接发布资产 |
| `developmentFeedback` | 开发证据引用 → 有限的失败诊断与成本差异 | 严格拒绝 final 证据；不输出 oracle／隐藏答案 |
| `readProgress` / `cancel` | 父任务授权上下文 → 进度或子执行取消 | 不跨用户／会话泄漏；模型、工具与容器共同终止 |
| `verifyEvidence` | 候选／依赖摘要、计划、证据 → 完整性与适用性判断 | 确认发布／采用前复核；旧证据不能套新候选 |

评价子执行再使用内部的 `prepare → execute → collect → dispose` 桥接：由领域所有者物化候选，按基准规则创建独立初态，调用实际 runtime，采集产物与原生 verifier，保存后清理。测试草稿不应为了运行先发布、准入并安装到个人正式资源；需要增加受限的冻结候选运行能力，而非绕过领域授权。

环境绑定由受信控制器分配，模型不能选择任意宿主路径或其他 trial。Harbor／BenchFlow 子进程只是这个服务的执行方式；它们的实际 SDK 接口按版本锁适配，不承担父任务的产品状态。隔离的子会话不要求用户切换会话或工作空间。

### 3.2 现有代码的具体接入点

| 位置 | 应改动什么 | 保留什么 |
| --- | --- | --- |
| `CreatorServiceOptions`、`CreatorJob`、`CreatorArtifact` | 加评价端口、冻结计划、子执行引用、开发／最终证据与阶段；不要覆盖原 examples evidence | 领域 freeze、需求样例、依赖顺序与原确认入口 |
| `CreatorService.testArtifact` 与创建测试编排 | 需求测试后执行基准开发评价；阶段完成才能汇总；依赖变化使相关评价失效 | 当前候选摘要与需求测试数量校验继续有效 |
| `CreatorService.repair`、`CreatorOptimizationPort.propose`、`creator-platform.ts` | 把宿主过滤后的基准开发诊断传给已绑定优化策略；修复后复测受影响证据 | 原修复次数、作用范围及不可自动发布边界；最终评价不进入 repair |
| `OptimizationPorts`、suite 类型、`OptimizationObservation` | 支持类型化的 inline 与 open-benchmark 来源；增加批量评价证据与结构化开发诊断 | 不把开放任务挤进 `{prompt, checks}` 文本契约；旧任务维持旧解释 |
| `OptimizationService` 的 evaluate／择优／最终 gate | 使用同一评价端口运行原版与候选；开发择优后再执行最终评价，分别判断原生分与采用政策 | 无确认不采用，未知效果不重放，关键用户要求不能被基准平均分抵消 |
| 确认摘要、后端读取和会话投影 | 加计划、候选与依赖、最终证据摘要；显示当前基准、阶段、变化、成本和未覆盖项 | 前端不生成 ID，模型视图不暴露 final 题目或诊断；依赖共享 UI 组件 |
| 插件与适配器版本绑定 | 任务启动固定评价器／适配器版本；新任务可跟随新生效版本 | 不要求重选插件；运行中停用／撤销仍实时检查 |
| BenchmarkRegistry 与 bench 贡献插件 | 参照现有 RegistryHost／ctx.effect 模式新增基准注册表，首版两个独立 bench 包；运行层仅通过 EvaluationPort 发现与调用 | 基准扩展不侵入四插件策略；上游执行器代码留在对应 bench 插件 |

首版可以保持优化策略只修改指令。执行评价支持完整资产，不等于同时开放策略改脚本、工具、模型和执行图；后者需要单独版本化的允许变更范围。程序应验证候选差异，而非仅依靠提示词要求策略守规。

### 3.3 预算、长任务与恢复

现有 Creator 自动修复预算为短时、有限调用，不能直接承担完整开放基准。将提案、需求测试、开发评价、最终评价作为父计划内的不同预算项，在已授权总额内分配；初版使用固定开发子集，不擅自扩大总预算。既有任务未绑定评价计划时继续使用原语义，不热更新后偷偷增加调用。

通过一次性调用关联与统一用量账本防止父／子重复结算。未知用量保留预留值；调用、工具、评分和容器成本分类记录。子任务只有受限预算句柄，不能自行再申请不受父任务约束的无限预算。

长时间执行需要异步子执行与持久进度：父任务先 checkpoint，再派发，按 lease／fence 接收结果；不能长时间持有父任务数据库锁并让子执行回调等待同一锁。进程重启先查询已持久回执与运行状态，不能因没有内存 Future 就重跑。取消向全部子执行传播；热更新固定执行绑定，未知外部效果只核对回执。

## 4. 按闭环交付的实施顺序

### M0：共享契约与上游校准

产物：EvaluationPort、BenchmarkRegistry／贡献契约、类型化证据／开发反馈、父任务计划和版本锁、至少一个独立 bench Cordis 插件的校准记录；随后在同一契约下接入第二个 bench 验证可扩展性。

先固定任务来源、执行器、镜像和评分器；按能力匹配已有任务，oracle 与错误产物校准。确定哪些任务用于开发、哪些留作本轮最终评价，记录公开数据暴露限制。当前没有实际版本锁与运行结果，不能伪造 commit 或宣称校准完成。

验收：计划不能被提案修改；final 证据无法通过开发反馈接口读取；父预算、候选与证据关系可验证。可以使用确定性工程替身验证协议，但不出能力成绩。

### M1：先完成 Skill 创建／优化的纵向闭环

1. 在 Skill Creator 中冻结草稿，并由 KeeCo 承载 Agent 在基准环境运行，无手工导出／导入。
2. 需求检查与开发基准证据共同回到父任务；开发失败调用已绑定 Skill Optimizer；修改后重新冻结和评价。
3. 在独立 Skill Optimizer 中完成原版／候选对照、开发择优与一次最终评价；S0 提供增量参照。
4. 原会话展示进度、预算和结论，确认采用绑定确切候选与证据；没有增益时保留原版。

验收：完整循环由插件发起并收敛，开发失败确实影响下一轮提案，final 不影响下一轮提案；原生评分能回溯到真实文件和工具效果。未支持的资产明确失败或未覆盖，不能外包给其他宿主假装闭环完成。

### M2：复用评价能力接入 Agent 创建／优化

1. 冻结 Agent 图、模型、工具与子 Skill，允许受限候选在真实 runtime 中运行，不预先发布正式资源。
2. 终端职责映射 Terminal-Bench，专业职责映射相符开放任务；所有命令／文件副作用进入指定环境。
3. Agent Creator 的开发失败进入现有修复；Agent Optimizer 同 runtime 比较原版／候选。
4. 修复子 Skill 后使上层 Agent 的关联证据和确认失效，按依赖拓扑复测；不得沿用旧子 Skill 成绩。

验收：用户不需要额外评测命令或离开会话；同一共享端口支撑四插件，领域职责不混合；取消、预算、最终 gate 与人工确认均成立。

### M3：证据复核与可选外部参照

从子执行自动产出可重评分、重算的证据包；在原资产详情／会话中查看或按需导出。最后增加参考 Agent、上游参考 Skill 和第三方重跑，作为同一评价计划的可选比较／复核，不能把它们设为日常每轮优化的必需步骤。

验收：开发／最终／参考证据来源清楚，公开结果标明调优暴露、任务子集和扩展协议。报告生成不自动触发对外上传、资产发布或付费预算扩张。

## 5. 首批工程验证用例

这些是适配与协议验收，不是新建能力题库：

| 检查 | 预期 |
| --- | --- |
| 候选物化前后摘要与目录比对 | 完整闭包一致，未丢弃脚本、引用文件或版本约束，无需用户导出 |
| Creator 开发失败与自动修复 | 诊断进入已绑定优化插件，形成新候选并复测；原始失败与费用保留 |
| Optimizer 开发择优与最终评价 | 原版／候选配对，final 结果不进入本轮 propose；无法靠新会话重置暴露记录 |
| 子 Skill 修订与确认卡 | 父 Agent 旧证据和旧确认失效，依赖重测后才生成新确认 |
| 父任务取消、预算与进程恢复 | 子执行共同取消、不重复计费；重启核对回执，不重复执行未知效果 |
| Cordis 插件热更新／停用 | 已启动任务保持原评价绑定；撤销或停用及时拒绝继续；用户不需移除重选 |
| 安装第二种 bench | 注册后通过同一端口完成发现、执行和证据处理，无需修改四个创建／优化插件 |
| bench 同名注册／旧 disposer／缺失归档 | 冲突被拒绝，旧 disposer 不删除新版；不能恢复时明确停止，不静默换版本 |
| S0 与 Sref 的环境差分 | 除声明的 Skill 暴露及其使用效果外，初态和权限一致；S0 没有隐藏副本 |
| 基准容器写入与回读 | 文件及进程存在于本 trial 环境；宿主与其他 trial 不受影响 |
| 上游 oracle／错误产物评分 | 使用原 verifier 得到预期校准结果 |
| 真实任务失败后聚合 | 失败留在分母和日志；不能自动择优重跑 |
| 基础设施故障及未知调用效果 | 分类明确、费用保留、按政策补跑；未知效果不自动重放 |
| 实验中模型／工具／资产改变 | 记录漂移并禁止同条件比较，不偷偷套用新版本 |
| 删除产物、修改 reward 或漏掉一组 | 包校验失败／报告不完整，不能靠摘要字段继续出具 |
| 导出包含凭据或受限内容 | 脱敏或受控保留，并重新生成包摘要；公开报告不包含秘密 |
| 从证据包重评分与重算 | 与原报告一致；变化必须产生有来源的新报告 |
| 退出或异常清理 | TEST schema、容器、cookie 和临时附件清理，已核验证据留存 |

测试应覆盖这些实际边界，不为文档字段或实现细节机械复制测试。真实付费模型的对照实验与确定性工程验收分开统计。

## 6. 首版明确暂缓的能力

- 自建 60 题与独立能力评分器；首版只选择、固定和接入开放任务。
- 同时接入所有 Agent 基准；缺少对应产品能力时先注明范围。
- 大规模跨模型／跨宿主矩阵、对 Creator 算法本身的跨系统排名、自然技能商店路由评价；Creator 产物的基准评价与自动修复属于本次必做闭环。
- 通用安全认证与复杂治理委员会；现有权限与隔离仍是执行要求，不折算为基准能力分。
- 将基准分直接作为自动发布或自动替换用户版本的条件；现有真人采用边界保留。
- 把来源公开的任务自动改名为私有 holdout，或用对同一测试集反复优化后的分数声称独立泛化。

## 7. 可交付结果与进度判断

首版完成意味着：**现有 Agent／Skill 创建与优化四插件均能在原任务中调用开放基准、消费开发反馈、完成有界修复／择优、进行最终评价并生成绑定确切候选的确认和证据**。只把资产导出后在外部跑出两份报告，不算完成。无收益时保留原版、未覆盖时明确说明，也是正确收敛结果。

当前本轮完成的是规范与实现核对，没有安装／运行外部执行器、使用模型预算或改动运行服务。源码核对显示有可复用的资产、运行、工具、预算与回执基础，但开放基准适配仍有实际工程工作，不能描述成“配置一个题库即可上线”。

排期应在 M0 的版本与环境兼容检查后估计：主要不确定性是任务容器绑定、冻结候选的完整执行、现有长任务状态与预算接入。先完成一个真实的 Skill 纵向闭环，再复用到 Agent，避免先投入与原插件脱节的独立评测产品。
