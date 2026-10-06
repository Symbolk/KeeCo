# 四项目借鉴与本地落地矩阵

本采用矩阵服务于 [Harness—Session 全系统设计](../docs/plans/2026-09-29-harness-session-system-design.md)；具体模块归属以唯一实施计划和 Harness/Session 契约为准，旧表中的路径用于迁移映射，不能据此另建平行服务。落地映射见 [统一会话迁移映射](UNIFIED-SESSION-MIGRATION-MAP.md)（US01 交付物，2026-09-29）。

状态：2026-09-29 设计研究，未引入任何运行依赖，未执行上游程序。只使用官方仓库。四个项目为 openai/codex、deepseek-ai/deepseek-harness、zai-org/ZCode、openclaw/openclaw。

本次锁定的是研究时可访问的分支 HEAD，**不是声称各自的稳定发行版**。完整提交、源文件 URL、SHA-256 见 [机器可读来源锁](four-project-reference-lock.json)。旧 `upstream-lock.json` 记录已吸收内核的来源，本次不改写它，也不升级本地 Cordis。后续吸收代码时在该来源锁之外登记新的本地差异与 NOTICE。

| 项目                         | 本次研究提交                               | 采用角色                                     |
| ---------------------------- | ------------------------------------------ | -------------------------------------------- |
| openai/codex                 | `c248f6d48b97eb4a2aa56147a0b11b7d763278b9` | 身份分层、定向输入和明确终态                 |
| deepseek-ai/deepseek-harness | `4878cdabd87d4041bdaff61d04c966883b9fd07a` | Cordis 服务组合、Session 事实和有条件续行    |
| zai-org/ZCode                | `29628c9acdb81b703bbd4080c207a0e7ce5e276e` | 纯分析器、依赖图及执行资源边界               |
| openclaw/openclaw            | `f2715ed30db3396b5f3814c1d325467ad5e72664` | 会话串行、跨会话并发、能力可用性和上下文维护 |

## 1. Codex：借鉴生命周期，保留 KeeCo 权威

已核实：TurnSteerParams 要求 expected_turn_id，TurnInterruptParams 指向 thread 与 turn；TurnCompletedNotification 独立携带终态。RegularTask 的启动准备受取消令牌约束。turn_steer 测试覆盖无活跃 turn 和输入过大拒绝。来源：[协议](https://github.com/openai/codex/blob/c248f6d48b97eb4a2aa56147a0b11b7d763278b9/codex-rs/app-server-protocol/src/protocol/v2/turn.rs)、[任务实现](https://github.com/openai/codex/blob/c248f6d48b97eb4a2aa56147a0b11b7d763278b9/codex-rs/core/src/tasks/regular.rs)、[原测试](https://github.com/openai/codex/blob/c248f6d48b97eb4a2aa56147a0b11b7d763278b9/codex-rs/app-server/tests/suite/v2/turn_steer.rs)。

| 借鉴编号 | KeeCo 采用                                                      | 文件落点                                               | 必须改变/不采用                                     | 验收          |
| -------- | --------------------------------------------------------------- | ------------------------------------------------------ | --------------------------------------------------- | ------------- |
| C01      | Session / Run / Item 三层身份；同一 Session 可容纳多轮和能力    | contracts/session.ts、collaboration/session-service.ts | 不把 Codex Thread 数据库或 Rust app-server 嵌进系统 | S01、S02、S08 |
| C02      | steer 精确指定 runId + expectedRevision，不向“当前任意运行”投递 | session-inputs.ts、run-ledger.ts                       | 不照搬客户端自定业务身份；KeeCo ID 由服务端发放     | S06、S07、R04 |
| C03      | ACK 与 stopped/completed 分离；部分输出与最终结果分离           | session-events.ts、统一前端 reducer                    | 不用按钮成功/连接断开制造完成状态                   | S09、S10、E03 |
| C04      | 原测试转成 KeeCo 契约场景                                       | tests/unified-session-inputs.pg.test.ts                | 不能将上游测试通过计为 KeeCo 通过                   | S06、S07      |

## 2. DeepSeek Harness：借鉴可组合的能力和追加事实

已核实：followup、steer、inject 的唤醒时机不同；实时 assistant stream 与持久 Session 事实分开；Goal round driver 在空闲、目标版本及轮数条件下安排续行，持久化失败不会被等同于已完成。来源：[Agent](https://github.com/deepseek-ai/deepseek-harness/blob/4878cdabd87d4041bdaff61d04c966883b9fd07a/packages/core/agent/README.md)、[输入 dispatch](https://github.com/deepseek-ai/deepseek-harness/blob/4878cdabd87d4041bdaff61d04c966883b9fd07a/packages/core/agent/src/dispatch.ts)、[Session](https://github.com/deepseek-ai/deepseek-harness/blob/4878cdabd87d4041bdaff61d04c966883b9fd07a/packages/core/session/README.md)、[Goal 实现](https://github.com/deepseek-ai/deepseek-harness/blob/4878cdabd87d4041bdaff61d04c966883b9fd07a/packages/goal/goal-round-driver/src/index.ts)。

| 借鉴编号 | KeeCo 采用                                               | 文件落点                                              | 必须改变/不采用                                                   | 验收          |
| -------- | -------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------- | ------------- |
| D01      | 本地 Cordis 的注入、作用域、dispose、Profile/Include     | 已有 harness、plugins、Cordis 五个本地包              | 不再引入 @deepseek-ai 应用模块，不递归复制上游依赖图              | P01、P02      |
| D02      | accepted / consumed / processed 证据不同，注入与唤醒不同 | agent_run_inputs、SessionInputService、run-ledger.ts  | 受理事务必须由 PG 控制，不能照用进程内 attribution 作为跨进程身份 | S03、R03、R05 |
| D03      | 同一 Session 上受控续行，停止使自动续行失效              | goal-continuation.ts、session-controls.ts             | 加入 PG 持久任务、额度预留和 stopEpoch；定时器不是恢复依据        | G01、G02、R09 |
| D04      | 候选代次准备/提交/排空与资源释放                         | harness/lifecycle.ts、plugin-platform/harness-port.ts | Cordis Fiber 不能作为分布式 owner 或租户沙箱                      | P03—P08       |

## 3. ZCode：借鉴局部编排表达，不再建立工作流引擎

已核实：dynamic-workflow 将类型、Schema、依赖和站点身份分析放在纯库中；运行宿主负责子进程和协议，终局由引擎裁决。ToolScheduler 做拓扑排序和并行分组，但缺少名称与安全元数据时存在允许并行的分支。来源：[分析器结构](https://github.com/zai-org/ZCode/blob/29628c9acdb81b703bbd4080c207a0e7ce5e276e/apps/zcode-cli/packages/dynamic-workflow/README.md)、[运行宿主](https://github.com/zai-org/ZCode/blob/29628c9acdb81b703bbd4080c207a0e7ce5e276e/apps/zcode-cli/packages/dynamic-workflow-runtime/README.md)、[调度器源码](https://github.com/zai-org/ZCode/blob/29628c9acdb81b703bbd4080c207a0e7ce5e276e/apps/zcode-cli/packages/core/src/tool/scheduler.ts)。

| 借鉴编号 | KeeCo 采用                                      | 文件落点                                                         | 必须改变/不采用                                                     | 验收     |
| -------- | ----------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------- | -------- |
| Z01      | 编译/分析输出稳定 IR 和摘要，再交统一运行时准入 | agent-runtime/graph/plan-types.ts、graph/compile.ts（新增）      | 不启动 ZCode runtime，不新增 SQLite 执行台账，不要求所有输入先写 TS | W01、W02 |
| Z02      | 依赖排序 + 有界并行 + 资源冲突判断              | agent-runtime/graph/run.ts、execution-plane/session-scheduler.ts | 无元数据默认串行/unknown；不能照搬“信息缺失可并行”                  | W03、R10 |
| Z03      | 宿主只报告事实，权威层唯一结算                  | isolated-host.ts、统一回执入口                                   | 子进程退出不自动等于任务成功；VM 不是安全边界                       | W04、R06 |
| Z04      | 产物结构化与版本引用                            | collaboration/resources.ts、session-resources.ts                 | 图表/表格来自同一真实版本；生成 UI 不执行模型脚本                   | B04、B05 |

## 4. OpenClaw：借鉴队列和维护边界，不采用其多运行时路由

已核实：session-key lane 串行化与更大范围并发限制分开；排队输入保留原 operator 和权限上限；技能可用不赋予工具权限；压缩摘要持久化但有质量与维护时机约束。命令队列实现包含代次及 draining。来源：[队列语义](https://github.com/openclaw/openclaw/blob/f2715ed30db3396b5f3814c1d325467ad5e72664/docs/concepts/queue.md)、[队列实现](https://github.com/openclaw/openclaw/blob/f2715ed30db3396b5f3814c1d325467ad5e72664/src/process/command-queue.ts)、[技能](https://github.com/openclaw/openclaw/blob/f2715ed30db3396b5f3814c1d325467ad5e72664/docs/tools/skills.md)、[压缩](https://github.com/openclaw/openclaw/blob/f2715ed30db3396b5f3814c1d325467ad5e72664/docs/concepts/compaction.md)、[沙箱边界](https://github.com/openclaw/openclaw/blob/f2715ed30db3396b5f3814c1d325467ad5e72664/docs/gateway/sandboxing.md)。

| 借鉴编号 | KeeCo 采用                                                     | 文件落点                              | 必须改变/不采用                                           | 验收          |
| -------- | -------------------------------------------------------------- | ------------------------------------- | --------------------------------------------------------- | ------------- |
| O01      | 同 Session 主推进串行、跨 Session 有界并行、子任务受父额度限制 | session-scheduler.ts、既有 PG claim   | 不把内存 FIFO 作为集群权威，不支持多种主运行时互切        | R01、R02、R10 |
| O02      | 队列保留提交人和权限上限                                       | session_inputs、session-inputs.ts     | 不自动丢弃/摘要替代已受理用户输入；满额时受理前拒绝       | S04、S05、S13 |
| O03      | 能力 eligibility 与调用授权分开                                | Cordis inventory、binding authority   | skill、MCP 资料不是 Cordis 插件；队列合并不合并权限       | P01、P07      |
| O04      | 压缩为派生上下文，维护不能挡住用户新输入                       | context-projection.ts、memory adapter | 授权、停止、unknown、产物版本永远读权威事实，不能只读摘要 | G03、G04      |

## 5. 来源记录与采纳规则

- 本次成功读取 23 个固定版本的许可/文档/源码文件。Codex 两个旧路径已 404，已从固定提交的树定位新的 v2/turn.rs；不可继续使用旧研究文件路径假装最新源码已核对。
- Codex 与 ZCode 根许可为 Apache-2.0；DSH 与 OpenClaw 根许可为 MIT。ZCode NOTICE 明确第一方许可不覆盖第三方独立条款。每个实际复制的文件仍须检查文件头及第三方条款，保留许可和署名；这不是对任意仓库文件的统一授权结论。
- 采纳必须记录：来源项目/commit/path/hash、借鉴编号、本地文件、复制或重新实现、差异原因、对应验收 ID。只改名字而保留整套上游模块依赖不算本地化。
- 不将四者的强项累加成“四者都具备分布式高可用”的结论。本文的 PG 事务、fencing、业务身份迁移、集群资源归属和灾备指标，是 KeeCo 的独立设计，需要自己的证据。
- 不运行上游安装脚本或依赖安装，不自动跟随 main/master；未来升级单独评审，不隐式改变既有 publication。

## 6. 本轮补充核对：稳定身份与交互（2026-09-29）

此处延用上面的固定 commit，不追随主分支；新增引用是设计研究，不引入运行依赖。本轮验收编号属于 [统一会话矩阵](UNIFIED-SESSION-ACCEPTANCE.md)，完整前缀为 US-，与旧核心验收编号分开。

| 证据                                                                                                                                                                 | 核对到的边界                                                                         | 采用决定 / 本地落点                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| [Codex turn.rs](https://github.com/openai/codex/blob/c248f6d48b97eb4a2aa56147a0b11b7d763278b9/codex-rs/app-server-protocol/src/protocol/v2/turn.rs)                  | steer 有 expected_turn_id；interrupt 指定 thread/turn                                | 精确定向当前 Run，过期拒绝；session/inputs.ts，S06/S10                                       |
| [Codex stored attachments](https://github.com/openai/codex/blob/c248f6d48b97eb4a2aa56147a0b11b7d763278b9/codex-rs/app-server/README.md)                              | Thread 资源关系独立于会话是否装载，增删关系不等于改底层资源                          | Session resource link 与内容存储分开；session/resources.ts，B04/B05                          |
| [DSH Session](https://github.com/deepseek-ai/deepseek-harness/blob/4878cdabd87d4041bdaff61d04c966883b9fd07a/packages/core/session/README.md)                         | 追加事实派生模型历史；fork 有稳定前缀；没有持久插件时仍在内存                        | 模型日志不是完整多租户产品根；KeeCo 增加产品身份和事务准入，保留现有 PG adapter；S02/S03/E01 |
| [ZCode fork](https://github.com/zai-org/ZCode/blob/29628c9acdb81b703bbd4080c207a0e7ce5e276e/apps/zcode-cli/packages/core/src/runtime/methods/session-fork.ts)        | parent/child、消息/turn/工具身份映射和稳定边界；副屏路径不复制目标、队列和阻塞运行态 | fork 是明确的新身份，邀请和加能力不 fork；session/fork.ts，S01/M01；不复制其 UUID 生成策略   |
| [ZCode artifact schema](https://github.com/zai-org/ZCode/blob/29628c9acdb81b703bbd4080c207a0e7ce5e276e/packages/ui/src/app-shell/workflow-artifacts/presets/spec.ts) | 对 metrics/board 等结构解析和字段校验                                                | 白名单结构化 Surface，动作另走准入；session/surfaces.ts，W05/W06                             |
| [OpenClaw session](https://github.com/openclaw/openclaw/blob/f2715ed30db3396b5f3814c1d325467ad5e72664/docs/concepts/session.md)                                      | Gateway 持有会话；来源决定路由，默认共享 DM 上下文有多用户隐私风险                   | 复用集中权威思想，渠道仅 alias；默认隔离，membership/history grant 明确，B02/E02             |
| [OpenClaw queue](https://github.com/openclaw/openclaw/blob/f2715ed30db3396b5f3814c1d325467ad5e72664/docs/concepts/queue.md)                                          | 排队/委托保留原 operator 及权限上限；撤权仍约束后续工作                              | 输入不借另一人的权限，子任务仍受原权限制；S04/S13/P07                                        |

对外呈现“一个会话”是 KeeCo 的产品决策；PG 事务、ACL 过滤后的游标、进程接管、跨产物依赖和交付对账也需要 KeeCo 自己实现与验证。不得因引用四个成熟项目就宣称这些新增组合已经具备 HA 或安全证明。

## 7. DSH / Codex 后续深读

[定向源码复核与 Harness 泛化](DSH-CODEX-DEEP-REVIEW.md) 补充请求范围快照、异步问题、输入采用、代码调用治理、稳定调用渲染、上下文成本及本地精确 pin 契约缺口。该文 DC01—DC09 与 Harness §6 是本设计后续细化；绑定内能力按下一 Step 生效，替代旧表述中“任何新发现能力都需新建 Run”的过粗规则。固定版本不变，新增来源摘要单独保存在 `dsh-codex-deep-review-lock.json`；不升级依赖、不引入上游应用运行时。验收补充 US-DC01—US-DC10，均待实施/验证。

## 8. Session 动态内容补充

沿用既有固定研究版本。下表区分上游事实与 KeeCo 的组合契约；不是声称四项目已实现相同产品。没有复制源码或升级运行依赖。

| 补充           | 可核查的上游机制                                                   | KeeCo 落点 / 验收                                                                    |
| -------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| 有效内容与投影 | DSH追加事实、surface替换与版本化投影定义                           | Session §12.1/2：保留纠正/撤回及依赖，投影缺失隔离；US02/03/06/09，SC01              |
| 资源独立关联   | Codex附件独立于是否装载和聊天历史，解绑不删底层资源                | §12.3：消息/当前关联/实际读取/交付版本四类关系；US08/09，SC02                        |
| 历史动态界面   | Codex保存工具界面描述与展示偏好                                    | §12.4：白名单渲染协议/数据版本/降级，动作当前准入；US05/09/10，SC03                  |
| 压缩质量       | OpenClaw保留调用/结果配对、校验未决请求和标识，失败保留历史        | §12.5：加KeeCo权威状态、ACL与并发版本检查；US06/08，SC04                             |
| 多模态处理范围 | OpenClaw明确内置摘要未处理图片像素等非文本内容                     | §12.5：泛化为上传/解析/请求采用证据和源位置；US06/09/10，SC05                        |
| 分支探索       | ZCode选区侧会话取稳定落盘边界，不复制goal/queue/阻塞运行态         | §12.6：有权限的边界资源继承及主线版本校验回收；后者为KeeCo设计；US08/09/10，SC06     |
| 失败尝试       | DSH区分正常assistant消息与失败/取消attempt，不自动加入正常模型历史 | §12.7：尝试归属、未持久尾流边界、产物独立可用性；US04/06/10，SC07                    |
| 当前工作视图   | 综合事实投影、输入控制、依赖和上下文维护的设计推导                 | §12.8：五组带水位/ACL的只读投影，复用原操作；非上游现成统一模型；US06/07/08/10，SC08 |

固定来源：[DSH Session](https://github.com/deepseek-ai/deepseek-harness/blob/4878cdabd87d4041bdaff61d04c966883b9fd07a/packages/core/session/README.md)、[Codex app-server：MCP App UI / Stored attachments](https://github.com/openai/codex/blob/c248f6d48b97eb4a2aa56147a0b11b7d763278b9/codex-rs/app-server/README.md)、[OpenClaw compaction](https://github.com/openclaw/openclaw/blob/f2715ed30db3396b5f3814c1d325467ad5e72664/docs/concepts/compaction.md)、[ZCode session-fork](https://github.com/zai-org/ZCode/blob/29628c9acdb81b703bbd4080c207a0e7ce5e276e/apps/zcode-cli/packages/core/src/runtime/methods/session-fork.ts)。

不照搬边界：Codex该版fork可复制当前资源关联，而KeeCo按指定历史边界和授权决定；DSH进程内日志/持久适配不能替代KeeCo事务账本；摘要不是权限与完成证据；ZCode分支创建不证明通用自动合并已经实现。以上引用只支持表中上游机制，不支持KeeCo新增关系、回收和HA已经通过。

## 9. HermesAgent 增补：技能渐进加载与改进闭环（2026-10-01）

固定提交 `cfdcea4f2226932adde690f6e53e0c8d259147ec`（main，2026-10-01），MIT。独立机器可读来源锁：[hermes-reference-lock.json](hermes-reference-lock.json)（四项目锁保持历史不可改写，本节为增补来源记录）。官方文档示例中的 `tools/skills_tool.py` 在该提交不存在，实际机制位于 `agent/skill_utils.py`、`agent/skill_preprocessing.py`、`hermes_cli/skills_hub.py`、`hermes_state.py`；README 快照（docs/research/lingji-os-2026-09-30）早于本锁定，仅作历史研究材料。

已核实机制与本地落点：

| 借鉴编号 | 上游机制（已核实）                                                               | KeeCo 采用                                                                                        | 文件落点                                                            | 必须改变/不采用                                | 验收       |
| -------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------- | ---------- |
| H01      | 技能目录只向模型提供精简预处理索引（名称+描述），SKILL.md 正文与引用文件按需加载 | 上下文携带有界技能索引；入口/引用文件按需读取并记 read 事实                                       | packages/skills/src/instruction.ts、packages/session/src/context.ts | 不把整个技能库塞进系统提示；读取不等于采用     | SH10、SH11 |
| H02      | 已安装与发现分离：本地目录与 Hub 索引是两个状态，安装写入受控目录                | 已安装/发现两态分开；安装=本地不可变 revision+publication，远端计数不作安装证据                   | packages/skills/src/hub-acquisition.ts、publication.ts              | 不用 subscribeTimes 冒充本地安装数             | SH08、SH09 |
| H03      | Hub 索引有界缓存 + 客户端分页；详情先看 SKILL.md 头部预览                        | 搜索/详情有界缓存并返回 fetchedAt/stale；预览读受限文本                                           | packages/skills/src/hub-client.ts                                   | 过期目录不是可安装证据；不执行远端 HTML/JS     | SH01、SH09 |
| H04      | 平台/环境/应用门控技能可见性（frontmatter 声明）                                 | 能力绑定 scope 决定可见；目录可见不授予执行权                                                     | packages/session/src/policy.ts、bindings                            | 可见性与授权分离                               | SH13       |
| H05      | 从实际任务形成技能改进（经验沉淀），使用中自改                                   | 候选 revision 来自可引用的真实完成/失败证据；审阅决定后新 revision 不可变；运行中任务继续用原 pin | packages/skills/src/optimization/*                                  | 不自动替换正在执行的版本；模型自评不是验证通过 | SH15、SH16 |
| H06      | 持久会话检索（FTS5+摘要）作为跨会话记忆研究补充                                  | 仅作研究输入；KeeCo 会话账本与上下文快照已是权威                                                  | 不新增实现                                                          | 不引入第二套会话存储                           | —          |

不采用：客户端身份生成、运行中自动改技能、默认向公共 Hub 发布、读技能即授予工具权限（与四项目共同边界一致）。
