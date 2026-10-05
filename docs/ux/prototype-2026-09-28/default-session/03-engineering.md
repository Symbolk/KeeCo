# 默认会话：研发契约与代码落点

> 2026-09-29 方向修正：本文为 V1 历史资料。先读 [00-direction-correction.md](00-direction-correction.md)；独立 Assistant 模式、入口/历史分流及配套新运行体系不再是当前实施要求。可靠性原则按现有协作链路复用，不得整体照搬旧实施计划。

本文件中的 DTO、事件和 REST 路径为 **KeeCo 待实现契约**，不是 DSH 原生接口。研发必须先核对锁定版本的 SDK/Profile。不能用虚构上游 RPC 补齐文档。

## 1. 架构责任

```mermaid
flowchart LR
 UI[默认会话页面] --> API[KeeCo API / 鉴权与受理]
 API --> MAP[会话归属 / 输入去重 / 引擎关联 / 事件投影]
 API --> SDK[官方 SDK 适配边界]
 SDK --> DSH[唯一 DSH Agent Loop]
 DSH <--> SESSION[原生 Session 事件与持久化]
 DSH <--> GOAL[可选 Goal / 继续驱动]
 DSH --> TOOLS[资料 / 代码 / 工具授权]
 SESSION --> MAP
 TOOLS --> ART[受治理的产物存储]
 MAP --> UI
 ART --> UI
```

- DSH 拥有原生执行、会话事件和 Goal。KeeCo 保存账户访问关系、资源授权、输入提交关联和可重建展示投影。
- 不增加第二个模型循环，也不让现有 legacy driver 同时领取新会话的工作。
- 可以复用现有运行账本提供的受理、权限和控制能力，但必须剥离/绕开其主动驱动职责；不能有两个权威都说当前运行成功。
- 继续驱动只在服务端运行。UI、定时轮询和路由效果不推进 Goal。
- 现有协作和事项仍走原路径，第一阶段不迁移其存储和原生 ID。
- 产品会话可有独立服务端 ID，与 DSH sessionId 一一绑定；这是身份映射，不要求另建一份与原生日志相互竞争的完整会话记录。

## 2. 上游核验清单（进入编码前固定）

| 项         | 必须记录的结果                                                                                     |
| ---------- | -------------------------------------------------------------------------------------------------- |
| 来源       | 官方仓库、精确 commit/发布版本、许可证、构建/发行方式；不能依赖浮动 master                         |
| SDK        | Node/TS 客户端公开入口、启动方式、协议版本与握手失败路径                                           |
| Profile    | Session 持久化、默认模型、工具、授权、Goal 和 round-driver 实际挂载情况；不是每个 Profile 默认都有 |
| 输入       | 用户输入受理回执、稳定消息 ID、查询/去重能力；只支持投递不支持核实的缺口必须显式处理               |
| 事件       | 原生事件序号、快照、重播水位、Turn/Step/空闲语义；原生流与 durable log 的区别                      |
| Goal       | 控制入口、状态类型、单当前目标约束、修订、轮次预算、恢复与暂停行为                                 |
| 停止       | 取消调用、停止整个进程、暂停 Goal 三者边界；子进程树是否能收敛                                     |
| 恢复       | 从固定 home/session 恢复，输入已投递但回执丢失，工具在执行时宿主退出，版本不匹配                   |
| 资料和产物 | 工作区读写范围、文件写入实际证据、导出/保存后可访问引用                                            |

参考入口：[DSH SDK 家族](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/sdk/README.md)、[Session](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/session/README.md)、[Agent](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/agent/README.md)、[Goal](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/goal/README.md)、[继续驱动](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/goal/goal-round-driver/README.md)。

仓库现有本地 `@keeco/harness` 来自另一版本的源码吸收。不要假定其事件、Goal 或公开 SDK 与最新官方相同；完成差异表后再选定正式接入。项目既有“本地 Cordis 不混装官方服务”的约束继续适用；进程外适配是优先验证方向，不复制整套官方 workspace 以追齐依赖。

## 3. 最小数据职责

以下结构描述语义，不要求逐个新增表；复用前核对原有生命周期。

```ts
type SessionView = {
  id: string;
  title: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  archived: boolean;
  currentActivity: ActivityView | null;
  goal: GoalView | null;
  pendingInteractions: InteractionView[];
  queuedInputs: InputView[];
  artifacts: ArtifactView[];
  eventCursor: string;
};
type GoalView = {
  id: string;
  revision: number;
  objective: string;
  status: 'active' | 'paused' | 'blocked' | 'complete' | 'budget_exhausted';
  blocker?: string;
  continuationAllowed: boolean;
  // 显示映射，不声称与上游枚举同名。
};
type ActivityView = {
  id: string;
  inputId: string;
  sequence: number;
  status:
    | 'queued'
    | 'running'
    | 'waiting'
    | 'stopping'
    | 'ended'
    | 'failed'
    | 'cancelled'
    | 'recovery_required';
  summary: string;
  startedAt?: string;
  endedAt?: string;
  outcome?: { completed: string[]; remaining: string[]; verified: string[] };
};
type ArtifactView = {
  id: string;
  revision: number;
  name: string;
  mimeType: string;
  status: 'saving' | 'ready' | 'failed' | 'unavailable';
  sourceActivityId: string;
  createdAt: string;
  sizeBytes?: number;
  previewSupported: boolean;
};
```

需配套 InputView（提交凭据、正式输入 ID、只读内容快照、队列序号/领取状态）、InteractionView（问题/授权分型、请求 ID、修订、有效期、关联执行和权限范围）。只在服务端保存原生关联、tenant/user、运行配置、执行 home/workspace 和凭据引用；前端不得提供 owner/tenant 作为权威。

原生 Session 日志不一定包含 KeeCo 所需的访问控制。获取详情、事件、产物、回答、停止、修改标题、归档每个操作都重新鉴权，不能仅凭知道 sessionId 即授权。

## 4. 拟定 API

统一 `/api/v1/assistant/*`；复用的旧 API 可通过服务层调用，但不得创建新的 `/self/`、`/center/` 分支。只读草稿初次打开不创建会话。

| 方法 / 路径                                            | 请求要点                                                           | 返回 / 幂等                                                                  |
| ------------------------------------------------------ | ------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| POST `/drafts`                                         | 可选恢复的服务端 draftId                                           | draftId、submissionToken、有效期；只分配提交凭据                             |
| POST `/submissions`                                    | token、文本、资源引用、可选 sessionId、输入意图                    | 202：持久受理结果；200：同凭据同内容重放；409：同凭据内容冲突                |
| GET `/submissions/:token`                              | 受当前用户约束的 token                                             | accepted / pending / explicitly_not_accepted；未知必须保持未知，不伪造未受理 |
| GET `/sessions`                                        | cursor、limit、query、filter                                       | 当前用户可访问的摘要分页，排除协作会话                                       |
| GET `/sessions/:id`                                    | 可选历史 cursor                                                    | 快照、消息分页、事件水位和当前执行/目标                                      |
| GET `/sessions/:id/events`                             | after cursor                                                       | SSE 产品事件；游标过期可返回要求重取快照的明确结果                           |
| PATCH `/sessions/:id`                                  | expectedRevision、title 或 archive                                 | 乐观并发；活跃归档按交互规定处理                                             |
| POST `/sessions/:id/controls`                          | 服务端 controlToken、动作 stop/continue、expectedRevision/目标修订 | 控制受理回执；最终状态由事件确认，不等同于当场停止完成                       |
| POST `/sessions/:id/interactions/:requestId/responses` | 服务端 responseToken、expectedRevision、分型回答                   | 重复同答案返回原结果；过期/冲突重新拉取待办                                  |
| DELETE `/sessions/:id/queued-inputs/:inputId`          | expectedRevision                                                   | 仅尚未领取的输入可撤回；已领取返回冲突                                       |
| GET `/sessions/:id/artifacts/:artifactId`              | version                                                            | 鉴权后的元数据/预览；下载通过已有文件网关或短期授权                          |

资源引用包含已上传文件 ID/版本、知识库范围或产物 ID/版本；不能上传任意服务器路径。对首次 token 分配失败和 token 过期提供明确草稿恢复机制。控制/回答凭据由服务器在快照或专用凭据接口签发；接口最终形式在 S01 契约核验时确定，禁止以浏览器生成 UUID 替代。

### 幂等事务边界

1. `(tenantId,userId,submissionToken)` 唯一；保存规范化输入 hash。
2. 创建会话映射、保存输入、记录待投递项必须在同一 KeeCo 事务或等价原子边界中。
3. 真正执行由原生 DSH 负责。跨进程投递失败有已投递未知态，只有原生核实/可去重时才能重试。
4. `activityId` 与原生 Turn/输入区间可能不是一对一，必须建立显式映射，不能用任意空闲事件结算最近一条输入。
5. 业务成功结果和产物保存结果分别记录；保存失败的重试不能重复外部写操作。

## 5. 事件契约与投影

```ts
type AssistantEvent = {
  id: string;
  sessionId: string;
  seq: number;
  occurredAt: string;
  type: string; // 使用 02 文档中的产品事件白名单
  activityId?: string;
  inputId?: string;
  entityRevision?: number;
  payload: unknown; // 每种 type 单独 Zod 校验
};
```

- `seq` 是 KeeCo 可补读流的会话内顺序，不假装与 DSH 原生 seq 相同。保存原生关联以便追踪和去重。
- 事件 ID/序号由服务器生成。投影更新和对外事件写入必须有明确原子性/重放规则。
- 流式 delta 是临时显示；消息 committed 才是恢复历史依据。刷新可丢未提交尾部，但不能丢已提交内容或伪造续写。
- Reducer 只修改事件归属的实体和执行。实体修订回退、序号缺口、未知类型均触发重同步或明确错误，不静默接受。
- 订阅不能以连接存在证明执行者存在。单独记录实际 runtime owner/lease、最后持久事件和恢复状态。
- 服务端保存可诊断原始原因，客户端收到稳定 error code、可解释中文信息、可执行恢复动作和追踪 ID；不泄漏密钥或工具敏感参数。

## 6. 默认路由改造

`src/client/app/routes.tsx` 当前 `/` 指向 DesktopHomePage，窗口内 `/` 又被替换为 CollaborationAgentPage；整个 app 处于 DesktopWorkspace 下。不能只改一行 index route，否则新会话可能被旧窗口容器再次解释成协作。

建议拆分：

```text
App
├─ 登录 / 管理 / 账户等既有独立 surface
├─ AssistantLayout
│  ├─ /assistant                 新草稿，不创建空会话
│  └─ /assistant/:sessionId      同一 SessionPage 组件，切换数据而非重发
├─ LegacyEntryResolver /        先识别旧 cid/purpose，再重定向新会话
└─ DesktopWorkspace             /desktop + 既有协作及其他业务路径
```

旧协作 `/?cid` 必须转到明确的 `/agent?cid` 或保持等价兼容，携带安全参数；不要带着旧 `sendOnArrival` 再执行一次。外部来源 returnTo 只允许安全同站路径。全局 Logo 的默认含义改为返回会话；桌面仍有显式入口。

需要同时检查：`appNav.ts`、`AppSidebar.tsx`、`AppFrame.tsx`、`workspace/applications.tsx`、`DesktopWorkspace.tsx`、`shared/systemAppearance/preferences.ts`、`DesktopHome.tsx`、登录回跳、通知与资料页动作。相关符号以当前仓库为准；不要凭路径猜测后批量替换。

## 7. 前端组件与状态边界

```text
AssistantLayout
├─ SessionSidebar（新建、历史、搜索、次级导航）
├─ SessionHeader（标题、状态、过程、产物、账户）
└─ SessionPage
   ├─ SessionTranscript（历史分页与滚动锚点）
   │  ├─ UserMessage / AssistantMessage
   │  ├─ ActivitySummary / ActivityDetails
   │  ├─ GoalSummary
   │  ├─ InteractionCard（Question / Approval）
   │  └─ ArtifactCard
   ├─ QueuedInputList
   ├─ SessionComposerAdapter → 原 AgentInputComposer
   └─ SessionSidePanel（过程或产物预览）
```

建议新增文件位于 `src/client/app/assistant/`：页面、layout、组件、`sessionReducer.ts`、`sessionDraft.ts`、`useAssistantSession.ts`、`assistantApi.ts`。Hook 负责获取和订阅，不在 mount effect 提交。唯一 submit owner 管理凭据、不可变快照、响应和路由交接。

新增浏览器契约位于 `packages/contracts/src/assistant-session.ts` 并从 index 导出；不能导入 Node/Cordis/数据库。API 适配位于 `apps/api/src/assistant-sessions.ts`；官方 SDK 适配建议位于 `packages/execution-plane/src/assistant/`，但不要为了名称新建一套通用插件注册中心。必要数据库变更使用新的迁移编号，实施时取当前下一个号，不改已应用 SQL。

## 8. 资源、安全与性能

- 每个用户/租户有明确 DSH home、会话与工作目录隔离；同一个进程内多会话并不自动意味着文件/凭据安全隔离。
- 模型凭据来自现有授权与秘密存储，只经服务端引用；不放前端、事件、日志或原型。遵循项目 YAML/数据库配置边界。
- 代码执行的工具授权在实际派发时重验；Goal 自动继续不扩大权限。网络与文件访问由工具边界限制，不把默认 cwd 当沙箱。
- 列表分页默认 30，消息按游标分批；长会话用已有虚拟化或可靠分页，避免全量重放到 DOM。
- delta 可以按一帧合并绘制，但不跨消息/工具边界丢事件。只滚动内容区，输入组件不随 token 重挂载。
- 性能目标：本地交互反馈≤100ms；服务端受理延迟单独度量，不伪造已开始；恢复显示最近快照后补读。长时间无进展显示最后事实，不自造耗时承诺。
- 旧未提交修改、账户配置、历史数据和运行中的协作均保留；本包不授权 Git reset 或整库迁移。

## 9. 生产实现禁止事项

禁止把原型的定时器当运行引擎；禁止 frontend UUID；禁止用现有 30 分钟启动 RuntimeSession 直接做长期历史；禁止每次页面刷新提交；禁止将协作记录伪装为新会话；禁止存在两个主循环；禁止将 `whenIdle()` 直接等同于 Goal 完成；禁止停止仅改按钮；禁止以模型文本代替真实产物注册。
