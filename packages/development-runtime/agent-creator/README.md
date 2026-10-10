# Agent Creator · 创建智能体

在会话中创建智能体，按需复用或生成配套 Skill，测试后确认发布。

## 在会话中使用

在消息输入框输入 `/agent-creator`，或通过快捷指令选择 **Agent Creator · 创建智能体**。整个过程留在当前会话，无需跳转创建页面；拥有企业成员身份也可以创建和使用自己的个人资源。

```text
/agent-creator 创建一个 DeepResearch 智能体：分析我提供的论文，输出带出处的中文综述，不联网。缺少技能时主动创建。
```

## 你会得到什么

可检查的草稿、配套资源、实际执行的测试结果，以及个人库发布确认卡。测试通过只代表已执行的样例，不代表覆盖所有真实场景。

## 按需协作

已有需求直接复用。低影响缺项采用明确假设；会显著改变产物、评测、费用或授权的信息才询问。你可以要求“不联网”“不要再问格式”，也可以随时纠正本次需求与假设。

需求笔记只属于本次任务，不会变成长久偏好或发布授权。选择保留草稿后等待你的新要求；继续优化沿用当前草稿，修改后重新验证。发布和采用以会话中的真实确认及宿主回执为准。

## 包内容

- `plugin.json`：Agent Plugins 元数据。
- [技能指令](skills/agent-creator/SKILL.md)：本插件实际加载的指导。
- `skills/agent-creator/references/`：按需阅读的流程与限制。

这些文件随插件交付；Cordis 注册、数据权限和预算仍由 KeeCo 宿主负责。

## 进一步了解

- [工作流程与结果解读](skills/agent-creator/references/workflow.md)
- [权限、预算与限制](skills/agent-creator/references/limits.md)
