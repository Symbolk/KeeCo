# 架构总纲与约束

- 状态：现行（2026-09-03 起）
- 范围：`backend/internal/cordis`、`backend/internal/harness`、`backend/internal/plugins`、`plugins/`，以及它们与领域模块、bootstrap、前端的边界
- 事实来源：本文只描述已经落在本地 `test` 分支上的代码。凡是代码里没有的东西，本文不写
- 验收边界：迁移遗留不构成以下约束的例外；尚未达成的生产路径见[收口核验记录](./harness-convergence-status.md)，不能由注册数量或测试通过推断已经完成。

本文是唯一的架构约束文档。细节分别见 [Go-Cordis 内核](./cordis.md)、[Harness 内核](./harness.md)、
[插件生态开发指南](../plugins/README.md)、[Host 回调](../plugins/host-callbacks.md)；决策记录见 [ADR](../adr/README.md)。

2026-09-05 协作升级后的调用链、提示词、合同消费位置与接入边界见 Harness 相关实现与测试。

知识库的实际选库链路、RAGFlow 适配、权限与独立插件边界见 [知识库 RAG 接入核验](./knowledge-harness.md)。

## 1. 一句话架构

智能体运行时是一个**合同优先的插件内核**：

```text
Manifest / 模块声明
  -> spec.Declaration            （规范化、不可信）
  -> admission.Validate          （对照 contract/catalog 的 Descriptor）
  -> compiler.Table              （按合同选择编译器：builtin 直接构造，http/mcp 经 transport）
  -> profile.Factory             （不可变的受信注册：Spec + Build）
  -> profile.Derive / Assemble   （必需闭包、内容寻址 revision、Cordis 组件图）
  -> composition.Generation      （封存的不可变生成，可切换、可回滚）
  -> host.RunTurn / Invoke       （Compile -> Reconcile -> Acquire，逐次 invoke.Call）
```

所有能力——模型、循环、工具、渠道、记忆、沙箱……——都通过同一条路径成为运行中的 Provider。不存在"原生能力走捷径"的第二条路。

## 2. 分层与依赖方向

| 层 | 目录 | 职责 | 不得依赖 |
| --- | --- | --- | --- |
| Cordis 内核 | `internal/cordis/{core,event,timer}` | Context、Service、Fiber、Effect、Event、Kernel、Registry | harness、modules、plugins |
| Harness 内核 | `internal/harness/{spec,contract,hook,invoke,profile,composition,admission,compiler,transport,host,conformance,contracttest}` | 合同、声明、准入、编译、传输、Host 服务、过程投影 | `modules/**`、`internal/plugins/**` |
| 内建插件 | `internal/plugins/<contract>/` | 平台自带的合同实现（`builtin` 协议），每个目录一个 `plugin.json` | 其他 `internal/plugins/*`；不得被 `harness/**` 导入；除 model 实现可使用窄接口 `harness/modelgate` 外，不导入其他 Harness 运行时包 |
| 领域模块 | `internal/modules/<name>/` | 业务权威（identity、document、messaging、orchestration…） | `harness/host`、`harness/profile`（模块只能导入 `harness/contract/<name>`、`harness/spec`、`harness/invoke`） |
| 平台集成 | `internal/platform/harnessintegration/` | 把模块公开 API 接成 Harness Factory、编译表、渠道生命周期、审计 hook | — |
| 组合根 | `internal/bootstrap/apiprocess/` | 唯一注册 compiler/transport/default 表的地方 | — |
| 外部插件 | `plugins/<contract>/<product>/` | 独立进程/工程，只通过 manifest 与 HTTP/MCP 与 Host 交互 | `backend/internal/**`（不导入，不 replace） |
| 内置 Go 产品 | `plugins/builtin/<contract>/<product>/` | 静态链接，组合根按内嵌 manifest 摘要注册工厂，资源随 Cordis 激活作用域管理 | `backend/internal/**`；Harness 不导入具体产品 |

固定方向：`plugins/` → 无；`internal/plugins` → `harness/contract` + `spec` + `invoke` + `cordis/core` + 模块公开 API（model 实现另可依赖 `harness/modelgate`）；`harness` → `cordis`；`modules` ↛ `harness/host`；`harness` ↛ `modules`。
`backend/go.mod` 的本地 `replace` 仅允许指向已登记的 `plugins/builtin/` Go 模块与公共 Orchestrator SDK；外部产品仍不允许被 Host 导入。当前模块路径保留迁移前身份，架构守卫按实际 module 目录核对允许范围。

## 3. 合同（Contract）

- 19 个合同类别位于 `harness/contract/<name>/`，当前共有 20 个合同版本（orchestrator 同时保留 v1/v2）：model、loop、tool、planner、sandbox、memory、knowledge、skill、workflow、compaction、contextbudget、executionbudget、orchestrator、agent、channel、artifact、evaluation、interaction、presentation。
- 每个合同导出 `Provider` 接口、typed `core.Key`、`Descriptor()`（Methods、Statuses、FailureCodes、Protocols、Artifacts、Instanced）。`contract/catalog` 汇总为 `spec.Catalog`。
- **合同是唯一能力词汇**。Manifest 和代码里不再用 `kind`、顶层 `operations` 或 `native` 声明能力。方法名、状态名、失败码都由 Descriptor 拥有，声明只能引用，不能扩展（自定义失败码除外，且需声明）。`plugins[].policy.operations` 只是安装级调用白名单：非 tool 合同必须是 Descriptor 方法的子集；tool 合同中则是 Provider 提供、由 `list/invoke` 承载的工具名。
- `Instanced` 合同（目前只有 channel）允许多份同时激活的实现，服务身份由 `Descriptor.ServiceIDFor(instance)` 派生；非 Instanced 合同在一个 Profile 里只有一个实现。
- 合同变更走新的主版本目录，不在 `v1` 上做不兼容修改。

## 4. 协议（Protocol）

`spec.ImplementationProtocol` 只有四个值：`builtin`、`http`、`mcp`、`sandbox`。

- 协议描述**如何到达** Provider，不改变它实现的合同。HTTP 换 MCP 不改合同。
- `builtin` 只允许 `DeclarationSourceBootstrap`，即只有组合根能登记进程内实现；外部 manifest 不能声明 `builtin`。
- `native` 不是协议。"原生/第一方"是 `metadata.origin: first-party`，属于来源，不属于到达方式。
- `sandbox` 目前只是保留枚举，不在任何 Descriptor 的 `Protocols` 中，也不被 `transport.Table` 接受。受管 Sandbox 能力可以通过 `harness.sandbox.v1` 的 HTTP/MCP Provider 提供；这不等于实现了 sandbox 传输协议。

## 5. 声明、准入与编译

- `spec.Declaration` 是从 manifest 或模块声明规范化出来的**不可信**输入。它重复携带合同字段，目的是让 `admission.Validate` 逐项对照 Descriptor，而不是相信 manifest 的词汇。
- `compiler.Table` 是受信编译器表，按 `ContractRef` 索引；`Compile` 内部再次执行准入，生产调用方无法绕过。
- 编译器按合同组织（`compiler/<contract>`），协议客户端按协议组织（`transport/{http,mcp}`）。所有合同均有 HTTP/MCP 编译路径；编译器知道合同、不知道具体插件，transport 知道协议、不知道合同。
- `profile.Factory` 是唯一的受信注册形态：`Spec` 提供 supply/require/identity/consent/copy，`Build(json.RawMessage)` 构造组件。Cordis 对配置不可见。
- `profile.Derive(defaults, installations)` 计算必需闭包并生成内容寻址 revision。`Required` 声明缺失即失败；未被选择的 optional 合同按 Host 的缺省语义处理（例如 memory 缺席 = 不召回、不写入）。

## 6. Host 与调用生命周期

- 累计工具调用次数、模型轮次、编排决策数、工作流节点执行数、循环项数、批次数、token、费用与总墙钟时间不设执行上限；失败重试与修复重试单独计数。历史计数字段和预算插件返回值仅保留兼容读取、记账与审计，不截断成功执行，也不把未完成任务标为成功。取消、等待、授权、并发容量、单次调用超时与传输约束分别按各自语义处理。
- 所有 Provider 方法调用经 `invoke.Call` 包裹，发出 typed 生命周期事件（started / status / finished），`hook.BeforeInvoke`（可拒绝）与 `hook.AfterInvoke` 是唯一的横切扩展点。`hook` 注册只允许在组件 Mount 期间。
- Host 服务（`host.tenant`、`host.connections`、`host.clock`、`host.telemetry`、`host.storage`）是插件可以 `Requires` 的依赖，由 Host 供给；插件不能 Provide 它们。
- `host.RunTurn` 在 turn 开始前读取一次 `tool.list`，该读取是 Host 控制操作，不产生过程行。
- `RunTurn` 消费选中的 memory、skill、knowledge、planner、compaction、contextbudget：召回、技能主资源读取、知识检索、直接执行计划、按显式限制保留/丢弃上下文、成功后幂等写入记忆。派生内容保留来源，不提升为 system。默认 contextbudget 插件返回 `allow`，不压缩上下文、不覆盖输出参数；只有插件配置返回 `limit` 时才应用额度。`confirm` / `deny` 必须携带插件原始标题和正文并作为合同结果向上返回，Host 不代写文案。委派计划和没有替换内容的摘要计划明确拒绝。
- `host.Invoke` 提供同一生成、权限和生命周期下的 typed 方法调用；协作模型推理、选中的外层 planner 和实际 orchestrator 调度提案通过该入口。外层 profile 固定声明和配置，策略提案仍须经过领域校验和持久化；它不是第二个 Host，也不证明所有领域调用已经迁完。
- 通用角色提示词、工具选择和参数处理不允许包含产品名分支。产品操作指导属于插件 description/schema、已选择的 skill 资源或显式 workflow；工具可用性不强制执行，也不赋予协调器隐式接管权限。历史格式只能作为有来源的兼容数据读取。
- `host.ProcessRow` 是过程面的 typed 投影：`Attribution`（插件 Identity）、`Method`、`Status`、`CopyKey`、`Failure`。它不是 AgentMessage。

## 7. AgentMessage 真实性

这是产品底线，不随实现变化：

- AgentMessage 正文只能是**用户原文、模型原文、或运行记录里确切的名称/操作/结果/制品**。后端不得为进度、回退、重试、验证、完成或失败生造文案并投影成助手回答。
- 平台或插件文案只能出现在**过程面**（过程行 / 状态区），条件是：文案在 `Spec.Copy` 中按 `(method, status)` 预先声明；渲染带归属（插件 `Identity.Name` 或"平台"）；缺失时回退到 wire 方法名而不是运行时生成的文字。
- 过程行保持一行、静音；展开只显示模型自述的细节。不得把原始机器回执倾倒进对话。
- 兼容处理只能识别并抑制/迁移旧的生造文案，不得再展示。对这条边界的每次修复都必须附带证明"正文里没有平台代写"的回归测试。

## 8. 外部插件工程

- 布局 `plugins/<contract>/<product>/`，每个产品一个 `package/plugin.json`。目录移动不改 `metadata.key`、`plugins[].key` 与 Go module 路径。
- 运行模式与编排插件一一对应：每个 `plugins/builtin/orchestrator/*-mode/` 是独立工程、清单、实现与可执行入口。一个包只能声明一个运行模式，禁止聚合多个模式后在插件内部按策略枚举切换。
- “内置”表示随产品提供，仍通过同一插件加载路径进入 Cordis。Orchestrator 与 Loop 分别实现自身合同、独立选择与替换；快捷模式列表只聚合已加载编排插件的声明。
- 共享 SDK 只提供协议与通信工具，不持有模式清单或具体策略工厂。Harness 不能直接导入编排策略；组合根显式注册内置策略工厂，也不负责启动外部插件进程。静态装配与生命周期见第 12 节。
- Manifest 无版本字段（无 `apiVersion`、无 `kind`、无顶层 `operations`）；安装级方法/工具白名单仅位于 `plugins[].policy.operations`，schema 从生产 decoder 生成到 `plugins/spec/`。
- 外部插件不导入 `backend/internal`；Host 不导入外部产品目录。双方通过 HTTP/MCP 信封与 Host 回调 API 交互。内置 Go 产品通过组合根静态引用，遵循下面的资源生命周期。
- 凭据由 Host 持有，经 `activate` 与调用信封下发；插件进程环境不得含租户凭据。
- `plugins/tools` 与 `backend/cmd/tlaic-plugin` 是两套校验：前者是独立 JSON Schema 结构校验，后者是生产准入的同一份逻辑；上线以后者为准。

## 9. 不得做的事

- 新增 `Kind`、顶层/合同声明级 `operations`、`native` 或任何按产品名分叉的运行时驱动、生命周期表、代理路径、bootstrap 分支。
- 让 `harness/**` 导入 `modules/**`，或让模块导入 `harness/host`/`harness/profile`。
- 在 Compiler 或 Transport 里出现具体插件名。
- 在 manifest 里写部署拓扑（具体 URL 属于安装配置或 descriptor，不属于声明）。
- 把身份、租户隔离、授权、审计、配额、密钥、最终状态迁移交给插件决定。这些仍由 Host 与领域模块持有，插件不能自授予。
- 为了任何"插件化率"把 Cordis Core、Composition、准入、编译器表、组合根做成插件。

## 10. 验证入口

```bash
go -C backend build ./... && go -C backend vet ./... && go -C backend test ./...
go -C plugins/tools test ./...
go -C plugins/tools run ./cmd/validate-manifest ../channel/feishu
go -C backend run ./cmd/tlaic-plugin validate ../plugins/builtin/channel/feishu/package
npm --prefix frontend run lint && npm --prefix frontend run typecheck && npm --prefix frontend test
```

`backend/internal/architecture/contract_boundaries_test.go` 自动保护依赖方向、无 `replace`、编译器/传输无产品词汇以及执行路径无生造进度字面量。协议支持由 Descriptor、准入与传输测试保护；这些检查不能代替真实生产调用链的验收。

模型资产、租户使用策略与多类型推理接口的边界见 [模型能力与统一推理网关](model-inference-gateway.md)。

## 11. 可选的 Go 运行时构建

系统内置 Go 产品采用静态构建，位于 `plugins/builtin/`，不依赖本节的运行时构建机制。

`platform/pluginbuild` 可由部署方授权，在安装物化后准备 Go 制品，并为已有 HTTP
合同提供本地执行绑定。执行复用 Cordis HTTP 信封，通过进程管道或可信 Go 动态库
完成交换，不经过网络。此能力不开放 manifest 的 builtin 权限，不增加产品名分支。
编译、制品、进程及资源管理均位于 Harness 外；Harness 保留合同、身份、方法与结果校验。
现有 HTTP/MCP 路径保持兼容。开启条件、资源限制和无法卸载动态库的边界见
[运行时构建](../plugins/runtime-build.md)。

## 12. 内置 Go 产品与实例生命周期

`bootstrap/apiprocess/builtin_products.go` 是受信静态工厂表。内嵌包经生产 manifest decoder
产生摘要，调用绑定必须匹配摘要、插件 key 与合同。未知包不能凭名称或路径选中工厂。
包的 HTTP/MCP 声明保持协议兼容；这些包的生产调用由组合根绑定到进程内实现，无网络监听。
这与现有 `internal/plugins` 的 `builtin` 协议组件可以并存，不开放外部 manifest 的 builtin 权限。

`platform/builtin` 管理产品资源，`transport.OwnedSession` 与 `MountSession` 将每个组件的
调用引用登记到 Cordis effect scope。解析和编译不启动资源；Mount 获得独立引用，旧引用
释放后不能再次调用。重叠 generation 共享同一产品连接管理器／存储对象，租户和安装身份
仍按每次调用校验。最后一个引用释放后停止准入，等待在途调用，取消资源 context 并执行清理。
超时不提前释放资源所有权，清理失败阻止再次创建重复实例；重新启用会构造新实例。

Office 和 Code Workspace 复用原工具处理函数；文档 Host API 通过固定目标的进程内适配器
调用同一授权与事务处理逻辑。Code Workspace 的不可信代码仍在 Docker 隔离环境执行。
代码从二进制移除、升级或回退需要重新发布 API；实例停用不删除持久化文档和附件。
部署和配置详见 [内置插件说明](../../plugins/builtin/README.md)。
