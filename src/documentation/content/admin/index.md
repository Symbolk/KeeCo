---
slug: /admin
title: 工作区管理台文档
description: 面向工作区管理员的资源、成员、运行和治理文档。
---

# 工作区管理台文档

工作区管理台帮助管理员在一个工作区内管理 AI 资源、智能体、团队成员、运行实例、用量和安全配置。

## 使用边界

- 适用于工作区管理员、API 管理员、模型管理员、用量管理员和团队负责人。
- 文档路由中的 `:tenantId` 代表当前工作区标识。
- 本端只处理当前工作区；跨工作区运营与平台级审计不在本端完成。

## 功能目录

| 产品菜单     | 功能路由                                       | 文档                                                 |
| ------------ | ---------------------------------------------- | ---------------------------------------------------- |
| 总览驾驶舱   | `/tenant/:tenantId`                            | [查看文档](./workbench/overview.md)                  |
| 风险与待办   | `/tenant/:tenantId/risks`                      | [查看文档](./workbench/risks.md)                     |
| API 网关路由 | `/tenant/:tenantId/endpoints`                  | [查看文档](./ai-resources/endpoints.md)              |
| 模型目录     | `/tenant/:tenantId/models`                     | [查看文档](./ai-resources/models.md)                 |
| 链路追踪     | `/tenant/:tenantId/traces`                     | [查看文档](./ai-resources/traces.md)                 |
| 语音识别     | `/tenant/speech-recognition?tid=:tenantId`     | [查看文档](./ai-resources/speech-recognition.md)     |
| 全局标签     | `/tenant/:tenantId/tags`                       | [查看文档](./infrastructure/tags.md)                 |
| 智能体管理   | `/tenant/:tenantId/agent-center`               | [查看文档](./agent-apps/agent-center.md)             |
| 插件管理     | `/tenant/:tenantId/plugins`                    | [查看文档](./agent-apps/plugins.md)                  |
| 技能管理     | `/tenant/:tenantId/skills`                     | [查看文档](./agent-apps/skills.md)                   |
| 团队与成员   | `/tenant/:tenantId/teams`                      | [查看文档](./organization/teams.md)                  |
| 企业集成     | `/tenant/enterprise-integration?tid=:tenantId` | [查看文档](./organization/enterprise-integration.md) |
| 默认初始密码 | `/tenant/default-password?tid=:tenantId`       | [查看文档](./organization/default-password.md)       |
| 实例与运行时 | `/tenant/:tenantId/instances`                  | [查看文档](./operations/instances.md)                |
| 容量与调度   | `/tenant/:tenantId/capacity`                   | [查看文档](./operations/capacity.md)                 |
| 可观测与告警 | `/tenant/:tenantId/observability`              | [查看文档](./operations/observability.md)            |
| 运行事件追踪 | `/tenant/:tenantId/runtime-events`             | [查看文档](./operations/runtime-events.md)           |
| 用量分析     | `/tenant/:tenantId/usage`                      | [查看文档](./governance/usage.md)                    |
| 汇率管理     | `/tenant/:tenantId/exchange-rates`             | [查看文档](./governance/exchange-rates.md)           |
| 预算与配额   | `/tenant/:tenantId/quotas`                     | [查看文档](./governance/quotas.md)                   |
| 操作审计     | `/tenant/:tenantId/audit`                      | [查看文档](./security/audit.md)                      |

## 更新日志

工作区管理台的功能变化和迁移说明记录在[更新日志](./changelog/index.md)中。
