# API 网关路由

## 页面目标

管理当前工作区的模型供应商、网关入口和路由配置，使应用通过统一地址调用已授权模型。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/tenant/:tenantId/endpoints" target="_top" rel="noopener">AI 资源供给 → API 网关路由</a>
- 路由：`/tenant/:tenantId/endpoints`

## 主要操作

1. 查看供应商连接和网关路由状态。
2. 新增或编辑路由时确认供应商、模型范围和限流策略。
3. 对凭据只使用安全引用，不在列表中展示完整密钥。
4. 保存后通过请求追踪确认新配置是否生效。

## 状态与权限

需要 API 管理权限。凭据轮换、路由停用和发布生效属于高影响操作，必须说明影响范围并二次确认。

## 相关功能

- [模型目录](./models.md)
- [链路追踪](./traces.md)
- [操作审计](../security/audit.md)
