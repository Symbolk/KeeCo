# WebSearch 策略

## 页面目标

配置当前工作区允许使用的网络搜索提供方、安全限制和审计出口，让智能体只能通过已授权搜索出口访问外部信息。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/tenant/:tenantId/websearch" target="_top" rel="noopener">智能体和应用 → WebSearch 策略</a>
- 路由：`/tenant/:tenantId/websearch`
- 修改权限：`websearch.manage`

## 主要操作

1. 启用或停用工作区 WebSearch，并选择已支持的提供方。
2. 通过凭证引用保存 API Key，不在页面或智能体定义中写入明文密钥。
3. 配置域名、请求量和安全链路限制。
4. 查看最近 WebSearch 事件及其审计结果。

## 相关功能

- [插件管理](./plugins.md)
- [智能体管理](./agent-center.md)
- [操作审计](../security/audit.md)
