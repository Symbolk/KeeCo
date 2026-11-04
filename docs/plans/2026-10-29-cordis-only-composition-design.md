# 单一 Cordis 架构升级设计

日期：2026-10-29。状态：设计，未实施。依据为当前代码；文中数字均来自源码统计，性能部分只给出需要测量的指标，不给未经测量的数值。

## 1. 结论

每个进程只有一棵 Cordis 树。宿主创建这棵树并管理生命周期，其余一切都是树上的插件，按作用域分层：

- **根作用域**：进程内只有一份的服务，例如存储所有者、身份、授权、凭据、运行账本、会话持久化后端、HTTP，以及各项业务服务。
- **代次作用域**：随组合发布创建，新旧代次可以并存，旧代次排空后释放。Harness 核心服务和能力插件的工具一侧挂在这里。
- **会话作用域**：每个会话插件组合、每个图节点各一个。
- **执行作用域**：需要按次释放的单次调用。

同一份组合声明装配全部作用域。下列内容随之删除：`HarnessBootstrap` 的跨树桥接接口、旧账本执行路径，以及 `app.ts`、`local-entry.ts`、`worker.ts` 中的手写组合。性能敏感的热路径（流式增量、服务读取、作用域通知）不依赖“整棵树共用一张监听表”的事件分发，具体见第 5 节。

## 2. 术语

| 术语     | 含义                                                                                                                   |
| -------- | ---------------------------------------------------------------------------------------------------------------------- |
| 宿主     | 进程入口与 `HarnessHost`。不是插件，负责创建根 Context、校验发布、管理作用域生命周期和按序关闭                         |
| 作用域   | 根 Context 派生出的子 Context，分为根、代次、会话、执行四级                                                            |
| 导出     | 子作用域可以读取的上级服务名单；名单之外的上级服务在子作用域中不可读                                                   |
| 职责     | 条目的 `role`：`authority`（权威事实的唯一来源）、`required`（缺失则相应作用域不可用）、`optional`（缺失只少一项能力） |
| 组合声明 | 描述各作用域挂载哪些受信模块及其配置的文件；构建时解析，发布时封存                                                     |

## 3. 现状

### 3.1 Cordis 根

除 `packages/cordis` 与测试外，代码中有 7 处 `new Context()`：

| 位置                                                          | 用途                                                      |
| ------------------------------------------------------------- | --------------------------------------------------------- |
| `apps/api/src/runtime.ts:61`                                  | API 与个人本地的进程根，挂载平台三项与业务 profile 条目   |
| `apps/cli/src/worker.ts:196`                                  | Worker 进程根                                             |
| `apps/mobile/host/trusted-entries.ts:550`                     | 移动受信宿主的业务组合根                                  |
| `packages/harness/src/host-core.ts:174`                       | 每个 `HarnessGeneration` 一个根（默认、安装、候选、退役） |
| `packages/execution-plane/src/harness/session-plugins.ts:172` | 每个图节点一个根                                          |
| `packages/plugins/src/builtin/session-commands/index.ts:34`   | 会话命令注册表                                            |
| `apps/cli/src/acp-runtime.ts:379`                             | ACP 进程的预算服务                                        |

代码里的“平台”指 `platformProfile` 的三行：`@keeco/monitor`、`@keeco/agent-context`，以及在 `runtime.ts` 中内联、只用于确认释放的 `@keeco/foundation`。

### 3.2 Harness 代次

`HarnessGeneration.prepare()` 按固定顺序挂载 10 个 Cordis Service：`llm`、`systemPrompt`、`tools`、`sessions`、`sessionProjections`、`decision`、`contextPolicy`、`modelSelection`、`agents`、`agentLoop`。随后依次挂载 `sessionPersistence` 和 `hostServices`，按发布摘要预加载模块表，用受控 Loader 挂载条目，最后检查 `requiredServices` 和工具结构。核心服务的名单写死在代码中，配置经 `GenerationSpec` 的专用字段传入。

### 3.3 跨树桥接

业务插件在进程根上，Harness 核心服务在代次根上，二者之间经 `HarnessBootstrap`（992 行）的接口手工搬运：`registerCapabilityTools`、`registerCapabilityPlugin`、`registerGovernedRoutes`、`updateCatalogRoutes`、`registerDecisionProvider`、`registerContextEntries`、`useSessionPersistence`、`useInstallationServices`。每项贡献维护“排队、已应用、已撤回”三种状态，代次重载后重新排队。

调用次数：`app.ts` 与 `local-entry.ts` 约 20 次，`worker.ts` 约 10 次。个人本地挂载默认代次时 `entries` 为空数组。

### 3.4 两条执行路径

1. **旧账本循环**：`AgentRunService` 经 `assembleExecutionTargets` 组装 `LocalTrustedTarget` 及原生工具、插件、工作流、连接器、Office、沙箱等目标；插件调用由 `createExecutionScopedTarget` 为每次调用建立临时作用域。
2. **代次路径**：经 `HarnessHost`。

两条路径在 `app.ts` 和 Worker 中同时装配，靠 `canServeRun` 分流。代码注释写明的删除条件是：显式旧组合标记的运行清零。

### 3.5 组合根与代码结构

| 指标                                                                 | 数值                                                                          |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `apps/api/src/app.ts`                                                | 11028 行，110 处路由注册，101 处直接创建存储（其中 4 处 `InMemory*`）         |
| `apps/api/src/local-entry.ts`                                        | 6252 行，32 处路由注册                                                        |
| 路由注册函数                                                         | 两个入口共有 22 个；只在 `app.ts` 中的 88 个；只在 `local-entry.ts` 中的 8 个 |
| `packages/execution-plane/src/worker.ts` 与 `apps/cli/src/worker.ts` | 2725 行与 1510 行                                                             |
| `apps/api` 中 `runtime.context.X` 访问                               | 230 次                                                                        |
| 不经 `inject` 的服务读取（`*.get('服务名')`）                        | 123 处，分布在 43 个文件                                                      |
| 声明 `inject` 的插件                                                 | 66 处                                                                         |
| `@keeco/execution-plane` 依赖的内部包                                | 45 个                                                                         |
| profile 常量条目                                                     | 78 行                                                                         |

### 3.6 Cordis 内核语义

以下行为均来自 `packages/cordis`，逐文件审查见 `docs/reviews/2026-10-29-cordis-kernel-review.md`：

- **服务注册**：同一作用域重复 `provide` 同名服务时抛错。`isolate(name)` 以父级隔离映射为原型，为该服务名建立新标签，未列出的服务名仍继承父级。
- **依赖通知**：服务提供方释放时，先通知注入该服务的 Fiber 并等待其刷新，再移除服务。`notify` 遍历所有 runtime 的所有 Fiber。Fiber 在 `ACTIVE` 与非 `ACTIVE` 之间切换时，还要遍历根上全部服务，找出该 Fiber 提供的服务逐个 `notify`（`fiber.ts:676`）。
- **服务读取**：经 `ctx.x` 读取服务或 `ctx.emit`、`ctx.on` 等 mixin 时，每次都先构造一个 `Error`（`reflect.ts:149`），再执行一次 `internal/get` waterfall，最后为返回的服务新建 traceable Proxy；调用服务方法时还会再建两层 Proxy。服务解析有三条路径：Proxy 读取沿 Fiber 链查找并受 `inject` 约束；`ctx.get()`/`reflect.get` 按隔离标签直接查根上的服务表，不要求 `inject`；Loader 的隔离插件直接改写服务表。
- **事件**：监听按事件名存在根上共用的一张表里。每次分发都遍历该事件名下的全部监听并逐个调用过滤函数；非内部事件先额外分发一次 `internal/dispatch`；每个监听器调用前都对 `this` 与全部参数执行追踪包装。`emit` 遇到第一个同步异常即中断，后续监听器不再执行，异常抛给发送方；返回的 Promise 被丢弃。Harness 在 `agent.ts:941-958` 与 `session.ts` 中各自绕开了内核 `emit`。
- **失败与释放**：`apply` 抛错时 Fiber 置为 FAILED，依赖方停在 PENDING，进程不退出。清理失败或超时会保留待重试，并在 `dispose()`/`await()` 时抛出；每个 disposer 串行执行，各配一个超时计时器。
- **日志**：内置 exporter 只写内存缓冲（上限 1,000 条，超出后每条都整体复制截断）。KeeCo 没有注册其他 exporter，也没有设置级别；`LoggerLevel` 中 `WARN=2` 低于默认的 `INFO=1`，`warn` 不会进入缓冲。全仓只有代次释放（`host-core.ts:405-443`）读取缓冲，且按下标取窗口，缓冲写满后会漏取窗口内的错误。

### 3.7 Loader

`openComposition` 每次调用都在给定作用域下创建一个 `TrustedLoader`。同一个根上已经存在多个 Loader：`app.ts:3772` 每次 Office 调用都在 `runtime.context.isolate('office')` 上新建 composition；`worker.ts:260/268/287` 在同一个根上为主组合、能力和 Office 分别打开 composition。每个 Loader 都注册全局的 `internal/config`、`internal/update`、`internal/plugin` 钩子，并加载一份隔离插件，监听 `loader/patch-context`、`loader/entry-init`、`loader/partial-dispose`，这些钩子都不检查条目属于哪个 Loader。结果是每个 Fiber 的配置被每个 Loader 各插值、深拷贝一次。条目使用字符串 `isolate` 标签时，各 Loader 的 realm 会互相覆盖；当前 profile 没有使用 `isolate`，尚未触发。

composition 在挂载时检查 Fiber 是否 `ACTIVE`（`mount.ts:172`）；挂载之后的状态变化只有 `agent.ts:1243` 一处监听 `internal/status`。

## 4. 多维度评估

### 4.1 架构合理性

| 问题                         | 依据                                           | 目标                                                                                                    |
| ---------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| 多个根，互相不可见           | 第 3.1 节，共 7 处                             | 每进程一个根，其余都是作用域                                                                            |
| Cordis 之外还有第二套装配    | 桥接接口（第 3.3 节）与手写组合根（第 3.5 节） | 插件只通过 `inject`、`provide` 与作用域交互，桥接接口和组合根删除                                       |
| 两条执行路径                 | 第 3.4 节                                      | 只保留代次路径                                                                                          |
| Harness 核心服务不可替换     | 名单写死在 `prepare()` 中                      | 由组合声明列出，按条目挂载                                                                              |
| 个人本地与服务器两套入口     | 路由注册函数只有 22 个重合                     | 一个入口，profile 决定装配内容                                                                          |
| `execution-plane` 是依赖枢纽 | 依赖 45 个内部包                               | 装配职责交给组合声明；`execution-plane` 只保留执行目标、执行协议和 Harness 适配，业务包不再经由它被引入 |

### 4.2 代码合理性

| 问题                 | 依据                                                                                | 目标                                                                                 |
| -------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 服务定位多于依赖声明 | 不经 `inject` 的读取 123 处，`runtime.context.X` 230 次，而 `inject` 声明只有 66 处 | 插件用 `inject` 声明依赖；子作用域只能读取导出名单中的服务，未声明的读取在测试中失败 |
| 存储的选择分散       | 组合根中 101 处直接创建存储                                                         | 领域插件根据存储所有者的类型创建本域适配器；`InMemory*` 只出现在测试 bundle 中       |
| 状态机重复           | 桥接接口用三态记录模拟 Fiber 生命周期                                               | 贡献直接由作用域内插件的 `ctx.effect` 承担，随 Fiber 释放                            |
| 隐式顺序依赖         | 路由先于代次排队、代次重载后重新排队                                                | 依赖关系全部写成 `inject`；启动校验报告无法满足的依赖                                |
| 每个入口重复接线     | 同一领域在两个入口中各写一遍                                                        | 领域的接线只存在于该领域插件的 `apply` 中                                            |

### 4.3 性能合理性

合并成一棵树会改变以下几项开销，迁移前需要测出基线，迁移后对比：

| 关注点        | 原因                                                                                                                                      | 设计约束                                                                                                                                                             |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 事件分发      | 整棵树共用一张监听表，`llm/stream`、`agent/assistant-stream` 等事件在每个流式增量上分发。作用域越多，同名监听越多，每次分发的过滤次数越多 | 流式增量这类热事件不经 Cordis 全局事件分发，由代次或会话作用域内的服务直接回调订阅者；Cordis 事件只用于生命周期和低频通知                                            |
| 服务读取      | 每次读取 `ctx.x` 或调用 `ctx.emit` 等 mixin，都构造一个 `Error`、执行一次 `internal/get` waterfall、新建 traceable Proxy（第 3.6 节）     | 内核只在抛错时构造 `Error`，没有 `internal/get` 监听器时走内联解析，traceable 按上下文与服务缓存；插件在 `apply` 或构造时取得引用并保存，热路径中不反复经 `ctx` 读取 |
| 事件固定成本  | 非内部事件额外分发 `internal/dispatch`；每次分发为每个监听器 `bind`，并追踪包装全部参数                                                   | 没有 `internal/dispatch` 监听器时跳过；监听器在注册时绑定                                                                                                            |
| 依赖通知      | `notify` 遍历全部 Fiber；Fiber 状态切换遍历根上全部服务                                                                                   | 会话和执行作用域的增减不触发根服务通知；内核按服务名索引注入方、按 Fiber 索引其提供的服务                                                                            |
| effect 与释放 | 每个 effect 采集一次调用栈并分配十余个闭包；释放逐个串行，每个 disposer 一次微任务跳转、两次 `Error` 构造和一个计时器                     | 只为异步 disposer 设置计时器，同步 disposer 批量执行，调用栈按需采集。按调用创建的作用域受影响最大                                                                   |
| 多个 Loader   | 每个 Loader 的全局钩子对全树 Fiber 生效，配置按 Loader 数量重复插值（第 3.7 节）                                                          | 每个作用域至多一个 Loader，钩子只处理本 Loader 的条目                                                                                                                |
| 日志          | 每次调用新建 `Logger` 与 `WeakRef`；缓冲写满后每条消息整体复制                                                                            | 环形缓冲，按 Fiber 缓存 Logger                                                                                                                                       |
| 执行作用域    | 旧路径为每次插件调用新建并释放一个作用域                                                                                                  | 执行作用域只用于确实需要按次释放的调用；普通工具调用在会话作用域中进行                                                                                               |
| 图节点回收    | 每 3 秒轮询一次，对每个运行逐个查库（`runStore.getRun`）                                                                                  | 由运行账本在运行结束时发出事件，释放对应的会话作用域；轮询只保留为兜底                                                                                               |
| 代次内存      | 每个代次挂载 10 个核心服务、一个 Loader 及模块表                                                                                          | 不变；代次数量由安装数决定，退役代次排空后立即释放                                                                                                                   |
| 启动时间      | 核心服务逐个 `await` 挂载                                                                                                                 | 保持串行，但把每个条目的挂载耗时记入启动诊断                                                                                                                         |

需要测量的指标：

- 冷启动到可接收请求的时间；
- 代次准备与切换的时间；
- 单个流式增量的分发耗时分别与作用域数量、会话数量的关系；
- 根服务替换时的通知耗时；
- 单次 `ctx.x` 服务读取与单次 `ctx.emit` 的耗时和分配量，分别在有、无 `internal/get` 监听器时测量；
- 创建并释放一个执行作用域（含其 effect）的耗时，以及与 Loader 数量的关系；
- 每个代次的常驻内存；
- 图节点回收延迟。

基准测试放在 `tests/` 中，与功能测试分开运行。

### 4.4 可靠性

| 问题                   | 依据                                                                                                                  | 目标                                                                                                                                             |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 插件失败后进程照常运行 | FAILED 只写日志缓冲；composition 只在挂载时检查状态                                                                   | 宿主审计覆盖挂载时与运行期的状态变化：`authority` 条目失败时拒绝启动，运行中失效则停止接收请求并退出；代次的 `required` 条目失败时该代次停止准入 |
| 故障不可见             | Cordis 日志只进内存缓冲；`warn` 默认被丢弃，Harness 拦截的监听器异常、模型适配器更新失败、Loader 配置更新失败都不可见 | 宿主注册 exporter，接入 monitor 与进程日志并显式设置级别；修正级别顺序                                                                           |
| 释放误报               | 代次释放按缓冲下标取错误，缓冲写满后漏取，`released` 可能误报                                                         | 按消息序号划定窗口；宿主审计直接汇总 Fiber 的释放结果，不依赖日志                                                                                |
| 监听器故障扩散         | `emit` 遇到第一个同步异常即中断其余监听器并抛给发送方                                                                 | 内核 `emit` 逐个隔离监听器，异常与 rejection 记为错误；删除 Harness 中的重复实现                                                                 |
| 代次切换               | 由 `HarnessHost` 负责准入、排空和退役                                                                                 | 保留，管理对象改为作用域                                                                                                                         |
| 迁移                   | PostgreSQL 迁移按全局编号、在一把咨询锁内执行，`databaseStatus` 要求全部应用                                          | 存储所有者在启动时执行整个发布的迁移，迁移状态与装配了哪些插件无关；SQLite 按域迁移同样由存储所有者统一执行；卸载插件不删除表                    |

### 4.5 安全

| 问题                         | 依据                                                                                                                                                             | 目标                                                                               |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 分树带来的隔离会在合并时消失 | 现在代次只接触桥接进去的端口                                                                                                                                     | 子作用域默认看不到上级服务，只能读取导出名单中的服务                               |
| 可以绕过依赖声明读取服务     | 服务解析有三条路径，`ctx.get()`/`reflect.get` 不要求 `inject`，隔离插件直接改写服务表（第 3.6 节）                                                               | 导出作用域在三条路径上一致生效；凭据、存储等服务在调用时仍需核验任务绑定和调用主体 |
| Loader 保留表达式求值        | `cordis-plugin-loader` 的 `evaluate` 使用 `new Function`、`with` 与 `eval`；现由 `assertLiteralCompositionConfig` 和只有 include 解析器能签发的 WeakSet 标记把关 | KeeCo 的 Loader 去掉求值能力；组合声明只接受字面量                                 |
| 停用插件可能放宽约束         | 约束如果由可选插件注册，停用后就会消失                                                                                                                           | 授权约束以数据为依据，由权威条目执行；缺少所需求值器时拒绝操作                     |
| 进程内不是安全边界           | 同一进程内的代码可以互相访问                                                                                                                                     | 宿主只加载受信模块；社区扩展经声明格式、标准协议或隔离进程接入                     |

### 4.6 可运维与可观测

| 问题                                         | 目标                                                                                     |
| -------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 装配状态分散在 profile、组合根和桥接队列三处 | 一份封存的声明、一个修订号；系统状态按作用域列出每个条目的 Fiber 状态、职责和挂载耗时    |
| PENDING 时不提示原因                         | 启动校验列出每个 PENDING 条目所缺的服务                                                  |
| Cordis 日志无输出                            | 宿主在根作用域注册 exporter，`error`、`warn` 进入 monitor 与进程日志，`debug` 按配置开启 |
| 两条执行路径难以判断运行归属                 | 一条执行路径，运行记录对应到代次                                                         |

## 5. 目标架构

### 5.1 宿主

进程入口依次完成：读取运行配置，取得数据根目录准入和主密钥，创建唯一的根 Context，校验组合发布与受信模块，挂载根作用域条目，交给 `HarnessHost` 管理代次作用域，然后监听信号并按序关闭。`HarnessHost` 保留准入、排空、租约、退役和释放逻辑。API、个人本地和 Worker 使用同一个入口，由 profile 区分；移动受信宿主使用同一套声明和作用域结构，入口按其宿主能力实现。

宿主创建根 Context 后，先于任何条目注册 Cordis 日志 exporter：`error`、`warn` 写入 monitor 与进程日志，`debug` 按运行配置开启；内存缓冲改为按序号可查询的环形结构，只用于诊断，不作为释放或审计的依据。宿主同时订阅 `internal/status`，按条目的 `role` 处理运行期的 FAILED 与 PENDING（第 4.4 节）。

### 5.2 作用域与服务归属

```text
根作用域（每进程一个）
├─ authority：storage、principal、authorization、credentials、runLedger
├─ required：sessionPersistence、http
├─ 业务服务：会议、办公、知识库、连接、渠道、企业后台、运维投影……
└─ 代次作用域（每个发布、每个安装各一个；切换时新旧并存）
   ├─ required：llm、systemPrompt、tools、sessions、sessionProjections、
   │            decision、modelSelection、agents、agentLoop
   ├─ optional：contextPolicy 及其他策略
   ├─ 能力插件的代次侧：向 tools、llm、decision、systemPrompt 注册内容
   └─ 会话作用域（会话插件组合、图节点、会话命令）
      └─ 执行作用域（需要按次释放的调用）
```

一项业务能力分两半：服务和存储在根作用域，只有一份；工具、模型路由、审批提供方和提示条目在代次作用域，注入根作用域导出的服务。这对应现在 `registerCapabilityTools`、`registerGovernedRoutes` 等桥接接口所做的事情。

划分根与代次的标准是：两个代次同时运行时，这项服务能否各有一份。存储、身份、授权、凭据、账本和会话持久化不能各有一份，否则新旧代次会得出不同的授权结论或写入两套账本；现在所有代次共用同一个持久化后端，就是这一点的体现。智能体循环、工具注册、模型适配和上下文策略可以随发布换版本。

### 5.3 导出作用域

子作用域只能读取声明中为它列出的上级服务，名单外的服务通过 `ctx.x`、`inject` 或 `ctx.get()`/`reflect.get` 都读不到；隔离插件改写服务表时同样不能把未导出的服务转入子作用域。三条解析路径共用同一个可见性判断，避免一条路径放行、另一条拒绝。子作用域内 `provide` 的服务只在该作用域及其下级可见，因此新旧代次可以同时提供 `tools`、`llm`，互不冲突。导出约束的是受信模块之间的可见性，不是安全边界。

### 5.4 热路径

- **流式增量**：模型流和助手流的增量由代次的 `llm`、`agentLoop` 直接回调该会话的订阅者，不经 Cordis 全局事件分发。
- **服务引用**：插件在 `apply` 时取得服务引用并保存。内核的读取路径只在失败时构造 `Error`，没有 `internal/get` 监听器时不执行 waterfall，traceable Proxy 按上下文与服务缓存。
- **事件**：没有 `internal/dispatch` 监听器时不分发；监听器在注册时绑定一次；`emit` 逐个隔离监听器。
- **依赖通知**：内核按服务名维护注入方索引，按 Fiber 维护其提供的服务；会话和执行作用域的创建与释放不触发根服务通知。
- **作用域创建与释放**：执行作用域和按调用创建的作用域不各自新建 Loader；effect 只为异步 disposer 设置计时器，调用栈按需采集。

### 5.5 组合声明

```yaml
# bundles/root.yml
entries:
  - { id: storage, name: '@keeco/storage-sqlite', scope: root, role: authority }
  - { id: principal, name: '@keeco/identity/account-identity', scope: root, role: authority }
  - { id: authorization, name: '@keeco/identity/authorization', scope: root, role: authority }
  - { id: credentials, name: '@keeco/plugins/builtin/credentials', scope: root, role: authority }
  - { id: run-ledger, name: '@keeco/agent-runtime', scope: root, role: authority }
  - { id: session-persistence, name: '@keeco/session-persistence', scope: root, role: required }
  - { id: http, name: '@keeco/http-server', scope: root, role: required }
  - { id: monitor, name: '@keeco/monitor', scope: root, config: { capacity: 300 } }

# bundles/harness.yml
scopes:
  generation:
    exports: [sessionPersistence, credentials, authorization, runLedger, monitor]
entries:
  - { id: llm, name: '@keeco/harness/models', scope: generation, role: required }
  - {
      id: tools,
      name: '@keeco/harness/tools',
      scope: generation,
      role: required,
      config: { mode: native }
    }
  - { id: agent-loop, name: '@keeco/harness/agent-loop', scope: generation, role: required }
  - { id: context-policy, name: '@keeco/harness/context-policy', scope: generation }
  # 其余核心服务同理

# bundles/meeting.yml
scopes:
  generation:
    exports: [meeting]
entries:
  - { id: meeting, name: '@keeco/plugins/builtin/meeting', scope: root }
  - { id: meeting-tools, name: '@keeco/plugins/builtin/meeting/tools', scope: generation }

# 部署 patch
patches:
  - { id: storage, name: '@keeco/storage-pg' }
```

包名为示意。profile 是有序的 bundle 列表；同一作用域的 `exports` 按 bundle 顺序取并集。规则如下：

- 条目字段沿用 `CompositionEntry`，新增 `scope` 和 `role`；`patches` 沿用 `CompositionPatch` 的按 id 覆盖与整块替换 `config`，不能修改 `scope`、`role`。
- 只接受字面量。拒绝自定义标签（含 `!!js`）、锚点与别名、未知字段，限制文件大小与嵌套深度，最后经 `assertLiteralCompositionConfig` 校验。
- YAML 只在构建和发布时解析，结果封存为 JSON 并计入发布摘要。运行时，包括移动受信宿主，只读取 JSON。
- `name` 只能解析到受信模块注册表，或当前发布中封存的模块。
- `authority` 只能出现在 `root`。`authority` 与 `required` 条目只能在 bundle 层修改，部署 patch 和用户控制都不能修改或停用它们。
- 平台差异不写表达式，由宿主在根作用域提供只读的 `hostFacts` 服务。
- 密钥、凭据和模型配置不进入声明。基础设施连接仍在 `config/local.yaml`；模型提供方、凭据、目录、路由和授权仍以数据库为准。
- 用户启停不写回声明，继续由运行插件控制（`control.ts`）记录，只作用于 `optional` 条目。
- 每个作用域至多一个 Loader。Loader 的全局钩子与隔离插件只处理本 Loader 的条目。现在按调用新建的 composition（如每次 Office 调用）改为在会话或执行作用域中挂载条目，不再各自创建 Loader。
- KeeCo 的 Loader 不包含表达式求值；平台差异经 `hostFacts` 表达。

### 5.6 HTTP 与当前用户

`http` 插件持有 Fastify 实例，维护一张按 Fiber 登记的路由分发表：Fiber 释放后摘除其路由，请求返回未注册。这是因为 Fastify 运行中不能移除路由。`/api/self/v1/*`、`/api/center/v1/*` 由 `http` 统一映射到 `/api/v1/*`。

各路由模块现在各自用 `resolveActor` 判断当前用户，改为注入唯一的 `principal` 服务。未认证的 `principal` 实现只允许 `http` 监听本机回环地址或受信宿主通道。

### 5.7 执行路径

只保留代次路径。具体步骤：

1. 停止产生旧组合标记的运行；
2. 存量旧标记运行完成或终止后，删除旧账本循环、`assembleExecutionTargets` 中服务旧循环的目标组装，以及 `createExecutionScopedTarget`；
3. 需要按次释放的调用改用会话作用域下的执行作用域。

### 5.8 不可信插件

Cordis 树内的作用域只约束 `ctx` 上可见的服务，不构成安全边界：插件与宿主共用一个 JS 运行时，可以直接导入 `node:fs`、读取 `process`、修改全局对象或阻塞事件循环；worker threads 与 `vm` 同属一个进程，同样不是边界。因此来源无法确认的插件不进入 Cordis 树。

| 方式                      | 是否防恶意代码         | 用途                                       |
| ------------------------- | ---------------------- | ------------------------------------------ |
| 作为 Cordis 插件挂入树    | 否                     | KeeCo 自有插件，或经审查并封存进发布的插件 |
| worker threads、`vm`      | 否                     | 不用于不可信插件                           |
| 沙箱子进程 + 树内可信代理 | 是，以操作系统沙箱为界 | 不可信插件                                 |

现有基础：`TrustedLoader` 只加载预先登记的模块（`packages/plugins/src/composition/mount.ts`）；`packages/imports` 对导入包一律标记 `executable: false`；`packages/agent-runtime/src/execution/sandbox-policy.ts` 提供 macOS Seatbelt 策略（默认禁网、可选出网白名单、限定读写目录、空环境变量、禁止 fork），没有沙箱的平台拒绝执行不可信代码。

流程：

1. **导入**：静态检查清单。清单须声明所需能力：读写目录、出网域名、调用的工具和服务。导入不产生执行资格。
2. **安装**：记录为数据，锁定版本与内容摘要（sha256）。安装不修改组合声明中的权威条目和必需条目。
3. **授权**：用户逐项确认能力；企业策略只能收窄，不能代替用户放宽。
4. **装配**：组合声明中增加一条代理条目，`role: optional`，作用域为代次或会话。代理只暴露已授权的能力，不能提供权威服务、HTTP 路由或界面贡献。
5. **运行**：插件在沙箱子进程中执行，需要 KeeCo 资源时经受控通道回调代理；代理逐次校验授权、计入预算、写审计后调用对应端口。每次调用有超时，支持取消。
6. **更新**：摘要变化须重新检查；新版本所需能力超出原授权时须重新授权。已启动任务保留原执行绑定。
7. **撤销**：释放代理条目的 Fiber 并结束子进程，此后的回调一律拒绝。记录中区分“KeeCo 已撤销资源访问”与“已确认对端停止”。

能以 MCP、A2A 等标准协议接入的能力优先按协议接入，不作为代码插件运行；管控点在协议交互和资源端口。

当前缺口：沙箱仅有 macOS 实现，Windows、Linux 上不可信插件会被拒绝执行；macOS 无法强制内存配额，相关请求会被拒绝；不可信插件的界面贡献需要另行设计隔离方案（如独立 origin 的 iframe 与消息协议）。

### 5.9 DSH 插件市场的组合包

状态：暂缓。本节保留分析与方案，不纳入本次迁移步骤。

接入对象是用户从 DSH 插件市场安装的组合包，不是 DSH 仓库内部的插件。支持接入是用户行为：组合包及其 DSH 依赖由用户安装，KeeCo 自身代码不导入、不打包、不依赖任何 DSH 模块。KeeCo 提供统一桥接，分两层：组合层把组合包的声明转换为 KeeCo 组合条目；服务层在服务边界把插件对 `ctx.<服务>` 的调用转换为对 KeeCo 权威服务的调用。

#### 组合包形态

依据 `packages/boot/plugin-manager` 与 `packages/boot/app-boot`：

- **分发**：组合包是 npm 包，来源可以是注册表包名、git 地址、tarball 或本地路径，由 pnpm 安装进 profile。代码中的官方按需目录只有两项：`dsh-subagent-claude-code` 与 `dsh-subagent-codex`；其余组合包按安装 spec 获取，没有中心目录。
- **声明**：`package.json` 中 `dsh.bundle.patch` 指向一个或多个 `cordis.patch.yml`。未声明 `dsh.bundle` 的包被拒绝（`not-a-bundle`）。
- **patch 内容**：`insert` 新增条目，也可按 id 覆盖或停用已有条目，包括 DSH 内置行。条目可以引用组合包自身的模块，也可以引用 DSH 官方插件，例如 `dsh-subagent-claude-code` 插入 `@deepseek-ai/dsh-tool-subagent` 并传入 `provider: claude-code`。条目可以使用 `cordis:group`、`isolate`，以及 `!!js` 表达式，例如 `terminal-bundle` 中的 `disabled: !!js process.platform === 'win32'`。
- **依赖**：组合包通过 peer 依赖使用宿主提供的 DSH 包（如 `@deepseek-ai/cordis`、`dsh-llm`、`dsh-session`、`dsh-subprocess`），并用 DSH 运行时版本校验 peer 范围；自身依赖可以包含第三方 SDK（如 `@anthropic-ai/claude-agent-sdk`）。
- **信任**：在 DSH 中，安装后的 Host 代码在宿主进程内运行，不受工作区沙箱限制。

#### 市场样本

2026-10-29 对 GitHub topic `dsh-plugin` 按 star 排序的前 300 个仓库（共 24,188 个）做了静态抽样，没有实际安装或运行：

- 287 个可读取，其中 134 个在 `package.json` 中声明了 `dsh.bundle`，去重后 130 个组合包；其余是技能库、记忆库、桌面应用等只打标签的项目。
- 按条目和导出分类：

| 类型                                                                     | 数量 | 例子                                              | 接入方式                                                |
| ------------------------------------------------------------------------ | ---- | ------------------------------------------------- | ------------------------------------------------------- |
| 只有技能目录或 MCP 配置（`dsh-skill-filesystem`、`dsh-mcp-client` 条目） | 5    | answer-me-with-html、easyeda-agent                | 转换为 KeeCo 技能与 MCP 连接，不需要桥接宿主            |
| 只有 Host 代码                                                           | 23   | treg、api-relay-audit、mnemon                     | 服务层桥接                                              |
| 含 DSH 界面代码（导出 `client`）                                         | 99   | better-sidebar、wallpaper-engine、dsh-im、modlens | 界面部分不能接入；Host 部分可桥接时按第 11 节待定项决定 |
| 主要是重排 DSH 内置插件                                                  | 3    | dsh-redteam-model                                 | 不接入，KeeCo 有自己的 Harness 组成                     |

- 服务使用次数（`inject` 与 `ctx.<服务>` 合计，按组合包计）：`slots` 50、`locale` 46、`tools` 34、`sessions` 32、`remote` 23、`settings` 17、`webServer` 16、`llm` 15、`agents` 15、`skills` 14、`connection` 12、`systemPrompt` 8、`credentials` 8、`fs` 7。
- 21 个组合包的 patch 使用 `!!js`。最常见的是用 `fileURLToPath(new URL(...))` 解析包内路径，其次是 `process.platform` 判断；也有读取 `process.env`、`ctx.get(...)` 和 `ctx.loader.entries()` 的表达式。
- star 最高的组合包 `dsh-purge` 是越狱提示词工具，另有运行时注入器（`dsh-super-injector`）。这类组合包无论技术上能否转换，都按策略拒绝。

#### 组合层转换

安装由 KeeCo 自有安装器完成，结果是一份封存的转换记录，不直接修改 KeeCo 组合声明：

1. **获取与静态检查**：按 spec 获取包，读取 `dsh.bundle.patch` 与各 patch 文件，记录名称、版本、内容摘要与来源。
2. **依赖安装**：在该组合包独立的安装目录中安装其依赖与 DSH peer。桥接声明自己对应的 DSH 运行时版本，peer 范围不满足时拒绝，判定规则与 DSH 一致。
3. **条目分类**：
   - 引用组合包自身模块或 DSH 官方插件的 `insert` 条目：转换为桥接宿主中的条目，保留 id、config、`cordis:group` 与 `isolate` 结构。
   - 按 id 覆盖或停用 DSH 内置行的条目：KeeCo 没有对应的内置行。只有桥接映射表中列出的条目可以转换，其余拒绝。组合包永远不能修改 KeeCo 的权威条目与必需条目。
   - `!!js` 表达式：第一期只接受包内路径解析（`fileURLToPath(new URL(...))`）和环境判断（`process.platform` 比较），在安装时以安装目录和 `hostFacts` 求值为字面量；读取 `process.env`、`ctx`、`loader` 的表达式拒绝。
   - `dsh-skill-filesystem` 与 `dsh-mcp-client` 条目：直接转换为 KeeCo 技能导入和 MCP 连接记录，沿用 KeeCo 的技能与 MCP 授权，不进入桥接宿主。
4. **服务覆盖检查**：在沙箱中试加载各条目的模块，读取 `inject`，与服务层已支持的服务比对。
5. **整体判定**：任何一项不支持时，整个组合包拒绝安装并列出原因，不做部分装配，避免组合包在缺件状态下运行。
6. **装配**：判定通过后，KeeCo 组合声明中只增加一条代理条目（`role: optional`），指向该转换记录。

#### 服务层：插件依赖面

组合包中的条目最终仍是 DSH 插件，常见情况是引用 DSH 官方插件，因此服务层要覆盖这些插件的依赖。DSH 仓库中非界面插件共 95 个，`inject` 出现次数：`tools` 38、`workingDirectory` 19、`systemPrompt` 19、`agents` 15、`sessionProjections` 14、`subprocess`/`subagents`/`sessions`/`llm` 各 9、`webServer` 6、`fs`/`web`/`connection` 各 5、`shell`/`skills`/`terminals`/`commands` 各 4。只注入 `tools` 的插件仅 6 个，多数插件注入两到五个服务。运行时导入最多的 DSH 包：`@deepseek-ai/cordis` 121 次、`dsh-llm` 111、`dsh-session` 51、`dsh-tools` 50。

已核对接口形状的服务（`sessions`、`settings`、`llm`、`skills`、`credentials` 尚未核对）：

| 服务                 | DSH 接口                                                                                                                                                              | 对接的 KeeCo 服务                 |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `tools`              | `ToolRuntime.register(definition): () => void`；`ToolDefinition` 含 schema、`output` 声明、`execute(args, exec)`，以及 `projectContent`、同步的最后一步内容转换等回调 | 代次作用域的 `tools`              |
| `systemPrompt`       | `SystemPrompt.section({ name, order, ... }): () => void`                                                                                                              | 代次作用域的 `systemPrompt`       |
| `sessionProjections` | `SessionProjectionRegistry.register({ key, stateSchema, wire?, ... }): () => void`                                                                                    | 代次作用域的 `sessionProjections` |
| `agents`             | `AgentRegistry.register(agent)`、`get`、`list`                                                                                                                        | 代次作用域的 `agents`             |
| `workingDirectory`   | 由 `session/working-directory` 提供                                                                                                                                   | 会话的工作目录，只读提供          |

KeeCo Harness 有同名服务，但接口与语义需逐项核对，不能因同名直接透传。

#### 运行方式

DSH 插件依赖的是 DSH 自己的 Cordis：插件中的 `Service` 基类、`symbols` 和 Fiber 语义来自用户安装的 `@deepseek-ai/cordis`，与 KeeCo 内核不是同一份类。两个内核混在一棵树里会出现类身份与生命周期不一致，因此 DSH 插件不挂入 KeeCo 的 Cordis 树，统一在桥接宿主进程中运行：

1. KeeCo 侧在代次或会话作用域挂一条代理条目，`role: optional`，每个组合包一条。
2. 代理启动桥接宿主子进程（沙箱策略同第 5.8 节）。宿主是 KeeCo 自有的通用加载程序：从组合包安装目录解析其 Cordis，创建 Context，提供桥接服务，再按转换记录依次加载条目。宿主按结构契约调用该 Context，不在 KeeCo 源码中导入 DSH 包。
3. 桥接服务把注册转换为数据发回代理：工具的 schema 与输出声明、提示段、投影定义、智能体定义。函数留在子进程内。
4. 代理在 KeeCo 服务中登记对应条目。模型调用工具时，代理校验授权、计入预算、写审计，再经受控通道请求子进程执行 `execute`。取消信号随调用转发。
5. 插件调用注销函数或子进程退出时，代理撤回对应条目。代次排空时随代理 Fiber 一起释放。

审查过的插件与社区插件走同一条路径，区别只在沙箱策略和授权范围，不提供进程内挂载。

#### 转换规则

- **同步回调**：最后一步内容转换等同步回调无法跨进程同步调用。桥接宿主在子进程内执行完 `execute` 及其后续回调，把最终内容一并返回；依赖 KeeCo 侧策略结果的回调（例如在 KeeCo 的执行后策略之后才运行的部分）在第一期不支持，插件声明了这类回调时拒绝安装。
- **会话投影**：投影的状态计算在子进程内进行，代理把相关会话事件推送给子进程，只取回声明了 `wire` 的视图数据。
- **schema**：插件以 schemastery/zod 声明参数，桥接宿主在子进程内转换为 JSON Schema 发给代理；无法转换的 schema 拒绝注册。
- **不支持的服务**：`webServer`、`connection`（插件自行开 HTTP）、`loader`（插件修改组合）、`cmdlineArgs` 不提供。插件 `inject` 中出现第一期未支持的服务时，安装阶段拒绝并列出缺失项，不用桩代替。
- **后续服务**：`llm` 必须经 KeeCo 模型网关的授权与计量；`fs`、`shell`、`subprocess` 必须经 KeeCo 沙箱策略与权限审批；`sessions` 的数据归属仍为 KeeCo 会话系统。
- **版本**：每个适配器声明所支持的 DSH 接口版本范围，并有契约测试。插件所带 DSH 包版本超出范围时拒绝安装。

#### 范围

按市场样本分两期：

1. **技能与 MCP 转换**：只含 `dsh-skill-filesystem`、`dsh-mcp-client` 条目的组合包，不需要桥接宿主。
2. **Host 代码桥接**：服务层适配 `tools`、`sessions`、`settings`、`llm`、`agents`、`skills`、`systemPrompt`、`credentials`。原定的 `workingDirectory`、`sessionProjections` 在市场组合包中使用很少，按需加入。`sessions`、`settings`、`credentials` 的数据归属与授权仍在 KeeCo。

含 DSH 界面代码的组合包占样本约四分之三。它们的界面依赖 DSH Web 客户端的插槽、会话界面和连接层，与 KeeCo 前端不是一套，不提供界面转换。

两个官方按需组合包 `dsh-subagent-claude-code`、`dsh-subagent-codex` 还依赖 `subprocess`、`llm` 与子智能体服务，并需要读取 Claude Code、Codex 的本机认证，不在第一期范围。KeeCo 外部智能体已支持 `claude-code` 与 `codex`，这两项能力优先使用 KeeCo 自有接入。

#### 代价

- DSH 处于 alpha（如 `0.2.1-alpha.2`），服务接口随版本变化，适配器需要随版本持续维护。
- 每次工具调用多一次进程间往返，需在第 4.3 节基准中单独测量。
- DSH 内核与 KeeCo 内核各自演进，桥接只承诺服务边界上的转换，不承诺插件内部依赖的 DSH 行为。
- 组合包常常依赖覆盖 DSH 内置行来调整行为，映射表能覆盖多少决定了可接入的比例，需要用实际市场组合包统计后再确定。

## 6. Cordis 内核改动

同日复核后的具体实施以 `docs/plans/2026-10-29-cordis-kernel-remediation.md` 为准。下列改动必须保留这些边界：释放报告直接取生命周期结果，日志窗口只作诊断；通知异常隔离不能吞掉装配校验失败；Loader 按稳定所有者身份比较，不能直接比较 traceable Proxy；事件使用动态 thisArg，不固定绑定注册上下文；成功的 accessor 读取不经过 `internal/get`。原有多根装配下先完成这些修复，不能把本阶段整改等同于单树领域迁移已完成。

### 6.0 内核来源

`@keeco/cordis` 是 DSH `vendor/cordis`（`@deepseek-ai/cordis@4.0.5-alpha.1`，MIT）的本地副本，`package.json` 的 `repository` 指向该目录；`cordis-plugin-loader`、`cordis-plugin-include`、`cosmokit`、`schemastery` 同样是本地副本。按格式归一化后比较，两份内核的语义差异集中在：

- `fiber.ts`：释放确认（`cleanupTimeoutMs`、未确认释放报错、逐项重试）、`_revision`、`FiberState` 由 `const enum` 改为运行时 enum；
- `events.ts`：`internal/update` 监听登记为 Fiber effect，`_hooks` 改为无原型对象；
- `registry.ts`：`Plugin` 类型加入 `session`、`capabilities`、`ConfigSchema`。这是 KeeCo 业务元数据，不属于内核，应移到 KeeCo 插件元数据层。

其余差异主要是 Prettier 格式与 `.js` 导入扩展名。

决定：继续使用本地副本，不改为依赖 `@deepseek-ai/cordis` 发布包。理由：第 6.1 节的改动都在内核，且导出作用域承担权威服务隔离，内核需要由 KeeCo 掌握发布节奏与审计；上游处于 alpha，版本间语义可能变化。同时按跟踪分支维护：

1. 记录基线版本，并在副本中保留上游的源码格式（从格式化范围中排除内核及其配套包），使上游变更可以直接比对与合并。
2. KeeCo 的内核改动按独立补丁组织，每项附内核测试；适合通用的改动（释放确认、注入方索引）可提交上游。
3. 移出 `registry.ts` 中的 KeeCo 业务字段，使内核与上游的差异只剩内核语义改动。
4. 定期比对上游，合并缺陷修复，并记录未合并的原因。

### 6.1 改动项

依据第 3.6、3.7 节与内核审查（`docs/reviews/2026-10-29-cordis-kernel-review.md`）。前五项是正确性问题，不依赖单树结构，可以在现有结构上先行完成；后五项服务于单树架构。

**正确性**

1. **日志可见。** 修正级别顺序，使 `WARN` 位于 `ERROR` 与 `INFO` 之间；内存缓冲改为环形，消息带序号；宿主注册 exporter（第 5.1 节）。代次释放按消息序号划定窗口，不再依赖缓冲下标，并更新 `host-core.ts:398` 中已过时的注释。
2. **`emit` 隔离监听器。** 逐个捕获同步异常与 rejection，记为 `error`；删除 Harness 中 `agent.ts`、`session.ts` 的重复实现。
3. **释放确认。** 现有 Fiber 已在 `dispose()`/`await()` 时抛出未确认的清理；补充为 `dispose()` 返回各个 effect 的确认结果，宿主据此汇总释放报告，不再从日志中推断。
4. **必需条目审计。** 内核提供挂载完成与状态变化的钩子，宿主据此检查挂载时与运行期的 FAILED 和 PENDING，并报告所缺的服务。
5. **Loader 归属。** Loader 的全局钩子与隔离插件只处理本 Loader 的条目；KeeCo 的 Loader 去掉表达式求值。

**单树架构**

6. **导出作用域。** 新增一种从上级派生的作用域构造：只有列出的服务名解析到上级标签，其余服务名在该作用域内不可读，作用域内的 `provide` 写入本作用域的标签。现有 `isolate` 以父映射为原型，表达不了“默认拒绝”；`provide` 中的 `root[symbols.isolate][name] ??= Symbol(name)` 需要随之调整。Proxy 读取、`ctx.get()`/`reflect.get` 与隔离插件改写服务表三条路径共用同一个可见性判断。
7. **索引。** `notify` 按服务名查找注入方；Fiber 状态切换按 Fiber 查找其提供的服务，不再遍历全部 Fiber 与全部服务。
8. **事件分发按作用域分表。** 监听按作用域登记，分发时只遍历目标作用域及其上级的监听；没有 `internal/dispatch` 监听器时跳过；监听器在注册时绑定一次。
9. **读服务快速路径。** 只在抛错时构造 `Error`；没有 `internal/get` 监听器时走内联解析；traceable Proxy 按上下文与服务缓存。
10. **effect 固定成本。** 只为异步 disposer 设置计时器，同步 disposer 批量执行，调用栈按需采集；Logger 按 Fiber 缓存。

每项改动都要补充内核测试。第 7–10 项在第 4.3 节的基准中逐项测量，以测量结果决定实施顺序；第 1–5 项不依赖测量。

## 7. 迁移步骤

按仓库约定，开发期间不运行测试和构建，全部完成后统一验证。每一步结束时，现有入口行为保持不变。

1. **内核正确性。** 完成第 6.1 节第 1–5 项。这些改动在现有多根结构上即可生效，先于单树迁移，使后续各步的失败都能被看到。
2. **基线。** 编写第 4.3 节的基准测试用例，在第 1 步之后测出基线，用于迁移前后对比。
3. **内核单树能力。** 完成第 6.1 节第 6–10 项。导出作用域会让不经 `inject` 的读取失效，因此先以“只记录、不拒绝”的模式运行，列出全部违规读取，再随第 9 步的领域迁移逐处改写，最后切换为拒绝。
4. **代次改为作用域。** `HarnessGeneration` 从根派生代次作用域，核心服务按声明挂载，`requiredServices` 由 `role: required` 生成。`HarnessHost` 逻辑不变。
5. **热路径。** 流式增量改为由服务直接回调订阅者；热路径中缓存服务引用。
6. **桥接改为插件。** 把桥接接口的调用方逐项改成代次作用域内的插件条目，删除对应接口。
7. **其他根并入。** 图节点、会话命令改为会话作用域；ACP 预算并入 ACP 进程的根；移动受信宿主的业务根与代次合并。图节点回收改为由运行结束事件触发。按调用新建的 composition（`app.ts:3772` 的 Office 调用、`worker.ts` 的能力与 Office 挂载）改为在会话或执行作用域中挂载条目，不再各自创建 Loader。
8. **声明文件。** 把 profile 常量改写为 YAML bundle，发布时封存为 JSON，解析结果与原常量逐条一致。
9. **领域迁移。** 每个领域把存储创建、路由注册和服务读取移入插件 `apply`，改用 `inject`，同时删除三个入口中对应的接线。先迁耦合低的领域，会话、运行和执行泵最后迁。
10. **执行路径统一。** 见第 5.7 节。
11. **入口合并。** 一个进程入口按 profile 启动 API、个人本地或 Worker；`execution-plane` 去掉装配职责。

## 8. 验收

- **结构**：每个进程只有一次 `new Context()`（内核与测试除外）；`HarnessBootstrap` 不再有 `register*`、`use*`、`update*` 桥接接口；只剩一条执行路径；生产代码中没有不经 `inject` 的服务读取。
- **作用域**：新旧代次并存时各自提供 `tools`、`llm`；旧代次排空后释放，其工具、路由、审批提供方和提示条目随之撤回。子作用域读取未导出的服务（包括经 `reflect.get`）得到不可用。
- **可靠性**：权威条目 `apply` 失败时拒绝启动；运行中失效时停止接收请求并退出。代次必需条目失败时，该代次不接收任务，旧代次继续服务。未确认的释放会让关闭流程报错；日志缓冲已写满时，代次释放仍能报告窗口内的清理失败。
- **日志**：插件 `apply` 失败、清理失败和 `warn` 级消息出现在 monitor 与进程日志中。
- **监听器隔离**：同一事件的一个监听器同步抛错或返回 rejection 时，其余监听器照常执行，发送方不受影响，错误被记录。
- **Loader**：同一根上并存多个 Loader 时，每个 Fiber 的配置只经所属 Loader 插值一次；一个 Loader 的隔离标签不影响其他 Loader 的条目。
- **性能**：第 4.3 节各项指标迁移后不劣于基线；流式增量的分发耗时不随会话数量增长；成功的 `ctx.x` 读取不构造 `Error`，没有 `internal/get` 监听器时不执行 waterfall；Fiber 状态切换的耗时不随根上服务总数增长。
- **功能**：停用可选插件后，其路由返回未注册、工具从代次撤回、数据保留；重新启用后恢复，已启动任务保留原执行绑定。个人本地未装登录插件时，只监听本机回环地址或受信宿主通道。重启后账本恢复结果与迁移前一致。
- **不可信插件**：未授权的能力回调被拒绝并留下审计；沙箱内读取授权目录之外的文件、访问白名单之外的地址均失败；撤销后子进程结束，再次回调被拒绝；没有沙箱的平台拒绝执行。
- **DSH 组合包**（暂缓，恢复第 5.9 节时适用）：从 DSH 插件市场安装的、未修改的真实服务端组合包，其工具、提示段、投影和智能体出现在 KeeCo 代次中，并可经真实模型调用；停用或子进程退出后条目撤回；含未支持的服务、未映射的内置行覆盖、不支持的 `!!js` 表达式、界面条目或 peer 版本超出范围时，整个组合包被拒绝并列出原因；KeeCo 源码中没有 `@deepseek-ai/*` 导入。
- **环境**：验收使用独立测试数据库的临时 schema、独立附件目录和 cookie；涉及模型调用的路径使用真实模型。

## 9. 风险

- 桥接接口和组合根中存在未声明的顺序依赖，改为插件时需要逐项写成 `inject`。
- 三个入口在同一领域的接线并不一致，合并时以当前实际行为为准逐项核对。
- 内核改动会影响所有插件：导出作用域会让现有 123 处不经 `inject` 的读取失效，需要随领域迁移逐处改写。
- 旧组合标记运行能否清零取决于存量数据，删除旧路径的时间由实际数据决定。
- 修正日志级别后，原先被丢弃的 `warn` 会大量出现，需要先清点现有 `warn` 调用点，避免把预期中的情况记成告警。
- `emit` 改为隔离监听器后，依赖“监听器抛错即中断发送方”的代码会改变行为。实施前检索以抛错实现否决的监听器，改用 `bail` 或 `waterfall`。
- 读取快速路径与 traceable 缓存改变了内核最常用的路径，需要覆盖 `ctx.x` 在 shadow、isolate、intercept 下的现有语义，避免缓存跨上下文串用。

## 10. 需要同步修改的规则

`CLAUDE.md` 规定 YAML 只承载基础设施连接和运行设置。实施时需要新增“组合声明”这一类文件，并在边界检查中限定只有组合加载器能读取它。

`CLAUDE.md` 禁止 KeeCo 代码导入、别名或动态加载 DSH 运行时模块。第 5.9 节的桥接遵守这条规则：DSH 模块只来自用户安装的插件包，只在桥接宿主子进程内由插件自身加载。实施时在规则中写明这一区分，并在边界检查中禁止 `apps/**`、`packages/**` 出现 `@deepseek-ai/*` 导入。

## 11. 待定

- 导出作用域是否同样用于会话与执行作用域；
- 移动受信宿主合并为一棵树后，QuickJS 侧的启动顺序；
- 是否保留无数据库的开发模式。保留则会继续产生旧组合标记的运行。
- 审计记录目前分散在各领域，是否收拢为一个根作用域的权威服务。
- Windows、Linux 的不可信插件沙箱实现方案与优先级；
- DSH 界面插件的接入方式与时间。
- 含界面代码的组合包，是否允许只装配其 Host 部分。允许时须向用户列出不可用的界面功能，并确认 Host 部分不依赖界面才能正常工作。
- 市场样本为静态分析，确定适配器范围前，需要挑选每类若干组合包实际安装验证。
