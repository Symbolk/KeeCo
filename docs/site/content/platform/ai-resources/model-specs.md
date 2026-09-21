# 标准模型资产

## 页面目标

维护平台级标准模型资产，统一供应商模型标识、能力、上下文限制和展示信息，供各工作区的模型目录引用。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/center/model-specs" target="_top" rel="noopener">AI 资源供给 → 标准模型资产</a>
- 路由：`/center/model-specs`
- 权限：平台模型目录管理权限

## 主要操作

1. 按供应商、模型名称或能力筛选标准资产。
2. 新增 `vendor/model` 格式的稳定资产 ID，并填写展示名称、能力和限制。
3. 编辑资产的可变元数据；资产 ID 创建后不可修改。
4. 删除前确认没有工作区模型继续依赖该资产。

## 相关功能

- [租户 / 工作区](../workbench/workspaces.md)
- [平台审计](../security/audit.md)
