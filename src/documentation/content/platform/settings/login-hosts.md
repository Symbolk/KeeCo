# 登录 Host

## 页面目标

按访问域名（Host）统一配置登录方式：密码、邮箱验证码、飞书 / 钉钉 / 企业微信 OAuth，以及 Host 级 SMTP 发信与品牌配置入口。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/center/login-hosts" target="_top" rel="noopener">平台设置 → 登录 Host</a>
- 路由：`/center/login-hosts`、`/center/login-hosts/{hostId}`
- 文档中心：中心管理台 → 平台设置 → 登录 Host
- 权限：工作区管理权限（`tenant.manage`）

## 职责边界

| 配置项                             | 配置位置                                           |
| ---------------------------------- | -------------------------------------------------- |
| Host 域名、默认 Host、登录方式开关 | 登录 Host 详情 → 登录方式                          |
| 邮箱 OTP 的 SMTP                   | 登录 Host 详情 → SMTP 发信                         |
| 飞书 / 钉钉 / 企业微信 OAuth 凭证  | 登录 Host 详情 → 对应 OAuth 区块                   |
| 登录页品牌（Logo、文案等）         | Host 详情 → 品牌配置（`/center/branding?hostId=`） |
| 工作区飞书 Tenant Key              | 工作区 → 组织与访问 → 企业集成 → 飞书              |

浏览器访问某个域名时，平台会解析对应 Host，登录页只展示该 Host 已启用且凭证就绪的方式。

## 常见操作

1. 在 **登录 Host** 列表新建 Host，填写域名与显示名称。
2. 进入 Host 详情，按需启用密码、邮箱 OTP 或企业 OAuth。
3. 启用邮箱 OTP 时，填写 SMTP 并保存。
4. 启用企业 OAuth 时，在对应区块填写 App 凭证与 `https://<hostname>/auth/callback/{provider}` 回调地址（企微还需填写 Auth / Token / UserInfo URL）。
5. 需要独立品牌时，点击 **品牌配置** 跳转到带 `hostId` 的品牌管理页。

## 迁移说明

原 **飞书应用** 菜单（`/center/feishu-app`）已合并到登录 Host。飞书 OAuth 请在默认 Host 或对应域名的 Host 详情中配置。

## 相关功能

- [飞书登录接入运维](./feishu-login-runbook.md)
- [飞书应用参数获取](./feishu-app.md)
- [品牌管理](./branding.md)
- [企业集成](../../admin/organization/enterprise-integration.md)
