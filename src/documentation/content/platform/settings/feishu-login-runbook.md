# 飞书登录接入（平台 App + 工作区机构绑定）

## 模型

```text
飞书开放平台：应用仅「已安装企业」可用
平台控制台：在登录 Host 配置 App ID / Secret（/center/login-hosts）
工作区设置：绑定飞书 Tenant Key（有绑定 = 准入）
登录页：按钮根据平台 App 是否就绪启用
回调：按 tenant_key 匹配工作区，未绑定则拒绝
```

## 运维步骤（摘要）

完整「如何在飞书后台拿到 App ID、配回调与权限」见 **[飞书应用：获取凭证与配置参数](./feishu-app.md)**。

1. 在飞书开放平台创建企业自建应用，配置重定向 URL、权限与安装范围（详见上文文档）。
2. 在通明湖 <a class="docs-product-jump" href="/center/login-hosts" target="_top" rel="noopener">平台设置 → 登录 Host</a> 填写 App ID、App Secret、回调地址并启用。
3. 客户飞书管理员安装该应用后，在工作区 **组织与访问 → 企业集成 → 飞书** 填写 Tenant Key 并保存。

## 常见拒绝

| 现象                       | 原因                                              |
| -------------------------- | ------------------------------------------------- |
| 登录页飞书按钮不可用       | 平台飞书 App 未配齐或未启用                       |
| 授权后提示企业未接入       | 工作区未绑定对应 Tenant Key，或飞书企业未安装应用 |
| 飞书提示 redirect_uri 非法 | 飞书重定向 URL 与平台回调地址不一致               |

## 相关文档

- [登录 Host](./login-hosts.md)
- [飞书应用（获取 ID 与参数配置）](./feishu-app.md)
- [企业集成](../../admin/organization/enterprise-integration.md)
