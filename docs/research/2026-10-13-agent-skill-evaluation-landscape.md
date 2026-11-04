# Agent、Skill 评价体系的行业影响力：调研与设计依据

调研日期：2026-10-13（Asia/Shanghai）。状态：公开资料研究与设计依据，不是已执行的基准实验、行业认证或已达成的外部合作。配套：[KeeCo 开放评价体系方案](../plans/2026-10-13-open-agent-skill-evaluation-design.md)。

**核心判断**

Agent 评价已经形成若干按任务分工的事实参照：软件工程的 SWE-bench 系列、终端任务的 Terminal-Bench、交互服务的 τ-bench 系列、计算机操作的 OSWorld，以及一般助理的 GAIA。它们的影响力体现为其他组织在产品发布、模型报告和研发中主动采用，不能由此推导出任何一个基准足以认证通用 Agent。

Skill 评价也已超越概念阶段。SkillsBench 已有外部厂商采用；SWE-Skills-Bench、Skill-Usage、SkillLearnBench、SkillNet-Gym、SkillTester 等分别研究收益、检索、生成、组合及安全。KeeCo 不宜以“第一个评测 Skill”或“第一次做跨模型增益对照”为定位。

建议 KeeCo 从**可复用能力资产的适用条件与可复核证据**切入：沿用成熟基准，在跨宿主使用、陌生任务迁移、版本更新和用户授权变化中验证证据是否仍然成立。这里的机会是需要验证的产品与研究假设，不是本轮已经证明的全球空白。

**1. 调研如何判断“有影响力”**

本轮定向检索围绕两条主线展开：Agent 基准的外部采用与可信度维护；Skill 的收益、生成、检索、组合和安全评价。优先阅读原论文、官方执行器、维护者文档，并反查采用方的官方材料。AutoGLM 技能的本地认证服务返回 503 后，使用联网检索补足研究。

证据分为四类，以下分级是本报告的分析工具，不是行业已有认证：

| 证据层级           | 可观察事实                                       | 不能据此声称                     |
| ------------------ | ------------------------------------------------ | -------------------------------- |
| 跨组织产业采用     | 不同组织在正式发布或工程评估中使用，且有持续更新 | 已成为法定标准；数字已经独立复现 |
| 专项外部采用       | 至少有可核实的外部使用者，或专业评估机构实际采用 | 全行业普及                       |
| 研究与基础设施贡献 | 公开协议、论文、任务、执行器或后续研究扩展       | 已经影响客户采购                 |
| 标准化与治理倡议   | 多方机构提出评价原则、成熟度和治理框架           | 该框架已经完成大规模产品认证     |

不把作者自己测试了多少模型、仓库 stars、媒体转述或论文标题里的“首个”当作独立产业采用证据。厂商发布页可以证明其采用了某评测，不能证明它报告的性能优势已获第三方复现。本轮未做系统文献计量、采购合同调查或逐项复跑；“未核实规模采用”仅表示本轮证据不足。

**2. Agent 评价：哪些已经进入行业共同语言**

| 体系                       | 实际评价对象                                 | 可核实的采用及维护证据                                                                                                                                                                                                                                                                        | 本轮判断与边界                                                                        |
| -------------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| SWE-bench / Verified / Pro | 仓库任务及代码修改后的测试结果               | [GitHub 2026-06-25 工程评估](https://github.blog/ai-and-ml/github-copilot/evaluating-performance-and-efficiency-of-the-github-copilot-agentic-harness-across-models-and-tasks/)使用 Verified、Pro；[Anthropic Sonnet 4.5 发布](https://www.anthropic.com/news/claude-sonnet-4-5)采用 Verified | 产业影响明确；不同版本不能混算，且可信度存在重大争议                                  |
| Terminal-Bench             | 在终端环境中完成实际任务的 Agent 整体        | GitHub 上述评估采用 TerminalBench；[Anthropic 2026-09-28 发布](https://www.anthropic.com/claude-sonnet-5-5)采用 4.0；[官方站](https://www.tbench.ai/)提供版本化任务与置信区间展示                                                                                                             | 产业影响明确；评价结果属于模型、宿主与预算的组合                                      |
| τ-bench / τ² / τ³          | 交互用户、工具、业务政策与任务结果           | [OpenAI GPT-5.1 发布](https://openai.com/index/gpt-5-1-for-developers/)采用 τ²；[Meta 模型卡](https://huggingface.co/meta-models/Muse-Glimmer-30B)采用 τ3-Banking；[官方仓库](https://github.com/sierra-research/tau2-bench)维护版本与重评分规则                                              | 产业影响明确；用户模拟器和政策范围影响结论，不等于真实客户满意度                      |
| OSWorld                    | 真实桌面和跨应用操作的结果                   | [Anthropic Sonnet 4.6](https://www.anthropic.com/news/claude-sonnet-4-6)采用 OSWorld-Verified，Meta 上述模型卡亦采用；[项目页](https://os-world.github.io/)提供独立运行与验证提交办法                                                                                                         | 产业影响明确；需区分原版、Verified、2.x 和任务子集                                    |
| GAIA                       | 需要检索、推理、多模态及工具的一般助理问题   | [OpenAI deep research 发布](https://openai.com/index/introducing-deep-research/)报告 GAIA；[HAL](https://hal.cs.princeton.edu/)将其纳入统一评估                                                                                                                                               | 已有外部产品采用；短答案正确不能直接代表完整研究报告质量                              |
| BFCL                       | 工具选择、参数、拒绝无关调用及多轮工具使用   | [官方 V4 榜](https://gorilla.cs.berkeley.edu/leaderboard)持续展示细分指标；[Qwen3 技术报告](https://arxiv.org/html/2505.09388v1)列入 BFCL                                                                                                                                                     | 有外部模型评价采用；V4 已扩展 agentic 项，不宜仍称“只测 JSON”，也不等于端到端产品验收 |
| GDPval / GDPval-AA         | 专业任务交付物与人类参考或其他模型产物的比较 | [GDPval 原项目](https://openai.com/index/gdpval/)提供职业任务与专家评价；[Artificial Analysis GDPval-AA](https://artificialanalysis.ai/evaluations/gdpval-aa)构建独立评测，Anthropic 2026-09-28 发布采用 GDPval-AA v2.1                                                                       | 已形成经济任务评价的产业参照；原版与 AA 的执行、评分及分值不可互换                    |
| AgentDojo                  | 正常任务效用与提示注入下的安全表现           | [NIST 技术报告](https://www.nist.gov/news-events/news/2025/01/technical-blog-strengthening-ai-agent-hijacking-evaluations)记录实际使用、扩展并开源改进                                                                                                                                        | 专业评估采用证据强；攻击条件不同不能直接排名                                          |

这张表反映“谁在使用”，不是当前模型排名。版本截至本轮访问：Terminal-Bench 官方首页为 4.0；OSWorld 老项目页已指向 2.0，2026-09-28 的厂商报告出现 2.1 partial；τ 仓库仍名为 tau2-bench，但 README 已发布 τ³。不能根据仓库名或旧论文固定假定最新版本，也不能比较不同子集的分数。

**3. 哪些体系更适合作为基础设施与治理参考**

| 项目                                                                      | 可借鉴内容                                         | 影响力证据应如何理解                                                                                                                                                         |
| ------------------------------------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [AgentBench](https://github.com/THUDM/AgentBench)                         | 将多类交互环境组织成统一评估入口                   | 是早期综合 Agent 研究的重要参照；本轮未获得足够证据将它列为当前采购标准                                                                                                      |
| [WebArena](https://webarena.dev/static/paper.pdf)                         | 自托管网站、任务初态和结果验证                     | 为网页 Agent 提供可执行研究环境；真实网站上的权限和变化仍需另测                                                                                                              |
| [HAL](https://arxiv.org/abs/2510.11977)                                   | 同时分解模型、宿主与任务，记录成本并公开轨迹       | 是跨基准复核基础设施；作者运行规模不是外部客户采用规模                                                                                                                       |
| [Harbor 与 Harbor-Index](https://arxiv.org/abs/2609.04298)                | 基准适配、环境隔离和适配前后结果一致性检查         | 2026-09 论文报告 80 多个基准适配；[Snowflake 任务集](https://hub.harborframework.com/datasets/snowflake-labs/data-eng-bench)提供外部任务接入实例，说明工具链本身也可形成影响 |
| [MLCommons AILuminate Agentic](https://mlcommons.org/ailuminate/agentic/) | 按具体任务评估能力、边界、保密、控制、稳健和可靠性 | 有产业组织推动，但网页中的示例表明确是说明性数据，不是产品获证名单                                                                                                           |
| [Agent Skills 开放格式](https://agentskills.io/home)                      | 可携带的指令、脚本与资源，以及发现—激活—执行过程   | 这是格式与加载约定；兼容格式不能直接证明任务收益或安全                                                                                                                       |

评测工具链、任务基准、质量评分和部署认证是四种不同的东西。KeeCo 的方案必须声明自己提供哪一层，不能靠统一界面把不同证据升级成同一种“认证”。

**4. Skill 评价已经发展到哪里**

| 体系                                                                                             | 研究内容                                                         | 影响力与局限                                                                                          |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| [SkillsBench v4 论文](https://arxiv.org/abs/2602.12670v4)与[官方站](https://www.skillsbench.ai/) | 固定模型与宿主，比较有／无 Skill；当前论文为 87 个任务、8 类领域 | GitHub 已用于宿主评估，Meta 模型卡直接列出结果；具备可核实的产业采用。不是任意 Skill 都能获得同样增益 |
| [SWE-Skills-Bench](https://arxiv.org/abs/2603.15401)                                             | 在固定仓库和验收条件下比较 49 个公开 SWE Skill 的边际收益        | 原论文报告多数 Skill 没有通过率收益；目前据本轮核验归为研究证据，不宣称规模采用                       |
| [Skill-Usage](https://arxiv.org/html/2604.04323v1)                                               | 从大规模真实技能集合中检索、选择和适配                           | 将“技能已给对”推进到“技能是否找对”；本轮未核实其成为跨厂商标准                                        |
| [SkillLearnBench](https://arxiv.org/abs/2604.20087)                                              | 从经验和反馈生成技能，并评价技能、执行与结果                     | 已覆盖持续学习与生成评价；因此“创建系统评测”不是无人研究的空白                                        |
| [SkillNet v3 / SkillNet-Gym](https://arxiv.org/abs/2603.04448v3)                                 | 技能组织、多维评价、检索、使用和组合                             | 国内相关基础设施研究，不能将其库规模等同于每个技能均被验证；独立产业采纳程度本轮未充分核实            |
| [SkillTester](https://arxiv.org/abs/2603.28815)                                                  | 配对效用评测和独立安全探针，向用户提供评价结果                   | 与“Skill 质量服务”的方向直接相邻；已公开技术报告与服务，不宜声称这一产品形态尚不存在                  |
| [Skill-Inject](https://arxiv.org/abs/2602.20156v3)                                               | 技能文件中的注入攻击与正常任务效用                               | 是运行时攻击研究，不等于读取 SKILL.md 后给一个静态安全分                                              |

SkillsBench 的外部采用已反查至[GitHub 原文](https://github.blog/ai-and-ml/github-copilot/evaluating-performance-and-efficiency-of-the-github-copilot-agentic-harness-across-models-and-tasks/)和[Meta 模型卡](https://huggingface.co/meta-models/Muse-Glimmer-30B)。其站点另外列出的部分引用，本轮未在目标页面正文找到相应指标，因此没有将这些站点自列引用全部计为核实成功。

最有价值的分歧是：SkillsBench v4 报告其受控集合的平均增益为 **16.6 个百分点**；SWE-Skills-Bench 报告 **39/49 个技能没有通过率提升**，平均增益约 **1.2 个百分点**。这是不同任务、技能与配置上的作者实验，不能横向相减，也没有构成相互推翻。它说明“Skill 有用”必须附带抽样范围和执行条件。[SkillsBench](https://arxiv.org/abs/2602.12670v4)、[SWE-Skills-Bench](https://arxiv.org/abs/2603.15401)。

SkillsBench 也已使用多个宿主并讨论因果控制不足，不能把“跨模型、跨宿主”当成 KeeCo 独创。其主要环境是终端容器；Skill-Usage 则指出大库检索和非定制技能下收益可能明显减弱。由此推导出的设计重点应是：**把适用条件、失效条件、跨任务迁移和版本后的证据有效性变成可交换、可复查的声明**，而不是再复制一个有无 Skill 的总分榜。[方法与局限](https://arxiv.org/html/2602.12670v4)、[真实检索条件研究](https://arxiv.org/html/2604.04323v1)。

本轮还通过[技能评价综述](https://arxiv.org/html/2606.11435v1)定位生成、路由、安全和真实环境等相邻研究，并回到原论文核验关键项目。综述是覆盖线索，不能用其概括代替最新原文；例如旧版本的 SkillsBench 任务数与新版不同，综述关于持续演化的概括也需要与 SkillLearnBench 等工作的实际范围对照。

**5. 它们为什么能够形成影响力**

以下是基于采用路径的机制推断，不是经过因果实验验证的“成功公式”。

**选中了有明确交付结果的问题。** 软件修复、客服事务、计算机操作和专业交付物，都能让买方理解“测到的能力与我的工作有什么关系”。涵盖领域最多，并不是形成影响力的充分条件。

**把困难的环境搭建变成可复用设施。** 第三方不只得到题目，还得到初态、工具、执行器、判定逻辑和提交办法。使用成本降低后，基准更容易进入每次发布和迭代。Harbor 的外部任务适配就是这种扩散路径的直接例子。

**提供简洁的传播入口，并保留细节。** 完成率便于传播，轨迹、预算、版本和子任务结果用于审计。只保留前者会制造排行榜，只有后者又难以被产品团队采用。二者需要同时存在。

**让非发起方有参与收益。** 厂商可以展示能力、研究者可以复现、开发者可以诊断、用户可以筛选；贡献任务的人应得到署名和维护权。AgentDojo 被外部机构扩展，说明开放扩展比封闭宣称权威更有价值。

**允许负面结果和公开纠错。** 一个厂商愿意使用某体系，不代表体系永远正确。可持续影响力依赖公开修正、明确版本、争议处理和不掩盖失败。

**6. 最值得借鉴的失败与争议**

**历史影响力与当前有效性必须分开。** OpenAI 在 2026-02-23 宣布停止报告 SWE-bench Verified，并披露对经常失败的 138 道题的审计；其中 59.4% 存在实质问题，这一比例不能推广为整个 500 题集合的错误率。2026-07-08 的另一份官方审计又撤回了此前采用 SWE-bench Pro 的建议。这是 OpenAI 的审计与立场，不是“整个行业都停用”。[Verified 审计](https://openai.com/index/why-we-no-longer-evaluate-swe-bench-verified/)、[Pro 审计](https://openai.com/index/separating-signal-from-noise-coding-evaluations/)。

**条件变化会改变排名含义。** GitHub 的评估是其受控条件下的厂商报告，方法部分披露某些小任务集重复五次后报告最好的一轮。这不能作为未知未来单次成功率的无偏估计；“被大型厂商采用”和“该报告所有统计口径都适合照搬”应分别判断。[方法说明](https://github.blog/ai-and-ml/github-copilot/evaluating-performance-and-efficiency-of-the-github-copilot-agentic-harness-across-models-and-tasks/#methodology)。

**安全比较需要相同威胁模型。** AgentDojo 结果页明确不称为排行榜，因为各模型受到的攻击与防御组合不同。NIST 对自适应攻击的扩展进一步显示，固定攻击集上的好成绩不能直接代表对新攻击的防御水平。[结果页](https://agentdojo.spylab.ai/results/)、[NIST](https://www.nist.gov/news-events/news/2025/01/technical-blog-strengthening-ai-agent-hijacking-evaluations)。

**评测修复需要重评分规则。** τ 仓库明确说明 2026-07 的 banking_knowledge 评分修正使受影响旧版本与新版本不能直接比较，并提供重评分与旧版本固定方式。KeeCo 应学习这种证据维护，而不是长期保留一个没有版本的“已通过”。[维护记录](https://github.com/sierra-research/tau2-bench)。

**交付物表现不是完整生产率。** GDPval 原版声明其单轮任务不能覆盖需求澄清与多次改稿，API 成本和推理时间不包括人类监督、集成与迭代。GDPval-AA 的分值又是另一评价协议。不能把任何一方的分数直接翻译成企业节省多少人力。[GDPval 限制](https://openai.com/index/gdpval/)、[GDPval-AA](https://artificialanalysis.ai/evaluations/gdpval-aa)。

**7. 对 KeeCo 定位的影响**

KeeCo 的个人优先、Agent Development Runtime / Agent Execution Runtime 分工、Agent 与 Skill 资产版本管理，支持一个明确的研究方向：能力的创建、复用和治理应有可携带的证据。但这些产品原则不等于相关能力已经全部实现。[产品与架构约束](../../AGENTS.md)、[开发运行时设计](../plans/2026-10-09-lingji-os-agentic-creation-design.md)。

本轮源码与文档核实到的现有基础：

| 当前依据                                                           | 已有基础                                                                             | 与开放行业体系之间的差距                                                |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| `packages/development-runtime/optimization-runtime/src/service.ts` | 开发集择优后一次 holdout；候选与套件摘要；按用例计算配对增益下界；重复不当作独立任务 | 不能自动提供外部任务代表性、第三方复核和跨宿主等价性                    |
| `packages/execution-plane/src/creator-candidate-tests.ts`          | 校验部分真实工具回执，再由模型评价冻结样例与产出                                     | 创建检查与独立能力评价须区分，评分器仍需校准                            |
| [优化插件验收](../reviews/2026-10-10-conversational-optimizers.md) | 版本、预算、确认采用与恢复流程有验收记录                                             | 记录明确限制于首版执行范围，不应直接宣称支持任意脚本 Skill 或工具 Agent |
| [DeepResearch 任务集](../evaluations/deepresearch-v1/README.md)    | 有来源分组及开发／验证隔离意识                                                       | 小样本、窄检查，不能承担开放研究 Agent 总体评价                         |

因此既不需要把已有评测全部推倒，也不能只将当前 `passed` 导出成外部证书。需要新增的是公共任务协议、外部适配器的一致性验证、版本化证据包、独立维护者和采纳机制。

**8. 建议与不确定性**

推荐采用“开放证据协议＋一个明确的能力资产评价切口＋既有基准适配”的路线。公开挑战赛可以作为传播方式，前提是外部参评者能够在不安装 KeeCo 的情况下运行和复核；产业部署验证需要单独的证据等级。

本轮足以否定两个起点：“Skill 评价尚不存在”“有一个大总分榜就等于行业标准”。尚未解决的三个问题需要后续试点：外部开发者是否愿意提供可复跑包；用户是否真的依据适用条件与证据做选择；证据维护成本是否可持续。这三个问题应成为首期项目的成败门槛，而不是在方案中假定已经成立。

公开资料截至访问日，持续更新的网站并非永久快照。正式实验前仍需固定代码提交、数据版本、许可、执行镜像、评分器和模型配置。本轮没有下载执行外部基准、运行付费模型实验、联系外部组织或公布 KeeCo 的竞争成绩。
