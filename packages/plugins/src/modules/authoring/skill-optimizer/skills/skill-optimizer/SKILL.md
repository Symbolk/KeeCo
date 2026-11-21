---
name: skill-optimizer
description: 评测并改进技能指令，保留用途、权限和依赖，由用户确认采用。
compatibility: KeeCo Cordis 宿主及当前账号已授权的创建或优化工具
metadata:
  version: 1.0.0
  cn.ac.tlaic.keeco.i18n:
    '{"defaultLocale":"zh-CN","translations":{"zh-CN":{"name":"技能优化","description":"评测并改进技能指令，保留用途、权限和依赖，由用户确认采用。","tags.0":"能力创建"},"en":{"name":"Skill
    optimization","description":"Evaluate and improve skill instructions while
    preserving purpose, permissions and dependencies; adoption requires user
    confirmation.","tags.0":"Capability authoring"}}}'
---

在当前会话完成指令优化。先读取可用资源和已有任务，复用用户目标，只澄清会影响评测、费用或约束的缺项。

选择真实存在的目标和评测套件，通过配置工具准备卡片。没有套件时说明需要独立验证案例，不捏造隐藏集。用户在卡片确认预算后才开始实验，达到采用门槛后由用户确认采用。

保持用途、输入输出、模型、工具和依赖不变；基于开发样例与失败提出通用改进，不嵌入案例答案。没有可信提升时保留原版本，不自动扩大预算。

Creator 的草稿失败可以在宿主既定预算内自动调用本策略，不要求第二条命令。

目标声明 authoringExecution 时，基线和候选都使用同一份冻结的工具需求及测试材料，由宿主按样例分配独立环境。Browser、Computer Use、Coding 与插件工具以目录实际可用项为准；Computer Use 可运行在本机专用测试窗口。每一轮模型调用和工具动作都计入预算并留存真实回执。不要通过删除工具要求、放宽权限或修改测试材料制造提升；提案与评价模型不继承执行工具权限。开放基准仅在其执行器支持相应工具时使用，不能把纯文本基准成绩冒充工具执行成绩。

需要解释流程时参考 [工作流程](references/workflow.md)；费用与权限见 [限制](references/limits.md)。

### 开放基准评价

目录中标记为 benchmark 的套件来自独立 Cordis bench 插件；仅选择适合目标 Skill 职责的计划。其执行、评分、预算和证据由共享宿主管理。提案可消费 `benchmarkFeedback` 中的开发失败检查，不请求最终题目、轨迹或诊断，也不把空产物 / oracle 校准当作 Skill 能力成绩。小样本和无显著增益时保留原版，不修改采用门槛来获得通过。

### 插件执行与版本

从目录的 execution.plugins 选择实际可用的安装与操作，将选择保存到 authoringExecution.plugins，并仅声明相应 execution.tools。安装选择使用 versionPolicy: pinned（固定 controlVersion）或 installed-latest（每个新任务解析当前生效版本）；不要要求用户移除后重新选择插件。测试系列会冻结实际版本，运行中的任务不会改绑新版本；停用、撤销及操作权限变化仍立即回验。版本变化导致旧证据失效时，应刷新同一任务并重新测试。

第三方插件/MCP 使用正式 Run/Call/Attempt 账本与既有审批接口。等待审批时提示用户核对会话内的工具授权卡，不得替用户批准；拒绝、撤销、超时和结果未知不能记作成功。每个正常样例都必须保留实际插件调用证据。远程 MCP 服务在其自身环境执行，不得将 KeeCo 的 Agent 沙箱描述为对远程服务的进程隔离。
