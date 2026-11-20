# Agent Optimizer · 优化智能体

固定模型、工具与技能依赖，比较智能体指令候选并由用户确认采用。

## 在会话中使用

在消息输入框输入 `/agent-optimize`，或通过快捷指令选择 **Agent Optimizer · 优化智能体**。整个过程留在当前会话，无需跳转创建页面；拥有企业成员身份也可以创建和使用自己的个人资源。

```text
/agent-optimize 优化个人库中的 DeepResearch 智能体，重点减少无来源的结论，使用已有研究评测套件。
```

## 你会得到什么

原版本与候选指令的对比、开发评测与独立验证结果、调用用量和采用决定。没有可信提升时不会更换原版本。

## 按需协作

已有需求直接复用。低影响缺项采用明确假设；会显著改变产物、评测、费用或授权的信息才询问。你可以要求“不联网”“不要再问格式”，也可以随时纠正本次需求与假设。

需求笔记只属于本次任务，不会变成长久偏好或发布授权。选择保留草稿后等待你的新要求；继续优化沿用当前草稿，修改后重新验证。发布和采用以会话中的真实确认及宿主回执为准。

## 包内容

- `keeco.yaml`：插件和随包技能的资源清单。
- `plugin.json`：Agent Plugins 发行元数据。
- [技能指令](skills/agent-optimizer/SKILL.md)：本插件实际加载的指导。
- `skills/agent-optimizer/references/`：按需阅读的流程与限制。

这些文件随插件交付；Cordis 注册、数据权限和预算仍由 KeeCo 宿主负责。

## 进一步了解

- [工作流程与结果解读](skills/agent-optimizer/references/workflow.md)
- [权限、预算与限制](skills/agent-optimizer/references/limits.md)

## 配置与任务设置

插件没有独立安装参数；创建／优化过程的任务设置、预算和生效范围见[配置逻辑与表单](configuration.md)。
