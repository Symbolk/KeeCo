# 汇率管理

## 页面目标

维护工作区费用结算使用的汇率和生效时间，保证费用展示与核算口径可追溯。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/tenant/:tenantId/exchange-rates" target="_top" rel="noopener">成本与治理 → 汇率管理</a>
- 路由：`/tenant/:tenantId/exchange-rates`

## 主要操作

1. 查看当前生效汇率、来源和更新时间。
2. 新增或调整汇率时设置明确的生效日期。
3. 核对变更对费用报表和预算进度的影响。
4. 保存后在用量与账单页面确认展示口径。

## 状态与权限

需要费用治理权限。历史费用不应被未说明地重算；汇率调整应保留版本和审计记录。

## 相关功能

- [用量分析](./usage.md)
- [预算与配额](./quotas.md)
