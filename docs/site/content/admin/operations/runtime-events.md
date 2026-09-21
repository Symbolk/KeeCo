# 运行事件追踪

## 页面目标

按时间线查看工作区运行事件，并关联实例、告警和网关请求进行排障。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/tenant/:tenantId/runtime-events" target="_top" rel="noopener">运行与运维 → 运行事件追踪</a>
- 路由：`/tenant/:tenantId/runtime-events`

## 主要操作

1. 按时间、实例、事件类型和结果筛选记录。
2. 打开详情查看事件时间线和关联对象。
3. 使用关联标识串联同一次运行变化。
4. 从事件跳转到告警、实例或审计记录。

## 状态与权限

事件详情按权限脱敏。运行事件用于诊断，不替代操作审计；没有结果时可调整时间范围或筛选条件。

## 相关功能

- [可观测与告警](./observability.md)
- [实例与运行时](./instances.md)
- [操作审计](../security/audit.md)
