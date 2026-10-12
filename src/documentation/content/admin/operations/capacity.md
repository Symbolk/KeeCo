# 容量与调度

## 页面目标

查看工作区资源使用和调度情况，识别排队、容量不足和不合理占用。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/tenant/:tenantId/capacity" target="_top" rel="noopener">运行与运维 → 容量与调度</a>
- 路由：`/tenant/:tenantId/capacity`

## 主要操作

1. 查看当前资源上限、已用量和待调度任务。
2. 按实例或运行类型分析容量占用。
3. 结合告警和运行事件定位资源压力来源。
4. 调整策略或申请容量后确认状态变化。

## 状态与权限

容量数字必须标明统计时间和范围。调度策略变更会影响运行实例，应确认影响并保留审计记录。

## 相关功能

- [实例与运行时](./instances.md)
- [Sandbox 管理](./sandboxes.md)
- [预算与配额](../governance/quotas.md)
