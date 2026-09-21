# 用量分析

## 页面目标

分析当前工作区的请求、Token 和费用，定位主要用户、团队、模型和应用的消耗。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/tenant/:tenantId/usage" target="_top" rel="noopener">成本与治理 → 用量分析</a>
- 路由：`/tenant/:tenantId/usage`

## 主要操作

1. 选择周期查看请求、Token 和费用摘要。
2. 按团队、用户、模型或应用对比用量。
3. 点击智能体分布或模型用量条目，下钻到网关请求追踪查看对应请求明细。
4. 导出前确认统计范围和口径。

## 状态与权限

需要用量查看权限。金额、Token 和时间使用统一格式；没有数据时不生成假趋势或示例排行。

## 相关功能

- [预算与配额](./quotas.md)
- [汇率管理](./exchange-rates.md)
- [链路追踪](../ai-resources/traces.md)
