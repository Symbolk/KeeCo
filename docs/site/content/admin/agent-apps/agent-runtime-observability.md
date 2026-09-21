# 智能体运行监控

## 页面目标

查看当前工作区智能体与工作流的真实执行状态、节点证据、失败原因和用量，不把设计期状态当成运行事实。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/tenant/:tenantId/agent/observability" target="_top" rel="noopener">智能体和应用 → 运行监控</a>
- 路由：`/tenant/:tenantId/agent/observability`

## 主要操作

1. 按智能体、工作流、状态和时间筛选执行。
2. 查看执行路径、节点运行、等待、人工任务和失败证据。
3. 从失败节点返回设计页修复，再创建新的调试或生产执行。
4. 关联 Sandbox、链路追踪和用量记录继续排查。

## 相关功能

- [智能体管理](./agent-center.md)
- [工作流管理](./workflows.md)
- [Sandbox 治理](../operations/sandboxes.md)
- [链路追踪](../ai-resources/traces.md)
