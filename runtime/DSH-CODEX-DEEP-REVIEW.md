# DSH / Codex 深读：统一会话方案的修正

日期：2026-09-29。性质：源码定向研究与设计修订，**未实现、未运行上游或 KeeCo 测试**。本轮不是声称完整审计两个仓库，也不是其桌面产品全部行为的实测。结论区分上游事实、本地事实与 KeeCo 建议。

研究沿用固定版本：DSH `4878cdabd87d4041bdaff61d04c966883b9fd07a`；Codex `c248f6d48b97eb4a2aa56147a0b11b7d763278b9`。本地两个 checkout 的 HEAD 与这些版本不同，因此 Codex 用 `git show` 读取指定对象，DSH 重新读取固定版本原文。文件摘要见 [来源锁](dsh-codex-deep-review-lock.json)。源码中的测试仅阅读，没有执行；断言表达上游意图，不作为本地通过证据。

用户补充明确：泛化优化还包括 Harness 本身，不能只重做 Session。本文 §6 是本轮核心补充，DC01—DC09 是它在会话和交互上的落点。

## 1. 结论与优先级

统一产品 Session、单一执行账本和按需协作方向保留。需要修正的是：**把变化约束在正确的边界，而不是把整个 Run、会话或界面全部锁死。**

| 编号 | 优先级 | 具体改进                                                        | 用户获得什么                                           |
| ---- | ------ | --------------------------------------------------------------- | ------------------------------------------------------ |
| DC01 | P0     | Run 封存授权/发布上限，Step 固定本次请求，Call 固定实际执行版本 | 已授权能力按需使用，不为普通工具发现不断切换任务       |
| DC02 | P0     | 贯通 followup/steer/context 与输入采用证据                      | 补充要求真正作用于当前处理；不再出现“收到了却没有用”   |
| DC03 | P0     | 区分异步询问、依赖等待、全局等待                                | 等待答案时仍可完成独立工作，不把每个问题都变成全局暂停 |
| DC04 | P0     | 事件投影成稳定语义 Item，统一调用树和自适应流式渲染             | 执行过程连续、可展开，无日志墙、跳动或重复卡片         |
| DC05 | P0     | 提交中的内容与新草稿分离                                        | 点一次发送即可继续打字；失败恢复不覆盖新内容           |
| DC06 | P0     | 原生工具与代码编排复用同一准入/执行/结果管线                    | 代码能力服务长任务，无第二套权限、取消和追踪逻辑       |
| DC07 | P1     | 确定性请求上下文、延迟工具发现、按需结果读取                    | 降低长任务上下文成本及首字延迟                         |
| DC08 | P0     | 业务结果、调用结果与清理结果分开结算                            | 已完成调用不被晚到停止改成失败；未知外部效果不盲重试   |
| DC09 | P0     | 复用现有机制，先完成一条端到端主链                              | 把研发预算优先用在真实交互可用性上                     |

P0 是设计和研发依赖优先级，不是允许现在上线。P1 不能削弱 P0 的正确性。US01—US14 总范围不减少，验证仍在全部开发和静态交接之后统一执行。

## 2. 逐项证据、取舍与决定

### DC01：不要把“本次模型看见的工具”与“整个 Run 的执行权”混成一个集合

**上游事实。** DSH 的工具变更测试核对 request/header 与工具增加/移除历史，配置接纳测试核对并发切模型不会改变已准备请求的路由。Codex 的 ToolSearch 从注册表中检索 deferred 工具，调用处理读取 StepContext 的 router；工具发现并不等于另起会话。[D1][D2][C1]

**现方案问题。** “动态新增能力一律新子 Run/后续 Run”过粗。已存在于授权绑定内但尚未向模型展开的工具，不应该因为第一次发现就换 Run。

**修订。** 明确三层，而不新增第四套执行身份：

1. Run 继续封存代码 publication、配置闭包、授权能力上限和总预算。
2. 每个模型 Step 接纳时保存实际输入 ID、上下文边界、模型有效配置、工具 schema 摘要和技能贡献引用；下一 Step 可以在上述上限内选择不同子集。复用已有 step/request-header/checkpoint，不为每步创建产品会话或独立控制服务。
3. Call/Attempt 固定实际能力版本和参数，派发前复验当前授权、fence、stopEpoch 与资源状态。

已绑定工具的发现/展开、读取已授权技能、补充获准资料：同 Run 下一步生效。真正需要新发布、新执行依赖或扩大封存上限：保持受控子 Run/后续 Run 的新绑定；不要默改旧 binding。撤权始终立即约束后续派发。不能把“Step 灵活”当热替换在途工具代码的许可。

**代价。** 请求证据更精确，但配置组合数增加；记录内容摘要而非每步复制完整工具目录。当前既有封存台账无需推翻。

### DC02：输入有提交边界，也有真正参与执行的边界

**上游事实。** DSH `followup` 是下一轮并唤醒，`steer` 是下一步并唤醒，`inject` 仅放入上下文、不主动唤醒；Inbox.claim 会取 next-step，并在 next-turn 入口取一个普通消息。ConsumedWork 专门区分“已经领取但没进入模型步”“取消未运行输入”和正常完成。Codex mailbox 区分 trigger-turn 输入，投递当前轮时在同一锁域检查活跃任务；queue-only 子消息不强制再采样。[D3][D4][D5][C2]

**本地事实。** `packages/harness/src/runtime/agent.ts` 已有三种 API；`packages/execution-plane/src/harness/runs.ts` 的 `handPersistedInputToLoop` 在去重/证据检查后调用 `agent.followup(message)`。这只能证明所查桥接路径没有表达 steer，不能外推整个系统不存在其他路径。

**修订。** 保留现有“先 PG 接纳，再同步内存，再用持久事件确认处理”的正确实现；向桥接端口传递明确语义并检查目标 Run/控制版本。UI 的“补充当前任务”必须落到 next-step；普通队列仍落 next-turn。系统资料或子结果的注入使用带来源/权限的内部 context 操作，不假扮真人输入，也不暴露为第四种用户模式。

每条接纳输入最后都有可解释结局：待领取、已领取待采用、已采用、正常处理结束，或明确拒绝/取消/未运行。step/start、空闲、HTTP ACK 均不是采用/成功证据。记录采用的 step/request 引用；请求准备阶段失败、撤权或取消时，不能将输入自动标 processed。重复恢复沿用原 inputId，不盲目再次运行已产生效果的工作。

### DC03：问题阻塞的是依赖它的工作

**上游事实。** Codex `RequestUserInputAsyncHandler` 发出带稳定 call id 的问题 Item 后立即返回 accepted，不等待答案。DSH 的运行状态也把“等审批/回答”算在当前 turn 生命周期中；这不等于必须一直占用模型资源。[C3][D3]

**修订。** Interaction 增加明确阻塞范围：`none | dependencies | run`，记录依赖的 call/node/步骤和答案目标。普通偏好问题可以非阻塞；没有答案则不能做的操作只等待相关依赖；整个下一步都依赖答案时才进入全局 waiting_input。

审批与偏好询问不能共用默认行为。默认选项不代表批准，时间经过也不是授权。可选偏好只有在已有明确兜底策略时才允许超时采用该策略，并标明假设及受影响产物。

用户回答后，先持久接纳，再在安全边界使用；旧答案不能改写已完成调用。活动 root 存在时投递对应 interaction；root 已结束但问题仍有效时，按原关联创建受控后续输入；过期问题提示重新决定。等待/唤醒继续使用已有账本，不新增第二个模型循环。

**边界。** 仍保留一个非终态 root。此次不增加“多个主任务任意争写同一历史”。只有所有可执行依赖都等待时才释放推进资源并整体挂起；独立问题排队规则仍保持明确。

### DC04：完整追踪不等于每条事件都画一行

**上游事实。** DSH ToolCallTree 使用同一 callId 呈现 preparing/start/result，并将子调用放在递归树中，兄弟分支独立 memo；渲染器按工具名称选择，未知类型降级。Codex TUI 的流式调度依据队列长度和最老内容年龄切换平滑/追赶，并带迟滞防止反复切换。[D6][C4]

**修订。** 删除“一事件一 Item”的歧义。一个消息、调用、问题或产物版本对应一个稳定语义 Item，多个事件修订它；delta、心跳、lease 续租不创建时间线节点。保留全部获准的追踪入口，按因果归属展开参数、输出、技能来源、Cordis 插件、尝试及错误。

同一个调用从准备参数到等待授权、执行、输出、终态原位演进。技能“读取/采用”和插件“可用/实际调用”不伪造成独立执行阶段。公开思考摘要或进展说明可呈现；不伪造供应方未公开的隐藏推理。

浏览器实现采用帧合并和自适应尾部刷新，不机械移植终端按行阈值。事件接纳与动画分离；积压就追赶，final/checkpoint 直接校正，断线恢复不重播。局部订阅以 item/call 为粒度；历史阅读锚点、选择、输入焦点和展开状态不被新 token 重置。

### DC05：发送后可以继续写下一句话

**上游事实。** DSH 的 Conversation 文档定义提交 echo、送达语义、发送与输入解耦、失败恢复不覆盖后续用户编辑。其浏览器 requestId 策略不能直接复制到 KeeCo。[D7]

**修订。** 用服务端预取 token 关联 in-flight draft 和提交 echo；发送手势冻结本次内容/附件/语义，编辑器立即提供下一份可编辑草稿。ACK 前旧草稿仍保存在本地提交记录中，不销毁；ACK 后退役对应副本。token 暂不可用时仍可排定这次提交并保留草稿，一次点击自动完成凭据获取后发送。

失败进入“未发送”记录；编辑器没有新内容才自动恢复，有新内容则提供恢复/合并动作。提交结果未知只查原凭据，不能变更正文重用该 token，也不能自动创建新 token 重发。首次 Session 未知期间的后续草稿，等待首次身份确认后提交，不能每次分别创建新 Session。

**边界。** 不改原输入组件的外观和工具布局，调整状态所有权。客户端可用局部计数/key 渲染临时节点，但不得作为业务 ID 发送；新业务身份全部由服务端生成。

### DC06：代码编排是一种工具调用方式

**上游事实。** DSH PTC 的子调用通过相同 registry 的 prepare/dispatch/finalize/finish，保留 rootCallId/parentCallId；并行池对安全操作并发、排他操作等待排空。Codex ToolCallRuntime 同样依据 supports_parallel 通过读/写执行闸门，CodeModeWait 处理 yielded cell 的继续等待/终止。[D8][C5][C6]

**修订。** Native FC、代码中的 tools 调用、Graph 节点、Agent 委托都落到现有 Call/Attempt/Receipt；不分别实现各自的审批、预算和重试。代码中间结果可留在隔离执行环境，只将必要摘要/引用送回模型，子调用仍有追踪。长调用返回已有 operation/cell 关联，再等待、补充或停止。

DSL 只用于需要持久依赖图和节点恢复的工作；不把普通问答或每段代码都编译成工作流。进程内 cell 不可假装跨 Worker 恢复：恢复性由适配器明确声明，无法恢复时终止该 cell 并核对其子调用证据，不能重放整段可能写外部系统的程序。

本地 `harness/runtime/tools.ts` 已有 pre/guard/around/post/result 机制，优先接到统一台账。单调权限 guard、原始取消信号和最终证据不能被可扩展 hook 绕过。只读标签不自动代表并行安全，还需要资源/顺序约束。

### DC07：长程任务首先是上下文工程

**上游事实。** DSH tool-order 测试要求 header 和请求中的工具顺序确定、与插件注册先后无关；tool-updates 支持按模型适配能力表达变更。Codex ToolSearch 延迟展开工具，HistoryManager 有输出截断和 retained context 的独立处理。[D1][D9][C1][C7]

**修订。** 给上下文设置分项预算：稳定指令、当前请求、必要历史、工具声明、检索片段、结果摘要。工具按确定顺序输出；能力目录/所有工具全文不每轮全塞；大结果保存真实对象，通过可授权引用按需取段。模型只看到摘要不意味着审计删除原结果。

摘要写明覆盖边界、来源版本、权限和生成版本；待决问题、原始用户约束、停止、未知效果和交付版本从权威事实补入，不能只依赖压缩文本。历史保持连续，不等于每个 Run 复制全部历史或反复加载所有插件。压缩与检索效果通过相同任务的 token、命中率、延迟和遗漏约束率评估，不能只看字数下降。

### DC08：取消不能覆盖已经发生的事实

**上游事实。** Codex parallel.rs 在取消与完成竞争时检查 terminal_outcome_reached/is_finished，优先保留已完成生命周期；DSH 的工具管线区分派发前取消和 body 已开始，并等待 cooperative body 收敛，工具失败可作为结构化结果继续给模型。[C5][D10]

**修订。** 保留 KeeCo 更强的 PG fence、未知效果和资源对账契约；成功调用+取消 Run 可以同时成立。工具普通失败不必自动升级为整轮失败，允许模型在权限/预算内处理结构化错误；非幂等调用结果未知绝不自动重试。清理失败写清理事实，不重做成功业务。

不可把上游本地 abort/drain 机制等同集群 exactly-once。没有合作取消能力的外部调用，界面显示“已请求停止/待核对”，而不是靠动画立刻显示已取消。

### DC09：现有机制比再加抽象更有价值

本地已经存在输入证据、工具管线、Session 事实日志、调用账本和 UI reducer。US01 的重点应从“新增多少包/表”转为“每类事实由谁写，哪些重复路径删除”。Step 是请求边界，不是新的产品身份；Item 是可重建投影，不是执行权威；Actor/Skill/Plugin/Tool 是来源关系，不各自一套运行状态机。

研发依赖先打通：提交 → 当前输入接纳 → 模型流 → 原位工具调用 → 中途补充/异步问题 → 真产物 → 停止/重连/恢复。提前编写贯穿 UI 和服务的用例，全部开发后统一执行。然后把图、协作、GenUI 接到同一条链，不用独立 demo 代替接入。

不在此次增加：多 root 任意并发、另一个持久工作流引擎、每条事件一个表、未经验证的通用热迁移、默认任意脚本 GenUI、自研 CRDT 前置门槛。

## 3. 一个真实场景如何运行

用户：整理项目资料，核对预算，给我报告和表格。

1. 一次发送，服务端确认 Session/Input；用户立刻可继续输入，原提交有自己的状态。
2. 简短说明流出。已有授权的文件能力按需展开；并行读取无冲突资料，调用行从准备到完成原位变化。
3. Agent 询问“报告用内部评审还是客户口径？”，问题不阻塞预算计算，只阻塞最终措辞和对外交付。
4. 用户补充“排除测试费用”，定向 steer；下一步采用并显示对应关系。已读取资料保留，只重算受影响步骤。
5. 代码工具聚合数据，外层一个执行记录，可展开真实子调用。大中间表保留为文件/结构化结果引用，不全部挤进模型上下文。
6. 用户回答口径，命中原 interaction；Agent 完成报告与表格的真实版本，预览与下载绑定同一版本。
7. 某提供方写入回执丢失，对应记录待核对；其他已完成工作不被清空。重连恢复同一时间线，不重新打字或重复工具。
8. 用户停止时冻结自动推进；已成功产物仍可打开，未明效果继续明确标示。后续继续只恢复已确认安全的依赖。

此场景不要求用户接触 Step/Run/DSL，也不预设每次都要经历这些环节。简单问答只走其中的输入与回答。

## 4. 源码索引

以下链接是固定源码，不是滚动主分支；适用于上文对应事实。

- [D1 — DSH tool-updates.spec.ts](https://github.com/deepseek-ai/deepseek-harness/blob/4878cdabd87d4041bdaff61d04c966883b9fd07a/packages/core/agent-loop/tests/tool-updates.spec.ts)
- [D2 — DSH system-prompt-admission.spec.ts](https://github.com/deepseek-ai/deepseek-harness/blob/4878cdabd87d4041bdaff61d04c966883b9fd07a/packages/core/agent-loop/tests/system-prompt-admission.spec.ts)
- [D3 — DSH Agent contract](https://github.com/deepseek-ai/deepseek-harness/blob/4878cdabd87d4041bdaff61d04c966883b9fd07a/packages/core/agent/README.md)
- [D4 — DSH Inbox.claim](https://github.com/deepseek-ai/deepseek-harness/blob/4878cdabd87d4041bdaff61d04c966883b9fd07a/packages/core/agent-loop/src/inbox.ts)
- [D5 — DSH foldConsumedWork](https://github.com/deepseek-ai/deepseek-harness/blob/4878cdabd87d4041bdaff61d04c966883b9fd07a/packages/core/agent/src/consumed-work.ts)
- [D6 — DSH ToolCallTree](https://github.com/deepseek-ai/deepseek-harness/blob/4878cdabd87d4041bdaff61d04c966883b9fd07a/packages/client/ui-tool/src/client/tool/ToolCallTree.tsx)
- [D7 — DSH Conversation submission](https://github.com/deepseek-ai/deepseek-harness/blob/4878cdabd87d4041bdaff61d04c966883b9fd07a/packages/client/ui-conversation/README.md)
- [D8 — DSH PTC scheduler](https://github.com/deepseek-ai/deepseek-harness/blob/4878cdabd87d4041bdaff61d04c966883b9fd07a/packages/core/tools/src/ptc.ts)
- [D9 — DSH tool-order.spec.ts](https://github.com/deepseek-ai/deepseek-harness/blob/4878cdabd87d4041bdaff61d04c966883b9fd07a/packages/core/agent-loop/tests/tool-order.spec.ts)
- [D10 — DSH ToolRuntime](https://github.com/deepseek-ai/deepseek-harness/blob/4878cdabd87d4041bdaff61d04c966883b9fd07a/packages/core/tools/src/index.ts)
- [C1 — Codex ToolSearchHandler](https://github.com/openai/codex/blob/c248f6d48b97eb4a2aa56147a0b11b7d763278b9/codex-rs/core/src/tools/handlers/tool_search.rs)
- [C2 — Codex InputQueue](https://github.com/openai/codex/blob/c248f6d48b97eb4a2aa56147a0b11b7d763278b9/codex-rs/core/src/session/input_queue.rs)
- [C3 — Codex RequestUserInputAsyncHandler](https://github.com/openai/codex/blob/c248f6d48b97eb4a2aa56147a0b11b7d763278b9/codex-rs/core/src/tools/handlers/request_user_input_async.rs)
- [C4 — Codex adaptive chunking](https://github.com/openai/codex/blob/c248f6d48b97eb4a2aa56147a0b11b7d763278b9/codex-rs/tui/src/streaming/chunking.rs)
- [C5 — Codex ToolCallRuntime](https://github.com/openai/codex/blob/c248f6d48b97eb4a2aa56147a0b11b7d763278b9/codex-rs/core/src/tools/parallel.rs)
- [C6 — Codex CodeModeWaitHandler](https://github.com/openai/codex/blob/c248f6d48b97eb4a2aa56147a0b11b7d763278b9/codex-rs/core/src/tools/code_mode/wait_handler.rs)
- [C7 — Codex HistoryManager](https://github.com/openai/codex/blob/c248f6d48b97eb4a2aa56147a0b11b7d763278b9/codex-rs/core/src/context_manager/history.rs)
- [C8 — Codex StepContext](https://github.com/openai/codex/blob/c248f6d48b97eb4a2aa56147a0b11b7d763278b9/codex-rs/core/src/session/step_context.rs)
- [C9 — Codex run_turn](https://github.com/openai/codex/blob/c248f6d48b97eb4a2aa56147a0b11b7d763278b9/codex-rs/core/src/session/turn.rs)

未成功完整读取的固定版本 `agent/src/dispatch.ts`、`agent-loop/src/agent.ts` 不作为本轮新结论的证据。源码获取失败不会用不同 checkout 的内容冒充指定版本。

## 5. 与研发交接的关系

上述收口已同步到总设计、详细契约、UX 和实施计划。新增 DC 验收项见 [统一验收矩阵](UNIFIED-SESSION-ACCEPTANCE.md)，全部待实现/待验证。它们是原 US 工作包的补充，不新增一条产品主线或单独重构计划。唯一实施状态仍为 `KEECO-RUNTIME-STATUS.md`。

## 6. Harness 的泛化：共同执行机制，而非更多 Agent 模式

### 6.1 分清三个职责

Session 是持久产品身份、历史、权限和资源关系；Harness 是组装与执行能力的机制；PG Run/Call/Attempt 账本是可恢复执行事实的权威。它们协作但不能互相代替。不是给 Session 再套一层能自建队列、重试和状态机的“超级 Harness”。

```mermaid
flowchart TD
  S[Session：输入、历史、权限、资源] --> A[统一受理与控制]
  A --> L[既有 PG 账本：Run / Call / Attempt / Receipt]
  L --> D[执行策略：Agent 或 Graph]
  D --> P[准备步骤：上下文、模型、能力、资源]
  P --> G[准入：权限、版本、预算、资源冲突]
  G --> X[执行：模型、工具、隔离代码、委托]
  X --> O[结算：结果、等待、错误、未知效果]
  O --> L
  L --> V[事件投影：连续对话与追踪]
  H[Cordis Host：作用域、代次、资源生命周期] -.支撑.-> P
  H -.支撑.-> X
```

Agent/Graph 是策略，不是两个执行权威。代码编排通过工具管线调用能力；协作组合委托、交互和共享资源；DSL 是图的输入形式，GenUI 是事件/产物的可操作投影，均不增加独立运行引擎。

### 6.2 六个需要泛化的执行契约

| Harness 机制       | 保留/优化本地位置                                                   | 关键边界                                                                                                     |
| ------------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 请求准备与配置快照 | runtime/agent-loop.ts、context.ts、models.ts；Agent/Graph 准备端口  | 组装与实际请求同一版本；取消准备不伪造输入已采用；模型 Step 与 Graph checkpoint 不强行共用所有字段           |
| 能力解析与执行绑定 | capabilities.ts、runtime/tools.ts、execution-plane/harness/tools.ts | 可发现≠可执行；声明/校验/实际执行一致；每调用固定实现，动态可见性不篡改旧调用                                |
| 输入、等待与唤醒   | runtime/agent.ts、agent-loop.ts、runs.ts、workflow-interactions.ts  | wake/no-wake、目标边界、依赖等待、取消均显式；持久等待不持有无用 CPU 槽                                      |
| 调用调度与效果结算 | agent-runtime 台账、native-tool-bridge.ts、工具 scheduler           | FC/PTC/图节点共享治理；业务错误可反馈模型；未知外部效果进入对账                                              |
| 作用域与资源所有权 | host.ts、scopes.ts、lifecycle.ts、runtime/scope.ts                  | 活跃 generation→Run→调用资源，按需细分 Step；产品 Session 生命周期不绑定某个进程 Context；停止接纳→收敛→释放 |
| 证据与呈现         | runtime/session.ts、既有 outbox、统一前端 reducer                   | 一份执行事实派生模型上下文和 UI；不得由多个 hook/客户端分别宣布完成                                          |

这是对既有端口的收敛，不规定再创建六个 package/service。复用 DSH 的 scoped composition 与工具阶段管线、Codex 的请求范围 StepContext 和工具执行控制；跨进程持有权/事务仍用 KeeCo 现有基座。

### 6.3 关键新发现：prepared capability 必须真正固定实现

Codex StepContext 明确持有本次 settings、MCP binding、能力发现快照和 finalized tool_router；run_turn 在请求边界捕获一次供上下文、工具声明和执行共用。[C8][C9]

本地静态观察：

- `packages/harness/src/capabilities.ts` 的 `pin()` 保存 `definition`，但 `execute` 委托 `tools.execute(exec)`。
- `packages/harness/src/runtime/tools.ts` 的 `dispatchToolBody()` 在 awaited policy/approval 之后再次 `resolveExecution(name, scope, ...)`。
- 注册 API 支持 disposer 释放及随后重新注册同名定义；因此若准备后同名定义更替，该 API 自身不足以保证其注释声称的精确 pin。
- 本次针对源码引用的搜索未发现 `CapabilityView.pin()` 的生产调用点，不能据此断言线上执行已经错用版本。记录为公开契约缺口和后续验证场景；其它派发入口也须审查，不以未使用此方法证明全系统安全。

**目标契约。** prepare 得到不可替换的定义/解析器句柄及 digest、owner/generation、参数版本；审批、派发和输出处理对应同一份定义。继续通过 canonical pipeline 的动态权限 guard 和取消检查，不能为了固定 body 而直接绕过工具管线。provider 释放应拒绝新调用并 drain 已接纳的句柄；无法履约时明确失效，禁止同名工具自动顶替。

固定“实现”和复验“权限”是不同事情。撤权后不得以持有旧句柄为由继续执行。此修正属于 DC01/DC06，先写同名替换/审批竞争用例，再在统一验证阶段运行。

### 6.4 扩展 hook 也需要边界

DSH 的可扩展 pre-execute 后面还有单调 guard，结果阶段有独立观察事件；不能把全部 hook 当随意读写共享对象的回调。[D10]

KeeCo 应标明每个 hook 是：准备阶段贡献、收紧准入、包装执行、处理结果，还是观察。提供来源、取消、超时和错误归属。观察型 hook 不得改业务结果；关键持久提交失败不能被吞掉；非关键 UI/指标观察失败不得推翻已提交业务。around hook 替换 signal 时必须合并原取消源，不能截断取消传播。跨进程恢复重建作用域和句柄，不序列化 Promise/闭包/AsyncLocalStorage 作为恢复凭据。

### 6.5 泛化完成的标准

同一 Harness 能承载四种最小闭环：纯问答；工具读取/产物生成；隔离代码编排多工具并被中途 steer；图/子 Agent 等待结果后继续。它们共享取消、授权、预算、调用证据和重连恢复，只有推进策略不同。任何一种还需绕开账本、自建工具执行器或要求前端专门猜状态，就没有完成泛化。

改动顺序仍沿原主线：先 Harness 请求/能力/生命周期契约 → 接通 Session 输入与等待 → 统一事件/UI → 图、协作、GenUI 适配。Session 与 Harness 的接口同步实施，不能先堆一套新会话 API 再回头替换运行语义。
