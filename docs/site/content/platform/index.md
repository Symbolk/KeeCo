---
slug: /platform
title: 中心管理台文档
description: 面向中心管理员的平台运营、运行治理和审计文档。
---

# 中心管理台文档

中心管理台帮助平台管理员跨工作区判断运营状态、处理风险、治理运行资源，并完成平台级审计与品牌配置。

## 使用边界

- 适用于具备平台管理或平台审计权限的用户。
- 跨工作区查看和操作在中心管理台完成。
- 单个工作区的成员、模型、网关和配额不在本端配置，请先进入目标工作区。

## 功能目录

| 产品菜单      | 功能路由                 | 文档                                           |
| ------------- | ------------------------ | ---------------------------------------------- |
| 总览驾驶舱    | `/center`                | [查看文档](./workbench/overview.md)            |
| 风险与待办    | `/center/risks`          | [查看文档](./workbench/risks.md)               |
| 租户 / 工作区 | `/center/workspaces`     | [查看文档](./workbench/workspaces.md)          |
| 实例与运行时  | `/center/instances`      | [查看文档](./operations/instances.md)          |
| 容量与调度    | `/center/capacity`       | [查看文档](./operations/capacity.md)           |
| 可观测与告警  | `/center/observability`  | [查看文档](./operations/observability.md)      |
| 运行事件追踪  | `/center/runtime-events` | [查看文档](./operations/runtime-events.md)     |
| 平台用量分析  | `/center/usage`          | [查看文档](./governance/usage.md)              |
| 平台审计      | `/center/audit`          | [查看文档](./security/audit.md)                |
| 品牌管理      | `/center/branding`       | [查看文档](./settings/branding.md)             |
| 登录 Host     | `/center/login-hosts`    | [查看文档](./settings/login-hosts.md)          |
| 飞书应用参数  | `/center/login-hosts`    | [查看文档](./settings/feishu-app.md)           |
| 飞书登录接入  | `/center/login-hosts`    | [查看文档](./settings/feishu-login-runbook.md) |

## 更新日志

中心管理台的发布范围、功能变化和迁移说明独立记录在[更新日志](./changelog/index.md)中。
