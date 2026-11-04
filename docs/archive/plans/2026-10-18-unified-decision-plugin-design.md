# 统一 ctx.decision 决策插件设计与首期实现

后续设计入口：[2026-10-19 决策插件架构与模块边界](2026-10-19-decision-plugin-architecture.md)。本文保留首期实现事实；通用完成/恢复入口、账号偏好和新插件契约将按后续提案演进，尚未因文档更新而修改运行代码。

日期：2026-10-18。状态：统一接口、插件、会话持久化、两个原生循环决策点已实现；personal-local / SQLite 的人工闭环已接通；训练与 Jev 传输适配仍为扩展设计。基于当前工作区（含未提交代码）。

## 目标与范围

Agent Loop 保留“思考、决策、执行”三个核心环节。通过 Cordis 的 `ctx.decision` 在明确边界发起结构化决策，支持人工、可训练模型、通用 LLM 和专用决策模型（如 Jev）。确定性规则作为基础提供者及迁移基线。

本次交付基础设施与两个决策点，默认规则提供者保持既有完成/失败行为。未改变运行配置、调用外部模型、导出个人数据或创建训练任务。

## 首期实现状态

- `packages/harness/src/runtime/decision.ts`：统一类型与 `DecisionService`，通过 Cordis 所有权注册决策点、提供者和策略；提供者卸载会取消正在进行的推理。策略覆盖按生命周期栈恢复，不会复活已卸载配置。
- `SessionDecisionStore` 复用会话日志的 `decision/bound`、`decision/requested`、`decision/resolved`、`decision/applied` 事件与 `decisions` checkpoint。SQLite 沿用已有 session persistence、单写者和写入栅栏，不新增并行的裁决表。PG 路径复用同一日志协议，但本次未做 PG 集成验收。
- 首次 turn 开始前一次性封存当时注册的全部决策点及策略版本；同一会话之后保持绑定，新会话采用当前生效策略。提供者版本必须仍可用；卸载后不重选另一个版本。模型元数据记录在请求中，版本内容必须不可变。
- 同一会话内以 point + occurrence 幂等，校验输入、候选与绑定的摘要。请求落盘后才调用提供者，裁决落盘后才消费；超时、取消、非法候选、非法分布、弃权与未决均有明确状态。机器决策中断后只有请求没有结果时记录 `decision_outcome_unknown`，不重发推理。人工决策可按同一 ID 重读持久收件箱；已保存但尚未采用的答复在恢复时再次校验。
- `packages/harness/src/runtime/decision-loop.ts`：完成点支持 `complete / continue / block`；工具失败支持 `replan / block`；模型失败支持 `propagate / block`，仅宿主既有重试策略许可时增加 `retry`。自定义策略的继续/重试次数受限，默认规则保留宿主重试预算。决策不会重复工具执行或创造权限。
- 实际循环与原生完成/工具凭据恢复使用相同边界。恢复期间由工厂提供受当前写者栅栏保护的持久化 checkpoint；会话尚未发布也必须先落盘再推理。恢复失败可留下已证明的修复后缀和裁决事实，供下一次恢复复用。
- `shadow` 记录建议但不应用；正常 provider 失败、超时或弃权也只观察。配置/版本不可用或存储故障仍会显式阻塞，不能承诺在基础设施故障时完全无影响。
- `HumanDecisionProvider`、`LearnedDecisionProvider`、`LlmDecisionProvider`、`JevDecisionProvider` 与 `DecisionFeedback` 为扩展契约。personal-local / SQLite 已实现人工答复 API/鉴权/UI/持久等待及自动唤醒，详见文末进展链接。训练流水线、反馈持久化和外部 Jev 调用尚未实现；其他宿主仍只有扩展契约。
- 提供者得到最多 16 条、64 KB 的循环证据及遗漏计数；这是判断输入，不是可信验收结论。默认规则只保持当前行为，不宣称已经具备语义质量判断能力。

接口用法（当前 API）：

```ts
// 在 inject: ['decision'] 的受信 Cordis 插件 apply(ctx) 中：
ctx.decision.registerProvider(provider);
ctx.decision.configure('agent.turn.complete', {
  version: 'policy-v1',
  provider: { id: provider.id, version: provider.version },
  mode: 'shadow',
  timeoutMs: 5_000,
  maxContinuations: 2
});

// 调用者必须拥有这个 session；候选来自受信业务逻辑。
const record = await ctx.decision.evaluate(
  session,
  {
    point: 'agent.turn.complete',
    occurrence: `turn:${turn}:step:${step}:complete`,
    turn,
    step,
    state: { fallback: 'complete', facts: completionFacts },
    candidates: ['complete', 'continue', 'block']
  },
  signal
);
// record.outcome 是建议/状态；业务控制事实提交后再 markApplied。
// 原生循环已经通过共享 helper 处理此流程。
```

`applied` 表示调用者采用了该控制决定，并引用此前的事件序号；不表示工具副作用 exactly-once。`pending` 没有通用 resolve 接口，避免在缺少应答鉴权与恢复协议时误开放人工放行。

## 实施前已有机制与集成证据

- `packages/harness/src/runtime/agent-loop.ts`：`preStep` 组装上下文；`step` 调模型、抽取 tool-call 并调度；没有工具调用时返回 completed；`agent/turn-stopping` 支持在关闭前补充下一步输入。
- `packages/harness/src/runtime/tools.ts`：工具经过 pre-execute、独立宿主审批、单调拒绝 guard，再 dispatch。
- `packages/execution-plane/src/harness/runs.ts`：执行绑定、单写者租约、调用意图、凭据、恢复和计划进度约束。
- `packages/execution-plane/src/agent-run-plugin.ts`：已有 Cordis Service/Plugin 的宿主模式；`agentDriver` 是旧驱动策略接口，不是通用决策服务。
- `packages/plugin-platform/src/run-tool-approvals-sqlite.ts`：已有持久化人工工具审批，支持摘要匹配、幂等、过期和恢复；不能直接等同于通用任意决策等待。
- `packages/model-gateway/src/operations.ts`：按协议执行模型操作的治理入口，可扩展决策协议；当前未找到 Jev 适配器。
- `packages/plugin-platform/src/run-ledger-sqlite.ts`：结算检查调用凭据与待处理输入；新增决策等待需要纳入结算阻断条件。

## 目标设计与后续扩展（未全部实现）

下文保留完整设计目标；实现范围以上述首期状态为准。

### 方案选择 / ADR

| 方案                                            | 收益                                                 | 代价                                     | 建议           |
| ----------------------------------------------- | ---------------------------------------------------- | ---------------------------------------- | -------------- |
| 每个 hook 独立接人工/ML/LLM                     | 接入快                                               | 版本、等待、记录、升级策略重复且不一致   | 不作为长期结构 |
| 统一 Decision Service + 提供者插件 + 薄循环适配 | 决策语义、生命周期、反馈统一，保留现有循环与执行治理 | 需要新增持久决策协议                     | 推荐           |
| 将整个 Loop 改成一个可学习策略引擎              | 行动空间统一优化                                     | 训练数据、验证和迁移成本大，改变恢复语义 | 暂不做         |

核心职责：思考形成事实解释与候选动作；决策从合法候选中选择；执行产生真实结果；结果重新进入思考。决策服务不承担业务工具执行。

## 服务与提供者

`ctx.decision` 是一个服务，由核心插件负责生命周期。各提供者通过注册加入，不各自覆盖 Context 上的同名服务。建议拆分：

- `DecisionPoint`：定义问题、输入/输出 schema、候选集合规则、证据要求及允许的处理方式。
- `DecisionPolicy`：为某决策点绑定提供者、运行模式、期限、预算及明确的升级路径。
- `DecisionProvider`：人工、机器学习、LLM、Jev、确定性规则的适配实现。
- `DecisionRecord`：持久记录请求、尝试、裁决、执行采用及后续反馈。
- `DecisionStore`：端口与 SQLite 实现先行；PG 实现遵循相同语义。

提供者的能力分类：`human | learned | llm | specialized | rule`。产品可把 llm/specialized 合并展示为“模型决策”；技术协议分开。每个决策点独立绑定，不把整个 Agent 永久锁定为一种模式。

注册通过 Cordis 所有权作用域管理，卸载停止新调用并收敛进行中调用。新 Run 解析最新生效配置并封存具体策略、模型、特征和校准版本；既有 Run 不因更新而偷偷换版本。撤销、停用及资源授权仍在调用时重新校验。

当前 API 见首期实现状态；后续扩展仍遵守同一结构化候选与显式会话归属。

`occurrence` 来自受信运行时，不能让模型填写账号、Run 或授权身份。服务端分配 `decisionId`，使用 `@keeco/ids.newEntityId()`；决策点名、选项 key、摘要及幂等键是协议标识，不是实体 ID。

外层生命周期至少区分：

- `resolved`：已有经过 schema 与候选集校验的决策值。
- `pending`：等待人工或异步推理，有可恢复的 decisionId。
- `abstained`：信息不足或提供者不能判断，交给显式升级策略。
- `failed`：基础设施或协议失败，不得转成自动同意。
- `expired / cancelled / superseded`：过期、取消、输入已被新修订替代。

业务答案由决策点定义，不能把“拒绝动作”和“推理请求失败”混为一种结果。每个点使用具体 schema，禁止用任意 JSON 和自由文本直接驱动执行。

返回元数据包括提供者/模型/策略版本、候选摘要、状态修订、证据引用、可选概率分布与不确定性度量。人工回答没有概率，不伪造 confidence=1；LLM 自报把握度也不等于经过验证的正确率。

## 建议决策点与实际挂载位置

| 决策点                  | 问题与输出                                       | 挂载位置及限制                                                   |
| ----------------------- | ------------------------------------------------ | ---------------------------------------------------------------- |
| `agent.step.prepare`    | 直接继续、补充上下文、请求澄清、阻塞             | pre-step；不能在已有工具调用悬空时直接抛弃协议                   |
| `agent.action.select`   | 对已提出的合法行动方案执行、重规划、请求人工选择 | 模型响应后、工具调度前；需要新增显式边界，首期可只做观测         |
| `agent.failure.recover` | 有限重试、改方案、等待核对、阻塞                 | 模型/工具错误后；副作用未知时禁止自动重放                        |
| `agent.turn.complete`   | 交付、继续验证、继续执行、等待人工、阻塞         | turn-stopping；完成必须有验收证据                                |
| `agent.model.route`     | 在授权模型候选中选路由                           | 后续扩展，优先在 Run 绑定封存前；运行中不得直接改 sealed binding |

工具审批的“由谁作判断、如何记录”可通过决策服务适配，但法定/产品明确要求的人工审批必须锁定 human；模型只能给建议，不能代签。

现有 hook 并不支持上表全部控制动作：pre-step 的 reject 目前只代表 blocked；turn-stopping 主要通过 steer 继续。当前人工闭环通过 `waiting-decision` 回合原因和 `decision/settled` 事件实现类型化等待/恢复，不依赖一个 hook 的长 Promise；它尚不是覆盖上表所有决策点的通用等待产品。

模型已经提交 tool-call 时，重规划或拒绝必须给每个调用写入符合会话协议的拒绝/跳过结果，再进入下一步。不得删除已记录的模型消息，也不得悄悄替换其参数执行。后续若让模型提出多套候选方案，先定义独立的 proposal 契约，并与已提交 tool-call 区分。

硬边界始终保留：授权、参数、预算、已撤销资源、强制审批、执行绑定及取消信号。决策结果不创造权限。候选在决策前过滤、执行前再次验证，处理人工等待期间的授权变更。

## 持久化、人工等待与恢复

决策请求先记录再调用提供者；请求绑定状态修订、候选集摘要、策略版本及当前写者权威。幂等键由稳定 occurrence 与修订组成。记录决策已返回和决策已应用是两个不同事实。

人工路径：创建 pending 记录与可见交互卡片 → 记录 continuation/checkpoint → 释放执行槽位与可释放的运行资源 → 有权限的人提交答案 → CAS 校验状态/修订/期限 → 恢复时重新取得运行权威、校验授权 → 应用一次。

这要求拓展现有 bridge/orchestrator 的挂起与唤醒协议。明确决策等待应阻止 Run 被 idle 结算为成功；不能持有数据库事务或工具副作用执行锁等待人类回复。短推理也必须有超时、取消和总预算。

恢复只重用同一输入、候选、版本的已落盘结果。崩溃发生在外部响应返回但本地未记录时，不宣称 exactly-once 外部推理；使用供应方幂等能力或记录有界重试及潜在重复费用。业务动作必须另受原执行凭据和幂等边界控制。

原审批记录保留其权威，通过适配引用接入；不要另建一份也能修改审批状态的真相源。通用人工决策只新增自己缺失的记录与交互。人工应答者权限由后端校验，不能信任请求体中的 decidedBy。

## Jev 与模型网关

核实日期 2026-10-18。TypeSafe 官方文档说明 Jev 接收 state 和 typed questions；Choice 返回选项/概率/置信度，Score 返回等级及分布，Noul 返回命题概率。它适合有明确答案空间的判断。来源：[介绍](https://docs.typesafe.ai/introduction)、[Choice](https://docs.typesafe.ai/primitives/choice)。

建议映射为 KeeCo 中立的 choice/ordinal/boolean 任务，由 Jev adapter 编码与解码。先支持 choice，避免一开始制造过多通用抽象。题目独立且共享相同状态时可以批处理；有依赖的判断必须顺序执行。

新增决策模型协议与能力声明，通过现有模型目录、授权、密钥、计量和撤销机制调用。不要在 decision 插件里直接保存 API Key 或绕过 model-gateway，也不要把 Jev 伪装成聊天 completion。

Jev confidence 是从概率分布计算的统计量，不是该请求正确率的保证；不要和分类模型概率、LLM 自报置信度共用一个无差别阈值。每个决策点和模型版本分别验证、校准并配置阈值。来源：[Confidence](https://docs.typesafe.ai/confidence)。

决策模型自己的调用不能再次触发同一个模型路由决策，避免递归。其路由先绑定，调用计入当前任务的决策预算。外部模型不可用时，只沿配置好的且有权限的后备路径升级；个人本地默认不能因“低置信度”自动把上下文送云端。

## 可训练决策与反馈闭环

第一阶段采用监督学习，先选择输入和标签稳定的窄任务。建议比较逻辑回归基线与梯度提升树；需要语义的任务可评估嵌入特征加分类器，但嵌入调用的成本、数据外发和版本也必须计入。

训练和在线推理解耦：训练产物 → 离线评估 → 校准 → 影子运行 → 有限生效 → 监控与回滚。`ctx.decision` 只调用已发布的推理版本，不边执行真实任务边自动更新权重。首期不做强化学习或生产探索。

每个决策点建立自己的数据集契约：

- 决策当时可见的特征快照与 schema 版本，不混入执行后的信息。
- 候选集合与问题版本，保留候选顺序以便检验顺序敏感性。
- 提供者建议、实际采用的选择、人工修改及修改人/来源。
- 独立标签：事后验收、测试结果、回滚/重试、用户纠正、耗时与成本。
- 标明人工标签、LLM 弱标签和业务客观结果的来源与可信度，不把建议自动当真值。

离线数据按会话/用户和时间分组切分；单独保留校准集与最终测试集。评估错误完成率、漏检率、自动处理覆盖率、人工负担、延迟和成本，不能只看总体准确率。概率校准参考 [scikit-learn 官方文档](https://scikit-learn.org/stable/modules/generated/sklearn.calibration.CalibratedClassifierCV.html)。

只观察被执行动作的结果，不能因此声称未选择动作更差。影子运行检验一致性与延迟，不等同于完整因果效果验证。错误样本和分布漂移触发评估/回滚，不自动跨个人和企业合并训练数据。

个人先行：默认 SQLite 本地决策记录与本地推理；参考材料按当前账号与具体资源授权最小化取用。加入企业不共享全部个人记录；训练使用和云端调用分别明确授权。

## 首期交付顺序及验收

1. 核心类型、Cordis 服务、提供者注册、SQLite store、事件和版本封存。先用 rule provider 复现既有行为；未挂载服务的旧入口行为保持明确。原生循环为首期集成目标，旧 driver 后续使用薄适配，不能开启两套裁决。
2. `agent.turn.complete` 和 `agent.failure.recover` 先以 shadow 模式记录建议，不改变行为；同时补齐人工持久等待/恢复。选择这两个点是为直接改善提前结束和无效重试，避免每一步都额外推理。
3. human 与 LLM provider 接入；Jev 通过决策协议 adapter 接入。按单个决策点启用，保留强制人工约束。没有外部凭据时，本地核心仍可独立验收。
4. 收集有归属的有效标签，训练一个窄任务模型，评估/校准后先 shadow 再有限生效。推广 `agent.action.select` 前补齐候选方案与 tool-call 协议。

必须验证：

- 无企业、无云端凭据的个人闭环；企业资源撤权后等待中的决策不能放行。
- 人工等待后重启、重复回复、状态过期、用户取消、输入修订、写者交接与单次采用。
- provider 超时、畸形答案、非法候选、未知概率语义、升级次数耗尽及预算耗尽。
- 已提交工具调用被拒绝时，tool-result 完整且没有副作用。
- 未决决策不被结算成功；完成裁决不绕过失败的验收证据。
- ML 训练/评估分离、无未来特征泄漏、模型版本可回滚；新 Run 更新版本不需要用户重选插件。

运行验收使用隔离测试数据库和附件目录，不写日常共享数据。首期性能以各决策点的 P50/P95、额外费用及可避免的模型/工具调用衡量，具体 SLO 待本地基线测量后设定。

## 首期验证记录

相关 7 个测试文件共 75 项测试通过，其中新增决策测试 22 项；完成接口收尾后单独重跑新增测试通过。

使用 `tests/unified-decision.test.ts` 验证服务并发幂等、版本封存、插件卸载、存储失败、取消、超时与迟到回答、无效选项/概率、pending 过期、继续上限、shadow、输入保持未完成、宿主重试与工具结束协议，以及真实临时 SQLite 的关闭重开与发布前恢复。测试使用独立临时数据库，结束清理，不写日常数据库。

相关 harness、execution-plane、plugin-platform TypeScript 构建与架构边界检查通过。原生模型/工具恢复及输入续接测试用于回归。全仓 tools 类型检查仍有其他模块错误，不能把局部构建称为全仓类型检查通过。`dsh-p06-input-handoff` 组合运行的最后两个场景触发共享 fixture 的 `execution_capacity_exceeded`；这两个场景单独运行通过，本次没有修改执行容量或日常运行配置来规避。

## 人工闭环进展

2026-10-18：personal-local / SQLite 已接入上述两个决策点的交互、答复权限、持久等待与补偿唤醒。入口、状态、验证范围及后续决策点清单见 [人工决策闭环与后续清单](2026-10-18-human-decision-loop-implementation.md)。这不代表云端 PostgreSQL、旧执行器或可训练模型/Jev 推理已经接通。
