---
name: klein-compile
description: 用 MCPWorkflow 将已授权的网站项目和用户任务编译为可在会话标签运行、人工接管与交还的插件。
---

用户提供网站项目和业务目标后，用 klein.inspect 的 discover=true 提取源码接口。大型项目用 sourceRoots 选择前端目录，nextOffset 可继续读取工具目录。用项目文件工具审查相关源码、业务步骤、写入回执与官方读回接口。

编写 mcp.workflow/2 任务图及 catalog，声明节点依赖、参数来源、字段策略和读回条件。以用户授权的已登录标签为准，调用 klein.observe 取得对应节点的页面结构。结合已观察的读取响应形状和源码片段，形成 mcp.graph-evidence/2；只提供完成任务必需的脱敏证据。缺少现场证据时说明需打开的页面或执行的读取。不能把推测的回读字段或选择器作为观察结果。

调用 klein.compile，传 workflow、catalog、evidence。可传已审阅的 proposal（bindings 和 evidence_refs）；省略时由 KeeCo 已配置的模型提出绑定。已有上游工作目录时可只传项目相对路径 workflowDirectory，读取 workflow.json、catalog.json、evidence/evidence.json 和可选的 evidence/proposal.json。需要用户决定的业务数据留给运行时，不要求用户填写技术 JSON。上游定义和示例见 [MCPWorkflow](https://github.com/TongmingLAIC/MCPWorkflow)。

编译器验证绑定、输出 bundle.json、build.json 和可分发插件。requires_live_acceptance 表示还需现场执行验证。用户确认安装后，对同一 compiledPluginId 调用 klein.install。用户要求绑定当前网站时传 bindCurrentWebsite=true 或 resourceId。随后在该会话或新会话选中业务插件，调用 run_workflow 执行与验收。
