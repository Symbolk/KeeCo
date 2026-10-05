# 灵玑 OS：开放智能体生态研究、定位与目标架构

研究日期：2026-09-30。交付性质：战略与架构研究，不是功能验收或已部署能力声明。

**建议技术定位：灵玑 OS 是开放的 Agent OS，向上承接多样化的 Agent 应用与 Harness，向下将传统 OS、云与设备的资源能力转化为智能体可用、可控、可恢复的系统服务。**

**建议产品叙事：面向个人与组织的 AI 原生工作操作系统，以持续会话承接目标，以受治理的智能体执行推动工作，以可验证、可接续的产物交付结果。** 两者分别解释“系统处在什么位置”与“用户为什么需要它”。

面向用户的一句话：**把目标交给灵玑，让工作持续推进，让成果持续积累。**

技术定义：建立在现有操作系统与云基础设施之上的工作层 OS，统一 Session、执行事实、上下文、能力、产物与治理。KeeCo 是当前工程载体；本文暂按“灵玑 OS 为产品名、KeeCo 为代码库名”处理，未据此更改项目命名。

**原图已收到并逐项映射。** 原图表达的是上方 Agent Harness / Runtime / Context 的共性能力下沉、下方传统 OS 的能力上提，汇聚成中间的灵玑 Agent OS，并支撑 Agent Application。新总图保留两个重叠带、上方应用、下方 OS 和 Agent OS 的虚线责任边界。原图与映射见 [第 10 节](#10-原图到新图的逐项映射)。

## 1. 研究方法与证据边界

本轮读取 **53 个官方仓库**的 README 快照，覆盖 Agent SDK、Harness、应用平台、记忆、协议、沙箱、评估与持久执行；对关键执行、持久化、权限和协议文档定向深读，并重新读取 Codex、DeepSeek Harness、OpenClaw、ZCode 的六份固定提交文档。53 是仓库数量，不是 53 个可直接替换的框架，也不代表穷尽全部开源项目。

- [来源快照与 SHA-256](sources-lock.json)记录首批 44 个仓库；[补充来源锁](details-lock.json)记录另外六个仓库及六份固定版本文档；[OS 专题来源锁](os-sources-lock.json)记录 AIOS、OpenViking、Agent S 三个补充仓库。`sources/` 留存原文，仅作研究证据。
- 默认分支 README 反映抓取时状态，可能包含未正式发布的能力。内容哈希是可复核快照，不等于稳定发行版 pin。引用能力均理解为“上游文档提供或声明”，未执行全套上游程序或统一基准测试。
- 重点比较机制、边界和可借鉴设计；不使用 GitHub star 数或厂商自报性能构造排名，不把未读到的能力记成“不支持”。
- 区分 OSS 核心、商业控制台、托管服务与 source-available 项目；接入、运行、复制代码是不同决策。本文不自动引入任何依赖。
- 本地依据为当前设计、状态总账及少量源码定位；源码存在不证明全链已通过。唯一实现状态仍以 [KEECO-RUNTIME-STATUS.md](../../../KEECO-RUNTIME-STATUS.md) 为准。

## 2. 最值得更新的行业判断

### 2.1 从 Agent loop 到完整 Harness

LangGraph 提供状态图和持久化底座，Deep Agents 在其上组合文件系统、子 Agent、上下文与技能。Pydantic AI、Strands、AgentScope 的当前资料也展示了更完整的 Harness 方向。**编排、工具、记忆本身会逐渐成为基础能力，产品不能只靠功能清单建立区分。** 后一句是研究判断。[LangGraph](https://github.com/langchain-ai/langgraph)、[Deep Agents](https://github.com/langchain-ai/deepagents)、[Pydantic AI](https://github.com/pydantic/pydantic-ai)、[Strands](https://github.com/strands-agents/sdk-python)、[AgentScope](https://github.com/agentscope-ai/agentscope)

### 2.2 框架与工作产品正在相向扩展

Agno 同时提供 SDK、AgentOS runtime 与 UI；AgentScope 2.0 提供多会话服务、组织资源共享、渠道和调度；Dify 当前 README 已包含带沙箱的自主 Agent。把这些项目描述为“只会图编排”或“只有 SDK”会误判竞争边界。灵玑应证明跨工具、跨产物、跨时间的完整工作体验，而不是宣称同类没有治理、记忆或 UI。[Agno](https://github.com/agno-agi/agno)、[AgentScope](https://github.com/agentscope-ai/agentscope)、[Dify](https://github.com/langgenius/dify)

### 2.3 持久执行、聊天持久化、记忆是三件事

LangGraph 区分线程状态 checkpoint 与跨线程 store；Pydantic AI 明确区分 durable engine 和聊天持久化。产品还需要区分业务产物版本与已发生的外部副作用。**恢复到某个状态不等于撤销已发出的邮件，也不保证一次模型或外部工具调用只发生一次。** [LangGraph Persistence](https://docs.langchain.com/oss/python/langgraph/persistence)、[Pydantic Durable Execution](https://pydantic.dev/docs/ai/capabilities/durable_execution/overview/)

### 2.4 “会学习”需要版本与评价闭环

Letta 当前源码在 letta-code，强调持久身份、记忆、技能与上下文演进；Hermes 强调从经历形成技能；DSPy 提供程序化优化。对灵玑的启发是“候选经验 → 验证 → 版本发布 → 观测 → 回滚”的工程闭环。不能把记忆写入直接称为训练，不能把反思自动等同于能力提升。[Letta](https://github.com/letta-ai/letta-code)、[Hermes](https://github.com/NousResearch/hermes-agent)、[DSPy](https://github.com/stanfordnlp/dspy)

### 2.5 协议分工比协议数量更重要

MCP 连接工具与上下文；A2A 连接边界独立的 Agent 服务；ACP 在本研究中特指 **Agent Client Protocol**，服务编辑器与编程 Agent；AG-UI 处理 Agent 与前端之间的事件；A2UI 描述可更新的界面结构。它们互补，不能用“支持 MCP”推出跨 Agent 身份、事务、租户隔离已经解决。[MCP](https://modelcontextprotocol.io/specification/2025-11-25)、[A2A](https://a2a-protocol.org/latest/specification/)、[ACP](https://agentclientprotocol.com/get-started/introduction)、[AG-UI](https://docs.ag-ui.com/introduction)、[A2UI](https://github.com/google/A2UI)

### 2.6 当前选型必须记录项目迁移和维护状态

| 项目                                                                              | 本次直接核对到的变化                                          | 对灵玑的影响                                         |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------- |
| [AutoGen](https://github.com/microsoft/autogen)                                   | README 明确维护模式，推荐新用户采用 Microsoft Agent Framework | 历史机制仍可参考，新候选优先评估 MAF；AG2 应单独评估 |
| [Semantic Kernel](https://github.com/microsoft/semantic-kernel)                   | README 指向 MAF 及迁移指南                                    | 不把两条历史路线当成完全独立的未来押注               |
| [Letta](https://github.com/letta-ai/letta)                                        | 活跃源码转到 letta-code；V1 server 保存在 archive 分支        | 不拿旧 V1 文档替代当前产品架构                       |
| [Daytona 原仓库](https://github.com/daytonaio/daytona)                            | README 声明 2026 年 6 月后核心转私有、该仓库不再维护          | 保留历史架构参考；不能列为活跃开源内核首选           |
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)               | developer preview，明确可能破坏兼容                           | 本地借鉴固定版本，不自动追随默认分支                 |
| [n8n](https://github.com/n8n-io/n8n) / [Dify](https://github.com/langgenius/dify) | 前者声明 fair-code；后者是基于 Apache 2.0 附加条件的自有许可  | 在生态中展示，但不能统一标为宽松 OSS 许可            |

### 2.7 原图的 Agent OS 方向有直接研究参照，但需要产品化扩展

AIOS 论文与仓库提出把 LLM、调度、上下文、记忆、存储、工具和访问控制抽象为内核服务，由 SDK 供应用使用。这与原图的共性下沉、资源上提方向相近。灵玑建议在此类系统思想上增加持续工作的产品身份、真实产物、组织协同与跨系统副作用治理。**这是一条有研究先例的系统化路线，不能宣称“首次提出 Agent OS”。** AIOS 的实验性能不自动适用于 KeeCo；仓库中的 Rust scaffold 也明确不是功能等价实现。[AIOS 论文](https://arxiv.org/abs/2403.16971)、[AIOS 源码与架构](https://github.com/agiresearch/AIOS)

OpenViking 用虚拟文件系统和分层摘要组织知识、记忆与技能，给“Context 服务化”提供了另一种具体路线。Agent S 则体现电脑操作中的任务分解与专业模型组合，属于执行能力端，不是整套 Agent OS。两者都应通过清晰接口组合，不能把电脑操作成功率或记忆 benchmark 直接折算为灵玑的整体交付能力。[OpenViking](https://github.com/volcengine/OpenViking)、[Agent S](https://github.com/simular-ai/Agent-S)、[Agent S2 论文](https://arxiv.org/abs/2504.00906)

## 3. 生态地图：53 个仓库如何进入同一张图

表中“建议”是灵玑的设计选择，不表示已完成适配。核心组件、完整产品和辅助基础设施分开比较。

### 3.1 SDK、编排与开发框架

| 官方项目                                                                  | 已核对的核心机制                                             | 灵玑可借鉴 / 接入边界                                |
| ------------------------------------------------------------------------- | ------------------------------------------------------------ | ---------------------------------------------------- |
| [LangGraph](https://github.com/langchain-ai/langgraph)                    | 状态图、checkpoint、interrupt、持久执行                      | 借鉴显式状态与恢复；跨系统副作用仍需统一回执         |
| [Deep Agents](https://github.com/langchain-ai/deepagents)                 | 完整 Harness、文件上下文、子 Agent、skills                   | 借鉴上下文卸载与能力组合；不是强制采用其主运行时     |
| [Microsoft Agent Framework](https://github.com/microsoft/agent-framework) | 图工作流、handoff、人工介入、OTel、多语言                    | 企业框架适配候选；托管部署与 OSS 功能分开            |
| [AutoGen](https://github.com/microsoft/autogen)                           | 历史多 Agent 对话和工具模式；现维护模式                      | 历史比较，新增选型优先看 MAF                         |
| [Semantic Kernel](https://github.com/microsoft/semantic-kernel)           | 插件、流程、Agent；现转向 MAF                                | 研究迁移语义，不另立并行内核                         |
| [AG2](https://github.com/ag2ai/ag2)                                       | Network、类型化 channel、HITL、Harness                       | 新旧 API 有迁移差异；与 Microsoft AutoGen 分开       |
| [OpenAI Agents SDK](https://github.com/openai/openai-agents-python)       | handoff、agents-as-tools、guardrails、tracing、sandbox/voice | 接入 Agent 服务或参考调用语义；不将 SDK 等同托管平台 |
| [Google ADK](https://github.com/google/adk-python)                        | Workflow runtime、Task API、工具确认、模块组合               | 参考层级委托与确定性流程；云服务另算                 |
| [Strands](https://github.com/strands-agents/sdk-python)                   | 进程内 loop、生命周期、工具、完整 Harness                    | 模型驱动与有界循环；部署权威由宿主明确               |
| [Pydantic AI](https://github.com/pydantic/pydantic-ai)                    | 类型化依赖/输出、能力组合、durability 适配                   | 类型边界和持久执行分层；不能只用类型校验判定事实正确 |
| [CrewAI](https://github.com/crewAIInc/crewAI)                             | Crews 专业分工 + Flows 事件与流程控制                        | 业务模板候选；AMP 控制台能力不并入 OSS 清单          |
| [AgentScope](https://github.com/agentscope-ai/agentscope)                 | ReAct、实时干预、上下文、服务与组织共享                      | 强参考对象；本地持久权威与租户契约仍需自己的验证     |
| [Mastra](https://github.com/mastra-ai/mastra)                             | TypeScript、图工作流、suspend/resume、observational memory   | 与 KeeCo 技术栈相近；复用接口设计，避免双工作流账本  |
| [VoltAgent](https://github.com/voltagent/voltagent)                       | TypeScript、supervisor、workflows、memory、evals             | 参考开发者体验；开源框架与 VoltOps 区分              |
| [LlamaIndex](https://github.com/run-llama/llama_index)                    | 数据连接、检索、文档/Agent 工具；公司聚焦方向更新            | 作为文档上下文能力候选，不承担全部 OS 语义           |
| [Haystack](https://github.com/deepset-ai/haystack)                        | 模块管道、检索、路由、Agent 和评价                           | 知识处理服务适配；企业平台能力另行核对               |
| [smolagents](https://github.com/huggingface/smolagents)                   | CodeAgent、模型与模态适配、沙箱选项                          | 参考代码式工具调用；代码执行必须走统一准入           |
| [Qwen-Agent](https://github.com/QwenLM/Qwen-Agent)                        | 工具、RAG、代码解释器与 Qwen 生态                            | 专业 Agent/工具候选；示例隔离程度需逐项判断          |
| [CAMEL](https://github.com/camel-ai/camel)                                | Agent 社会、环境交互、研究与数据生成                         | 研究模式与评价启发，不把规模宣称当本地吞吐证明       |
| [MetaGPT](https://github.com/FoundationAgents/MetaGPT)                    | 软件团队角色与 SOP                                           | 领域工作模板，避免把固定角色设为所有任务默认流程     |
| [DSPy](https://github.com/stanfordnlp/dspy)                               | 声明式程序、指标驱动优化                                     | 离线优化候选；评测集与生产集隔离                     |

### 3.2 Harness、智能体产品与可视化平台

| 官方项目                                                                                                     | 已核对的核心机制                                              | 灵玑可借鉴 / 接入边界                                |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- | ---------------------------------------------------- |
| [Agno](https://github.com/agno-agi/agno)                                                                     | SDK + AgentOS runtime/UI、服务化、存储、调度、授权            | 最直接的 AgentOS 对标；差异化需要端到端证据          |
| [Letta](https://github.com/letta-ai/letta) + [letta-code](https://github.com/letta-ai/letta-code)            | 持久身份、记忆、上下文演进、当前 App Server                   | 长期工作记忆；保留来源、版本和修改权                 |
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)                                          | Cordis 插件组合、追加 Session 事实、目标续行                  | 复用已选本地 Cordis 路线，不嵌入第二套 DSH 应用内核  |
| [Codex](https://github.com/openai/codex)                                                                     | 本地编程 Agent；固定文档提供 thread/turn 与资源操作           | 借鉴执行中输入、明确终态与产物；适配遵循其真实协议   |
| [OpenCode](https://github.com/anomalyco/opencode)                                                            | 开源编程 Agent、build/plan 与子 Agent                         | 编程执行端候选，权限映射由宿主控制                   |
| [ZCode](https://github.com/zai-org/ZCode)                                                                    | 桌面/Web/终端、动态工作流分析库                               | 借鉴纯分析器与执行宿主分离、结构化产物               |
| [OpenHands](https://github.com/OpenHands/OpenHands) + [SDK](https://github.com/OpenHands/software-agent-sdk) | Agent Canvas 与独立 SDK/server，conversation/workspace/events | 产品层与执行层分离；workspace 持久化不能替代任务事实 |
| [OpenClaw](https://github.com/openclaw/openclaw)                                                             | 多渠道、会话队列、技能、个人设备与上下文维护                  | 入口和日常连续性；多租户边界需单独设计               |
| [Hermes Agent](https://github.com/NousResearch/hermes-agent)                                                 | 经历到技能、历史检索、多执行环境                              | 经验沉淀闭环；不采信“唯一”“零成本”等宣传性绝对表述   |
| [DeerFlow](https://github.com/bytedance/deer-flow)                                                           | 研究 Harness、子 Agent、记忆、技能和沙箱                      | 调研到文件的交付链；保留来源、验证和产物版本         |
| [Dify](https://github.com/langgenius/dify)                                                                   | 可视化工作流、RAG、Agent 沙箱、应用发布                       | 应用构建体验与插件生态；许可与企业功能分清           |
| [Langflow](https://github.com/langflow-ai/langflow)                                                          | 可视化构建、API/MCP 服务、可组合组件                          | 工作流可暴露为工具；不让外层重复持有内部状态权威     |
| [Flowise](https://github.com/FlowiseAI/Flowise)                                                              | 可视化 Agent 开发平台                                         | 面向开发者的设计参照；具体持久语义待适配验收         |
| [n8n](https://github.com/n8n-io/n8n)                                                                         | 业务连接、可视化/代码流程、人工审批                           | 外部确定性流程服务候选；fair-code 单独标识           |

### 3.3 专项基础设施与协议

| 官方项目                                                                              | 作用                                           | 灵玑中的位置与边界                                       |
| ------------------------------------------------------------------------------------- | ---------------------------------------------- | -------------------------------------------------------- |
| [Mem0](https://github.com/mem0ai/mem0)                                                | 用户/会话/Agent 记忆                           | 可替换记忆 adapter；托管基准不能直接当 OSS 实测          |
| [Graphiti](https://github.com/getzep/graphiti)                                        | 时态上下文图、来源、历史查询                   | 关系与时效检索；图数据库不是授权/执行事实账本            |
| [Langfuse](https://github.com/langfuse/langfuse)                                      | tracing、datasets、评价与反馈                  | 质量运维；trace 不承担结算权威                           |
| [E2B](https://github.com/e2b-dev/E2B)                                                 | 代码与桌面沙箱及 SDK                           | 环境供应候选；验收超时、网络、文件、生命周期             |
| [OpenSandbox](https://github.com/alibaba/OpenSandbox)                                 | 统一 sandbox API、Docker/K8s、多执行环境       | 环境适配候选；具体部署配置决定实际隔离强度               |
| [Daytona 原公开仓库](https://github.com/daytonaio/daytona)                            | 历史可组合执行环境                             | 已停止维护的参考项，不能作为活跃 OSS 推荐                |
| [Browser Use](https://github.com/browser-use/browser-use)                             | 浏览器操作                                     | 执行工具；浏览器登录态、授权与网页内容信任分离           |
| [Temporal TS SDK](https://github.com/temporalio/sdk-typescript)                       | durable workflows / activities                 | 持久执行对照；当前 KeeCo 不引入第二套运行权威            |
| [MCP](https://github.com/modelcontextprotocol/modelcontextprotocol)                   | tools / resources / prompts 等                 | 能力连接协议，经过 Cordis adapter 与权限检查             |
| [A2A](https://github.com/a2aproject/A2A)                                              | 独立 Agent 服务互通                            | 远程委托、task/artifact 映射；保留远端责任边界           |
| [Agent Client Protocol](https://github.com/agentclientprotocol/agent-client-protocol) | 编辑器与编程 Agent                             | 编程客户端/执行端互联；不与其他同名 ACP 混称             |
| [AG-UI](https://github.com/ag-ui-protocol/ag-ui)                                      | Agent 前端事件                                 | 可选事件适配，不产生另一套产品会话根                     |
| [A2UI](https://github.com/google/A2UI)                                                | 声明式、可更新的生成界面                       | 白名单 renderer 与动作契约；数据不能携带任意执行权限     |
| [AIOS](https://github.com/agiresearch/AIOS)                                           | Agent kernel、调度、上下文、内存/存储/工具服务 | 最贴近原图的系统研究参照；研究实现与生产成熟度分别判断   |
| [OpenViking](https://github.com/volcengine/OpenViking)                                | 文件系统范式、知识/记忆/技能、分层上下文       | 上下文服务候选；原始事实、访问权限与执行账本仍各有 owner |
| [Agent S](https://github.com/simular-ai/Agent-S)                                      | 电脑操作与分层规划、专业模型组合               | GUI 执行 adapter 参照；开源框架与托管产品 Sai 成绩分开   |

## 4. 关键机制深读：从“有功能”到“可依赖”

### 4.1 状态与恢复

LangGraph interrupt 恢复时可重跑节点，中断前副作用应幂等；checkpoint 不等于业务事务。灵玑应在现有 Run/Call/Attempt 账本中先记 intent，再调用，再确认 receipt。远端已执行但回包丢失时保留 `unknown`，通过查询/对账解决；无法查询的非幂等操作不能盲重试。[官方 interrupt 语义](https://docs.langchain.com/oss/python/langgraph/interrupts)

产品层分离五种状态：Session 工作身份；Run 推进状态；外部环境快照；产物版本；长期记忆。它们关联但不能互相替代。界面关闭不结束 Run；Run 完成不删除 Session；分支恢复不回滚真实世界。

### 4.2 会话、输入与目标续行

重新读取固定版本 DSH 文档可见：Session 采用追加日志与派生模型历史，默认内存需要额外持久插件；Agent 提供 followup/steer/inject；goal driver 在空闲、允许续行和额度条件下推进。OpenClaw 的队列以 session-key lane 串行化工作，再施加其他并发约束。灵玑应保留这些语义差异，并用现有 PG 准入与 fence 处理进程接管，不能把进程内队列包装成分布式可靠性。[DSH Session](https://github.com/deepseek-ai/deepseek-harness/blob/4878cdabd87d4041bdaff61d04c966883b9fd07a/packages/core/session/README.md)、[Agent](https://github.com/deepseek-ai/deepseek-harness/blob/4878cdabd87d4041bdaff61d04c966883b9fd07a/packages/core/agent/README.md)、[Goal driver](https://github.com/deepseek-ai/deepseek-harness/blob/4878cdabd87d4041bdaff61d04c966883b9fd07a/packages/goal/goal-round-driver/README.md)、[OpenClaw Queue](https://github.com/openclaw/openclaw/blob/f2715ed30db3396b5f3814c1d325467ad5e72664/docs/concepts/queue.md)

### 4.3 多 Agent 是执行策略，人的工作身份应连续

根据任务采用直接回答、单 Agent、确定性 DAG、主管委托、并行探索或审阅者模式。划分上下文、预算、权限、输入输出与交付验收比角色数量重要。子任务完成只贡献证据，父工作仍要验证整体要求；远程 Agent 的成功声明不自动代表本地产物已收到。

### 4.4 权限与隔离不能从营销词推导

Agno 的安全文档细化了 JWT、scope、请求复制和持久数据隔离，其中 JWT 用户隔离需要显式配置；请求级复制也有共享资源引用。灵玑需要把身份、工具调用授权、数据行权限、网络出口和执行隔离分别建模。Cordis scope 是服务生命周期边界，不是租户安全沙箱。[Agno Security & Auth](https://docs.agno.com/features/security-and-auth)

### 4.5 上下文工程是数据管线

每个模型请求固定实际读取的数据版本和权限范围：原始资料 → 解析与索引 → 检索 → 时效/来源/ACL 过滤 → 预算装配 → 工具按需发现 → 压缩/卸载 → 请求快照。大文件内容留在文件或对象存储，以引用和必要摘录进入上下文。摘要可重建，授权、停止、未决调用和交付版本必须回读权威事实。

### 4.6 技能、插件、工具、应用不是同一个实体

Skill 是有版本的执行指导；Tool 是有输入/输出和副作用的调用接口；Cordis Plugin 承担服务贡献与生命周期；MCP Server 是外部协议服务；App 是用户使用的组合体验；Agent Definition 是策略与能力配置。商店需展示这些差异，安装、启用、绑定、授权、执行分别有状态，不能“下载即获得全部权限”。

### 4.7 生成式界面与产物是工作的一部分

ZCode 把工作流纯分析与运行宿主分离；A2UI 用声明式结构描述 UI。灵玑可把表单、审阅、图表、任务视图放进同一 Session，同时让文档、表格、代码与设计文件拥有独立版本。界面操作调用当前授权的业务动作；历史界面保留数据版本与降级视图。[ZCode 动态工作流](https://github.com/zai-org/ZCode/blob/29628c9acdb81b703bbd4080c207a0e7ce5e276e/apps/zcode-cli/packages/dynamic-workflow/README.md)、[A2UI](https://github.com/google/A2UI)

### 4.8 评价与演进必须同交付相连

评价不只看回答是否流畅，而看任务成功、产物可用、引用可追溯、外部操作回执、权限符合性、单位成功成本、恢复效果。在线 trace 发现问题，离线回放比较候选策略；经过留出任务集和人工抽样后发布。长期记忆、提示词优化、技能更新、模型训练是不同成熟度的演进路径。

## 5. 灵玑 OS 的定位、叙事与产品边界

### 5.1 三条定位路径

| 路径                        | 价值                                                 | 代价 / 判断                                                |
| --------------------------- | ---------------------------------------------------- | ---------------------------------------------------------- |
| **AI 原生工作 OS（推荐）**  | 人在一条工作主线中提出目标、协同推进、编辑和接续成果 | 需要把完整体验与可靠性做实；最贴合已有 Session 与产物设计  |
| Agent 基础设施 / 开发者平台 | 提供部署、编排、运行和治理                           | 对标 Agno、框架平台与云服务，强调工程采购；作为技术支撑层  |
| 企业低代码 Agent 应用工厂   | 降低应用搭建门槛                                     | 与 Dify/n8n 等直接竞争；可作为构建入口，难独立支撑 OS 叙事 |

### 5.2 对外叙事建议

**短句：一个目标，一条工作主线，持续产生可用成果。**

30 秒版本：今天的 AI 已经会回答、会写代码，也能调用工具，但用户仍常常需要在对话、应用、文件和流程之间搬运上下文。灵玑 OS 把这些工作连接起来：你提出目标，智能体在授权范围内调用合适的模型、工具和执行环境；你随时补充、修改、审阅或接手；系统把进展、证据和成果留在同一条工作主线中，让一次协作成为下一次工作的起点。

面向组织：把个人的 AI 使用转化为可共享、可追溯、可复用的组织工作能力。面向开发者：用开放协议和清晰契约接入专业 Agent 与工具，让能力进入真实工作，而不是再搭一个独立聊天入口。

### 5.3 四个价值支柱及其证明方式

| 价值     | 用户能感知的行为                                   | 需要的证据                                   |
| -------- | -------------------------------------------------- | -------------------------------------------- |
| 工作持续 | 跨轮、跨入口继续；长任务等待后恢复；运行中能改要求 | 输入采纳与恢复测试，停止不自动重启           |
| 执行可信 | 知道在做什么、用了谁的权限、花了多少、哪里失败     | intent/receipt、权限链、费用树、unknown 对账 |
| 成果积累 | 报告、表格、代码与证据可编辑、可追溯、可接续       | 产物版本、来源依赖、交付校验与权限           |
| 能力开放 | 专业 Agent、工具、模型、知识与设备可以接入         | adapter 契约、协议互通与生命周期验收         |

“OS”对应的是对**工作资源、执行调度、身份权限、持久状态、应用能力与交互**的统一管理。底层仍使用 Windows/macOS/Linux、浏览器、容器与云平台。分布式高可用、完全自治、自我进化属于需要逐级证明的能力，不能从命名直接推出。

### 5.4 首批场景建议

优先围绕知识工作团队验证三个完整闭环：① 调研 → 带来源报告 → 图表/演示 → 审阅；② 需求 → 代码/测试 → 可运行产物 → 交付；③ 会议/业务资料 → 分析与决策材料 → 事项 → 受控跟进。它们覆盖多工具、多产物、长期上下文和人机协作，又能以真实成果验收。行业专用智能体可随后以能力包扩展。

## 6. 总图：双向汇聚、系统内核与两个贯穿面

总图文件：[可编辑 SVG](lingji-os-architecture.svg)，[浏览与放大](index.html)。图中所有模块均为目标设计；生态名称是参考或候选适配，不代表已接入。原图的结构关系优先于一般的七层堆叠：上方保留应用专属策略，中间用虚线包围 Agent OS 服务，下方保留真实 OS 与基础设施。

**下沉原则：** 将跨应用重复、需要持久权威或统一治理的机制下沉，例如会话事实、执行控制、上下文服务、能力接入、费用与轨迹。领域目标、提示策略、专属图结构和评价标准仍可属于上层 Harness/Application。不是把所有框架合并成一个实现。

**上提原则：** 把已有资源原语投影为 Agent 语义：进程/线程 → 受控 Run 和租约；文件系统 → 带来源版本的工作空间与产物；用户/权限 → 人机身份与委托授权；内存/存储 → 上下文预算、记忆、执行状态的分层；网络/IPC → 工具、Agent 与设备的受控连接。底层原语保留，Agent OS 增加工作语义，不重造内核。

以下七类能力被编入总图不同区域；它们是责任分类，不要求每类成为独立服务或进程。

| 层                          | 主要责任                        | 核心对象 / 机制                                                                 |
| --------------------------- | ------------------------------- | ------------------------------------------------------------------------------- |
| L1 入口与工作空间           | 将意图、资源与人在同一处连接    | 桌面/Web/移动、IM、语音/多模态、API/CLI/IDE、工作台与产物编辑                   |
| L2 持续工作主线             | 承接工作身份和人与 Agent 的参与 | Session、输入版本、目标/验收、参与者、委托、审阅、资源关系、Surface             |
| L3 智能体 Harness           | 选择下一步并组合认知能力        | 策略路由、规划/反思、工具发现、CodeAct、子 Agent、上下文装配                    |
| L4 可靠执行内核             | 准入、派发、控制、恢复和确认    | Run/Step/Call/Attempt、outbox、lease/fence、budget、cancel、checkpoint、receipt |
| L5 上下文与成果             | 管理信息的来源、版本和复用      | 知识/RAG、短期与长期记忆、时态关系、文件/文档/代码、引用与数据血缘              |
| L6 能力与开放生态           | 装配可治理、可发布的能力        | Cordis 插件、Skill、工具/连接器、Agent adapter、协议、市场与版本                |
| L7 模型、执行环境与基础设施 | 提供可替换的资源底座            | 模型网关、路由/计量、沙箱/浏览器/本机/远端、PG/对象/索引、部署                  |
| G 身份与治理（贯穿）        | 所有层都执行相同责任边界        | 用户/团队/服务身份、租户 ACL、授权委托、凭据、数据出口、发布审计                |
| E 观测与演进（贯穿）        | 评价整个工作是否有效            | trace、成本/时延、任务/产物评价、故障回放、候选经验、版本实验                   |

**闭环：目标与验收 → 上下文 → 计划/策略 → 授权与预算 → 执行与回执 → 验证 → 交付 → 经验候选。** 验证失败在预算范围内修订；授权不足等待人；外部状态不确定对账；停止后不自行续行；经验发布须经过评测。

## 7. 工程落点：延续 KeeCo 已选路线

本研究不取代既有 [Harness—Session 总设计](../../plans/2026-09-29-harness-session-system-design.md)、[Harness 契约](../../../runtime/HARNESS-EXECUTION-CONTRACTS.md)与[Session 契约](../../../runtime/UNIFIED-SESSION-CONTRACTS.md)。

1. **一个产品根。** Session 承接连续工作；参与、委托、审阅是能力。不要重建 Assistant/Collaboration 双模式、outer-run 或第二套成员权威。
2. **一个本地执行权威。** 保留 `agent-runtime` 中的持久事实与账本。外部框架以内嵌的受限局部能力或远程 Agent 服务接入；外层记录请求、边界、预算和回执，不伪装掌握远端每一步状态。
3. **一个服务装配体系。** 本地 Cordis 负责生命周期、作用域与服务贡献；MCP、技能、工具通过 adapter/port 进入。不存在“插件在进程内，所以已安全隔离”的推论。
4. **一套成果关系。** Session 的资源关联指向独立内容/产物版本；实际读取、生成、编辑、交付各自留证据。消息附件不等于已读内容，工具返回文件路径不等于交付验收通过。
5. **统一可控自主性。** 用户授权、组织策略、数据范围、预算、时间和停止状态共同限制执行；主动续行与定时唤醒有明确来源、额度和失效条件。

定向源码定位：[`session/domain.ts`](../../../packages/session/src/domain.ts) 中有 stopEpoch；[`session/admission-pg.ts`](../../../packages/session/src/admission-pg.ts) 负责持久准入；[`harness/lifecycle.ts`](../../../packages/harness/src/lifecycle.ts) 包含 owner fence 与代次处理；[`plugins/publication.ts`](../../../packages/plugins/src/publication.ts) 为发布相关落点。仅确认设计/代码落点，不据此宣称本图已经实现。

截至阅读时，状态总账仍记录统一 Session 的构建/交互契约问题和待验收范围。因此不能从旧 Cordis 发布健康推出新 Session 全系统已完成，也不应给整张图涂“已上线”颜色。

### 7.1 外部框架接入契约

每个 adapter 至少声明：框架及版本、远端身份、支持的输入/输出与事件、运行句柄、取消与恢复语义、幂等/重复提交语义、产物读取方式、费用计量、数据驻留、凭据隔离、权限撤销、超时与 unknown 处理。无法提供的字段应为显式 unknown/unsupported，不能用模拟状态补齐。

建议三种接入形式：工具/检索服务；有独立运行句柄的远程 Agent；只返回计划 IR 的编排分析器。若某框架必须自己拥有持久执行，就保留其独立故障边界，只在跨系统边界对账。不要两套调度器同时拥有同一个副作用。

## 8. 前沿能力如何有序落地

| 优先级       | 能力                                                           | 门槛                                                    |
| ------------ | -------------------------------------------------------------- | ------------------------------------------------------- |
| P0：可信闭环 | Session 统一、可确认输入、停止/恢复、真实产物、权限/回执       | 完成现有实施计划与全链验收，不另启大重构                |
| P1：规模复用 | 能力按需发现、企业检索、跨入口、结构化产物、专业 Agent adapter | 一套契约接通两种真实执行端；可观察成本与失败            |
| P2：持续工作 | 事件驱动唤醒、长期记忆、跨设备接续、动态 GenUI                 | 唤醒授权/去重/停止失效，记忆版本/删除/ACL，设备凭据边界 |
| P3：受控演进 | 技能候选学习、轨迹优化、智能路由、经验图谱                     | 留出评测、对照实验、漂移监测、版本回滚；收益可量化      |

这些是依赖顺序，不是承诺交付日期。全自动自修改生产内核、任意插件热加载、任意设备无缝接管、跨所有系统的 exactly-once 都不作为初期承诺。

## 9. 用八个场景证明图不是愿景堆叠

| 场景                        | 必须看见的结果                                                 |
| --------------------------- | -------------------------------------------------------------- |
| 运行中用户纠正要求          | 输入被受理并能追踪何时被当前/后续执行采用，过期 steer 被拒绝   |
| 外部写操作后进程崩溃        | 保留 intent 与不确定状态，接管后查询/对账，不重复非幂等副作用  |
| 多 Agent 同改一个文件       | 资源冲突可阻断或有明确合并策略，结果不静默覆盖                 |
| 中途撤销成员权限            | 后续读取、派发、事件投影均受新权限约束，摘要不泄露旧私密内容   |
| 用户停止长期目标            | 子执行收敛，定时/自动续行失效；保留已完成的真实成果            |
| 插件升级期间等待审批        | 审批绑定的具体实现不能因同名升级被偷偷替换；失效明确反馈       |
| 产物生成但格式损坏/引用缺失 | Run 不能仅凭文件存在或模型自报宣布交付成功                     |
| 学习得到一个新技能          | 先作为候选版本，用留出任务验证，失败可回滚，不直接污染共享知识 |

建议指标：可验收交付成功率、每次成功交付成本、恢复成功率、重复副作用率、用户有效干预率、产物接续率、权限阻断正确率。指标必须说明任务集、分母、时间窗及难度，避免以 token 数、Agent 数或聊天轮数替代价值。

## 10. 原图到新图的逐项映射

原图：[用户手绘图](original-sketch.jpg)。未修改原始照片；新图为独立可编辑矢量图。

| 原图要素                               | 新图对应                                           | 处理与原因                                                           |
| -------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------- |
| 最上方 Agent Application               | 研究/知识、软件工程、文档/数据、业务运营、行业应用 | 保留并扩展为面向真实成果的应用层                                     |
| 大框 Agent Harness / Runtime / Context | 上方 Harness 专属策略区 + 下沉共享机制带           | 拆分可替换的任务策略与应统一治理的系统机制                           |
| 向下斜线阴影                           | 青色下沉带                                         | 明确下沉会话、执行控制、上下文、能力接口和观测；不吞并上层专属策略   |
| Agent OS Runtime                       | 中央“可靠执行内核”与上接契约                       | 扩展 Run/Step/Call/Attempt、预算、租约/fence、回执、取消与恢复       |
| 中央灵玑 OS                            | 虚线边界内五组核心服务 + 上/下接口                 | 从未展开区域细化为持续工作、执行、上下文成果、能力生态、资源底座     |
| 底部反向斜线阴影                       | 琥珀色上提带                                       | 显示传统 OS 资源如何映射为智能体的身份、执行、产物、上下文和连接语义 |
| OS 大框                                | Windows/macOS/Linux + 容器/K8s/云/本机/设备        | 保留底层系统边界；云与设备为扩展，不暗示替换既有 OS                  |
| 虚线 Agent OS 图例                     | 新图同样使用虚线轮廓                               | 表示目标责任边界，不是网络拓扑或进程隔离边界                         |
| 顶部向 Agent Application 的箭头        | 应用 → Harness → 系统服务调用，成果/事件反向返回   | 补成双向关系；能力供给与用户工作流同时可读                           |
| 原图未展开的横向能力                   | 身份/安全/组织治理、可观测/评价/受控演进           | 贯穿每层，避免成为不参与调用的装饰框                                 |
| 原图未展开的动态过程                   | 图底部目标到成果的闭环                             | 补人工等待、验证、失败修订、unknown 对账与停止语义                   |

### 10.1 Runtime 一词的消歧

- **Harness runtime**：某个 Agent 的模型循环、策略、上下文装配与局部工具控制。
- **Agent OS runtime**：跨应用可复用的运行生命周期、持久事实、资源准入、控制、回执与恢复契约。
- **执行环境 runtime**：实际运行代码、浏览器或工具的进程、容器、microVM、远程 worker。
- **传统 OS kernel**：CPU、内存、进程、文件、网络与设备原语。

同名不等于同一责任；持久状态和副作用由明确的 owner 管理。

### 10.2 关键架构决策记录（建议，供评审）

| ADR            | 上下文与选择                                | 取舍及后果                                                          |
| -------------- | ------------------------------------------- | ------------------------------------------------------------------- |
| A01 双向汇聚   | 按原图把共享 Harness 能力下沉、资源能力上提 | 保留异构上层；增加契约与 adapter 成本，但避免强绑单一框架           |
| A02 工作身份   | 使用 Session 作为持续工作根                 | 降低用户模式成本；需要完成现有迁移而非新增影子根                    |
| A03 执行权威   | KeeCo 域内保留一套 PG 执行事实              | 恢复和对账集中；远端 Agent 只能做边界级治理，不能承诺跨域全局原子性 |
| A04 组合机制   | 保留本地 Cordis 作为装配基础                | 利用已有投资；安全隔离仍须由独立执行环境承担                        |
| A05 数据与成果 | 分离记忆、知识、账本、产物版本              | 多存储关系较复杂；换取可审计与可删除、可接续的清晰边界              |
| A06 演进与规模 | 先交付闭环，再扩展协议、设备与自动学习      | 减少运维复杂度；初期不声称任意规模或完全自治                        |

非功能需求：正确性优先于假成功；权限范围在派发与读取时复验；成本/时间/并发均有上限；崩溃可对账；外部服务可降级；数据可导出和按策略清理；界面能解释等待、部分完成、unknown 与失败。吞吐、P95 时延、RPO/RTO 等数值需用部署拓扑和业务负载测量后确定，本研究不虚构性能承诺。

## 11. 一手深读入口

- [LangGraph 持久化](https://docs.langchain.com/oss/python/langgraph/persistence) / [中断与副作用](https://docs.langchain.com/oss/python/langgraph/interrupts)
- [Deep Agents 架构能力](https://docs.langchain.com/oss/python/deepagents/overview)
- [Pydantic AI durable execution](https://pydantic.dev/docs/ai/capabilities/durable_execution/overview/)
- [Google ADK](https://adk.dev/)
- [Agno AgentOS](https://docs.agno.com/agent-os/introduction) / [安全与隔离的真实配置边界](https://docs.agno.com/features/security-and-auth)
- [Letta 当前 Agent SDK](https://docs.letta.com/agent-sdk)
- [MCP 2025-11-25 规范](https://modelcontextprotocol.io/specification/2025-11-25)（本轮选用的固定规范，不声称为最新版本）
- [A2A 规范](https://a2a-protocol.org/latest/specification/) / [Agent Client Protocol](https://agentclientprotocol.com/get-started/introduction) / [AG-UI](https://docs.ag-ui.com/introduction)
- 固定上游文档、53 个仓库的完整来源 URL、抓取时间和内容摘要见三个来源锁。所有本地状态以当前总账与当前源码为准。
