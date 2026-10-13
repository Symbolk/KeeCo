# 企业集成

## 页面目标

维护工作区与企业协作平台的组织绑定关系，以及成员邮箱域名范围。这里不保存平台应用凭证；登录应用与消息渠道凭证由中心管理台的登录 Host 统一配置。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/tenant/enterprise-integration" target="_top" rel="noopener">组织与访问 → 企业集成</a>
- 路由：`/tenant/enterprise-integration?tid=:tenantId`

## 主要操作

1. 查看飞书、钉钉和企业微信的绑定状态。
2. 使用企业标识绑定或更新指定平台；解除绑定前确认成员准入影响。
3. 维护工作区允许使用的邮箱域名，可按换行、逗号、分号或空格分隔输入。
4. 在“团队与成员”的组织同步抽屉中执行通讯录预览与同步。

## 状态与权限

页面需要明确的工作区上下文。具备成员管理权限的管理员可以修改绑定和邮箱域名；其他用户只能查看。完整应用密钥不会在这里展示。

## 相关功能

- [登录 Host（平台）](../../platform/settings/login-hosts.md)
- [飞书应用参数（平台）](../../platform/settings/feishu-app.md)
- [团队与成员](./teams.md)
- [默认初始密码](./default-password.md)
- [操作审计](../security/audit.md)
