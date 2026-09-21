# 可观测与告警

## 页面目标

查看当前工作区服务健康和告警，快速定位影响成员或智能体的运行问题。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/tenant/:tenantId/observability" target="_top" rel="noopener">运行与运维 → 可观测与告警</a>
- 路由：`/tenant/:tenantId/observability`

## 主要操作

1. 按级别、状态和时间筛选告警。
2. 查看告警影响对象、证据和建议动作。
3. 跳转到实例、运行事件或网关请求继续排查。
4. 处理后确认告警是否恢复。

## 状态与权限

告警文案使用用户可理解的状态与下一步，不直接暴露内部枚举。无告警时显示真实空态；查询失败时提供重试。

## 相关功能

- [运行事件追踪](./runtime-events.md)
- [实例与运行时](./instances.md)
- [链路追踪](../ai-resources/traces.md)
