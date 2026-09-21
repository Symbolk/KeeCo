# 全局标签

## 页面目标

维护工作区内可复用的标签，统一模型、智能体和其他资源的分类与筛选语言。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/tenant/:tenantId/tags" target="_top" rel="noopener">公共基础设施 → 全局标签</a>
- 路由：`/tenant/:tenantId/tags`

## 主要操作

1. 查看标签名称、类型、使用范围和状态。
2. 新增标签时避免与现有名称和含义重复。
3. 编辑前确认会影响哪些资源的展示与筛选。
4. 删除前先解除资源引用并确认影响范围。

## 状态与权限

标签属于工作区公共配置。删除、合并或停用会影响多个页面，应使用高影响确认流程并保留审计记录。

## 相关功能

- [模型目录](../ai-resources/models.md)
- [智能体管理](../agent-apps/agent-center.md)
