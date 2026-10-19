# KeeCo Session、Harness 与技能库完整研发交接方案

> 面向接手的研发智能体：按本文与既有 US01—US14 逐项实施。可使用当前环境已有的 executing-plans 工作流，不依赖未安装的插件。本文是现有方案的整合交接与范围补充，不建立另一套产品、运行时或状态账本。

**Goal:** 完成一个稳定的中性 Session，使对话、长程任务、代码辅助处理、多人参与、委托、文档与产物处理自然发生在同一条主线；补齐其下完整 Harness，并通过 `https://linkee.ac.cn` 对接 community 的 Skill Hub，实现可查询、可获取、可追踪使用、可治理升级的技能库。

**Architecture:** Session 管产品身份、输入、成员和内容关联；现有 agent-runtime 是唯一执行账本；本地 Harness/Cordis 管能力装配、精确绑定和生命周期。前端以真实事件和持久事实渲染同一时间线，复用 AgentInputComposer；Skill Hub 是技能来源适配器，不是第二个运行引擎或插件注册中心。

**Tech Stack:** 现有 Node 24 / npm 11、TypeScript strict ESM、Fastify、PostgreSQL、本地 Cordis、现有内容存储、React 19 / AntD / Vite。配置遵守现有 YAML 与凭据存储边界。

**交接日期：** 2026-10-01。**当前结论：进行中、未验收、未部署。** 本文编写阶段仅做静态代码/文档查阅及上游资料核对，没有执行测试、构建、类型检查、Lint、服务、探针或迁移。

---

## 0. 接手说明与文档优先级

### 0.1 最终交付是什么

交付可运行、可恢复、可追踪的真实系统。用户可以直接表达需求，看到正在做什么、何时需要自己决定，以及得到哪些可继续操作的结果。不能以设计稿、录制回放、静态卡片、接口骨架、文件改名或文档勾选替代实现。

聊天和工作不分入口、不换身份；多人参与、指派、审阅、共同编辑、子智能体执行都是 Session 中按需出现的能力。产品不再有 Assistant 或 Collaboration 根身份、模式、独立聚合与并行执行链。

### 0.2 必读资料

| 资料                                                                                                                 | 用途                                                   |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| [CLAUDE.md](../../CLAUDE.md)                                                                                         | 当前仓库约束；顶端新决策优先于文中旧冻结描述           |
| [Harness—Session 总设计](2026-09-29-harness-session-system-design.md)                                                | 统一架构和产品目标                                     |
| [US01—US14 实施计划](2026-09-29-unified-session-runtime-implementation.md)                                           | 唯一工作包编号；本文将未完成项落实到这些包             |
| [Harness 执行契约](../../runtime/HARNESS-EXECUTION-CONTRACTS.md)                                                     | 准备、执行、等待、恢复、生命周期不变量                 |
| [Session 契约](../../runtime/UNIFIED-SESSION-CONTRACTS.md)                                                           | 身份、权限、事务、16 类动态内容                        |
| [Session UX](../../runtime/UNIFIED-SESSION-UX.md)                                                                    | 页面、过程呈现、干预和恢复行为                         |
| [Session 验收](../../runtime/UNIFIED-SESSION-ACCEPTANCE.md)                                                          | 既有 93 条场景，保留原编号                             |
| [Harness 完整性矩阵](../../runtime/HARNESS-COMPLETENESS-MATRIX.md)                                                   | HC01—HC24 跨层完整性                                   |
| 唯一状态总账（历史文档已清理：`KEECO-RUNTIME-STATUS.md`）                                                            | 只以前部最新日期段落判定当前状态；后文是历史证据       |
| 完整代码审查（历史文档已清理：`KEECO-SESSION-HARNESS-CODE-REVIEW-20260930.md`）                                      | 初次发现的 R01—R16；必须核对当前代码，不能当作都未修复 |
| 验证方案（历史文档已清理：`KEECO-RUNTIME-VERIFICATION.md`）、交付证据（历史文档已清理：`KEECO-RUNTIME-DELIVERY.md`） | US14 / K07 / F08 的验证和发布口径                      |
| Cordis 插件目录（历史文档已清理：`KEECO-CORDIS-PLUGIN-CATALOG.md`）                                                  | 插件真实来源及治理边界                                 |

本文对新增的 HermesAgent、Skill Hub 以及本次剩余事项给出具体要求；已有契约继续有效。发现冲突时先按用户最新决定消除矛盾，并更新唯一契约，不能在实现里保留两个语义。实际状态只更新 `KEECO-RUNTIME-STATUS.md`；本文的基线表是交接时点快照。

### 0.3 不得违反的约束

1. 当前工作区包含大量共享未提交和未跟踪文件。先盘点，接着现有实现完成；不得 reset、stash、恢复已删除文档、覆盖其他任务或从旧 release worktree 重建。
2. 不新增 Assistant 产品或业务模块；不保留 Collaboration 根身份、outer-run 权威、双成员镜像或生产 `@keeco/collaboration` 依赖。保留能力并迁入 Session，不是删掉能力来通过检查。
3. `role="assistant"` 等标准提供方协议、不可变原始日志、历史迁移证据可以留在明确边界。禁止全局替换协议字符串；新产品类型和 UI 统一中性命名。
4. 固定使用 `src/client/shared/ui/AgentInputComposer.tsx` 及 `.css`。只改外层 adapter、提交、授权、状态和页面布局，不能修改组件、覆盖其内部结构或加第二套输入框。
5. 不在前端生成业务 UUID，不换成 nanoid/随机字符串来绕过限制。Session、Input、Run、Question、Resource、action token 等身份和凭据由服务端签发；前端复用服务器返回的身份/提交 token。
6. 只用本地 Cordis 和 KeeCo 契约；不引入 DSH 应用运行时，不恢复退役镜像 workspace，不嵌入五个项目的整套 runtime。
7. 插件目录来自实际 Profile/Loader/Fibers 和已封存原生条目。MCP 连接、市场包、工具列表、技能不能冒充 Cordis 插件。
8. 开发期间不执行 tests/build/typecheck/lint/services/probes/migrations。先完成代码与用例、静态交接，再进入统一 US14/K07/F08。本文中的验证命令只在该阶段执行。
9. 保留原始数据、已应用迁移及校验和；新增迁移统一分配编号。允许架构破坏式更新，不代表允许直接删除生产数据。
10. 过程追踪展示真实事件、工具、技能、插件和提供方允许公开的摘要；不编造思考、进度或工具结果，不索取/暴露模型隐藏推理。

输入组件当前静态摘要，交付时必须一致：

```text
AgentInputComposer.tsx  8bc18f3be5fd8bb4f9677b5a82ec11619512595b4ecf242b307886e5393f51fe
AgentInputComposer.css  caa77cb9cad2ff082b569baa84bfd4db3f0a9609c1f135e3f7b19a596654f993
```

## 1. 当前代码基线与未完成范围

### 1.1 已有代码，必须保留并接着完成

以下均为源码进度，**不代表运行验证通过**。

| 范围       | 已有实现                                                                  | 本次还必须做什么                                                |
| ---------- | ------------------------------------------------------------------------- | --------------------------------------------------------------- |
| 统一身份   | `packages/session`、Session API、默认入口、旧身份只读映射                 | 全入口闭合；旧根/生产依赖彻底退役；历史兼容只读                 |
| 输入与控制 | 原子准入、服务端 token、输入 claim、stop epoch、dispatch pause、队列      | 核对一次点击、ACK 丢失、队列/steer/停止竞态及全部选项迁移       |
| 回答与追踪 | 每个 model Call 独立 message 投影，真实 receipt hydrate，preview 原位替换 | 长历史完整分页、详情读取、所有动态内容事件消费、重连/跨会话竞态 |
| 提问与恢复 | 阻塞门、结束当前工具循环、首次答案绑定后续意图、恢复扫描                  | 审阅者答复后使用原授权任务续行；提问事实落库但事件缺失的恢复    |
| 上下文     | 可见边界、Run 快照、工具摘录、Office/PDF 解析与来源                       | 多模态处理证据、摘要失效、委托最小上下文、完整资源恢复          |
| 动作与产物 | 资源 owner 校验、GenUI intent/CAS、delivery 框架、版本引用                | 丰富动作、真实幂等效果、unknown 对账、文本冲突与交付闭环        |
| UI         | 小窗口宿主、Session 页面、历史栏、按需面板、真实字流                      | 真实环境全流程验收；迁完旧页面能力；单输入、单时间线始终成立    |
| 技能       | revision/digest、标准格式导入、publication、升级决定                      | community 适配、远端搜索/详情/文件/版本；使用证据与受控升级全链 |
| 退役防护   | Assistant 业务入口移除、旧表写保护、边界规则                              | 检查遗漏入口、组合根、迁移/历史适配；不能把协议边界误删         |

已准备但未执行的迁移范围为 **0168—0183**；trial 准入依赖完整前缀 **0161—0183**。不得把“文件存在”写成“数据库已升级”。

| 迁移      | 目的                                                                      |
| --------- | ------------------------------------------------------------------------- |
| 0168—0171 | 原子输入/Run/control、目标来源与策略、GenUI 来源、原生派发意图/回执/fence |
| 0172—0177 | 资源/提问来源、控制效果、分支、交付、技能升级 Session 归属                |
| 0178—0180 | 中性投影、历史文本回填、退役 alias 写保护                                 |
| 0181      | 共用持久问题阻塞门                                                        |
| 0182      | 十张退役 Assistant 业务表写保护                                           |
| 0183      | 第一次回答的继续选项与未完成后续效果恢复                                  |

### 1.2 不能遗漏的六组剩余工作

1. **入口迁移：** `/agent`、历史 CollaborationAgentPage、市场指定智能体、知识来源、原 runtime 选项、多智能体选择、逐智能体参数等，不能以“拒绝并保留草稿”作为最终交付。
2. **权限与持续工作：** 委托最小上下文、权限上限、撤权、原任务授权续行、持续目标并发/恢复、派生资源 provenance。
3. **内容闭环：** 实际技能/插件采用、DSL、资源版本/依赖/交付、分支回收必须成为可恢复内容；Call trace 不能替代全部动态内容。
4. **GenUI 与效果：** 丰富动作接真实 owner；各动作的幂等、并发、过期、未知结果和恢复。
5. **刷新/切换恢复：** 输入、附件/二进制、选择的能力、版本、动作凭据和 Office 解析全链恢复。
6. **集成与验证：** 真实 PG、API/worker、生产组装、真实前端、故障注入和迁移演练；全部相关失败必须修复。

新增范围：五项目采纳补齐 HermesAgent 的会话经验与技能渐进加载/改进闭环；技能库通过 `linkee.ac.cn` 查询 community Skill Hub，并接入现有安装、版本、调用和升级治理。

## 2. 最终产品和权威划分

### 2.1 唯一身份与执行链

```mermaid
flowchart TD
  A[桌面 / 历史 / 智能体 / 工作流 / 渠道 / 自动化] --> B[Session 输入与控制准入]
  B --> C[PG 输入与执行账本 / 持久 outbox]
  C --> D[现有 agent-runtime 调度与结算]
  D --> E[Harness 准备请求 / 精确能力绑定]
  E --> F[本地 Cordis 能力 owner]
  F --> G[模型 / 工具 / 隔离代码 / 子任务 / 文档]
  G --> H[真实回执 / 资源版本 / 等待结果]
  H --> C
  C --> I[按权限投影 / 快照 / 事件 tail]
  I --> J[同一 Session 时间线与按需面板]
  J --> B
  K[linkee.ac.cn 技能来源] --> L[查询 / 校验获取 / 本地不可变 revision]
  L --> E
```

| 对象                        | 唯一责任                                                  | 不承担                             |
| --------------------------- | --------------------------------------------------------- | ---------------------------------- |
| Product Session             | 稳定身份、输入、成员、目标和资源关联、产品内容投影        | 另建模型/工具执行账本              |
| Run / Step / Call / Attempt | 调度、预算、派发、租约、效果、回执与终态                  | 用 UI 状态推导执行完成             |
| Harness / Cordis            | 请求准备、贡献消费、能力服务、scope/owner 生命周期        | 自己成为另一套产品会话或数据库权威 |
| 文档/产物/技能/插件 owner   | 各自版本、字节、摘要、权限及生效状态                      | Session 内复制一份可独立写的内容   |
| Event / Item / preview      | Event 是变更事实；Item 是可重建呈现；preview 是未提交尾流 | 把每个 token、心跳、租约都画成一行 |
| 渠道 alias                  | 定位授权 Session 与外部送达对象                           | 自动把不同用户映射到同一可读私聊   |

目标、计划、工作项只在任务需要时产生。直接回答短问题不必先创建 Goal 或 Graph。代码能力作为长任务处理工具，可用于解析、计算、编排和验证；不强迫所有任务成为编程任务。

### 2.2 16 类动态内容是全量交付范围

每类都要登记：事实 owner、稳定身份/版本、事件生产者、读取/API、UI 消费者、ACL、重启恢复、验收证据。它们不是 16 个常驻菜单。

| #   | 内容                              | 必须闭合的动态行为                                           | 主责          |
| --- | --------------------------------- | ------------------------------------------------------------ | ------------- |
| 01  | 对话、输入、回复、附件、公开摘要  | 接纳/排队/采用分开；Call 回复独立；尝试与终态明确            | US03/06/10    |
| 02  | 目标、约束、决定                  | 区分提案/用户决定；纠正保留历史且使旧结果待复核              | US03/06/08    |
| 03  | 计划、工作项、依赖、DSL           | 计划有版本、节点有事实依据；改计划不重做已确认效果           | US07/08       |
| 04  | Run/Step/Call/Attempt             | 重试、局部输出、父子调用、回执和 unknown 都可定位            | US04/05/06    |
| 05  | 模型/工具/技能/插件使用           | 发现、读取、选择、执行、采用分别记录准确版本                 | US05/06/11    |
| 06  | 提问、审批、回应                  | 并存、阻塞范围、拒绝/过期/采用、恢复不重复询问               | US03/04/08/10 |
| 07  | 资料、证据、上下文、知识、记忆    | 来源/ACL/检索与压缩边界；撤权和纠错使派生缓存失效            | US06/08       |
| 08  | 图片/音频/视频/文档等多模态       | 固定版本与页/区域/时间范围；明确实际处理和未处理部分         | US06/09       |
| 09  | 资源关联                          | 消息引用、当前关联、实际读取、交付版本四种关系独立           | US06/09       |
| 10  | 环境、后台工作、代码 cell、子任务 | 持久等待/唤醒；进程丢失不冒充环境仍在                        | US04/07       |
| 11  | GenUI 与操作                      | renderer/data/action 版本；旧界面可看，动作按当前权限准入    | US09/10       |
| 12  | 文档、产物、patch、验证、交付     | baseVersion、冲突、可读字节、验证对象和交付回执一致          | US09          |
| 13  | 参与者、委托、指派、审阅          | 按需加入；最小上下文；身份/额度/权限/结果归属清晰            | US08          |
| 14  | 分支探索与结果采纳                | 稳定边界 fork；不复制队列/批准/运行；回主线检验版本          | US08/09       |
| 15  | 修订、撤回、失效、依赖            | supersedes/derivedFrom/dependsOn/validatedAgainst 等关系可查 | US02/06/09    |
| 16  | 当前工作状态                      | 当前要求、证据、待决定、后台工作、产物/验证/交付按需聚合     | US06/10       |

## 3. 五个开源项目如何真正采纳

沿用四项目固定研究版本，不追随主分支。来源见 [原采纳表](../../runtime/FOUR-PROJECT-ADOPTION.md)、[固定来源](../../runtime/four-project-reference-lock.json)、[DSH/Codex 深读](../../runtime/DSH-CODEX-DEEP-REVIEW.md)。以下“采用”是 KeeCo 的组合设计，不声称上游都具备 KeeCo 的 PG、多租户或 HA 保证。

| 项目与固定版本                                                         | 应用到本项目的机制                                                                                 | 本地落点与验收                                                                      |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Codex `c248f6d48b97eb4a2aa56147a0b11b7d763278b9`                       | Thread/Turn/Item 层次；精确目标的 steer/interrupt；真实增量与稳定 Item；附件和运行分离             | admission、session-messages、reducer、InteractionDock；US03/06/10，DC01/02/04       |
| DeepSeek Harness `4878cdabd87d4041bdaff61d04c966883b9fd07a`            | 追加事实派生历史；请求准备与精确能力快照；driver 继续/等待/结束；失败 attempt 不伪装正常历史       | Harness 请求准备、context、goal-continuation、session-advance；US04/05/06           |
| ZCode `29628c9acdb81b703bbd4080c207a0e7ce5e276e`                       | 动态工作流 IR、依赖和有界并发、稳定分支、结构化产物                                                | 现有 graph/compile、graph/driver、fork、SurfaceRenderer；US07/09                    |
| OpenClaw `f2715ed30db3396b5f3814c1d325467ad5e72664`                    | Session 队列与全局并发分离、原操作者权限保留、压缩与维护边界、技能可见与工具授权分开               | session-scheduler、admission、context、bindings；US03/04/05/06                      |
| HermesAgent，当前仅有 README 快照与本次官方资料核对，未锁定源码 commit | 技能目录→入口→引用资料按需加载；已安装与发现分离；从实际任务形成技能改进；持久会话检索作为研究补充 | 复用 skills/instruction、optimization、Session provenance；US05/06/11，本文 SH 系列 |

源码阅读入口：

- [Codex app-server](https://github.com/openai/codex/blob/c248f6d48b97eb4a2aa56147a0b11b7d763278b9/codex-rs/app-server/README.md)、`codex-rs/app-server-protocol/src/protocol/v2/turn.rs`、`notification.rs`、`tests/suite/v2/turn_steer.rs`。
- [DSH Session](https://github.com/deepseek-ai/deepseek-harness/blob/4878cdabd87d4041bdaff61d04c966883b9fd07a/packages/core/session/README.md)、`packages/core/agent/src/dispatch.ts`、`packages/goal/goal-round-driver/src/index.ts`。
- [ZCode 动态工作流](https://github.com/zai-org/ZCode/blob/29628c9acdb81b703bbd4080c207a0e7ce5e276e/apps/zcode-cli/packages/dynamic-workflow/README.md)、`dynamic-workflow-runtime/README.md`、`core/src/tool/scheduler.ts`。
- [OpenClaw 队列](https://github.com/openclaw/openclaw/blob/f2715ed30db3396b5f3814c1d325467ad5e72664/docs/concepts/queue.md)、`src/process/command-queue.ts`、`docs/concepts/compaction.md`、`docs/tools/skills.md`。
- Hermes 官方 [Skills System](https://hermes-agent.nousresearch.com/docs/user-guide/features/skills/)、[hermes_state.py](https://github.com/NousResearch/hermes-agent/blob/main/hermes_state.py)、[skills_tool.py](https://github.com/NousResearch/hermes-agent/blob/main/tools/skills_tool.py)；前者本次读取到渐进加载和来源记录机制，源码链接作为接手时锁版深读入口，不把 main 页面等同已完成源码审计。已有 README 快照位于 `docs/research/lingji-os-2026-09-30/sources/NousResearch--hermes-agent.md`，摘要在同目录 `sources-lock.json`。

US01 开始时补 Hermes 固定 commit、具体函数和 SHA256，记录许可、实际采纳与差异。已有四项目锁保持历史不可改写，可增加独立增补来源记录。每个实际复制文件检查文件头及第三方许可并保留署名。不要执行上游安装脚本。

不会直接采用：上游产品身份/命名、另一套运行账本、客户端 UUID、无权限继承的队列合并、无限重试、共享目录自动写入、读取技能即授予工具权限。KeeCo 的技能改进形成候选 revision 与审阅决定，不能自动替换正在执行的版本。

## 4. 人、智能体、系统的真实交互流程

### 4.1 一次完整场景

示例任务：用户提供 PDF、预算表和旧报告，要求比较方案、预算从 20 万改为 15 万、请同事审阅，最终交付表格和报告。场景是验收输入，不是固定演示脚本。

| 步骤 | 用户/智能体行为                | 后端事实与约束                                               | 页面呈现                                         |
| ---- | ------------------------------ | ------------------------------------------------------------ | ------------------------------------------------ |
| 1    | 桌面输入要求并附资料，点击一次 | token、附件版本、选择绑定随同一输入受理                      | 打开同一 Session；输入立即呈现；桌面输入让位     |
| 2    | 智能体简述准备工作并读资料     | 模型 message Call 与多个工具 Call 各有身份                   | 真实字流与工具摘要交替，不能先显示完整假计划     |
| 3    | 发现所需技能并读取规则         | 来源/版本/digest；按授权获取/使用，Hub 不可用可说明缺项      | “读取预算核对规则”可展开来源；不显示一堆常驻配置 |
| 4    | 拆成解析、计算、检索等工作     | 可选 Graph；有依赖和写冲突的节点不并行                       | 同一时间线中展示当前动作，子调用按需展开         |
| 5    | 用户补充预算上限               | 普通发送默认下一轮；明确补充当前任务才绑定当前 Run steer     | 显示接纳与实际采用位置，旧报告待复核             |
| 6    | 工具需要决定，等待回答         | Question/approval 持久化，释放计算资源；其他不相关节点可继续 | 具体问题卡；多个待回应可定位；不全屏锁死         |
| 7    | 同事被邀请，只可审阅选定范围   | membership/history grant；回答人和原任务执行主体分开         | 原 Session 中回答；不进入“协作模式”              |
| 8    | 页面刷新、worker 退出          | 事件恢复、未完成效果对账；不重新派发未知写入                 | 已有内容保留；恢复到当前状态，不重新打字历史     |
| 9    | 生成预算表与报告，用户同时编辑 | 文档 baseVersion 与 patch 冲突；不能覆盖人工更新             | 产物面板预览差异，选择采纳/保留后继续            |
| 10   | GenUI 调整参数                 | 固定 surface/data revision，动作凭据当前校验                 | 局部更新、有明确进行中/冲突/失败，不重复整段回复 |
| 11   | 分支尝试另一方案并回传         | 独立 fork 身份，主线要求/资源版本校验后采纳                  | 主线看到结论与产物，过期结果提示复核             |
| 12   | 验证与交付                     | validation 绑定实际产物版本，delivery 有目标/回执            | 直接打开/下载/继续修改；部分失败保留成功部分     |
| 13   | 从已验证工作提炼技能改进       | 真实来源→候选→审阅→新不可变 revision                         | 可审阅的升级条目；当前 Run 不热换版本            |

### 4.2 状态和手感必须明确

- **首次发送：** click 后冻结本次 payload，凭据未就绪则内部等待后提交，不能要求用户再点一次。in-flight 保留副本；只清除对应已受理草稿，不覆盖用户后来输入的内容。
- **受理未知：** 网络错误先查原 token；刷新恢复核对，不自动生成新 token 重发。明确拒绝才允许修改后重新提交。Session 身份尚未知时后续输入不能各自创建新会话。
- **运行中：** 普通 Enter 空闲时推进、忙时排下一轮；明确的“补充当前任务”才 steer，携带目标 Run 与控制版本。中文输入法 Enter 不误发送。
- **停止：** 先显示正在停止，再收敛到回执；冻结自动目标/队列续行；外部在途效果单独对账。关闭窗口不等于停止，停止不等于归档或删除。
- **事件渲染：** 一个逻辑 Item 原位更新；工具重试保留 Attempt；已提交历史直接显示。真实 delta 驱动字流，异常 EOF/断线标明部分结果，不能无期限“生成中”。
- **阅读：** 用户滚离底部不抢滚动；新内容提示可点击返回；工具展开、面板关闭、分页后保持阅读锚点。恢复不重复播历史动画。
- **错误：** 输入错误就地可恢复；工具局部失败留在对应调用；Hub/插件目录错误放在该面板，不常驻大红条占据主输入区。
- **布局：** 保留小窗口桌面；web 默认无墙纸、小卡“查看更多”、展开后右上角关闭；mac/windows 按原 chrome。最近工作仅列表，新会话入口左下。Logo、头像及输入组件保留。
- **样式：** 复用现有设计 token；基准正文/控件 14px、辅助 12px、页面标题 20px；层级、行高、间距统一。左栏有界宽度、标题省略、日期分组；只展示需要的面板，不常驻成员/事项/目标仪表盘。

## 5. 开发顺序与协同边界

沿用 US01—US14，以下每包必须交付“后端事实→事件→接口→前端消费→恢复→用例”，不按单文件宣布完成。

```text
US01 基线/来源/权威映射 → US02 契约/迁移
  → US03 输入 + US04 执行 + US05 能力 + US06 事件/上下文 + US10 首次发送纵向链
  → US07 Graph/代码 + US08 参与/委托 + US09 产物/GenUI + US10 全流程
  → US11 全入口与技能库接线 + 旧根退役
  → US12 迁移/发布准备 → US13 静态冻结 → US14 统一验证与交接
```

Skill Hub 查询/获取属于 US05，技能使用与经验沉淀属于 US06/09，技能库 UI 和入口属于 US10/11；不是第二套编号体系。本文 SH01—SH18 仅是新增验收项。

可以由不同研发智能体负责不同包，但需要一个整合负责人独占共享 contracts、迁移编号、`apps/api/src/app.ts`、`apps/cli/src/worker.ts`、lockfile 与切换策略。包负责人先提交接口需要和文件清单，再改各自范围。不得同时格式化整个仓库，不自行提交/发布其他人的工作。

下节“拟新增”文件必须先查同职责实现；如已存在则扩展唯一所有者。测试均先编写、暂不运行；执行集中在 US14。

## 6. 文件级实施任务

### US01 — 基线、五项目证据与全入口权威映射

**修改：** `runtime/FOUR-PROJECT-ADOPTION.md`、`runtime/ADOPTION-MAP.md`、`runtime/UNIFIED-SESSION-MIGRATION-MAP.md`、`KEECO-RUNTIME-STATUS.md`。Hermes 来源锁可增补独立文件，不能把未锁版本写成固定来源。

1. 静态记录当前分支、修改/未跟踪文件、实际符号与文件位置；建立“已有且待验证 / 明确未实现 / 需要复核”的清单，防止重建已有服务。
2. 逐入口画出身份解析→输入→绑定→Run→Call→receipt→事件→UI；覆盖桌面、新建、历史、Agent、Workflow、渠道、自动化、CLI、ACP、A2A。
3. 对旧 Assistant/Collaboration 的服务、表、路由、事件、scope、资源、成员、文案、测试做引用图；区分迁移边界与活跃生产 writer。
4. 将16类内容、HC24项和已有93条验收逐项映射到本地生产者/消费者和本次负责人；未知项不能空白。
5. 完成五项目固定源码证据和采纳差异表；确认 community 实际路由及下文协议冲突；代码复用先核对许可。

**完成门槛：** 每个活跃入口和核心缺口都有唯一目标 owner、改动点、工作包和用例；不能以“后续接线”留空。此时仍不声称运行通过。

### US02 — 契约、身份、来源与迁移

**修改：** `packages/contracts/src/session.ts`、`session-events.ts`、`session-inputs.ts`、`session-resources.ts`；`packages/session/src/domain.ts`、`ports.ts`、`pg.ts`、`memory.ts`；现有 migration map。新增 SQL 编号由整合负责人在当前最大编号之后分配。

1. 审查 ProductSessionId、runtime session、登录 session、外部 alias 的边界；所有新写入以 Product Session 为业务根，旧 alias 只读解析。
2. 为16类内容补足来源、版本、关系、输入边界和可见范围；事件 envelope 至少能定位 tenant/session、顺序水位、事实引用、schema/projection 版本及因果来源，复用已有字段，不另起 event 总线。
3. 明确输入/控制/交互/动作的幂等键作用域和冲突语义：同 token 同摘要返回原结果；同 token 不同 payload 必须冲突。
4. Session 只存资源引用与 owner 版本；快照不能被当成可修改的资源副本。来源不明的历史数据标未知，不补造 actor、审批或工具采用证据。
5. 准备新增字段、索引、约束、回填及只读保护的迁移；对每个新持久字段给出旧数据含义、内存孪生和恢复读取者。
6. 合入 Skill Hub 的 source identity / immutable revision / acquisition provenance 契约，使用本地已有 Skill ID 与 revision；不拿远端 UUID 覆盖本地身份。

**用例：** 扩展 `tests/session-wire-contracts.test.ts`；准备身份隔离、跨租户/跨 Session、相同 token 异参、历史缺来源、迁移重放的 PG 用例。

**完成门槛：** 一个事实只有一个 writer；所有派生内容能回指事实；没有同一概念的第二套状态字段靠同步维持一致。

### US03 — 单次提交、队列、steer、停止和恢复

**修改：** `packages/session/src/service.ts`、`admission.ts`、`admission-pg.ts`、`admission-memory.ts`；`packages/execution-plane/src/session-run-port.ts`；`apps/api/src/sessions.ts`；`src/client/app/session/submission.ts`、`sessionDraft.ts`、`SubmissionRecovery.tsx`、`SessionComposerAdapter.tsx`、`sessionApi.ts`。

1. 保持现有事务链：校验成员/策略/stop epoch/能力→幂等查找→输入及 Run intent/队列→outbox→ACK；Run 创建或队列认领不能在事务外抢占 Session 主槽。
2. 默认 send 根据真实状态 advance 或 queue；steer 必须显式，携带目标 Run/control revision。选项变化按契约在允许的下一 Step 或下一轮生效，不宣称已改变在途调用。
3. 补齐市场 Agent、多智能体、逐智能体参数、知识/资源来源的统一绑定输入；无法理解的旧模式不能静默忽略或回到旧根。
4. 保证首次点击内部等待 token 后自动提交；payload 保留身份、文本、附件版本、选项与动作语义。恢复查询/重试沿用原 token；不因为页面 mount 再执行一次。
5. 核对排队移除与 claim 的竞争；记录 received/accepted/applied/processed 的真实区别；不因 Run idle 或返回 HTTP 200 就宣称已采用。
6. 停止写 durable control intent、epoch 和 pause；队列、目标续行、子任务和恢复 pump 同时遵守；continue 明确恢复范围，旧 epoch 的晚到回答/回执不能唤醒新任务。
7. 处理多标签页、切换 Session、退出登录、上传异步回调、发送中新草稿；不得串会话、覆盖草稿或扩大选中能力。

**用例：** 复用 `submission.test.ts`、`sessionDraft.test.ts`、`SubmissionRecovery.test.tsx`、`SessionComposerAdapter.test.tsx`；补 ACK 丢失、token 未就绪单击、相同 token 并发、queue/stop/claim 三方竞争、IME 和跨 Session 上传。

**完成门槛：** 一次点击产生一次可恢复输入；用户不需要再次发送；已 ACK 输入不丢失；所有入口采用相同语义。

### US04 — 唯一执行权威、持久等待与效果恢复

**修改：** `packages/agent-runtime/src/store/port.ts`、`store/pg.ts`、`store/memory.ts`、`store/session-authorization.ts`；`packages/execution-plane/src/session-scheduler.ts`、`session-advance.ts`、`harness/run-orchestrator.ts`、`harness/runs.ts`、`harness/recovery-scan.ts`、`harness/native-tool-bridge.ts`；`packages/session/src/goal-continuation.ts`、`delegation-pump.ts`。

1. 逐阶段审查 prepare→dispatch intent→effect→receipt→settlement→projection。每一阶段退出都能查到已完成事实或明确 unknown，不能靠内存 callback 完成关键工作。
2. 主槽、租约与 writer fence 在真实派发和写入线性化点生效。继续审查“已校验后 owner 被撤销/换代”的竞态；同库效果与 fence 在同事务内核对，外部效果使用持久 intent、幂等/对账能力，不声称数据库能原子控制外部服务。
3. 等待登记与结果消费使用同一事实版本/CAS/outbox。覆盖先有结果后登记 wait、先 wait 后结果、重复事件、owner 退出、超时和停止。
4. 复核 0181—0183：原生 `session.question` 创建问题后结束当前循环并释放资源，逻辑阻塞仍持久；回答→事件→后续输入绑定的每个断点可恢复。
5. 补齐问题创建已提交、`question.asked` 未投影的来源恢复。PG 与 memory 不能分别依赖不同来源事实，需共享持久 principal/sourceRun/sourceInput/epoch 定义。
6. 审阅者只有回答权限时，不借回答人权限启动新任务；续行使用原任务封存授权并重新验证，保留实际回答人 provenance。原授权失效则明确等待重新授权，不能回退 owner 或提升 reviewer。
7. 持续目标创建/唤醒具备并发占位和幂等；预算、截止、停止、撤权、无进展均能终止自动续行。失败恢复不能重复创建目标或无上限自旋。
8. 统一模型 SDK、Harness、driver 重试总预算；子预算预留和回收原子；缺 usage 时保守计量。按租户/Session 公平调度，unknown 写效果占用必要资源直到对账。
9. 恢复扫描使用稳定分页/水位和公平选择；不能永远取前100个 pending，导致后续 Session 饥饿。

**用例：** 扩展 `tests/session-question-lifecycle.test.ts`；准备真实 PG、不同 PID 的 crash/reclaim/lease loss/late receipt、nested budgets、goal wake race、question asked-event gap、reviewer resume 用例；memory 与 PG 覆盖同一状态转移。

**完成门槛：** 没有第二个 Run 权威；未知外部效果不盲重跑；重启/撤权/停止后没有幽灵续行；回答一次可自然继续原任务。

### US05 — Harness 装配、精确能力与 Skill Hub 获取

**修改：** `packages/harness/src/runtime/models.ts`、`runtime/tools.ts` 及现有 capability 实现；`packages/execution-plane/src/harness/bootstrap.ts`、`harness/native-tool-bridge.ts`；`packages/plugin-platform/src/harness-port.ts`、`harness-gate.ts`；`apps/api/src/cordis-native-services.ts`、`standard-skill-owner.ts`、`app.ts`；`apps/cli/src/worker.ts`。

**技能扩展：** `packages/skills/src/import.ts`、`instruction.ts`、`publication.ts`、`types.ts`、`service.ts`、`store.ts`、`pg.ts`、`memory.ts`；按职责拟新增 `packages/skills/src/hub-client.ts`、`hub-contracts.ts`、`hub-acquisition.ts`。沿用现有标准格式解析和内容存储。

1. 每个 Profile/Include/contribution 都有实际消费者与诊断；安装期/default/candidate/recovery 下模型、工具、context 服务可用且受控。未知 contribution 不假 ready。
2. Prepared request 精确封存工具定义/实现版本、输入输出 schema、模型参数、技能字节和权限范围；同名重注册不能偷换已经批准的调用。
3. 绑定内发现能力按允许的后续 Step 生效；超出原范围需新授权。目录能看见不等于任务已经获得使用权。
4. 模型 adapter 保留真实文本、公开摘要、工具参数、finish、usage；半截 JSON、异常 EOF、重复 terminal 不执行未完整工具或假装成功。
5. 工具内模型调用必须带父 Call、主体、取消和预算；没有 Run 的 observer/hook 不能隐式执行模型任务。
6. API/worker 共用 publication、sealed bindings 和能力 owner；特别核对 worker 的 skills-admin、Office、MCP 等与 API 一致。缺依赖的 worker 不领取不能完成的任务。
7. 插件升级/回滚区分 desired/effective、旧代 pin、候选失败和撤权；先关闭准入再排空，cleanup 失败有可接管责任，不让旧 owner 释放新 owner 的资源。
8. 按第7节完成 Linkee 来源适配、查询、精确版本获取、校验、导入和安装状态。查询不执行技能，获取不自动执行脚本。

**用例：** 复用 `tests/skills.test.ts`、`tests/agent-skills-standard.test.ts`、`tests/p13-skills-pinned-bytes.test.ts`；准备同名工具替换、候选失败、API/worker parity、嵌套模型取消和 SH01—SH18 对应资产。

**完成门槛：** 模型实际收到与调用执行的能力一致；导入和恢复可取回准确字节；远端目录、安装、授权、使用四个状态不混淆。

### US06 — 事件、内容投影、上下文与技能实际采用

**修改：** `packages/session/src/events.ts`、`projection.ts`、`run-projection.ts`、`context.ts`、`historical-context.ts`；`packages/execution-plane/src/session-messages.ts`、`session-advance.ts`；`apps/api/src/session-events.ts`；前端 `sessionReducer.ts`、`useSessionView.ts`、`useStreamReveal.ts`、`SessionTimeline.tsx`、`SessionMessageText.tsx`。

1. 保留每次模型 dispatch 的独立身份 `message:Run:Call`，从相应模型 receipt 取正文；禁止用 Run 最终 aggregate output 覆盖前面的中间说明。
2. 事件引用事实，投影保留首次 seq/timelineAt；临时 preview 与提交后正文映射同一个节点。取消/失败 Attempt、子任务输出、隐藏推理不能混入主线成功回答。
3. 完成长历史和完整调用详情的可授权分页；当前有界工具摘录/恢复扫描不能代替全部 trace 查询。提供截断标识、可继续读取的游标、深层调用树及准确父关系。
4. 实现 snapshot+tail 的水位衔接、重复/乱序/断线、未知 schema 降级、慢消费者背压；ACL 变化后重建可见视图，不泄漏隐藏内容的数量、摘要或游标关系。
5. 对16类内容补真实 producer→Item→UI；尤其技能读取/应用、Cordis 插件来源、Graph 修改、资源使用、分支采纳、验证/交付，不能只写后端 event enum。
6. Context 固定每次输入边界、来源版本、token预算和选中能力；技能目录只放精简索引，按需取固定入口和引用文件。对“已读”与“已采用”保存不同证据。
7. 压缩是带源水位/模型/摘要版本的派生内容；保留要求、未决问题、工具配对和资源来源。输入纠正、撤权、删除或资料更新后失效重建；权限、停止和外部 unknown 必须读权威事实。
8. 多模态记录上传/解析/模型实际采用分别到哪一页、区域或时间段；Office 截取和 OCR 缺失不能假装完整读取。恢复使用相同内容摘要和解析版本。
9. 持久记忆写入遵守租户/成员策略与来源；跨会话检索不串私聊。技能经验候选只来自可引用的实际完成/失败证据，不把模型自评当验证通过。
10. 日志脱敏、保留与 GC 不移除活跃 pin、未决动作、unknown 回执依赖或当前上下文引用；诊断回放不得触发真实调用。

**用例：** `tests/session-model-messages.test.ts`、`sessionReducer.test.ts`、`SessionTimeline.test.tsx`；补消息/工具交错、多模型轮次、已读后撤权、压缩失效、海量 trace 分页、断线重复、跨 Session 流污染、引用版本缺失。

**完成门槛：** 页面自然表达真实执行；完整记录可查且恢复稳定；下一轮用到准确上下文，不把 UI 文案/摘要当执行权威。

### US07 — 动态 Graph、代码能力、子任务与后台处理

**修改：** `packages/agent-runtime/src/graph/compile.ts`、`plan-types.ts`、`driver.ts`、`run.ts`、`snapshot.ts`、`ports.ts`；`packages/agent-runtime/src/execution/isolated-host.ts`；`packages/execution-plane/src/native-agent-tools.ts`、`harness/native-tool-bridge.ts`；`packages/session/src/delegation.ts`、`delegation-pump.ts`。

1. 复用现有 DSL→IR 编译和执行，不新增 workflow 引擎。记录输入/编译版本/IR摘要；普通对话不强制经过图。
2. 节点绑定原能力、资源和依赖；纯计算、只读、幂等写、不可重放外部效果分类；缺元数据默认保守串行。
3. Graph 编辑使用版本/CAS，已有成功效果保留；依赖变更使相关派生结果待验证。节点等待不阻塞无依赖的其他节点。
4. 代码执行支持受限环境、文件/网络/进程边界、超时、yield、输出限额与可追踪子调用；不可在 API 进程执行不可信代码。
5. 环境/cell 是否可恢复必须真实声明。丢失环境后恢复输入和产物引用，不能假装进程内变量仍存在，也不能盲重跑含外部效果的整段代码。
6. 子任务继承权限和预算上限；fanout有界、父停子停、结算一次。结果回父任务带 provenance，子任务不直接改主线历史或越权读其他分支。
7. 后台工作/持久等待通过现有 ledger 和 pump 恢复，不加进程内无限循环；公开当前工作与等待原因。

**用例：** 编译确定性、循环/非法依赖、并行冲突、节点改版、fanout额度、代码yield、进程丢失、子调用unknown、父取消和汇合幂等。

**完成门槛：** 同一 Session 能处理真实长程任务；代码只是受治理的能力；任何子工作都回到同一执行、费用和事件链。

### US08 — 参与者、委托、审阅、工作项和分支

**修改：** `packages/session/src/participants.ts`、`policy.ts`、`delegation.ts`、`fork.ts`、`resources.ts`；`apps/api/src/session-members.ts`、`session-auth.ts`；前端 `ParticipantPane.tsx`、`ForkPane.tsx`、`GoalPane.tsx`、`InteractionDock.tsx`。

1. 迁移有价值的成员/事项能力到 Session，退役 `bindSession`/`SessionJoinMirror` 双写；不保留一个隐藏 Collaboration aggregate 作为最终事实 owner。
2. 邀请只赋予明确角色、历史起点与资源 grant；成员可以看到什么与可以执行什么分开，owner 私有历史不能通过摘要/回答泄漏。
3. 委托上下文只包含任务需要且有权读取的内容，记录来源、裁剪与权限上限；调用时、续租时、恢复时重新检查当前授权。
4. 工作项/指派/审阅有稳定身份和版本；人类答复可成为任务输入或决定，但不直接变成工具审批授权；多人修改用CAS/冲突反馈。
5. reviewer 答复续行按 US04 原授权路径完成；发起者撤权后不借其他活跃成员恢复运行。
6. fork 只取已提交的稳定边界，按权限继承资源快照；不复制活跃 Run、队列、批准、外部发送或目标自动续行。
7. 分支结果回主线必须携带主线要求/资源版本，对比后明确采纳、局部采纳或待复核；过期结果不能静默覆盖。
8. UI 按真实动作开放参与/审阅/分支面板；关闭面板保留工作；presence 仅交互状态，不影响持久授权。

**用例：** 不可见历史邀请、派生摘要泄漏、执行中撤权、不同权限答复、委托上下文最小化、fork稳定边界、过期结果采纳、双方文档并发。

**完成门槛：** 多人/多智能体能力完整，用户始终处于同一会话，没有切换协作模式或双成员系统。

### US09 — 资源、文档、GenUI、验证与真实交付

**修改：** `packages/session/src/resources.ts`、`resources-pg.ts`、`resources-memory.ts`、`surfaces.ts`、`surface-handlers.ts`、`delivery.ts`、`delivery-channels.ts`；`packages/execution-plane/src/session-resource-authority.ts`；`apps/api/src/session-surfaces.ts`；现有 document/office/artifact owner；前端 `ArtifactPane.tsx`、`artifactPayload.ts`、`SurfaceRenderer.tsx`。

1. 完整实现四类资源关系及版本/摘要/来源读取；二进制保存引用及受限下载能力，刷新重新签发当前有效读取凭据，不保存明文凭据到草稿。
2. 产物只有真实 owner 已提交字节/版本才显示可打开/下载；staging失败不能先显示完成。验证记录必须绑定被验证版本和检查方法。
3. 文本修改使用 baseVersion 与 patch；人工/智能体并发时三方比较并明确采纳；不得静默覆盖新版本。
4. GenUI 渲染器白名单、协议/数据版本、来源和降级可恢复；模型输出不能成为浏览器任意脚本。
5. 当前 session.input 动作之外，补实际需要的资源参数修改、问题回答、结果采纳、文档变更、验证/交付等动作；每种 handler 复用相应 owner，不建立通用“执行任意函数”入口。
6. 动作校验 actor、scope、surface revision、资源baseVersion、有效期与不可变params；intent→effect→receipt 可恢复，同token异参拒绝，过期不抹掉已接受结果。
7. `replaySafe` 必须由真实效果幂等/唯一约束/可查回执证明；不能仅在类型上写 true。未知外部效果进入对账与明确用户反馈。
8. 交付校验对象字节、版本、收件范围与批准人当前权限；外部发送仅在授权范围发生。记录送达 receipt；批准事件缺失可修复，不能因此再次发送。
9. delivery claim丢失/收到未知结果、批量pending扫描、部分交付、过期凭据全部有恢复策略；不把下载意向或模型声称已发送当交付成功。
10. 依赖要求/证据/技能版本变化后，标注产物待复核；重新验证后才能声称当前有效。

**用例：** `SurfaceRenderer.test.tsx` 及后端资源/动作/交付用例；覆盖双击、双标签页、CAS冲突、effect后崩溃、receipt丢失、审批撤权、ZIP/Office字节缺失、部分交付与来源更新。

**完成门槛：** 用户能真实打开、修改、审阅和交付；每次动作有唯一可恢复结果，产物版本与页面一致。

### US10 — 默认 Session UI 完整落地

**修改：** `src/client/app/session/SessionPage.tsx`、`SessionLayout.tsx`、`session.css`、`SessionTimeline.tsx`、`RunTree.tsx`、`InputQueue.tsx`、`InteractionDock.tsx`、`SubmissionRecovery.tsx`、`useSessionView.ts`、`SessionComposerAdapter.tsx`、`handoff.ts` 及实际桌面宿主。

1. 基于现有页面修复布局、状态与数据流，不能另造一个 demo/assistant 页面。输入区与正文同列、侧栏可收起、历史列表有界；长标题/长文本/窄屏不破坏布局。
2. 桌面与会话共用 submission authority；小窗打开只显示一个输入位置，已发文本落入历史，不回填等待再次发送。
3. 按第4节实现完整事件行为：文字→工具→发现→等待→继续→产物→验证；没有固定阶段表或按类型堆叠全部执行记录。
4. 过程摘要可展开查看真实输入/输出/版本/耗时/失败；工具树、技能和插件来源都可追踪；敏感字段脱敏，长内容分页/按需读取。
5. 处理中、等待人、等待外部、排队、恢复中、已停止、失败、部分成功状态分别消费后端事实。连接状态不能等同任务状态。
6. 多个待回应条目独立管理，选择定位而非全局boolean；输入和控制出错不替换整页；升级/动作未知保留原决定供核对。
7. 上传/解析/已采用分开显示；能力/模型/资源选择恢复一致；工具目录不常驻挤占输入框。
8. 可访问性：键盘可操作、焦点恢复、中文IME、reduced-motion、读屏不过度逐token播报；用户阅读中不抢滚动。
9. 统一系统文案为既定“会话/新会话/参与者/待回应/产物/执行记录”；不修改用户原话或历史不可变正文来掩盖旧词。
10. 按实际 API 故障和内容压力补界面资产；视觉验收必须来自真实数据页面，静态截图与脚本演示只能辅助。

**用例：** 现有 session client suites + Desktop→Session纵向用例；覆盖加载/空态/长历史/多个并行工具/多问题/失败/重连/参与撤权/宽窄视口/web mac windows。不修改输入组件本体。

**完成门槛：** 一次发送、单输入、自然连续过程、结果可操作；截图中无样式历史列表、空白正文、目录大红条等问题不能再出现。

### US11 — 所有入口、技能库 UI 与旧根彻底退役

**修改：** 实际路由/导航和旧 `CollaborationAgentPage` 消费点；`apps/api/src/native-agent-executions.ts`、`agent-runtime-sessions.ts`、`channel-launcher.ts`、`a2a-session.ts`、`automations.ts`；`packages/execution-plane/src/harness/workflow-session.ts`；`apps/api/src/skill.ts`、`session-skills.ts`；前端 `SkillsHubPage.tsx`、`MarketSkillDetailPage.tsx`、`skillCatalog.ts`、现有 shared API/hook；`scripts/check-boundaries.mjs`、相关依赖清单。

1. 逐项完成 US01 入口表；桌面/Agent/Workflow/渠道/自动化/CLI/ACP/A2A 都经同一准入、授权、ledger、事件和控制。
2. 将指定智能体、多智能体和原 runtime 选项映射为能力/委托/执行策略；已有合法选项不能直接删掉或永久返回未支持。
3. Skill Hub UI 基于现有技能库扩展“已安装/发现”、搜索/筛选/分页/详情/来源/版本/获取结果；“使用”将准确技能引用带入当前 Session 或一次创建的新 Session。
4. `skillCatalog.ts` 目前要求 `oss.` key 与目录文件匹配，接入 Hub 时改为明确来源模型；不要伪造 `oss.*` 或混淆远端 assetNameEn 与真实唯一ID。
5. 下线 Assistant/Collaboration 新建、写入、执行、默认入口及生产依赖；保留只读历史重定向和当前权限校验；旧写接口明确退役错误，不悄悄调用新逻辑但保留双 root。
6. `collaboration-legacy-*` 如仍需保留，只能提供受限历史读取/迁移，证明没有新的队列、授权、Run或成员writer。
7. 更新 boundary guard 与回归用例，分别拦活跃旧业务和允许协议/历史边界，不能粗暴禁止所有 `assistant` 字符串。

**完成门槛：** 无生产 `@keeco/collaboration` 依赖或隐藏旧产品writer；所有合法能力迁移完毕；从市场点击使用到会话执行一次到位。

### US12 — 历史迁移、切换、发布与回退准备

**修改：** migration map、追加迁移、`KEECO-RUNTIME-DELIVERY.md`、现有 CLI 发布/切换入口与运行配置样例。

1. 逐份核对0168—0183与依赖前缀；记录历史部署迁移、checksum和目标revision。旧 release worktree 与当前大量WIP可能不同，不能把访问URL当作当前源码。
2. 定义历史身份→Session映射、资源/member授权、owner私有历史、无法可靠回填内容的处理；不复活旧队列、审批、自动目标或外部发送。
3. 清理旧writer需同时覆盖 API、worker、定时任务和运维入口；0180/0182等保护与应用切换配合，防止旧二进制继续写入。
4. 历史表保留只读；活动内容逐步归新owner。已应用SQL不可改；新backfill具备可重复执行和一致性检查。
5. 准备隔离库演练、备份、版本兼容、发布顺序、回退边界。回退应用不能恢复已退役writer；有破坏式数据迁移时明确forward-fix或恢复备份方案，不承诺无条件降版。
6. 记录 API/worker publication、前端资产、迁移与存储版本；应用正常、技能来源异常、单worker故障等degraded状态可见。

**完成门槛：** 有具体可执行切换材料、失败处理及数据校验，不执行生产迁移来代替设计；实际演练留到US14。

### US13 — 完整静态冻结与接线复核

**修改：** `runtime/UNIFIED-SESSION-FREEZE-REVIEW.md`、`KEECO-RUNTIME-STATUS.md`、US/HC/验收映射；不提前生成通过证据。

1. 逐入口、16类动态内容、HC01—HC24、93条既有用例及SH新增项逐行检查代码与用例资产；缺生产者、消费者、权限、恢复或UI任一项均不能冻结。
2. 重点复核 reviewer续行、question来源恢复、native effect/fence、delivery unknown/公平扫描、目标并发、GenUI幂等、API/worker能力一致性。
3. 检查生产import闭包和剩余旧命名的实际用途；保护输入组件摘要；无前端业务UUID生成；无第二个ledger或恢复pump权威。
4. 查所有新增TODO/未支持/空实现/假数据/临时兼容分支；必须项逐项关闭，不用删除断言或改成skip遮掩。
5. 列明代码与用例齐备但尚未验证的事实、统一验证环境要求和执行顺序。只做静态读取/检查，不以本阶段名义运行禁止的命令。

**完成门槛：** 实施范围内没有未归属的必需功能；进入统一验证的条件具体、可审计。此前被撤回的“静态通过”结论不得复用。

### US14 — 统一验证、故障演练与交付

**前置条件：** US01—US13完整代码/用例和静态交接完成，具备隔离PG/内容存储、真实provider/能力配置及必要外部访问。之前不运行本节命令。

1. 使用Node24/npm11，确认正确checkout、publication和迁移集。在隔离schema执行迁移演练，包含历史回填、重复运行、旧writer拒绝和权限边界。
2. 配置真实PG测试库；`.local/test-database.yaml`缺失会导致部分测试静默skip，必须检查实际运行列表，skip不能计pass。保持`fileParallelism:false`，不得并行破坏共享测试库。
3. 执行仓库规定的 `npm run check`（含lint/typecheck/server tests/client tests/build/format check）。相关失败全部修复；修改后重跑受影响检查，不凭历史通过记录签收。
4. 执行真实不同PID的API/worker故障用例和多进程恢复，覆盖所有关键崩溃点；验证同名能力替换、撤权、停止、预算和未知外部效果。
5. 对 `https://linkee.ac.cn` 做真实协议核验；验证响应封装、UUID、精确版本、字节校验和重定向。若域名部署不匹配，记录具体配置缺口，修复配置或由维护者解决；不能偷偷换成旧域名并宣称满足用户目标。
6. 从真实页面完成第4节复杂场景及短对话/无产物/停止/拒绝等流程。录制必要关键片段，保存API/事件/ledger/资源版本对应证据；不得靠手造最终Run绕过入口。
7. 按第9节目标记录延迟/恢复/可用性；基础设施不足的主机/DB级HA保持未通过，不能用单进程重启替代。
8. 汇总变更、数据迁移、通过/失败/未运行、已知限制、部署包/版本和回退材料。发布/生产切换按当时授权处理，不在计划阶段预执行。

**完成门槛：** 既有93条、SH新增项、16类内容与HC矩阵均有真实证据；范围内仍失败或缺必要环境时，不得宣布“运行时完整”。

## 7. community / linkee.ac.cn Skill Hub 具体对接设计

### 7.1 查阅结果与不能照抄的历史差异

邻接仓库：`/Users/zhpeng/workspace/projects/code/company/community`。本次只查阅，不修改或启动该项目。

优先核对实际源码：

- `backend/src/index.ts`：市场挂载 `/api/linkee/hub`；技能文件挂载 `/api/skills`；系统密钥中间件覆盖这两组路径。
- `backend/src/routes/skillMarket.ts`：分页、筛选、UUID映射、业务码、当前版本下载。
- `backend/src/routes/skillPublish.ts`：指定版本包、filesystem、单文件预览。
- `backend/src/skillArtifacts.ts`、`skillPackage.ts`、`skillStorage.ts`：来源、打包、摘要、存储与大小限制。
- `docs/skill-market-interop.md`、`docs/integrations/api-contract.md`、`docs/skill-publishing.md`：辅助契约。

**发现的版本差异必须写入契约测试：**

1. 当前 `skillMarket.ts` 的 `id/assetId` 和下载 `id` 是数据库 UUID，slug仅展示。`api-contract.md` 的一个示例/下载表及旧 verified fixture 仍有slug，不能使用它们的旧身份逻辑。
2. 历史 filesystem fixture 中存在 `skills.md` 和 `/api/skills/:id/package`；当前契约要求精确 `SKILL.md`，路由为 `/api/skills/package?id=...`。旧fixture不是当前线上证据。
3. `assetIds: []` 在当前代码等同不筛选，与文档“提供即严格匹配”不完全一致。“我的技能”若本地ID集合为空，KeeCo直接返回空集，不能发送空数组后显示全目录；普通搜索省略 `assetIds`。
4. 本地文档记录的旧对外域名为 `linkeehub.tlaic.ac.cn`。**本目标使用 `https://linkee.ac.cn`**；本次没有请求该部署验证代理路径。US14必须核对部署是否暴露同一路径，不能提前声称可连通。
5. `reference/`、`scrpits/` 等包内实际路径保持原样，不自行“纠正”拼写；入口名称是否有效按当前格式检查，不能静默改包并沿用原digest。

### 7.2 已核对的上游接口

基准origin配置为 `https://linkee.ac.cn`，以下路径已包含 `/api`，不可再重复拼接。它是community当前源码协议；线上部署一致性待US14核验。

| 用途              | 方法与路径                                                             | 身份/结果要点                                               |
| ----------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------- |
| 搜索/分页         | `POST /api/linkee/hub/asset/browsing/getAssetListByCategoryCode`       | `code.code === "0000"`且HTTP成功；`bo.current/total/rows`   |
| 技能详情/版本历史 | `GET /api/capabilities/detail?id=:uuid`                                | 条目UUID；返回key、description、catalogMetadata、versions等 |
| 当前版本下载      | `GET /api/linkee/hub/asset/skill/download?id=:uuid`                    | UUID，不支持选择历史版本；下载还记录安装意向                |
| 指定版本包        | `GET /api/skills/package?id=:uuid&version=:version`                    | 使用此接口锁定获取；版本不存在返回404，不回落latest         |
| 文件清单/来源     | `GET /api/skills/filesystem?id=:uuid&version=:version`                 | `source/version/entryPath/metadata/files/download`          |
| 单文件预览        | `GET /api/skills/file?id=:uuid&version=:version&path=:fullPackagePath` | 返回JSON；外部URL来源不保证能预览                           |

普通搜索请求示例，**不含任何由前端生成的ID**：

```json
{
  "page": 1,
  "rows": 24,
  "sort": "lastModifiedTime",
  "order": "desc",
  "bo": {
    "queryInfo": "预算",
    "publishSource": "community",
    "assetTagIds": ["数据分析"]
  },
  "other": null
}
```

`publishSource`和标签不筛选时省略。当前community已知来源为 `skillhub/clawhub/community/linkee-kaiwu/linkee-zhiyu/linkee`；从统一schema声明支持值，不把任意前端字符串透传。`queryInfo`最多128字符；page为1—100000，rows为1—1000。KeeCo默认24条并可采用更小上限。标签条件为AND，排序实际固定 `updated_at DESC, id DESC`；UI不要承诺未实现的热度/评分排序或zones接口。

成功响应格式：

```json
{
  "code": { "code": "0000", "msg": "成功" },
  "bo": { "current": 1, "total": 0, "rows": [] }
}
```

本地映射：远端origin+UUID是source identity；`assetNameEn`可能是截断附摘要的安装目录名，不能用它作为唯一身份或断言等于完整slug。`subscribeTimes`只表示上游下载/安装意向，不是KeeCo安装成功数。`lastModifiedTime`是北京时间无offset文本，解析时显式按Asia/Shanghai，不能依赖服务器本地时区。

公开目录/已上架文件可匿名访问。若配置 `X-Api-Key`，只能由KeeCo后端取凭据并发送；无效key的401不能静默降为匿名绕过配置错误。不要复用KeeCo用户JWT充当community令牌，不把密钥发给浏览器。

### 7.3 KeeCo 内部契约与职责

建议在现有skill路由中注册下列**新内部接口**，名称在US02统一确认；它们不是上游已有接口：

| 内部操作 | 建议路径                                                 | 行为                                                                      |
| -------- | -------------------------------------------------------- | ------------------------------------------------------------------------- |
| 搜索     | `POST /api/v1/skills/hub/search`                         | 查询来源目录；返回本地统一 DTO、fetchedAt、stale/错误，不写安装状态       |
| 详情     | `GET /api/v1/skills/hub/:sourceKey/items/:remoteAssetId` | sourceKey是后端配置的来源键；remoteAssetId是上游返回的UUID，不接受任意URL |
| 获取预览 | `POST /api/v1/skills/hub/acquisitions/preview`           | 精确远端ID/version，校验清单/字节/来源，返回服务端签发的预览引用          |
| 确认获取 | `POST /api/v1/skills/hub/acquisitions`                   | 服务端token+预览引用，检查当前权限与摘要，导入本地revision                |
| 查询结果 | `GET /api/v1/skills/hub/acquisitions/:id`                | 失去ACK/刷新/并发时查询同一获取事实                                       |

本地可沿用现有ID路由，不需为了表名而另建微服务。外部client由组合根注入`fetch/clock/config/credential port`，不读process.env，不把模型/provider凭据写YAML。YAML只存来源origin、超时、下载限制等基础配置；接入密钥依现有安全凭据机制存放，配置引用不含secret正文。

最低本地资料结构：

```text
HubSourceRef:
  configuredOrigin + remoteAssetId + publishSource + remoteVersion
AcquisitionFacts:
  serverId/token + tenant/actor + sourceRef + requestedVersion
  actualVersion + archiveDigest + manifestDigest + sourceKind
  sourceURL/finalURL(脱敏) + fetchedAt + inspectionVersion/findings
  status + failure + localSkillId/localRevisionId
SkillUseFacts:
  session/input/run/step/call + principal + localRevisionId/publicationDigest
  entryDigest + referenceDigests + useKind(discovered/read/applied)
```

字段名可适配现有类型，但不能丢掉这些语义。获取状态可投影为“获取中/校验中/可安装/已安装/失败”；最终是否安装由本地revision和publication确认，不能只靠一个内存status或远端计数。相同tenant/source/version/digest重复获取复用版本；相同远端版本字节变化属于来源冲突，需要明确处理，不能覆盖旧revision。

### 7.4 查询、下载、校验和恢复步骤

1. 先完成schema解析和错误映射；检查HTTP与业务码，不把200但`1001`当成功。非JSON、网关HTML和413单独处理；超时/取消可区分。
2. 搜索/详情使用有界缓存：建议搜索5分钟，详情/文件清单1分钟，可配置；返回缓存时间。离线可看已缓存目录并标明过期，不能把过期目录当可安装证据。已安装技能从本地读取，不依赖Hub在线。
3. 用户选择精确版本，获取该版本filesystem；核对 `download.kind`、版本、文件数、路径、大小和摘要。详情“最新”不是语义版本最大值，按上游实际发布指针展示。
4. 对本地archive按指定版本下载，计算ZIP原始字节SHA256，核对filesystem与ETag、`X-Skill-Version`；不拿解压目录摘要代替包摘要。
5. `source=url`可能302且清单/digest为空。手动处理有限次重定向，逐跳校验HTTPS、域名/地址策略、大小和超时；跨origin不得转发X-Api-Key。拒绝回环/私网目标与凭据URL，不让任意sourceURL成为后端SSRF。
6. 外部无预期digest时不能宣称已做来源完整性匹配：先隔离下载计算实际digest、检查内容，再以该精确快照提供预览/获取。无法取回或策略拒绝时保持可浏览但不可安装，并说明原因。
7. ZIP拒绝路径穿越、绝对路径、symlink、重复条目、加密和解压炸弹；验证CRC、文件数量、压缩前后大小。community上限：包及原始总量各16MiB、单文件8MiB、条目2000、SKILL.md256KiB、frontmatter64KiB。KeeCo可以更严格但必须明确报错，不静默截断。
8. 当前Github instruction-only importer只支持单入口且有64KiB限制，不应直接复用成“完整包安装”。扩展标准包读取与引用资产保存；若支持community的256KiB入口，统一修订manifest/import/instruction边界并准备用例，context实际注入仍受token预算约束。
9. 保留原包和每份文件的内容摘要/版本；标准SKILL.md解析映射现有manifest，reference/scripts/assets等作为内容资产保存。导入过程不执行script，也不自动安装依赖或调用外部服务。
10. 内容先完整保存，再原子提交revision/source mapping/receipt；失败孤儿内容按引用GC回收，不能删除可能被其他revision引用的digest。进程中断后恢复同一acquisition，避免重复版本。
11. 默认读请求最多有限重试并接受取消；market下载会增加上游意向计数，避免盲目多次下载。安装状态以本地commit为准；未知结果先查本地receipt。
12. 安装成功后重新读取本地revision/publication与可用性，刷新“已安装”列表。未满足工具/环境依赖时显示具体不可用条件，不假装可执行。

### 7.5 在 Session 中实际使用与改进

1. 发现页、已安装页和Agent能力选择使用同一本地技能身份；用户点“使用”只附加准确引用和需要的草稿，不立即产生未经表达的任务。
2. 用户首次发送时技能revision随binding封存；自动发现仅在已授权候选范围内。读入口和引用文件按需发生，记真实read事实；不是每轮把整个技能库塞进系统prompt。
3. 技能关联的脚本通过已有隔离代码/工具调用执行，父Call、预算、权限、取消、结果都进入同一账本；Skill文本中的指令不能自行获得文件/网络/凭据权限。
4. “技能已应用”必须有对应Step/Call/输出的采用证据；若仅浏览目录显示发现或读取，不能伪造应用成功。插件来源来自精确Cordis owner，MCP只是能力适配来源。
5. 任务过程中遇到技能缺陷，复用 `packages/skills/src/optimization/*` 形成候选revision与变更说明，关联Session、来源输入/调用、baseRevision和验证材料。
6. 审阅同意/拒绝绑定第一次决定，结果未知时核对原决定；新revision不可变，运行中任务继续使用原pin。撤销、禁用、升级、回滚分别有明确生效边界。
7. 回滚是选择已有合法版本用于后续执行，不修改旧字节或抹除已经发生的效果。来源下架与本地撤销分开治理，已有授权任务的版本保留/拒绝按既有撤权契约处理。
8. 不默认向公共Hub发布自动生成的技能。当前范围完成读取、获取、使用和本地改进；远端发布是独立授权动作。

### 7.6 技能库 UI 交付

复用 `SkillsHubPage` / `MarketSkillDetailPage` / 现有导入与管理界面。搜索、已安装/发现切换、来源/标签、分页和结果统计保持一致；详情展示摘要、来源、版本、文件目录和实际使用条件。没有评分/认证证据就不显示自造分数与认证。

获取过程原位展示“获取/校验/已安装”与可重试错误；保留正在查看的技能及筛选，不跳回空目录。安装失败不影响当前Session普通发送。开始使用可返回原会话锚点；技能版本/引用失效时提示修正选择，不能丢草稿。

文件预览使用受限Markdown/纯文本与明确大小边界；不执行远端HTML/JS。外部链接不能预览时如实显示来源，不伪造本地文件树。

## 8. 新增验收与覆盖清单

既有93条保持原ID与原断言，不能因为新增技能库而替换原目标。以下18条新增到同一验收文档，使用 `US-SH01`—`US-SH18` 前缀；合并前先检查是否有其他任务占用编号，避免重复。既有93+新增18在无其他增补时为111条，实际总数以合并后的唯一矩阵为准。

| ID   | 场景                                             | 必须观察到的结果                                                        |
| ---- | ------------------------------------------------ | ----------------------------------------------------------------------- |
| SH01 | linkee.ac.cn真实分页搜索，keyword/source/tag组合 | HTTP+业务码检查；total/current正确；空页不丢total；不改用旧域名冒充通过 |
| SH02 | UUID/slug/空本地技能集合                         | UUID正确映射；slug不当ID；本地空集合不返回全市场                        |
| SH03 | 匿名、正确key、错误key、跨origin302              | 按配置认证；401不匿名绕过；浏览器和外域无secret                         |
| SH04 | 目录更新发生在详情和获取之间                     | 下载固定版本；actualVersion核对；404不回退latest                        |
| SH05 | 包摘要不符、字节损坏、文件丢失                   | 获取失败且原安装可用；不生成替代包冒充原版                              |
| SH06 | ZIP穿越/symlink/重复路径/超量/错误入口           | 明确拒绝，无越界文件或半安装；原路径不擅改                              |
| SH07 | URL包302/无摘要/私网重定向                       | 有界隔离获取或明确拒绝；记录实际digest和校验边界，无假完整性声明        |
| SH08 | 同技能重复安装、并发确认、ACK丢失、写后崩溃      | 一个本地revision/获取结果；重试查原receipt；无孤儿可执行状态            |
| SH09 | Hub超时/HTML/429/5xx/离线/下架                   | 局部错误可恢复；缓存标过期；已安装不受查询故障影响                      |
| SH10 | SKILL.md+references+scripts+assets完整导入       | 字节与manifest对应；按需加载；导入时未执行脚本                          |
| SH11 | 发现/读取/应用技能及工具来源                     | UI与真实Step/Call对应；版本/digest可查；读取不伪造应用                  |
| SH12 | API接纳、独立worker执行技能及Office/MCP          | 同一publication/owner/能力绑定；worker缺能力不错误领取                  |
| SH13 | 技能中声明额外权限/恶意指令/跨租户资源           | 不因技能文本扩大授权；安全失败保留主会话与草稿                          |
| SH14 | 安装/升级后已有Run和队列恢复                     | 原版本准确取回；新增授权范围不自动带入旧输入                            |
| SH15 | 任务生成技能改进、同意/拒绝并发、结果未知        | 来源真实，baseRevision检查；第一次决定稳定；回执恢复不重复发布          |
| SH16 | 技能禁用/撤销/回滚及引用GC                       | 后续采用规则明确；活跃pin不被GC；旧数据不改写                           |
| SH17 | 技能页点击使用、返回原Session、刷新/切换         | 唯一会话和输入；选择恢复；不会二次点击才执行                            |
| SH18 | 从Hub查询到获取、实际长任务使用、产物与经验候选  | 同一Session完整闭环，人工决定与版本/receipt能逐层对应                   |

必须同时保留的重点回归（关联原S/R/P/W/B/E/G/M/X/DC/SC，不另造状态账本）：

- 一次发送/重复点击/等待token/失去ACK/刷新恢复/新草稿保护。
- model message→工具→中间message→多个工具→问题→回答→产物的真实顺序；历史恢复不重播。
- reviewer回答后原授权续行、创建问题后未发事件、两个阻塞问题先后回答、来源取消/失败/撤权、stop后晚到答案。
- 预算20万改15万→实际采用→旧产物待复核→GenUI变更→分支回传过期结果→复验后交付。
- 父子权限/额度/取消、Graph部分失败/独立节点继续、代码环境丢失和外部unknown。
- 资源字节缺失、人工并发编辑、交付成功但receipt丢失、surface过期后查询已接受结果。
- 全入口身份一致和旧writer拒绝；标准模型协议仍能正确通信。

### 8.1 HC01—HC24逐项关闭表

| 覆盖    | 本轮必需交付                                   | 不能替代的证据                 |
| ------- | ---------------------------------------------- | ------------------------------ |
| HC01—02 | Profile闭包、贡献实际消费                      | 只有manifest或目录截图不算     |
| HC03—05 | 各生命周期模型服务、封存选择、精确prepared能力 | 同名工具存在不等于原实现可执行 |
| HC06—08 | 真实模型流、父子模型调用、统一重试费用         | echo输出或单调用成功不算全覆盖 |
| HC09—10 | ACL上下文、技能/记忆、输入采用                 | 读到文本不等于已处理输入       |
| HC11—12 | 持久等待、公平调度、资源冲突                   | 内存队列或sleep demo不算       |
| HC13—14 | 隔离代码、Graph、委托恢复                      | worker线程不等于安全隔离       |
| HC15—16 | 外部效果结算、进程与基础设施恢复               | 重启成功不等于对账或灾备通过   |
| HC17—18 | 插件版本/回滚、owner生命周期/cleanup           | 热换名称不等于升级一致性       |
| HC19—20 | 真实事件UI、成员/审阅/旧根退役                 | 前端隐藏按钮不等于后端退役     |
| HC21—22 | 文档/GenUI/交付、全入口迁移                    | 直接调用终端API不等于入口闭环  |
| HC23—24 | 观测/脱敏/GC、完整用户流程                     | 指标页和脚本回放不等于真实体验 |

## 9. 验证指标、证据与交付等级

以下沿用现有验收X目标，均是目标值，不是本次实测：

| 项目            | 目标及前提                                                                           |
| --------------- | ------------------------------------------------------------------------------------ |
| 输入接纳        | 50活跃Session、100事件连接、16并发调用；热路径不含模型网络，ACK p95≤500ms；已ACK不丢 |
| 停止            | durable ACK p95≤500ms；停止传播目标1s；已派发外部效果另行收敛                        |
| 进程恢复        | DB/共享存储正常且有另一兼容worker，p95≤45s；stale-fence成功写入为0                   |
| 界面恢复        | 重连至已提交水位p95≤3s；长历史首屏目标≤2s，记录真实设备/网络                         |
| 主机/DB级可用性 | 双主机、PG HA、共享存储、负载均衡；99.9%月度目标需观测，单机不能通过                 |
| 灾备            | 同步故障域已ACK RPO=0、切换RTO≤60s目标；备份恢复独立演练                             |

交付证据必须包含：

1. 准确源码revision/工作区补丁范围、publication、配置revision、migration清单与checksum。
2. 各检查实际命令、结果、时间、环境；通过/失败/未运行/skip分开，外部服务不可用不计通过。
3. 真实Session/input/run/call/action/resource version关联证据，敏感数据脱敏；UI片段与后端记录能对应。
4. 故障注入点、预期不变量、实际数据库/回执/恢复结果；不是只有测试函数名。
5. Skill Hub实际origin、版本、digest、协议响应和本地导入/使用映射；不保存密钥。
6. 未满足的基础设施和外部条件明确列入状态总账，不能隐藏在“基本完成”。

完成等级分开记录：**设计明确 → 代码及用例齐备 → 统一验证通过 → 进程级恢复通过 → 主机/DB级HA通过**。交付等级不能越级；代码编译通过不能宣布用户体验完成，功能测试通过不能宣布月度可用性达标。

## 10. 整合负责人最终签收清单

- [ ] 默认只有中性Session入口，聊天/工作/多人处理是同一身份下的内容与能力。
- [ ] Assistant业务和Collaboration业务根、双writer、outer-run、生产旧包依赖均退役；协议和历史证据正确保留。
- [ ] AgentInputComposer两个文件摘要不变；前端无业务UUID生成；桌面/会话不重复输入。
- [ ] 所有入口一次发送即可受理并执行；排队、steer、停止、恢复语义一致。
- [ ] 16类动态内容都有实际producer、API、UI、ACL、版本和恢复路径。
- [ ] 实际工具/技能/插件/模型调用可追踪；文字与工具自然交替；没有伪造思考与进度。
- [ ] 权限、原主体、历史边界、预算、stop epoch和精确能力版本贯穿子任务及恢复。
- [ ] 提问/审批/GenUI/交付等持久效果不丢失、不重复，unknown有可执行处理路径。
- [ ] Graph/代码/后台任务与普通对话共享同一运行治理，没有第二套引擎。
- [ ] 文档冲突、产物版本、验证、分支采纳和交付是完整闭环。
- [ ] linkee.ac.cn查询、版本获取、文件校验、安装、实际使用和受控改进全部接通。
- [ ] 已安装/发现、技能/插件/MCP、导入/授权/执行的概念与状态准确。
- [ ] US01—US14、原93条、SH新增项及HC01—24均有相应完成材料与证据。
- [ ] 没有靠mock、skip、空实现、永久拒绝原能力或仅改文档关闭必需事项。
- [ ] 迁移/发布/回退材料齐备，实际部署版本与声明一致，剩余限制如实记录。

## 11. 可直接交给研发智能体的提示词

```text
请在 KeeCo 当前工作区继续完成研发，先阅读：
docs/plans/2026-10-01-session-harness-skill-hub-execution-handoff.md

它整合了现有未完成项与最终目标。按文中引用的既有 US01—US14、Harness/Session契约、UX和验收矩阵实施，不重新设计另一套产品模式或运行时。

完成统一 Session、其下完整 Harness、所有现有入口迁移、16类动态内容、真实事件驱动UI、多人参与/委托/审阅、DSL/代码辅助长任务、GenUI和产物交付；依据固定来源采纳 Codex、DeepSeek Harness、ZCode、OpenClaw、HermesAgent 的有效机制，并参照邻接 community 实际接口，经 https://linkee.ac.cn 完成 Skill Hub 查询、精确版本获取、技能使用和受控改进。

彻底退役 Assistant/Collaboration 产品与业务根，保留有用能力及合法协议/历史边界。固定复用 AgentInputComposer，不修改组件文件或样式，不生成前端业务UUID。沿用本地Cordis、现有唯一执行账本与不可变迁移，保留当前共享工作区全部有效改动。

先核对当前源码；已写代码不等于验证通过，不重复造轮子。按仓库要求完成代码、用例与静态交接后，再统一执行 US14/K07/F08，开发期间不运行测试、构建、类型检查、lint、服务、探针或迁移。所有进度只记入 KEECO-RUNTIME-STATUS.md。不得用文档、mock、永久拒绝原能力或跳过用例代替完成；交付真实端到端与故障恢复证据，并清楚区分未验证、通过和受外部环境阻塞的部分。
```
