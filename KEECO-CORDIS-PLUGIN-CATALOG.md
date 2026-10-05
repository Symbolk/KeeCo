> 本轮通用执行、管理操作及最后验证结果以 [Cordis 可用性闭环交付](KEECO-CORDIS-COMPLETION.md) 为准；旧远程协议绑定不再混入后台 Cordis 插件列表。

# Cordis 插件目录、执行和管理

本项目的插件体系是 Cordis 插件体系。插件目录来自 Composition/Profile/Loader 和当前宿主持有的真实 Fiber。MCP 连接、外部提供方连接和普通市场包保留各自领域身份，不因登记而变成 Cordis 插件。

## 当前接线

| 入口                           | 来源和能力                                                                                                           |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| 市场目录/详情                  | 唯一 readCordisCatalog，严格 display 文档，不混入普通协议包                                                          |
| 市场 offer 与选择器            | 同源目录；实际可执行的 Office/原生工具提供精确 provider；基础服务只提供结构信息                                      |
| 会话、协作新任务、默认插件组合 | 同源 Cordis 目录；工具选择仍受参与智能体已发布授权约束                                                               |
| 智能体与工作流编辑器           | 同源目录；真实工具生成精确安装、定义、接口和策略摘要；基础服务不生成工具授权                                         |
| 协作运行和 Agent 执行面板      | 当前目录与本轮已封存插件记录分开；普通会话无 Agent 分支仍可查看目录                                                  |
| 后台已安装插件                 | 同源目录，基础组合和原生安装明确区分；原生实例使用真实 installationId、controlVersion，支持配置、启用、停用、卸载    |
| 后台导入/可安装目录            | JSON 包经已有 plugin-packages 内容接口导入；受信、内容齐全的 Cordis 包进入安装列表；安装仍使用 PluginPlatformService |
| 通用配置页面和会话配置入口     | 共用 Cordis 安装配置适配器；完整 Profile YAML，编译验证、保存/热切换、停用、恢复默认；租户管理员权限，不伪装个人配置 |
| 记忆工作台                     | 同源 memory/memory-workbench Fiber；外部记忆提供方显示为连接，召回和推送保持领域端口                                 |

## 通用原生执行

CordisNativeCatalog 不再限定新业务插件为 text-tools。通用 resolver 每次从当前安装代次的真实 ToolRuntime 注册生成能力，不维护第二个插件注册表。能力键为 native.<installationId>；同名工具分属不同安装时不会串用。既有第一方 text-tools 的旧能力键保留兼容。

调用按 operation + arguments 区分各工具 JSON Schema，分别校验参数。对象结果保持对象；标量和数组返回 value/content。sideEffect 支持 none、idempotent、external-unknown，省略时采用 external-unknown；未确认的外部结果不当成成功或可安全重试。

每次发现、绑定、准入和派发核验对应的租户、可信包、当前控制版本、owner、generation、publication 和已提交管理事实。实际派发获取该代次 lease，传递业务身份、幂等身份和取消信号，在 finally 中释放。运行时关闭后的数据库 active 遗留行不代表插件仍可用。

一份符合契约的新原生工具插件无需修改 API executor 或目录代码。样例：examples/cordis/data-tools/index.js；可导入包：examples/cordis/data-tools.bundle.json。接入格式和权限详见 runtime/CORDIS-PLUGIN-AUTHORING.md。

## 配置和生命周期

- 校验读取同一闭包、模块声明和 Profile 编译器，但不保存修订、不挂载、不执行插件。插件自身的配置校验在候选装载时执行，失败保留原代次。
- 保存、启停使用既有 LifecycleCoordinator 和 PostgreSQL 控制版本，带 Idempotency-Key；旧平台启停 URL 遇到原生安装也转入同一协调器。
- 配置切换顺序为准备候选、持久提交、切换当前代次、排空旧代次。pending/restart-required 在界面如实显示；不能显示为已生效。
- 租户配置由管理员读取和修改，会话入口明确标明共享影响。恢复默认保存空 patch，不删除历史证据。
- 停用停止新调用并释放安装代次；确认没有运行 owner 后才能卸载。卸载为平台墓碑，不删除历史执行。
- 同进程原生闭包必须全部显式受信；导入未受信源码不会自动赋予装载权。

## 保留的产品和部署约束

目录可见不会自动给智能体授权。插件加入 Agent/Workflow 配置并发布后用于新执行；已有 Run 的工具集合保持封存，更新插件需要重新绑定并启动新运行。这属于当前执行契约，不称为“运行中任意改工具”。

基础身份、账本、模型/会话等组件仍由运行组合管理，不赋予普通租户逐个卸载权。模型、渠道等外部服务仍需要真实提供方及凭据，不能通过插件目录制造“已配置”状态。普通 MCP 连接不是 Cordis 原生安装。

当前仍为单 API owner 试运行：服务本地，PostgreSQL/Redis 使用远程 tlaic-dev。Worker/ACP 的试运行准入限制不变。本文的完成范围不包括整个项目历史 API 迁移、全部外部提供方验收或多进程竞争验收。

## 验证记录

2026-09-29 13:53 的上一批结果为后端 146、前端 60 条定向用例通过，只覆盖统一目录和文本桥接，不能把该历史结果当成本次通用执行验收。

本次证据目录为 .local/verification-cordis-completion-20260929/。开发与用例准备完成后才开始统一验证；最终结果和部署时间写入 KEECO-CORDIS-COMPLETION.md。旧说明中的“原生桥接仅支持文本”“后台原生安装只读”“通用配置返回 unavailable”已由本次实现替代，不再作为当前待办。
