# 预算与配额

## 页面目标

设置工作区、团队或成员的 Token、费用和资源上限，并观察额度使用和超限风险。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/tenant/:tenantId/quotas" target="_top" rel="noopener">成本与治理 → 预算与配额</a>
- 路由：`/tenant/:tenantId/quotas`

## 主要操作

1. 查看各层级配额、已用量和剩余额度。
2. 新增或调整规则时确认对象、周期和硬软限制。
3. 结合用量趋势判断是否需要调整。
4. 下调或停用配额前确认会被阻断的用户和应用。

## 状态与权限

需要配额管理权限。配额下调和发布生效属于高影响操作，必须展示影响范围、确认文案和审计说明。

## 相关功能

- [用量分析](./usage.md)
- [团队与成员](../organization/teams.md)
- [风险与待办](../workbench/risks.md)
