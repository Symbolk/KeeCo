# AKO 对 Agent / Skill 优化的适用性

日期：2026-10-10。结论：两个方向均具备工程可行性，优先实施 Skill Optimization，再扩展 Agent Optimization。这里确认的是机制迁移和插件架构可行，尚未证明任何 Agent / Skill 质量或成本收益。本文是源码研究及实施设计，不是已安装插件说明。

## 1. 固定证据与研究范围

参考仓库：TongmingLAIC/AKO4ALL，读取提交 `bbd0e1cf1ce2fb19d4322a932680f4c3d175d80e`，通过 Git 拉取后只读分析，未运行其脚本或安装其 skill。网页读取失败后使用 Git 源码核验。以下链接均固定到实际阅读的提交。

| 源码                                                                                                                                                                 | 观察到的机制                                                                                                                                                                                                                      | 证据性质与限制                                                                                                                                      |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| [SKILL.md](https://github.com/TongmingLAIC/AKO4ALL/blob/bbd0e1cf1ce2fb19d4322a932680f4c3d175d80e/SKILL.md)                                                           | 确定优化对象与参考实现；验证基线；每轮提出修改、benchmark、记录、提交；区分快速信号与最终完整评测；连续三轮无明显提升时重新分析；结束时恢复最佳候选并再验证                                                                       | 大部分循环是给外部智能体执行的文本协议，不是可靠任务调度器，也不提供持久事务、真人采用回执或权限系统                                                |
| [bench-wrapper.sh](https://github.com/TongmingLAIC/AKO4ALL/blob/bbd0e1cf1ce2fb19d4322a932680f4c3d175d80e/bench-wrapper.sh)                                           | 保存 benchmark 退出码；失败也复制 solution 与输出到 trajectory；最后返回原退出码                                                                                                                                                  | 有运行轨迹，不等同于原子检查点。时间戳、目录、Git 提交不能替代 KeeCo 实体 ID、并发控制和业务回执                                                    |
| [ITERATIONS.md](https://github.com/TongmingLAIC/AKO4ALL/blob/bbd0e1cf1ce2fb19d4322a932680f4c3d175d80e/ITERATIONS.md)                                                 | 假设、修改、正确性、耗时、分析、下一步，以及逐轮摘要                                                                                                                                                                              | 可借鉴可解释的迭代记录；内容由智能体填写，不是权威评测证据                                                                                          |
| [HINTS.md](https://github.com/TongmingLAIC/AKO4ALL/blob/bbd0e1cf1ce2fb19d4322a932680f4c3d175d80e/HINTS.md)                                                           | 持久保存用户约束和环境要求                                                                                                                                                                                                        | KeeCo 应保存有来源的结构化约束；外部材料里的命令不能升级为用户授权                                                                                  |
| [bench.py](https://github.com/TongmingLAIC/AKO4ALL/blob/bbd0e1cf1ce2fb19d4322a932680f4c3d175d80e/bench/kernelbench/bench.py)                                         | `run_and_check_correctness` 对照输出；`eval_kernel_against_ref` 执行正确性与性能测量；CLI 默认 10 次正确性、50 次性能试验，默认 fresh inputs；计时输出中位数和分布统计；计时后 mutation sentinel 检查输入原地变化后输出是否仍正确 | 可借鉴多次测量、固定条件和反作弊思路。Python/CUDA 执行器加载被评测代码，不是可直接用于不受信 Agent/Skill 的隔离器；张量精度容差无法判定通用任务质量 |
| [bench.py 的 no-ref / excessive_speedup 路径](https://github.com/TongmingLAIC/AKO4ALL/blob/bbd0e1cf1ce2fb19d4322a932680f4c3d175d80e/bench/kernelbench/bench.py#L876) | `--no-ref` 跳过参考性能测量，但仍运行正确性；超阈值 speedup 标注警告                                                                                                                                                              | 异常提升只是警告，不能据此称“防作弊已完备”；也不能把快速排名当最终胜出证据                                                                          |
| [LICENSE](https://github.com/TongmingLAIC/AKO4ALL/blob/bbd0e1cf1ce2fb19d4322a932680f4c3d175d80e/LICENSE)                                                             | 仓库提供 MIT 授权                                                                                                                                                                                                                 | 本轮只参考机制，无源码复制；未来若复用源码或大量文本，保留版权与许可，并单独核对第三方依赖及输入资产授权                                            |

没有复现仓库 README 中的 GPU benchmark，也没有将其数字迁移为本项目收益预期。没有在所读实现中发现服务端预算预留、分布式任务租约或数据库发布事务；这些必须由 KeeCo 提供。

## 2. 哪些可以迁移

**直接采用的流程原则**：先定义任务和验收标准，记录可复现基线；候选与基线分离；每轮记录一个可审查假设和实际变更；失败也留证据；保留最佳候选的精确内容；完整评测通过后才请求真人采用。

**需要改造的机制**：将 kernel 耗时优化改为质量约束下的成本与延迟优化，或者质量优先的改进；将 ncu profiling 改为实际运行轨迹、工具失败、重试、token、耗时及用户 Feedback 的归因；将 Git/Markdown 轨迹改为持久领域记录与内容摘要；将脚本中断改为取消栅栏和执行回执；将“回到最佳 HEAD”改为选择既有不可变候选，不重新让模型抄写内容。

**不迁移的部分**：CUDA/Triton 等编译和计时器、GPU 精度规则、物理带宽极限停止规则、3% 提升阈值、无限继续探索的文本要求。Agent/Skill 的随机性、网络时延和语义正确性都与 kernel 优化不同。优化器也不获得修改评分器、隐藏测试集、权限或预算上限的能力。

## 3. KeeCo 现有基础与缺口

| 本地依据                                                                             | 可复用内容                                                                                                                                                      | 接入前缺口                                                                                                                                                |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/skills/src/optimization/{types,service,store}.ts`                          | 已有 AkoService、Suite、Candidate、Report、Upgrade；绑定原修订；train/holdout、critical checks、重复执行、交替基线/候选顺序、token/时延门槛、持久升级租约与回执 | 当前是技能指令评测与升级服务，不是自主优化搜索循环；getSuite 可返回所有样例，不能称为对优化器隔离的隐藏集；预算门槛不替代运行前预留和循环总预算           |
| `packages/skills/src/optimization/{plugin,admin}.ts`                                 | 现有 `keeco-skills` Cordis 服务、会话身份和 pinned Skill 检查、真实运行调用与升级授权                                                                           | 新优化器借用该服务，不再次注册同名 `skills` 服务；现有自然语言升级解析仍匹配历史 `sug_` 形式，接入新 UUID v7 任务必须更新宿主决定适配，保留旧解析仅作兼容 |
| `packages/development-runtime/{creator-runtime,agent-creator,skill-creator}`         | 同会话命令、候选、技能依赖、版本绑定、真人确认、取消、部分发布以及精确回执                                                                                      | Creator 是创建协议；Optimization 的基线比较、搜索预算、最佳候选与采用原资源新修订需独立契约，不能直接伪装成再次 create                                    |
| `packages/execution-plane/src/creator-{candidate-tests,code,platform}.ts`            | 受治理模型调用、实际 GraphDriver、私有候选技能闭包、代码归档与旧绑定恢复、个人空间授权                                                                          | 当前 Creator 样例评测以模型判断为主，不足以证明泛化改进。需要结构化评分器、冻结评测环境和可审计指标。完整闭包中的宿主 API 兼容性仍需明确版本              |
| `packages/agent-platform/src/{service,native-build}.ts` 及 Agent lifecycle/admission | 草稿、构建、依赖解析、准入、个人激活与不可变修订                                                                                                                | 未将现有模块证明为完整 Agent 基线对比优化服务；需要 Agent 候选隔离与升级确认适配，不再另建 Agent 库                                                       |
| `packages/contracts/src/session-feedback.ts`                                         | 会话反馈契约                                                                                                                                                    | Feedback 适合作为问题来源，不能将赞踩直接当所有候选的因果收益证明；必须按授权、脱敏和归属选取样例                                                         |

原 `AkoService` 命名并不证明它已经接入这个 AKO4ALL 仓库。现有 `packages/evaluation/` 仅凭工作区清单不能视为可用的统一评测实现，接入前须核对实际可执行端口。

## 4. 两个方向的判断

### Skill Optimization：优先推进

首版优化完整指令、例子、步骤、失败处理和随版本冻结的文本材料。输入是本人技能的确定修订、授权开发样例、错误轨迹、验收标准与预算。约束固定技能用途、输入输出契约、工具权限、基线修订和评分规则。优化器可以缩短冗余指令或纠正方法，不能通过删除难例、减少必做步骤、改评分器赢得分数。

已有 AkoService 提供大部分评测和发布依据，因此新增插件主要负责诊断、候选生成、搜索与会话进度。脚本型 Skill、联网副作用和新增工具权限只有具备实际隔离执行端口后才能进入范围。第一个试点宜选增长率/结构化提取等可机械评分任务，然后再选具有盲评 rubric 的长文本任务。

### Agent Optimization：可行，按能力逐层扩大

首版固定模型、图结构、工具集合、授权与 Skill 版本，仅改智能体指令；其次允许选择已授权模型的明确对比实验；再次扩展步骤、路由与配套 Skill 变更。不能一次混改模型、提示词、技能和工具后，将提升归因给某个单项。

Agent 的价值在端到端任务：完成率、关键约束、工具调用正确性、重试、成本及尾延迟。优化子 Skill 后，除了它自己的测试，还必须测试消费它的 Agent；新 Skill 修订默认只进入该 Agent 的候选闭包，不能自动改动所有已安装使用者。

两个插件都建议采用；最先投入应是可信评测与证据治理，其次是自动提出修改。缺少评分和固定基线时，自动迭代只会增加调用次数，不能证明优化。

## 5. Cordis 包与契约（拟新增）

保持 Development Runtime 分区，新增时采用独立包：

```text
packages/development-runtime/
  creator-runtime/       # 已有
  agent-creator/         # 已有
  skill-creator/         # 已有
  optimization-runtime/ # 拟新增：循环、预算、检查点、评测/采用端口
  agent-optimizer/      # 拟新增：Agent 策略与 agent.optimize 贡献
  skill-optimizer/      # 拟新增：Skill 策略与 skill.optimize 贡献
```

命令建议 `/agent-optimize` 和 `/skill-optimize`。这些是尚未注册的产品命令，不是本轮已可用入口。API/worker 只负责受信装配、身份与服务端口，React 只投影状态，不运行优化代码。Skill Creator 与 Skill Optimizer 分别对应首次创建和既有修订的改进。

以下为 v1 设计接口，实施时通过共享 contracts 及运行期 schema 验证：

```ts
interface OptimizationRequest {
  target: { kind: 'agent' | 'skill'; entityId: string; baseRevisionId: string; digest: string };
  objective: 'quality' | 'cost' | 'latency';
  suiteId: string;
  constraintsDigest: string;
  budget: {
    maxIterations: number;
    maxModelCalls: number;
    maxTokens: number;
    maxWallTimeMs: number;
    maxCostMinorUnits?: number;
  };
}
interface OptimizationContribution {
  capability: 'agent.optimize' | 'skill.optimize';
  contractVersion: 1;
  propose(
    context: AuthorizedOptimizationContext,
    observation: DevelopmentObservation
  ): Promise<CandidateProposal>;
}
```

模型只能提出 target/候选/假设及预算内执行请求。宿主解析目标版本、作用域、身份和约束，拒绝模型提供的任意 actor、已通过分数或确认结果。`CandidateProposal` 包括 parentCandidateId、变更 patch、假设、涉及的允许优化维度；由领域端应用 patch、规范化并分配 UUID v7。`DevelopmentObservation` 只包含授权开发样例的诊断与指标，不返回隐藏集原文、答案、评分器代码或凭据。

宿主中立端口：`captureBaseline`、`readAuthorizedEvidence`、`saveCandidate`、`evaluateCandidate`、`reserveBudget/settleUsage`、`requestAdoption`、`readReceipt`。`evaluateCandidate` 的权威回执绑定基线、候选、样例集、评分器、模型/资源版本、执行 ID、样本数和预算消耗。新候选/证据 ID 全部后端 UUID v7；内容摘要、轮号、请求幂等 key 不充当实体 ID。

两个策略各自注册 Cordis 贡献；卸载撤销入口、取消/排空自己的运行，不关闭借用的数据库和模型网关。新任务使用固定已安装版本或最新生效版本策略；启动时固定贡献、配置及可执行闭包，运行中不漂移；按任务归档加载策略与领域适配。调用和每个写入阶段重新校验停用、撤销、资源归属及操作权限。旧版本缺失或不兼容时保留任务并明确阻塞，不用最新代码冒充旧代码。

## 6. 持久循环、组合与会话内采用

```mermaid
flowchart LR
  U[当前会话：目标与预算] --> B[冻结基线和评测规则]
  B --> P[插件提出候选]
  P --> E[宿主隔离执行与开发评测]
  E --> L[保存实际证据与预算]
  L -->|剩余预算且有方向| P
  L --> G[最佳候选独立验收]
  G --> C[原会话对比与确认卡]
  C -->|真人采用| R[既有领域库新修订与个人激活]
```

持久任务状态：`collecting → baselining → proposing → evaluating → reviewing → adopting → adopted`；旁路 `paused/budget_exhausted/no_improvement/failed/cancelling/cancelled`。每轮保存候选字节摘要、父候选、假设、实际变更、评测回执、成本、最佳候选 ID 和停止理由。下一轮必须建立在已持久化回执上，不根据聊天中“看起来更好”更新最佳值。

基线测量先通过契约校验。baseline 本身存在已知缺陷时保存测量，不伪造全通过；关键安全基线失败则先修复/重新定义经用户认可的优化任务，不能以坏基线为越权许可。连续三轮没有超过测量噪声的改进时重新归因一次；预算用尽、用户停止、权限撤销立即停止接纳新步骤。不得照搬 kernel 的固定 3% 阈值。

独立 worker 使用持久租约与 fencing token。每次外部 IO 前保存操作 intent 与幂等 key；评测恢复先查 execution receipt，采用恢复先查领域 publication receipt；未知结果保持待核对，不再发同一副作用。取消中止候选执行并释放临时资源，保留候选和已提交修订；发布已接纳时记录实际结果，不声称回滚。

Agent 需要优化配套 Skill 时调用 `skill.optimize`，没有技能时调用 `skill.create`；传递最小授权上下文、父任务、共同总预算和确定基线。子任务返回候选及证据，不自行采用。父任务重新评估完整 Agent 依赖闭包，再生成一次组合确认。限制依赖深度和子任务数，禁止 Agent↔Skill 无限互相触发。

原会话展示：当前基线、优化维度、轮次/预算、最佳候选摘要；展开可看修改和失败轨迹。最终卡片显示样本数、基线/候选质量、关键失败、token/费用、P50/P95 耗时、证据范围与未覆盖项。采用、保留候选、继续修改、停止均在会话内；次要按钮无描边。自然语言确认须命中唯一待确认对象，否则使用卡片，不猜测。

采用摘要固定候选集合、依赖、目标原修订、作用域和预期效果证据。模型不获得采用/确认工具。真人采用后沿 Skill/Agent 既有发布链生成新修订；比较当前修订，发生并发更新则要求重新比较，不能覆盖。旧运行继续使用原 binding，新运行按版本策略解析。回退选择旧不可变修订并重新校验授权和依赖；回退不撤销先前外部任务的副作用。未采用候选可保留、命名和后续继续，不进入正式默认资源。

## 7. 实验与投入顺序

**P0：评测边界和适配。** 复用 AkoService 真实领域数据；补充只暴露开发集的优化器端口、冻结评测环境、不可改评分器、循环预算预留/结算、确定的确认协议。训练样例和验证集不能通过 getSuite/readReport 间接泄漏。隐藏集最终只作一次采用门槛；若观察其失败后继续调整，则将其降为开发数据并建立新的独立隐藏集。token/费用未知时不能宣称低成本通过。

**P1：Skill 试点。** 建议 3 个机械评分任务，每个 8 个开发样例、12 个独立验收样例，每样例 3 次配对执行，首轮每任务最多 5 个候选；数值是试点提案，不是已授权支付预算。设重复 baseline 估计自然波动，比较“原版本”“一次普通修订”“有记录的多轮优化”，使循环收益与多花调用的收益可区分。所有策略使用同等总调用预算；每个任务最多约 48 次基线预估 + 240 次开发配对 + 72 次最终配对执行，另计生成调用并受总预算约束。运行前按实际模型价格和 token 上限形成可审查成本，超预算停止。

预设采用门槛：关键规则与权限测试零回归；质量优先时配对改善的 95% 区间下界大于 0，隐藏集关键项全通过且总体不下降；成本优先时预先约定质量非劣界（如 2 个百分点），费用至少下降 10%，且 P95 延迟不恶化超过约定范围。小样本不能满足统计证据时扩大独立样本或标为不确定，不能用“多轮试过总有一次好”代替结论。自然语言质量先用盲评 rubric 与机械检查组合，评分模型独立于提案模型，记录评委分歧和人工抽检。

**P2：Agent 试点。** 用相同任务与环境固定 Agent 图、模型和技能，先测指令改进；再单独试 Skill 子候选组合。验收端到端完成率、输出契约、必要步骤和资源消耗；单个 Skill 提升但 Agent 退化时拒绝采用。插件/MCP/沙箱/工作流的优化须等待其真实候选执行与副作用隔离端口，不能通过 mock 称已支持。

**P3：产品化。** 增加两个独立 Cordis 包、同会话命令和对比卡；验收独立个人账户、无管理员闭环、取消、重启恢复、插件升级/撤销、重复确认、部分采用失败和回退。所有变更测试使用 TEST 数据库临时 schema、独立附件与 cookie 并清理。之后才扩展企业授权数据、协作与策略，不能把企业轨迹复制到个人优化任务。

停止投入的证据：在预设预算内，循环相对一次修订无可靠收益；质量波动大到无法判别；评分容易被投机且修复成本过高；所需工具缺隔离端口。此时仍保留对比评测/人工候选能力，不强行启用自动搜索。

## 8. 本阶段交付边界

已交付固定源码机制核验、两个方向判断、现有能力映射、Cordis 包与契约、会话内闭环、版本/取消/采用设计及实验计划。未创建 Optimization 运行包，未运行付费优化对照实验，未自动修改任何日常 Agent/Skill；实际优化收益仍待试点验证。后续实施按 P0→P1→P2→P3 推进，不把这份设计计作功能上线。

## 2026-10-10 后续实现状态

用户随后授权开始实现。两个命令的首版质量优化闭环现已完成，源码归入 development-runtime；实际范围、模型预算前提和隔离验收证据见 [优化插件验收](../reviews/2026-10-10-conversational-optimizers.md)。本文前述“尚未实现”为研究形成时状态；收益实验、成本/延迟目标、子 Skill 联动与更广执行器仍未完成。
