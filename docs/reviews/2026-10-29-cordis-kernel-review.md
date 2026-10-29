# Cordis 内核审查

日期：2026-10-29

范围：`packages/cordis/src`（9 个文件，2,993 行）、`packages/cordis-plugin-loader/src`、`packages/plugins/src/composition/mount.ts`，以及 `packages/harness/src/host-core.ts` 的代次释放。方法是逐文件阅读并核对调用点。按仓库规则没有运行测试或基准，性能项只指出代价来源，没有测量数值。

## 结论

内核的生命周期模型可以继续作为单树架构的基础：Fiber 状态机、effect 与释放确认、代次 revision 防护、composition 的批量校验与回滚都写得细致。主要问题集中在三类：

1. **故障不可见**：Cordis 日志默认只进内存缓冲，`warn` 级别直接丢弃；代次释放依赖缓冲下标，缓冲写满后会漏报释放失败。
2. **热路径开销**：每次经 `ctx` 读服务或调用 `ctx.emit` 等方法，都会构造一个 `Error`、执行一次 `internal/get` waterfall 分发，并新建 Proxy；Fiber 状态变化会扫描全树的服务表。
3. **同一根上已有多个 Loader**：Loader 注册的全局钩子不区分归属，按 Loader 数量叠加；隔离插件的处理在多 Loader 下存在冲突隐患。

这些问题在合并为一棵树后都会放大，已纳入设计文档第 6.1 节的内核改动，正确性问题排在导出作用域之前完成。

## 问题

### 可靠性与正确性

| # | 问题 | 证据 | 影响 | 建议 |
|---|---|---|---|---|
| 1 | `warn` 日志默认丢弃 | `logger.ts` 中 `LoggerLevel` 为 `ERROR=0, INFO=1, WARN=2, DEBUG=3`；导出条件是 `targetLevel < level` 时跳过，默认 `targetLevel` 为 `INFO`。KeeCo 没有注册任何 exporter，也没有设置 logger 级别 | 被拦截的监听器异常（`agent.ts:952-955`、`session.ts:2599-2602`）、模型适配器更新失败（`models.ts:2487`）、Loader 配置更新失败（`entry.ts:184`）等全部不可见 | 注册 exporter，接入 monitor 和进程日志，并显式设置级别；调整级别顺序，使 `WARN` 位于 `ERROR` 与 `INFO` 之间 |
| 2 | Cordis 日志只进内存缓冲 | 内置 exporter 只写 `buffer`（上限 1,000 条）；全仓只有 `host-core.ts` 读取它 | 插件 `apply` 失败、释放失败在 API 进程中没有任何输出 | 同第 1 项 |
| 3 | 代次释放漏报 | `host-core.ts:405` 记录 `bufferStart = logger.buffer.length`，`436` 行用 `slice(bufferStart)` 取窗口内的错误；缓冲超过上限时整体截断为最后 1,000 条，长度不再增长 | 缓冲写满后窗口内的错误取不到，`released` 可能误报为 `true` | 用消息序号 `sn` 划定窗口；缓冲改为环形结构。同时更新 `398` 行注释：KeeCo 的 Fiber 已会在 `dispose()`/`await()` 时抛出 `_cleanupError` |
| 4 | `emit` 不隔离监听器 | `events.ts` 中 `emit` 用 `map` 依次调用，第一个同步异常就会中断其余监听器并抛给发送方；返回的 Promise 被丢弃 | 任一插件监听器出错，会打断同一事件的其他监听器和发送方。Harness 已在 `agent.ts:941-958`、`session.ts` 两处各自绕过内核 `emit` | 内核 `emit` 逐个捕获同步异常与 rejection，记录为 `error`；删除 Harness 中的重复实现 |
| 5 | 挂载后的失败无人观察 | `mount.ts:172` 只在挂载时检查 `ACTIVE`；之后依赖重启导致重新 `apply` 失败时，Fiber 进入 `FAILED`，只写日志缓冲。`internal/status` 只有 `agent.ts:1243` 一处消费 | 运行中插件失效后，请求可能继续进入缺失的能力 | 设计文档第 6.1 节的必需条目审计，需覆盖运行期的状态变化，而不只是挂载时 |
| 6 | 同一根上存在多个 Loader | `app.ts:3772` 每次 Office 调用都在 `runtime.context.isolate('office')` 上调用 `openComposition`；`worker.ts:260/268/287` 在同一根上打开多个 composition。每个 Loader 都注册全局的 `internal/config`、`internal/update`、`internal/plugin` 钩子，并加载一份隔离插件，监听 `loader/patch-context`、`loader/entry-init`、`loader/partial-dispose`，这些钩子都不检查条目归属 | 现在：每个 Fiber 的配置被每个 Loader 各插值并深拷贝一次，钩子数量随并发 Office 调用增长。潜在：条目使用字符串 `isolate` 标签时，各 Loader 的 realm 互不相同，内层 Loader 的结果会覆盖外层；`partial-dispose` 的 realm 回收会遍历错误的 Loader。当前 profile 未使用 `isolate`，尚未触发 | 钩子只处理本 Loader 的条目（`entry.loader === self`）；单树架构下每个作用域只保留一个 Loader |

### 性能

| # | 代价来源 | 证据 | 建议 |
|---|---|---|---|
| 7 | 读服务时构造 `Error` | `reflect.ts:149` 对每次非自有属性读取都执行 `new Error(...)`，包括 `ctx.emit`、`ctx.on`、`ctx.plugin`、`ctx.effect` 等 mixin 访问器。V8 构造 `Error` 时会采集调用栈 | 只在抛错路径上构造错误 |
| 8 | 读服务时执行 waterfall | `reflect.ts:158` 每次读服务都调用 `ctx.events.waterfall('internal/get', ...)`。即使没有监听器，`dispatch` 也会分配参数、`filter`、`map` 数组和 `bind` 出的函数 | `_hooks['internal/get']` 为空时直接走内联解析 |
| 9 | 每次读取都新建 Proxy | `utils.ts` 的 `getTraceable` 对带 tracker 的服务每次返回新 Proxy；访问方法时再经 `createShadow`（`ctx.extend` 加一个 `withProp` Proxy）和 `createShadowMethod`（再一个 Proxy） | 按（上下文，服务）缓存 traceable；插件在 `apply` 中缓存服务引用 |
| 10 | 事件分发的附加开销 | `events.ts:213` 每个非内部事件都先分发一次 `internal/dispatch`；`on()` 用 `reflect.bind` 包装监听器，每次调用都对 `this` 和每个参数执行 `getTraceable`；每次分发都为每个监听器 `bind` 一次 | 没有 `internal/dispatch` 监听器时跳过；监听器在注册时绑定，不在分发时绑定 |
| 11 | 状态变化扫描全树 | `fiber.ts:676` 每次 `ACTIVE` 与非 `ACTIVE` 之间切换，都遍历根上 `reflect.store` 的全部服务，找出该 Fiber 提供的服务；每个服务再 `notify`，遍历所有 runtime 的所有 Fiber（`reflect.ts:330`） | 按 Fiber 索引其提供的服务；`notify` 按服务名索引注入方 |
| 12 | effect 与释放的固定成本 | 每个 `effect()` 创建一个 Map、十余个闭包，并调用 `buildOuterStack()` 采集一次调用栈；`_unload` 逐个串行执行 disposer，每个都有一次微任务跳转、两次 `Error` 构造和一个 `setTimeout` 竞速 | 只为异步 disposer 设置计时器；同步 disposer 批量执行；调用栈按需采集。对按调用创建的作用域（每次 Office 调用、执行作用域）影响最大 |
| 13 | 日志开销 | 每次 `ctx.logger.x()` 都新建 `Logger`（4 个闭包）和 `WeakRef`，并遍历 intercept 链与 Fiber 名称；缓冲写满后每条消息都执行一次 `slice(-1000)` 复制；缓冲保留原始参数对象 | 环形缓冲，只保留截断后的参数；按 Fiber 缓存 Logger |
| 14 | 监听器注销 | `events.ts:323` 用 `findIndex` 加 `splice` 注销；列表清空时遍历全部事件名 | 改用 `DisposableList` |

### 代码与设计

| # | 问题 | 证据 | 建议 |
|---|---|---|---|
| 15 | 业务字段进入内核类型 | `registry.ts` 的 `Plugin.Base` 含 `session`、`capabilities`、`ConfigSchema`，由 `mount.ts` 读取 | 移到 KeeCo 插件元数据层 |
| 16 | 服务解析有两条路径 | Proxy 读取沿 Fiber 链查 `fiber.store`，并受 `inject` 约束；`ctx.get()`/`_getImpl` 按隔离标签直接查根 `store`，不受 `inject` 约束；隔离插件还会直接改写 `reflect.store` | 导出作用域需同时约束这三条路径，否则 `ctx.get()` 可以绕过 |
| 17 | 可执行表达式路径仍在 Loader 中 | `config/utils.ts` 的 `evaluate` 使用 `new Function` 加 `with` 加 `eval`。KeeCo 以 `assertLiteralCompositionConfig` 和 WeakSet 标记（JSON 无法伪造）把关 | 现有把关有效；单树架构下 KeeCo 的 Loader 构建应去掉求值能力，或只对 include 解析器开放 |
| 18 | 冗余与未清理状态 | `reflect.ts:285-290` 重复赋值 `props[name]`；`props` 与根 `isolate` 中的服务名在释放后不清理 | 删除重复赋值；未清理部分以服务名为界，可接受 |
| 19 | 状态枚举 | `FiberState` 从 `const enum` 改为运行时 enum，与上游不同 | 保留，便于跨包比较；在跟踪分支记录中注明 |

## 做得好的部分

- 释放确认：单次 disposer、可并入他人已开始的清理、失败按原顺序重试、超时视为未确认，不会误报释放。
- `_revision` 防止过期的重载继续执行插件代码。
- composition 批量挂载先整体校验，失败时逆序回滚；回滚不完整时关闭 composition，等待上层排空。
- `TrustedLoader` 只从封闭表中取插件；`!!js` 节点只能由 include 解析器标记。

## 对设计文档的影响

已写入 `docs/plans/2026-10-29-cordis-only-composition-design.md`：

| 本文问题 | 设计文档位置 |
| --- | --- |
| 第 1–3、13 项（日志、释放误报） | 第 3.6 节；第 4.4、4.6 节；第 5.1 节；第 6.1 节第 1、10 项 |
| 第 4 项（`emit` 隔离） | 第 4.4 节；第 5.4 节；第 6.1 节第 2 项 |
| 第 5 项（挂载后的失败） | 第 4.4 节；第 5.1 节；第 6.1 节第 4 项 |
| 第 6 项（多个 Loader） | 第 3.7 节；第 4.3 节；第 5.5 节；第 6.1 节第 5 项；第 7 节第 7 步 |
| 第 7–10 项（读取与事件固定成本） | 第 4.3 节；第 5.4 节；第 6.1 节第 8、9 项 |
| 第 11、12、14 项（扫描、effect、注销） | 第 4.3 节；第 6.1 节第 7、10 项 |
| 第 16 项（三条解析路径） | 第 4.5 节；第 5.3 节；第 6.1 节第 6 项 |
| 第 17 项（求值路径） | 第 4.5 节；第 5.5 节；第 6.1 节第 5 项 |

正确性问题（第 1–6 项）在设计文档第 7 节第 1 步先行修复，不依赖测量；性能问题（第 7–14 项）在第 2 步的基准中逐项测量，以测量结果决定优先级。第 15、18、19 项是代码整理，随相关改动处理。
