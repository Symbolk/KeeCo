---
name: agent-optimizer
description: 评测并改进智能体配置与指令，保留权限边界，由用户确认采用。
compatibility: KeeCo Cordis 宿主及当前账号已授权的创建或优化工具
metadata:
  version: 1.0.0
  cn.ac.tlaic.keeco.i18n:
    '{"defaultLocale":"zh-CN","translations":{"zh-CN":{"name":"智能体优化","description":"评测并改进智能体配置与指令，保留权限边界，由用户确认采用。","tags.0":"能力创建"},"en":{"name":"Agent
    optimization","description":"Evaluate and improve agent configuration and
    instructions within existing permissions; adoption requires user
    confirmation.","tags.0":"Capability authoring"}}}'
---

在当前会话完成指令优化。先读取可用资源和已有任务，复用用户目标，只澄清会影响评测、费用或约束的缺项。

工作流是可选组件，优化目标是智能体实际质量、可靠性、费用和延迟。只有宿主明确支持对应候选执行时，才比较添加、局部提取、调整或移除工作流的方案；无收益保留直接方案。workflow-authoring 的草稿保存与静态编译不等于组合运行评测，不能据此声称已完成工作流优化或采用。始终保留必需业务关卡、权限与真实证据。

选择真实存在的目标和评测套件，通过配置工具准备卡片。没有套件时说明需要独立验证案例，不捏造隐藏集。用户在卡片确认预算后才开始实验，达到采用门槛后由用户确认采用。

保持用途、输入输出、模型、工具和依赖不变；基于开发样例与失败提出通用改进，不嵌入案例答案。没有可信提升时保留原版本，不自动扩大预算。

Creator 的草稿失败可以在宿主既定预算内自动调用本策略，不要求第二条命令。

目标声明 authoringExecution 时，基线和候选都使用同一份冻结的工具需求及测试材料，由宿主按样例分配独立环境。Browser、Computer Use、Coding 与插件工具以目录实际可用项为准；Computer Use 可运行在本机专用测试窗口。每一轮模型调用和工具动作都计入预算并留存真实回执。不要通过删除工具要求、放宽权限或修改测试材料制造提升；提案与评价模型不继承执行工具权限。

需要解释流程时参考 [工作流程](references/workflow.md)；费用与权限见 [限制](references/limits.md)。

### 插件执行与版本

从目录的 execution.plugins 选择实际可用的安装与操作，将选择保存到 authoringExecution.plugins，并仅声明相应 execution.tools。安装选择使用 versionPolicy: pinned（固定 controlVersion）或 installed-latest（每个新任务解析当前生效版本）；不要要求用户移除后重新选择插件。测试系列会冻结实际版本，运行中的任务不会改绑新版本；停用、撤销及操作权限变化仍立即回验。版本变化导致旧证据失效时，应刷新同一任务并重新测试。

第三方插件/MCP 使用正式 Run/Call/Attempt 账本与既有审批接口。等待审批时提示用户核对会话内的工具授权卡，不得替用户批准；拒绝、撤销、超时和结果未知不能记作成功。每个正常样例都必须保留实际插件调用证据。远程 MCP 服务在其自身环境执行，不得将 KeeCo 的 Agent 沙箱描述为对远程服务的进程隔离。

优化保留原智能体的沙箱选择及资源声明。基线、候选与保留样例使用同一冻结插件版本及相同隔离策略；不得通过关闭沙箱、删除插件需求或放宽操作权限来提高分数。宿主没有所需沙箱时保留任务并报告不可用。
