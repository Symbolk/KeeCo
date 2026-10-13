# 团队与成员

## 页面目标

管理工作区内的团队、成员关系、团队模型授权和团队用量，保持组织边界清晰。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/tenant/:tenantId/teams" target="_top" rel="noopener">组织与访问 → 团队与成员</a>
- 路由：`/tenant/:tenantId/teams`
- 团队子页面：`/tenant/:tenantId/teams/:teamId`、`/members`、`/models`、`/usage`

## 主要操作

1. 搜索团队并查看成员、模型和用量摘要。
2. 创建团队或调整成员时确认角色与数据范围。
3. 在团队工作区配置成员、模型授权和查看团队用量。
4. 删除或归档团队前处理成员和资源归属。

## 状态与权限

需要工作区或团队管理权限。团队授权不能绕过工作区授权；成员移除、角色变化和团队归档属于高影响操作。

## 相关功能

- [模型目录](../ai-resources/models.md)
- [预算与配额](../governance/quotas.md)
- [企业集成](./enterprise-integration.md)
