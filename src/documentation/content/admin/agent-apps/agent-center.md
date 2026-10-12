# 智能体管理

## 页面目标

维护工作区智能体目录、配置、可见范围和发布状态，让成员看到真实可用的智能体。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/tenant/:tenantId/agent" target="_top" rel="noopener">智能体和应用 → 智能体管理</a>
- 路由：`/tenant/:tenantId/agent`

## 主要操作

1. 查看智能体状态、功能标签、运行方式和可见范围。
2. 新建或编辑智能体配置并核对所需模型、插件和技能。
3. 发布前确认目标成员、团队与运行策略。
4. 下线或调整可见范围前评估正在使用的成员。
5. 点击调用量或操作列 **查看请求**，跳转到网关请求追踪并按 Agent ID 筛选该智能体的调用。

## 状态与权限

需要智能体管理权限。创建、发布、下线和可见范围变更均应明确影响并记录审计；未配置完整的智能体不能显示为可用。

## 相关功能

- [Sandbox 管理](../operations/sandboxes.md)
- [工作流管理](./workflows.md)
- [插件管理](./plugins.md)
- [技能管理](./skills.md)
- [链路追踪](../ai-resources/traces.md)
- [用量分析](../governance/usage.md)
