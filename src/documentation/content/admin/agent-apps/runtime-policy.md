# 智能体运行策略（已合并）

旧“运行策略”页面已经停用，原路由 `/tenant/:tenantId/runtime-policy` 会跳转到 `/tenant/:tenantId/sandboxes`。

运行约束不再写入 `tenant_agents.runtime_policy` 或单独的运行规格表。智能体发布时，资源、安全、网络、模型与服务入口被编译进不可变的 `RuntimeRevision`；执行时再生成不可变的 `ArtifactRuntimePlan`，由 Sandbox 通用控制器执行。TL‑Claw、ArtifactTrace 和其他 OCI 智能体遵循同一条链路，产品名称不会选择运行时代码分支。

需要调整运行行为时，请修改智能体定义并重新发布版本；需要查看实际状态、操作记录、路由与诊断信息时，请进入 [Sandbox 管理](../operations/sandboxes.md)。

## 相关功能

- [智能体管理](./agent-center.md)
- [Sandbox 管理](../operations/sandboxes.md)
- [容量与调度](../operations/capacity.md)
