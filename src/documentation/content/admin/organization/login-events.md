# 登录记录

## 页面目标

查询当前工作区的登录成功、失败和风险事件，辅助排查账号访问与企业认证问题。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/tenant/:tenantId/login-events" target="_top" rel="noopener">组织与访问 → 登录记录</a>
- 路由：`/tenant/:tenantId/login-events`
- 权限：用户管理或审计查看权限

## 主要操作

1. 按账号、登录结果、方式和时间筛选事件。
2. 打开详情查看来源、失败原因和关联标识。
3. 将可疑事件与用户状态、企业认证和操作审计交叉核对。

敏感凭证和完整令牌不会在事件详情中展示。

## 相关功能

- [用户管理](./users.md)
- [企业集成](./enterprise-integration.md)
- [操作审计](../security/audit.md)
