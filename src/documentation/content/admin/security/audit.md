# 操作审计

## 页面目标

查询当前工作区内的管理操作和安全记录，支持问题追溯、权限复核和合规检查。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/tenant/:tenantId/audit" target="_top" rel="noopener">安全与审计 → 操作审计</a>
- 路由：`/tenant/:tenantId/audit`

## 主要操作

1. 按操作者、动作、对象、结果和时间筛选记录。
2. 打开详情核对变更前后信息和关联请求。
3. 在权限允许时导出指定范围记录。
4. 从异常操作关联到成员、配置或运行事件。

## 状态与权限

审计记录只读并按权限脱敏。列表优先展示中文动作与结果，技术字段仅在详情中按需呈现。

## 相关功能

- [团队与成员](../organization/teams.md)
- [运行事件追踪](../operations/runtime-events.md)
- [中心平台审计](../../platform/security/audit.md)
