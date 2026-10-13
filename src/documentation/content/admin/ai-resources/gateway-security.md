# 网关安全策略

## 页面目标

管理当前工作区模型网关的提示词注入、工具调用、DLP、WAF、请求体上限和客户端 mTLS 要求。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/tenant/:tenantId/gateway-security" target="_top" rel="noopener">AI 资源供给 → 网关安全策略</a>
- 路由：`/tenant/:tenantId/gateway-security`

## 主要操作

1. 设置需要前置到推理请求的工作区系统提示词。
2. 控制工具调用、DLP 扫描和 WAF 语义拦截。
3. 设置最大请求体并决定是否要求客户端 mTLS。
4. 保存后通过链路追踪和操作审计核对策略效果。

OAuth 客户端和 mTLS 证书通过专用 API 管理；本页不展示或保存明文密钥。

## 相关功能

- [API 网关路由](./endpoints.md)
- [链路追踪](./traces.md)
- [操作审计](../security/audit.md)
