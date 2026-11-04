# 2026-10-20 测试服务器布局修复发布与页面验收

## 发布结果

测试地址：https://testplatform.tlaic.ac.cn 。最终版本 `independent-execution-8b778b23b6b4`，镜像 `keeco:test-ui-layout-8b778b23b6b4`。公网 `/health/ready` 返回 `ready: true`、`database: ready` 及上述版本；API 容器运行中，`current` 指向 `/mnt/user/zhoupeng/keeco-test/releases/test-ui-layout-8b778b23b6b4`。

本次以原部署 `keeco:test-device-stream-20261019` 为基础，仅叠加 73 个已核验的前端源文件，包含共享状态组件、布局样式、页面接入及相关测试。后端保持原部署内容，无数据库迁移。未将工作区其他未发布功能混入本次镜像，未操作生产环境或切换本地工作区。

发布分两次：`35c3593de558` 完成全路由检查；检查中发现未登录/会话失效时的 `DesktopWorkspace` 外层兜底仍直接输出左上角文字，因此补充共享居中状态与返回入口，发布最终 `8b778b23b6b4`。最终版本复验该边界、原截图的无权限页、成员、资料、记忆、技能页面及窄屏入口。133 条路由并未在第二次发布后全部重跑，完整巡检与最终变更回归分别记录。

原部署和第一轮修复镜像、源码及配置备份保留。最终发布元数据位于服务器 `/mnt/user/zhoupeng/keeco-test/deployment-ui-layout-8b778b23b6b4`，含上一版本 compose 环境备份和 current 指向记录，可用于回退。

## 验证证据

- 对实际部署源码枚举的 133 条路由定义逐一访问并保存截图，涵盖应用、企业管理、平台管理、登录回调和兼容跳转；无遗漏。动态路由使用隔离数据或明确缺失资源分支。
- 设置页检查外观、能力与授权、任务偏好、语音输入、高级设置、关于、账号与安全，共 7 类。
- 共保存 172 次页面截图及对应 DOM/可访问性状态；包含加载中、重试、不同权限和桌面/390px 窄屏回归。截图数不等同于通过页面数。
- 所有捕获时刻均未发现 document 级横向溢出；此检查不能排除组件内部截断，窄屏个人页长名称截断已单独记录。
- 从普通公网服务（无隔离 Cookie、无认证）下载最终构建的全部 346 个 JS/CSS 文件：HTTP 200，SHA-256 与本地发布产物逐一匹配。
- 17 个相关测试文件共 172 个不同用例：初次 171 通过、1 失败；修正管理导航遗漏及数量断言后，该测试文件 31 个用例复跑通过。最终入口兜底相关 18 个用例再次通过，不重复计入总数。最终 TypeScript 检查与 Vite 构建通过。
- 原问题 `/center/model-specs` 在企业账号无平台权限时，提示区域位于内容区中心：内容区 x=72、宽=1208、高=720，状态块 y=279.3515625、高=161.296875，垂直中心为 360。390px 窄屏同样居中。普通公网未登录入口的最终兜底也已截图确认居中。

## 隔离方式与清理

浏览器访问同一公网 HTTPS 域名，专用短期标记 Cookie 将验收浏览器定向至同一发布镜像的独立 API；其他用户继续访问正常服务。使用独立 PostgreSQL 容器、临时 schema、独立附件目录、独立会话 Cookie 和合成账号，未向日常共享业务库写入测试数据。账号权限检查调用真实 API，无接口 mock。普通公网资源校验及最终未登录入口检查不经过隔离分流。

结束时退出标记入口、删除临时 Caddy 路由；API 正常停止并输出 `cleaned: true`，清理 schema 和附件；删除验收 API 与数据库容器、临时配置。再次确认不存在验收容器或路由，正常公网健康检查仍指向最终版本。未删除任何原部署镜像或业务数据。

## 未通过及未验证项

本次确认了共享状态布局修复上线；不能据此宣称所有页面业务功能通过。以下是隔离验收中实际观察到的情况，原因尚未全部定位，也不能直接断言普通业务账号一定复现：

| 页面 | 实际观察 | 验收结论 |
| --- | --- | --- |
| `/center/model-specs`（平台管理员） | 最终显示“模型目录加载失败” | 错误态居中；目录数据功能未通过 |
| `/center/branding` | 最终显示“品牌配置加载失败” | 错误态居中；读取功能未通过 |
| `/center/login-hosts`、`/center/feishu-app` | 登录 Host 列表加载失败，表格为空 | 失败提示可见；列表功能未通过 |
| `/center/workspaces`、`/center/tenants` | 捕获时表格仍在加载 | 布局已检查；数据加载完成未确认 |
| `/tenant/capability-policies` | 多次访问后仍显示“正在读取企业授权策略” | 加载态居中；读取完成未确认 |
| `/tenant/interaction-ops` | 无法加载交互运维状态 | 错误态居中；功能未通过 |
| `/tenant/node-pairing` | 内嵌错误提示“Route not found” | 页面可见；配对功能未通过 |
| `/profile`，390px 宽 | 合成长邮箱名称在标题处截断 | 无 document 横向溢出，但长名称展示仍需修复 |
| 运维、审计、容量等占位页面 | 显式“尚未接通” | 状态布局已检查；功能未实现/未验收 |
| 外部登录回调、外部模型及电脑使用 | 缺少回调参数、未配置资源等边界 | 仅检查对应状态，未验收真实外部服务闭环 |

这些项目保留为未通过/未验证，不以构建、截图覆盖或占位页替代功能验收。本次未继续修改无关后端接口及配置。

## 逐路由截图索引

下表表示已访问的路由及所选证据，不表示每项功能通过。优先列出桌面截图；重定向页面记录最终 URL；初始加载截图、登录失效误落入口等记录保留在原始 results.json 中，未据此计作业务通过。

| 路由定义 | 实际 URL | 画面标题/状态 | 截图 |
| --- | --- | --- | --- |
| `/` | `/` | 见页面截图（含表格、空态或跳转状态） | [001-_.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/001-_.png) |
| `/desktop` | `/desktop` | 见页面截图（含表格、空态或跳转状态） | [007-_desktop.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/007-_desktop.png) |
| `/agent` | `/session` | 今天有什么可以帮你？ | [008-_agent.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/008-_agent.png) |
| `/session` | `/session` | 今天有什么可以帮你？ | [009-_session.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/009-_session.png) |
| `/session/heart-to-heart` | `/session/01a1554a-18fb-7570-bd44-05fafde0b8fc` | 交心 | [006-_session_heart-to-heart.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/006-_session_heart-to-heart.png) |
| `/session/:sessionId` | `/session/01a1554a-18fb-7570-bd44-05fafde0b8fc` | 交心 | [010-_session_01a1554a-18fb-7570-bd44-05fafde0b8fc.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/010-_session_01a1554a-18fb-7570-bd44-05fafde0b8fc.png) |
| `/matters` | `/matters` | 暂无事项 | [011-_matters.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/011-_matters.png) |
| `/matter` | `/matter` | 历史记录链接不完整。 | [012-_matter.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/012-_matter.png) |
| `/automations` | `/automations` | 常用模板 | [013-_automations.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/013-_automations.png) |
| `/automations/new` | `/automations/new` | 常用模板 | [014-_automations_new.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/014-_automations_new.png) |
| `/automations/edit` | `/automations/edit` | 常用模板 | [015-_automations_edit.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/015-_automations_edit.png) |
| `/automations/create/*` | `/session` | 见页面截图（含表格、空态或跳转状态） | [016-_automations_create_audit.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/016-_automations_create_audit.png) |
| `/market` | `/market` | 应用目录 | [017-_market.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/017-_market.png) |
| `/market/agents` | `/market/agents` | 暂无可使用的智能体 | [018-_market_agents.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/018-_market_agents.png) |
| `/market/agents/detail` | `/market/agents/detail` | 没有找到该智能体 | [019-_market_agents_detail.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/019-_market_agents_detail.png) |
| `/market/workflows/detail` | `/market/workflows/detail` | 没有找到该工作流 | [020-_market_workflows_detail.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/020-_market_workflows_detail.png) |
| `/market/models/detail` | `/market/models/detail` | 没有找到该模型 | [021-_market_models_detail.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/021-_market_models_detail.png) |
| `/market/models` | `/market/models` | 暂无共享模型 | [022-_market_models.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/022-_market_models.png) |
| `/market/skills` | `/market/skills` | 暂无可用技能 | [166-_market_skills.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/166-_market_skills.png) |
| `/market/genui` | `/market/genui` | 见页面截图（含表格、空态或跳转状态） | [024-_market_genui.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/024-_market_genui.png) |
| `/market/workflows` | `/market/workflows` | 暂无可用工作流 | [025-_market_workflows.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/025-_market_workflows.png) |
| `/market/plugins` | `/market/plugins` | 见页面截图（含表格、空态或跳转状态） | [026-_market_plugins.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/026-_market_plugins.png) |
| `/market/plugin` | `/market/plugin` | 缺少插件编号 | [027-_market_plugin.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/027-_market_plugin.png) |
| `/market/skill` | `/market/skill` | 缺少技能编号 | [028-_market_skill.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/028-_market_skill.png) |
| `/market/agent` | `/market/agent` | 调试 / 今天有什么可以帮你？ | [029-_market_agent.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/029-_market_agent.png) |
| `/market/workflow` | `/market/workflows?create=workflow` | 暂无可用工作流 | [030-_market_workflow.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/030-_market_workflow.png) |
| `/market/agents/launch` | `/market/agents` | 暂无可使用的智能体 | [031-_market_agents_launch.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/031-_market_agents_launch.png) |
| `/market/agents/launch/:agentId` | `/market/agents` | 暂无可使用的智能体 | [032-_market_agents_launch_01a1554a-18fb-7570-bd44-05fafde0b8fc.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/032-_market_agents_launch_01a1554a-18fb-7570-bd44-05fafde0b8fc.png) |
| `/aaas` | `/market/agents` | 暂无可使用的智能体 | [033-_aaas.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/033-_aaas.png) |
| `/aaas/launch` | `/market/agents` | 暂无可使用的智能体 | [034-_aaas_launch.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/034-_aaas_launch.png) |
| `/workspace` | `/workspace` | 工作区不可用 | [035-_workspace.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/035-_workspace.png) |
| `/maas` | `/market/models` | 暂无共享模型 | [037-_maas.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/037-_maas.png) |
| `/maas/coding-agent` | `/maas/coding-agent` | API Key 与用量 | [038-_maas_coding-agent.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/038-_maas_coding-agent.png) |
| `/plugins` | `/market/plugins` | 见页面截图（含表格、空态或跳转状态） | [039-_plugins.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/039-_plugins.png) |
| `/skills` | `/market/skills` | 暂无可用技能 | [040-_skills.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/040-_skills.png) |
| `/knowledge` | `/knowledge` | 把常用资料整理成知识库 | [041-_knowledge.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/041-_knowledge.png) |
| `/files` | `/files` | 见页面截图（含表格、空态或跳转状态） | [164-_files.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/164-_files.png) |
| `/memory` | `/memory/personal` | 个人记忆 / 还没有个人记忆。 | [043-_memory.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/043-_memory.png) |
| `/memory/personal` | `/memory/personal` | 个人记忆 / 还没有个人记忆。 | [165-_memory_personal.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/165-_memory_personal.png) |
| `/memory/team` | `/memory/personal?section=team` | 团队记忆 / 尚未加入团队 | [045-_memory_team.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/045-_memory_team.png) |
| `/memory/agent` | `/memory/personal?section=agent` | 智能体记忆 / 暂无智能体 | [046-_memory_agent.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/046-_memory_agent.png) |
| `/memory/global` | `/memory/personal?section=global` | 全局记忆 / 还没有全局记忆。 | [047-_memory_global.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/047-_memory_global.png) |
| `/highlights` | `/highlights` | 见页面截图（含表格、空态或跳转状态） | [048-_highlights.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/048-_highlights.png) |
| `/asset-conversion` | `/session` | 今天有什么可以帮你？ | [049-_asset-conversion.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/049-_asset-conversion.png) |
| `/asset-conversion/create` | `/session` | 今天有什么可以帮你？ | [050-_asset-conversion_create.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/050-_asset-conversion_create.png) |
| `/notifications` | `/notifications` | 见页面截图（含表格、空态或跳转状态） | [051-_notifications.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/051-_notifications.png) |
| `/settings` | `/settings` | 组件预览 | [123-_settings.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/123-_settings.png) |
| `/applications` | `/applications` | 见页面截图（含表格、空态或跳转状态） | [053-_applications.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/053-_applications.png) |
| `/center` | `/center` | 平台总览 · 尚未接通 | [139-_center.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/139-_center.png) |
| `/center/risks` | `/center/risks` | 风险与待办 · 尚未接通 | [140-_center_risks.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/140-_center_risks.png) |
| `/center/workspaces` | `/center/workspaces` | 见页面截图（含表格、空态或跳转状态） | [141-_center_workspaces.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/141-_center_workspaces.png) |
| `/center/tenants` | `/center/workspaces` | 见页面截图（含表格、空态或跳转状态） | [142-_center_tenants.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/142-_center_tenants.png) |
| `/center/model-specs` | `/center/model-specs` | 模型目录加载失败 | [158-_center_model-specs.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/158-_center_model-specs.png) |
| `/center/instances` | `/center/instances` | 实例与运行时 · 尚未接通 | [145-_center_instances.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/145-_center_instances.png) |
| `/center/sandboxes` | `/center/sandboxes` | Sandbox 治理 · 尚未接通 | [146-_center_sandboxes.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/146-_center_sandboxes.png) |
| `/center/capacity` | `/center/capacity` | 容量与调度 · 尚未接通 | [147-_center_capacity.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/147-_center_capacity.png) |
| `/center/observability` | `/center/observability` | 可观测与告警 · 尚未接通 | [148-_center_observability.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/148-_center_observability.png) |
| `/center/runtime-events` | `/center/runtime-events` | 运行事件追踪 · 尚未接通 | [149-_center_runtime-events.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/149-_center_runtime-events.png) |
| `/center/usage` | `/center/usage` | 平台用量分析 · 尚未接通 | [150-_center_usage.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/150-_center_usage.png) |
| `/center/audit` | `/center/audit` | 平台审计 · 尚未接通 | [151-_center_audit.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/151-_center_audit.png) |
| `/center/login-hosts` | `/center/login-hosts` | 见页面截图（含表格、空态或跳转状态） | [155-_center_login-hosts.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/155-_center_login-hosts.png) |
| `/center/branding` | `/center/branding` | 品牌配置加载失败 | [159-_center_branding.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/159-_center_branding.png) |
| `/center/feishu-app` | `/center/login-hosts` | 见页面截图（含表格、空态或跳转状态） | [154-_center_feishu-app.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/154-_center_feishu-app.png) |
| `/tenant/capability-policies` | `/tenant/capability-policies` | 正在读取企业授权策略 | [171-_tenant_capability-policies.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/171-_tenant_capability-policies.png) |
| `/tenant` | `/tenant` | 隔离验收企业 | [062-_tenant.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/062-_tenant.png) |
| `/tenant/risks` | `/tenant/risks` | 风险与待办 · 尚未接通 | [064-_tenant_risks.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/064-_tenant_risks.png) |
| `/tenant/users` | `/tenant/users` | 见页面截图（含表格、空态或跳转状态） | [163-_tenant_users.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/163-_tenant_users.png) |
| `/tenant/login-events` | `/tenant/login-events` | 见页面截图（含表格、空态或跳转状态） | [066-_tenant_login-events.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/066-_tenant_login-events.png) |
| `/tenant/teams` | `/tenant/teams` | 见页面截图（含表格、空态或跳转状态） | [067-_tenant_teams.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/067-_tenant_teams.png) |
| `/tenant/roles` | `/tenant/users` | 见页面截图（含表格、空态或跳转状态） | [068-_tenant_roles.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/068-_tenant_roles.png) |
| `/tenant/sso` | `/tenant/enterprise-integration` | 见页面截图（含表格、空态或跳转状态） | [069-_tenant_sso.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/069-_tenant_sso.png) |
| `/tenant/enterprise-integration` | `/tenant/enterprise-integration` | 见页面截图（含表格、空态或跳转状态） | [070-_tenant_enterprise-integration.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/070-_tenant_enterprise-integration.png) |
| `/tenant/default-password` | `/tenant/default-password` | 默认初始密码 · 尚未接通 | [071-_tenant_default-password.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/071-_tenant_default-password.png) |
| `/tenant/speech-recognition` | `/tenant/speech-recognition` | 见页面截图（含表格、空态或跳转状态） | [072-_tenant_speech-recognition.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/072-_tenant_speech-recognition.png) |
| `/tenant/settings` | `/tenant/enterprise-integration?tid=01a1554c-90ef-76c9-9c0d-f62b0c6eaa49` | 见页面截图（含表格、空态或跳转状态） | [073-_tenant_settings.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/073-_tenant_settings.png) |
| `/tenant/endpoints` | `/tenant/endpoints` | 暂无供应商 | [074-_tenant_endpoints.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/074-_tenant_endpoints.png) |
| `/tenant/models/new` | `/tenant/models/new` | 见页面截图（含表格、空态或跳转状态） | [075-_tenant_models_new.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/075-_tenant_models_new.png) |
| `/tenant/models` | `/tenant/models` | 见页面截图（含表格、空态或跳转状态） | [076-_tenant_models.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/076-_tenant_models.png) |
| `/tenant/tags` | `/tenant/tags` | 见页面截图（含表格、空态或跳转状态） | [077-_tenant_tags.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/077-_tenant_tags.png) |
| `/tenant/agent/studio` | `/tenant/agent/studio` | 调试 / 今天有什么可以帮你？ | [078-_tenant_agent_studio.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/078-_tenant_agent_studio.png) |
| `/tenant/agent/git-studio` | `/tenant/agent/git-studio` | 见页面截图（含表格、空态或跳转状态） | [079-_tenant_agent_git-studio.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/079-_tenant_agent_git-studio.png) |
| `/tenant/agent/oci-studio` | `/tenant/agent/oci-studio` | 见页面截图（含表格、空态或跳转状态） | [080-_tenant_agent_oci-studio.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/080-_tenant_agent_oci-studio.png) |
| `/tenant/agent/source-studio` | `/tenant/agent/source-studio` | 源代码包导入尚未开放 | [081-_tenant_agent_source-studio.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/081-_tenant_agent_source-studio.png) |
| `/tenant/agent/sorcestudio` | `/tenant/agent/source-studio` | 源代码包导入尚未开放 | [082-_tenant_agent_sorcestudio.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/082-_tenant_agent_sorcestudio.png) |
| `/tenant/workflow` | `/tenant/workflows?tid=01a1554c-90ef-76c9-9c0d-f62b0c6eaa49&create=workflow` | 见页面截图（含表格、空态或跳转状态） | [083-_tenant_workflow.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/083-_tenant_workflow.png) |
| `/tenant/workflows` | `/tenant/workflows` | 见页面截图（含表格、空态或跳转状态） | [084-_tenant_workflows.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/084-_tenant_workflows.png) |
| `/tenant/agent/observability` | `/tenant/agent/observability` | 见页面截图（含表格、空态或跳转状态） | [085-_tenant_agent_observability.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/085-_tenant_agent_observability.png) |
| `/tenant/agent` | `/tenant/agent` | 见页面截图（含表格、空态或跳转状态） | [086-_tenant_agent.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/086-_tenant_agent.png) |
| `/tenant/plugins` | `/tenant/plugins` | 见页面截图（含表格、空态或跳转状态） | [087-_tenant_plugins.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/087-_tenant_plugins.png) |
| `/tenant/skills` | `/tenant/skills` | 暂无技能资产 | [088-_tenant_skills.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/088-_tenant_skills.png) |
| `/tenant/websearch` | `/tenant/websearch` | 见页面截图（含表格、空态或跳转状态） | [089-_tenant_websearch.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/089-_tenant_websearch.png) |
| `/tenant/runtime-policy` | `/tenant/sandboxes` | Sandbox 治理 · 尚未接通 | [090-_tenant_runtime-policy.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/090-_tenant_runtime-policy.png) |
| `/tenant/instances` | `/tenant/instances` | 实例与运行时 · 尚未接通 | [091-_tenant_instances.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/091-_tenant_instances.png) |
| `/tenant/sandboxes` | `/tenant/sandboxes` | Sandbox 治理 · 尚未接通 | [092-_tenant_sandboxes.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/092-_tenant_sandboxes.png) |
| `/tenant/capacity` | `/tenant/capacity` | 容量与调度 · 尚未接通 | [093-_tenant_capacity.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/093-_tenant_capacity.png) |
| `/tenant/usage` | `/tenant/usage` | 见页面截图（含表格、空态或跳转状态） | [094-_tenant_usage.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/094-_tenant_usage.png) |
| `/tenant/exchange-rates` | `/tenant/exchange-rates` | 汇率管理 · 尚未接通 | [095-_tenant_exchange-rates.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/095-_tenant_exchange-rates.png) |
| `/tenant/traces` | `/tenant/traces?from=2026-10-12T17%3A56%3A00.000Z&to=2026-10-19T17%3A56%3A59.999Z` | 见页面截图（含表格、空态或跳转状态） | [096-_tenant_traces.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/096-_tenant_traces.png) |
| `/tenant/traces/span` | `/tenant/traces/span` | 未找到请求记录 | [097-_tenant_traces_span.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/097-_tenant_traces_span.png) |
| `/tenant/traces/detail` | `/tenant/traces/detail` | 未找到请求记录 | [098-_tenant_traces_detail.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/098-_tenant_traces_detail.png) |
| `/tenant/gateway-requests` | `/tenant/traces?tid=01a1554c-90ef-76c9-9c0d-f62b0c6eaa49&from=2026-10-12T17%3A56%3A00.000Z&to=2026-10-19T17%3A56%3A59.999Z` | 见页面截图（含表格、空态或跳转状态） | [099-_tenant_gateway-requests.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/099-_tenant_gateway-requests.png) |
| `/tenant/gateway-security` | `/tenant/gateway-security` | 见页面截图（含表格、空态或跳转状态） | [100-_tenant_gateway-security.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/100-_tenant_gateway-security.png) |
| `/tenant/quotas` | `/tenant/quotas` | 预算与配额 · 尚未接通 | [101-_tenant_quotas.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/101-_tenant_quotas.png) |
| `/tenant/observability` | `/tenant/observability` | 可观测与告警 · 尚未接通 | [102-_tenant_observability.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/102-_tenant_observability.png) |
| `/tenant/runtime-events` | `/tenant/runtime-events` | 运行事件追踪 · 尚未接通 | [103-_tenant_runtime-events.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/103-_tenant_runtime-events.png) |
| `/tenant/interaction-ops` | `/tenant/interaction-ops` | 无法加载交互运维状态 | [104-_tenant_interaction-ops.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/104-_tenant_interaction-ops.png) |
| `/tenant/computer-use-guide` | `/tenant/computer-use-guide` | 见页面截图（含表格、空态或跳转状态） | [105-_tenant_computer-use-guide.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/105-_tenant_computer-use-guide.png) |
| `/tenant/interaction-endpoints` | `/tenant/interaction-endpoints` | 见页面截图（含表格、空态或跳转状态） | [106-_tenant_interaction-endpoints.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/106-_tenant_interaction-endpoints.png) |
| `/tenant/interaction-devices` | `/tenant/interaction-devices` | 见页面截图（含表格、空态或跳转状态） | [107-_tenant_interaction-devices.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/107-_tenant_interaction-devices.png) |
| `/tenant/node-pairing` | `/tenant/node-pairing` | 见页面截图（含表格、空态或跳转状态） | [108-_tenant_node-pairing.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/108-_tenant_node-pairing.png) |
| `/tenant/audit` | `/tenant/audit` | 操作审计 · 尚未接通 | [109-_tenant_audit.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/109-_tenant_audit.png) |
| `/forbidden` | `/forbidden` | 见页面截图（含表格、空态或跳转状态） | [110-_forbidden.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/110-_forbidden.png) |
| `/profile` | `/profile` | enterprise-entry@example.test / 用量洞察 | [111-_profile.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/111-_profile.png) |
| `/profile/token` | `/profile/token` | Token 用量 / 我的成员额度 / Token 趋势 / 智能体用量排行 | [112-_profile_token.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/112-_profile_token.png) |
| `/profile/billing` | `/profile/billing` | 费用账单 / 费用概览 / 我的成员额度 / 费用趋势 / 智能体费用分布 / 本结算周期智能体调用明细 | [113-_profile_billing.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/113-_profile_billing.png) |
| `/profile/model-access` | `/profile/model-access` | 模型接入 / 暂无个人供应商 / 暂无个人模型 | [114-_profile_model-access.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/114-_profile_model-access.png) |
| `/profile/memory` | `/memory/personal` | 个人记忆 / 还没有个人记忆。 | [115-_profile_memory.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/115-_profile_memory.png) |
| `/profile/materials` | `/memory/personal` | 个人记忆 | [116-_profile_materials.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/116-_profile_materials.png) |
| `/profile/experiences` | `/memory/personal` | 个人记忆 / 还没有个人记忆。 | [117-_profile_experiences.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/117-_profile_experiences.png) |
| `/profile/api-keys` | `/profile/api-keys` | API Keys | [118-_profile_api-keys.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/118-_profile_api-keys.png) |
| `/profile/devices` | `/profile/devices` | 登录设备 / 其他客户端 | [119-_profile_devices.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/119-_profile_devices.png) |
| `/profile/connections` | `/profile/connections` | 连接来源 | [120-_profile_connections.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/120-_profile_connections.png) |
| `/profile/delegations` | `/profile/delegations` | 委托与预算 | [121-_profile_delegations.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/121-_profile_delegations.png) |
| `/profile/exit` | `/profile/exit` | 退出云端 | [122-_profile_exit.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/122-_profile_exit.png) |
| `/device/authorize` | `/device/authorize` | 连接你的 KeeCo 应用 | [132-_device_authorize.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/132-_device_authorize.png) |
| `/welcome` | `/welcome` | 欢迎使用 KeeCo | [133-_welcome.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/133-_welcome.png) |
| `/login` | `/` | 让 AI 成为每个团队的日常生产力 | [134-_login.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/134-_login.png) |
| `/login/continue` | `/` | 见页面截图（含表格、空态或跳转状态） | [135-_login_continue.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/135-_login_continue.png) |
| `/auth/processing` | `/auth/processing` | 见页面截图（含表格、空态或跳转状态） | [136-_auth_processing.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/136-_auth_processing.png) |
| `/auth/callback` | `/auth/callback` | 见页面截图（含表格、空态或跳转状态） | [137-_auth_callback.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/137-_auth_callback.png) |
| `/auth/callback/:provider` | `/auth/callback/feishu` | 见页面截图（含表格、空态或跳转状态） | [138-_auth_callback_feishu.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/138-_auth_callback_feishu.png) |
| `/admin/*` | `/tenant` | 隔离验收企业 | [130-_admin_audit.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/130-_admin_audit.png) |
| `/platform/*` | `/center/audit` | 暂无平台管理权限 | [131-_platform_audit.png](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/131-_platform_audit.png) |

## 原始记录

- [release.json](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/release.json)
- [files.json](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/files.json)
- [excluded-unrelated.json](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/excluded-unrelated.json)
- [online/inventory.json](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/inventory.json)
- [online/dynamic-samples.json](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/dynamic-samples.json)
- [online/results.json](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/results.json)
- [public-assets.json](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/public-assets.json)
- [final-server-check.json](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/final-server-check.json)
- [cleanup.log](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/cleanup.log)
- [tests.log](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/tests.log)
- [tests-rerun.log](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/tests-rerun.log)
- [tests-entry.log](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/tests-entry.log)
- [typecheck-final.log](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/typecheck-final.log)
- [build-final.log](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/build-final.log)
- [cutover-final.log](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/cutover-final.log)

## 最终版本关键画面

### 企业账号无平台权限：内容区水平、垂直居中

![企业账号无平台权限：内容区水平、垂直居中](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/162-_center_model-specs.png)

### 390px 窄屏无平台权限

![390px 窄屏无平台权限](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/167-_center_model-specs.png)

### 清理隔离入口后的普通公网未登录兜底

![清理隔离入口后的普通公网未登录兜底](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/ui-test-release-20261020/online/screenshots/172-_center_model-specs.png)

