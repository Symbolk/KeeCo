# 插件管理

## 页面目标

统一管理实现 Harness 合同的插件。页面展示已发布的插件 Offer，按合同与类别组织；
平台内建插件以只读的系统 Offer 形式出现。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/tenant/:tenantId/plugins" target="_top" rel="noopener">智能体和应用 → 插件管理</a>
- 路由：`/tenant/:tenantId/plugins`

## 主要操作

1. 按合同、类别、来源和状态查看 Plugin Offer。
2. 区分可见性与可用性：可见但 `unavailable` 的 Offer 不能进入新选择。
3. 为每个 slot 选择继承默认、显式选择或显式禁用，再保存新的 immutable selection revision。
4. 需要配置的插件在配置完成前显示“未配置”，不可选择；配置和 Host Adapter 都就绪后才可用。
5. 运行时只读发布时固化的 revision，不在请求路径即时查询当前插件目录。

## 状态与权限

显式选中的 Offer 若不可用、版本漂移或缺少 Host Adapter，准入必须失败，不得静默
回退到默认 Provider。涉及外部系统凭据时应脱敏、限制权限并记录变更。

## 相关功能

- [智能体管理](./agent-center.md)
- [工作流管理](./workflows.md)
- [技能管理](./skills.md)
- [插件生态开发指南](../../plugins/README.md)
- [操作审计](../security/audit.md)
