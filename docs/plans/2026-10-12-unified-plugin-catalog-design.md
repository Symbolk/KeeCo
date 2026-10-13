# Cordis 应用插件的会话组合与适配

后续复核：用户进一步明确社区 Cordis 插件是核心扩展来源。下文保留本轮有限实现的记录，不能视为开放插件组合体系的最终方案。执行实例关联、分组隔离、社区依赖闭包及统一宿主契约的缺口与修正提案见 [社区 Cordis 插件与 Agent 组合](2026-10-12-community-cordis-composition-architecture.md)。

本轮按用户再次澄清修正：会话需要组合真实 Cordis 插件。应用商店沿用既有注册目录；首页、会话、Agent 使用与 Agent 调试入口共同编辑一份会话组合。

此前仅从 `BoundTool` 生成 Cordis 工具包装器的实现不足以满足此需求，不能将该实现的测试通过视为插件组合完成。历史部署记录保留在复核文档中。

## 数据和装载链路

1. 应用级插件在自己的注册对象声明 `session.plugin`：它是普通 Cordis 模块，可声明 Config、inject、provide、服务和生命周期。可选的 capabilities 只描述受治理工具适配，不作为插件是否可组合的门槛。安装型 Cordis 包从真实安装代次的摘要锁定 resolver 读取原模块。
2. `useSessionPlugins` 和 `SessionPluginComposer` 被首页、SessionComposerAdapter、AgentConversationEntry、SessionAgentDebugConversation 共用。编辑器支持多个插件、顺序、会话配置和唯一依赖提供者的自动加入。提交前由后端检查来源、权限、配置、依赖、重复服务与循环依赖。
3. `ExecutionBinding.pluginComposition` 独立封存模块身份、版本、配置和依赖。`tools` 继续封存操作授权，两者不再互相替代。配置和版本的更新用于新任务；已启动任务的绑定不被前端草稿改写。
4. 原模块经现有 `createCompositionRevision`、`createCompositionPlugin` 和 Cordis Loader 批量装载。组合提供的服务使用同一个私有 realm，依赖插件可以互相发现；另一段会话看不到这些服务。结束时由 Cordis Fiber 释放。
5. 普通会话在 Agent 公布前装配；API 中的图式 Agent 为执行节点保留私有 Cordis 作用域，并把插件提示和上下文合入当前轮。完成、失败、取消及宿主关闭时回收。
6. Office、Memory、WebSearch 的会话入口声明在各自插件中，通过通用 sessionCapabilities 宿主端口适配既有受治理能力。安装型原生模块的工具注册留在私有注册表，模型仅看到经过既有执行授权投影的工具，不能靠装配模块扩大操作范围。

## 已验证的范围与边界

- 真实无工具模块可组合；依赖解析不依赖列表顺序；两个会话配置不同且释放互不影响。
- 同一注册目录返回 37 项，其中当前 5 项提供会话入口。平台基础服务仍显示其实际状态，不会因出现在目录中就被重复实例化；这些服务需要声明适用的会话入口后才能被用户加入组合。
- 已安装模块沿用安装配置和原生执行器的权限/租约检查。此轮没有添加安装配置的会话覆盖 UI，也没有声称所有安装型工具已改为在新作用域内执行。
- “保存组合”保存当前输入草稿；提交后组合进入持久执行绑定。跨设备同步独立的会话组合草稿尚未实现。
- 已验证 API 承载的普通会话、Agent 调试和已发布 Agent。独立 worker 的宿主组合接线，以及非会话的工作流调试输入，不在本轮通过范围内。
- Agent Creator 将组合固化为新发布依赖属于另一个发布流程，本轮不改写现有 Agent 的发布声明。

## 验收与发布

记录见 `docs/reviews/2026-10-12-cordis-session-composition.md`。验收使用独立测试数据库、临时附件目录及 cookie，并清理。模型为确定性协议模拟，Cordis、执行账本和文档持久化为真实实现。生产发布保持最新网关及文档服务版本，按用户要求不备份数据库。
