# 全会话入口与工具链路一致性检查

> 后续状态：F1–F6 已实施整改；本文件保留整改前证据。当前结果见 统一整改验收（历史文档已清理：`2026-10-16-unified-conversation-acceptance.md`）。

日期：2026-10-16。范围：当前工作区源码，包括已有未提交改动。触发：交心仍出现横排选项、点击即发送、左侧操作的旧答题卡。用户要求普通会话、交心、能力转化、定时任务对话创建及其他对话入口共用内部链路，仅允许少量明确的业务差异。

本次完成源码调用链核查和定向自动化回归；不是生产环境全量验收。没有修改业务实现、迁移历史数据或部署。最初尝试的交心专用前端适配已撤回，避免继续维护另一套答题逻辑。

## 结论

**当前是部分底层共享，尚未实现完整的会话链路统一。** 共享 Session 页面、组件或 Run 表，不能证明提交、交互续接、上下文、权限与执行派发相同。截图对应的分叉在当前源码中仍然存在，不必假设缓存或旧版本即可解释。

普通会话的提问经过问题账本；交心的 `session.prompt` 经 `user.prompt@1.0.0` 编译为 A2UI，按钮调用 `session.input`。前者回答续接原任务，后者提交新的普通输入。这是本次最直接的根因。

## 入口追踪

| 入口                           | 目前实际链路                                                                                                                  | 判断                                                                       |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 首页、普通会话、项目会话       | 首页构造启动参数；Session 页面/输入适配器 → Session 输入账本 → `createAgentRunSessionExecutionPort` → Run/执行绑定/工具调度   | 主链共享；首页仍有自己的启动参数适配，需要入口契约测试                     |
| 交心                           | 后端解析常驻 Session → 同一个 SessionPage → 同一个执行端口；增加 H2H 上下文和能力上限                                         | 消息执行共享，提问和回应链路分叉，见 F1                                    |
| 交心主动问候                   | 受信服务输入 → 同一个 Session 执行端口，能力收紧为 `session.prompt`                                                           | 主动触发是合理差异；统一回答时不能错误继承成只能继续提问的能力绑定         |
| 能力转化入口                   | 兼容路由 → `/?purpose=conversion` → LegacySessionRedirect → `/session`                                                        | 创建意图未转换，见 F2；已有 cid 有服务端别名解析，不能误报为全部丢失       |
| Skill/Agent Creator、Optimizer | 同一个 Session；命令/上下文贡献与原生工具进入共用执行器，领域服务管理候选、测试、发布                                         | 基础链路共享；领域发布确认不应被普通工具免审批替代                         |
| 定时任务对话创建               | `/?purpose=automation`，模板附带 `initialPrompt` → 同一个兼容重定向；工具 `automation.catalog/list/create` 共用原生执行与审批 | 工具基础共享；导航丢失创建意图与模板，见 F2                                |
| 定时任务到期执行               | occurrence → NativeAutomationExecution → 同一 Run 服务/绑定解析/运行路由；无 Session 上下文                                   | 调度、版本冻结和幂等是合理差异；待人处理未形成产品闭环，见 F5              |
| 已安装智能体应用               | PlatformAgentRuntime → runtime trigger → Run.submit → SessionNativeExecutionProjection                                        | 共享运行账本，但不是完整 Session 提交链；见 F3/F4                          |
| 渠道消息                       | SessionChannelConversationStarter → 同一个 SessionService.submit，保留 channel 来源                                           | 已有共享输入链与来源边界；本次只验适配器，不做外部渠道实发                 |
| ACP、A2A、Workflow             | 各协议/图运行入口经专门适配器关联统一 Session                                                                                 | 协议身份与图执行语义允许不同；投影测试只证明归属，不证明完整对话交互相同   |
| 旧协作组件                     | CollaborationInteractionMessage/AgentInputRequestCard 等仍有历史读取链                                                        | 不能只按文件数量判断存在活跃的第二写入链；需保持历史读取，不应恢复退役入口 |

关键代码：`src/client/app/session/PersonalCompanionEntry.tsx`、`src/client/app/session/SessionComposerAdapter.tsx`、`packages/execution-plane/src/session-run-port.ts`、`apps/api/src/channel-conversations.ts`、`apps/api/src/native-execution-session.ts`、`packages/execution-plane/src/automation.ts`。

## 已确认问题

### F1 · P1 · 交心问答绕过共享问题账本

- `packages/execution-plane/src/native-agent-tools.ts:194` 的 `session.prompt` 调用 GenUI publish；`:383` 的 `session.question` 调用 `genui.interactions.ask`。
- `packages/genui/src/index.ts:196` 的 `user.prompt` 编译为 `companionPromptJsonl`，授权动作为 `session.input`，有效期 15 分钟。
- `packages/genui/src/companion-prompt.ts` 仍明确生成 Row 选项、立即发送的选项按钮、单行输入和左侧操作。这与截图吻合。
- `packages/genui/src/surface-handlers.ts:62` 把回答作为 `kind: advance` 的新输入提交，没有 questionId、原任务 continuationRunId 和问题回执关系。`:141` 的共享回答处理则调用 SessionDelegation.answer。
- 普通问题通过 SessionDelegation 的持久化答案、原任务授权与续接幂等处理；问题本身没有 15 分钟表面动作的截止策略。共享前端 Dock 支持逐行选项、自由输入、成组提交、失败草稿和原问题回执。
- 两套执行器也只对真实 `session.question` 等待回执结束执行段：`packages/execution-plane/src/harness/native-tool-bridge.ts:224`、`packages/agent-runtime/src/domain/driver.ts:346`。

影响：选项行为、草稿、超时、重复提交后的反馈、原任务绑定、回答回执和模型继续执行的时机不一致。此前样式修复覆盖不到独立 A2UI 模板。普通会话也能使用 `genui.publish(user.prompt)`，因此这不是只发生在交心的页面问题。

修复落点：一个持久化人机交互所有者、一个问题/回答契约、一个共享渲染入口。`session.prompt` 和 `user.prompt` 应作为薄适配器进入该所有者；业务只声明是否阻塞、是否可跳过、回应后续接原任务还是形成经重新授权的人类下一轮。旧卡必须在服务端校验既有动作与来源后兼容，不能仅在前端改 JSONL 冒充已统一账本。

### F2 · P1 · 创建入口的意图与模板未进入 Session

- `src/client/app/pages/AutomationPage.tsx:356` 传入 `state.initialPrompt`；旧模板 URL 也用同一字段。
- `src/client/app/session/LegacySessionRedirect.tsx:40` 只透传 state，将 URL `prompt` 转成 `launchPrompt`，没有处理 `purpose` 或 `initialPrompt`。
- `src/client/app/session/SessionPage.tsx:159` 只读取 `launchPrompt`，因此模板文案不会成为输入草稿。
- `conversionRoutes.ts` 和 `automationTemplates.ts` 仍返回 `purpose` URL；重定向后参数消失。能力转化/定时创建入口落成没有该意图的普通新会话。

边界：`cid` 会通过 `/session-aliases/collaboration/:id` 解析。已有会话身份不是普遍丢失，不能把初步只查看首页所得的判断作为结论。

修复落点：一个类型化的 Session 启动上下文适配器，统一接收模板、创建意图和历史链接，只填草稿或选择明确命令，打开入口不得自动提交。普通会话执行器不另开 purpose 分支。

### F3 · P1 · 智能体应用触发器未接入统一运行路由回调

- `apps/api/src/agent-runtime-sessions.ts:281` 声明 `routeRun`；`:569` 在持久提交后使用它选择实际运行所有者。
- `apps/api/src/app.ts:6457` 创建 AgentRuntimeTrigger 时遗漏 `routeRun`。
- 同文件 `:4641` 的定时执行与 `:5375` 的其他运行装配已传入 `apiRouteRun`。

影响：智能体应用入口没有显式执行与其他入口相同的持久接纳后派发流程。是否表现为延迟、由恢复扫描接管或不能及时执行，取决于实际运行封装和部署；本次没有在生产触发任务，不能宣称所有此类任务必然卡住。

修复落点：补齐共同回调，并用 API 装配级测试验证新提交、幂等重试、恢复和匹配执行所有者，不能只测 Trigger 类自身。

### F4 · P1 · 智能体应用的“对话”只共享展示外壳和部分运行归属

- `src/client/app/pages/PlatformAgentRuntime.tsx:71` 直接提交 runtime trigger，每次使用新的请求标记；`:138` 关闭权限/模型等输入能力，页面只保存当前 executionId。
- `apps/api/src/agent-runtime-sessions.ts:538` 直接 Run.submit，没有普通 Session 提交时构建的 sessionContext。
- `apps/api/src/native-execution-session.ts:42` 的投影建立 Session 别名及 root/child 关系，但没有补齐统一输入账本、上下文快照和输入来源链。
- 页面将 waiting 统一显示为“正在等待关联工作完成”，没有挂载共享问题/审批 Dock。该路径由 AgentWorkspacePage 实际引用，不是仅存留的死组件。

影响：运行归属相同不等于上下文、回答续接、待审批交互与会话历史相同。现有调用原生 Session 工具时要求 sessionContext，单纯投影运行关系不能满足这个条件。

修复落点：对 conversation 类型入口接入 Session 的提交和交互契约，保留安装版本/触发凭据作为入口授权参数；HTTP/manual 的单次执行仍可保留其协议语义。不能把所有执行方式强行改成聊天。

### F5 · P1 · 定时后台执行缺少待人处理的可达入口

- `packages/execution-plane/src/automation.ts:281` 提交无 Session 上下文的后台 Run；任务可选择需要审批的模式。
- 原生执行状态接口能识别 pending approval 为 waiting，但自动化领域运行状态和列表只表现为 running。
- `src/client/app/pages/AutomationPage.tsx:591` 仅在 succeeded 时提供原生执行结果入口；旧 sessionId/conversationId 回退不覆盖当前 NativeAutomationExecution 新建的记录。
- 结果弹窗只读取输出和报告，没有共享审批或回答入口。

影响：需要审批的到期任务可能显示“执行中”，用户无法在该运行页完成处理。后台任务无 Session 本身不等于错误，但人机交互必须有受信、可定位、可恢复的共同处理通道。

修复落点：共享待处理状态与交互所有者，显式关联运行/任务/账号，支持从运行记录打开处理入口。不能通过把所有定时任务改成完全访问来消除等待。

### F6 · P2 · 问题实体仍写入业务前缀 ID

`packages/execution-plane/src/native-agent-tools.ts:400` 创建 `question:${runId}:${callId}`，`packages/session/src/pg.ts:2116` 将其直接写入 session_questions.question_id。这是持久化实体身份，并非仅 UI key，不符合当前 UUID v7 硬约束。

修复落点：由受信后端分配权威 UUID v7，run/call 作为单独幂等来源键；保持旧问题、答案、事件及续接引用可恢复，不直接重写历史主键。

## 应保留的差异

- H2H 的只了解用户、个人记忆范围、意图路由和禁止直接任务执行，是当前明确的产品授权边界。共享工具链不意味着放宽能力上限。
- 主动问候是受信服务触发，当前只授予提问能力；用户回复不能错误继承为永久只能提问，也不能借回复提升原任务权限。需要在共享交互契约中明确回应模式及重授权规则。
- Creator 的候选/测试/发布状态、定时任务频率/时区、已安装 Agent 的执行版本、渠道来源、图执行语义属于领域细节，由相应插件/适配器贡献。
- 发布确认与普通工具审批不是同一授权。共同入口必须保留显式确认、精确摘要、权限复核和重试幂等。
- A2UI 用于通用展示、图表和普通界面不构成错误；需要归并的是其中“向人提问并继续对话”的业务行为。

## 统一方向与验收门槛

```mermaid
flowchart LR
  A[普通会话 / 交心 / 创建入口 / 应用对话] --> B[类型化入口适配与授权]
  B --> C[Session 输入账本与上下文]
  C --> D[运行绑定与统一派发]
  D --> E[工具执行 / 审批 / 领域插件]
  E --> F[共享问题与人类决定账本]
  F --> G[共享交互呈现]
  G --> F
  F --> C
  H[定时 / 协议触发] --> D
  H --> F
```

这是整改目标，不是已实现声明。实施顺序：

1. 将 F1 的提问/回答业务归并，包含旧卡片、跳过、自由输入、主动问候回应和原任务续接；同步处理新问题 ID 策略，先明确历史兼容。
2. 修复 F2/F3 的入口参数和执行装配，补装配级契约测试。
3. 收敛 F4 的 conversation 入口，补 F5 的后台待人处理闭环。
4. 用同一套场景逐入口验证：首次/续轮、模型选择、工具发现、插件当前版本与已启动绑定、提问与多题、自由回答/跳过、失败保留、重复提交、切会话、刷新恢复、审批模式切换、权限撤销、停止/继续、跨进程恢复、结果和原问题回执。

共同标准：入口可改提示词、初始草稿、业务能力上限和领域配置；不可自行实现输入提交、提问账本、审批状态、执行派发或回执续接。浏览器验收必须在独立 TEST 数据库临时 schema、附件目录和 cookie 中进行。

## 本次验证与限制

- 当前工作区 `npm run build:server` 通过。
- 第一组后端：10 文件，106 通过、1 失败。失败为 `creator-worker-binding.test.ts` 将 `config: {} as never` 传给装配函数，当前装配读取 `config.websearch.defaultProvider` 时失败；不能把这项覆盖算作通过，也不能据此推断有效生产配置有同样错误。
- 第二组后端：7 文件、181 项通过，覆盖全入口 Session 投影、任务完成、Creator、绑定授权、按需工具、运行审批与隔离交心 HTTP。
- 前端：8 文件、157 项通过，覆盖 A2UI、SurfaceRenderer、InteractionDock、会话时间线/reducer/composer、转换路由与应用执行页。
- 合计 **444 通过、1 失败**。这些用例中仍有测试在验证旧行为：例如 A2UI 测试确认点击交心选项立即提交，路由测试只确认 purpose URL 的字符串。因此通过数量不能证明统一完成。
- PostgreSQL 覆盖使用测试文件自己的独立 TEST 临时 schema；交心 HTTP 测试使用临时附件目录与 cookie，并在 finally 清理。没有向日常共享库或生产写入验收数据。
- 未做浏览器视觉复验、真实模型逐入口闭环、外部渠道实发、生产版本核对；本次没有更改本地运行配置或切换检出目录。截图根因是源码证据结论，不是生产部署状态结论。
- 证据：[构建](evidence/2026-10-16-conversation-chain-audit/build.log)、[后端首组](evidence/2026-10-16-conversation-chain-audit/backend.log)、[入口与授权](evidence/2026-10-16-conversation-chain-audit/entries.log)、[前端卡片](evidence/2026-10-16-conversation-chain-audit/client.log)、[会话交互](evidence/2026-10-16-conversation-chain-audit/interactions.log)。
