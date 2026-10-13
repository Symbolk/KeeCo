# Sandbox 管理

## 页面目标

查看由智能体或工作流运行数据生成的 Sandbox，以及其不可变运行计划、调度、探针、操作记录和服务路由。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/tenant/:tenantId/sandboxes" target="_top" rel="noopener">运行与运维 → Sandbox</a>
- 路由：`/tenant/:tenantId/sandboxes`

## 主要操作

1. 按智能体、工作流、环境或状态筛选 Sandbox。
2. 查看 `RuntimeRevision`、制品摘要和 `ArtifactRuntimePlan`，确认运行输入均来自版本化数据。
3. 查看调度、启动、探针、凭证确认和服务路由状态。
4. 通过通用操作执行重试、修复或停止，并从审计记录追踪影响。

TL‑Claw、ArtifactTrace 与其他 OCI 智能体在此处没有独立驱动或专用状态机；差异仅存在于智能体版本、制品与运行配置数据中。

## 相关功能

- [智能体管理](../agent-apps/agent-center.md)
- [容量与调度](./capacity.md)
- [实例与运行时（历史入口）](./instances.md)
