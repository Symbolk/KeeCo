# 链路追踪

## 页面目标

查询工作区网关请求、Trace 与 Span，定位调用失败、延迟、费用或模型路由问题。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/tenant/:tenantId/traces" target="_top" rel="noopener">AI 资源供给 → 链路追踪</a>
- 路由：`/tenant/:tenantId/traces`
- 旧 `/tenant/:tenantId/gateway-requests` 链接只负责跳转到本页，不再是独立控制面。

## 跨页联动查询参数

筛选条件会写回地址栏，便于刷新、分享和从其他页面下钻。

| 参数              | 含义                                  |
| ----------------- | ------------------------------------- |
| `q`               | 用户、模型、request-id 或 trace-id 等 |
| `agentId`         | 智能体 ID 精确筛选                    |
| `status`          | `succeeded` 或 `failed`               |
| `callerType`      | 调用方类型                            |
| `gatewayRevision` | 网关版本                              |
| `gatewayInstance` | 网关服务实例                          |

## 主要操作

1. 按用户、模型、调用方、结果和网关版本筛选 Trace。
2. 查看请求耗时、Token、费用、调用关系和 Span 时间线。
3. 在权限允许时查看经过安全策略处理的上下文或原始载荷。
4. 对失败 Trace 按页面建议检查授权、额度、模型配置或供应商状态。

敏感标头和内容必须按字段策略脱敏；缺少追踪权限的角色不能查看详情。

## 相关功能

- [API 网关路由](./endpoints.md)
- [网关安全策略](./gateway-security.md)
- [模型目录](./models.md)
- [智能体运行监控](../agent-apps/agent-runtime-observability.md)
- [运行事件追踪](../operations/runtime-events.md)
