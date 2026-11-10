# 默认初始密码

## 页面目标

设置工作区创建新成员账号时使用的默认初始密码，并查看当前是否已完成配置。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/tenant/default-password" target="_top" rel="noopener">组织与访问 → 默认初始密码</a>
- 路由：`/tenant/default-password?tid=:tenantId`

## 主要操作

1. 查看默认初始密码是“已配置”还是“未配置”。
2. 输入不少于 12 个字符的新密码，并再次输入以确认。
3. 保存后确认配置状态已更新；页面不会回显已保存的密码。

## 状态与权限

页面需要明确的工作区上下文，并仅允许具备成员管理权限的管理员修改。更新密码前应确认工作区的新成员创建流程与安全策略。

## 相关功能

- [用户管理](./users.md)
- [团队与成员](./teams.md)
- [企业集成](./enterprise-integration.md)
- [操作审计](../security/audit.md)
