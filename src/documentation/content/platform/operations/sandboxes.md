# Sandbox 治理

## 页面目标

从平台全局视角查看由智能体运行版本生成的 Sandbox、不可变运行计划、调度状态、探针与通用操作记录。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/center/sandboxes" target="_top" rel="noopener">运行与运维 → Sandbox 治理</a>
- 路由：`/center/sandboxes`
- 权限：Sandbox 查看权限

## 主要操作

1. 按工作区、环境、状态或运行主体筛选 Sandbox。
2. 核对 RuntimeRevision、制品摘要和 ArtifactRuntimePlan。
3. 查看调度、启动、探针、路由和操作控制器状态。
4. 从异常记录进入容量、告警或审计页面继续排查。

不同智能体共享同一套治理模型；产品名称和差异配置只来自版本化运行时数据，不决定驱动或状态机。

## 相关功能

- [实例与运行时](./instances.md)
- [容量与调度](./capacity.md)
- [可观测与告警](./observability.md)
