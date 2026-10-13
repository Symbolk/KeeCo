# KeeCo 应用与页面清单（源码核对）

这是整改基线，不是完成报告。来源是实际注册表、desktop/classic 两种模式的路由，以及生产源码调用点。所有页面的明暗主题、桌面、移动端验收默认均为 **未逐项验收**。

复现：`node scripts/audit/ui-surfaces.cjs .local/control-audit/surfaces.json --markdown docs/reviews/2026-10-13-ui-surface-inventory.md`。脚本只读源码，不启动应用、不访问数据库。JSON 包含完整控件、内联样式和外部 UI 依赖位置。

## 统计口径

| 对象 | 数量 | 含义 |
| --- | --- | --- |
| 应用名称目录 | 20 | 包括桌面、搜索、分类标识，不能作为独立应用数量 |
| 桌面普通应用注册 | 12 | 包含“全部应用”这一入口窗口 |
| 管理和个人应用注册 | 17 | 平台 8、控制台 8、个人中心 1 |
| 窗口应用注册合计 | 29 | 普通应用 + 管理和个人应用；不是当前账号可见数 |
| 全部应用目录分组引用 | 28 | “全部应用”窗口自身不列入分组 |
| 菜单主页 | 47 | 平台 13、控制台 28、个人 6；不包含普通应用路由 |
| 菜单声明详情/编辑入口 | 8 | 追加到菜单主页下，不另算应用 |
| 路由渲染入口 | 97 | 按 URL 模式去重；含认证、别名、待接通及组件内部跳转，不能声称都是独立业务页面 |
| 显式跳转路由 | 30 | 依据路由元素 Navigate/Redirect；组件内部跳转另行核对 |
| 嵌套路由容器 | 4 | 不重复计为页面 |
| 弹窗/抽屉/浮层调用点 | 357 | 包含包装器、复用和静态 modal 调用；不是独立弹窗总数 |
| 标签页/分段导航调用点 | 40 | 动态子页面需继续逐项展开 |
| 原生控件调用点 | 99 | 包含基础库自身合法实现，必须按来源和用途逐项分类 |
| 控件内联样式调用点 | 43 | 待区分布局与视觉覆盖，不能直接当作全部违规 |
| 入口导入图未连接的页面/容器候选 | 22 | 不是删除清单；核对其他入口、兼容与保留用途 |

注册表历史“46 页”注释与实际数据不一致，已移除固定计数。47 页也只覆盖管理与个人菜单，不能代表全站。应用商店分类、设置 section、会话侧栏、编辑器及弹窗都必须另行覆盖。

## 普通应用注册

| ID | 名称 | 默认入口 | 列入目录分组 |
| --- | --- | --- | --- |
| files | 文件与资料 | /files | 是 |
| knowledge | 知识库 | /knowledge | 是 |
| memory | 记忆 | /memory/personal | 是 |
| agents | 智能体中心 | /market/agents | 是 |
| matters | 事项 | /matters | 是 |
| market | 应用商店 | /market/plugins | 是 |
| session | 会话 | /session | 是 |
| automation | 自动化任务 | /automations | 是 |
| conversion | 能力转化 | /?purpose=conversion | 是 |
| notifications | 通知中心 | /notifications | 是 |
| settings | 系统设置 | /settings | 是 |
| applications | 全部应用 | /applications | 否 |

## 管理与个人应用 → 页面

| 应用 | 页面 | URL | 详情/编辑路径 | 注册表 pending |
| --- | --- | --- | --- | --- |
| platform.overview · 平台总览 | 平台总览 | /center |  | 是 |
| platform.overview · 平台总览 | 风险与待办 | /center/risks |  | 是 |
| platform.tenants · 租户 / 工作区 | 租户 / 工作区 | /center/workspaces |  | 否 |
| platform.ai-resources · AI 资源供给 | 标准模型资产 | /center/model-specs |  | 否 |
| platform.login-hosts · 域名与准入 | 域名与准入 | /center/login-hosts |  | 否 |
| platform.audit · 平台审计 | 平台审计 | /center/audit |  | 是 |
| platform.operations · 运行与运维 | 实例与运行时 | /center/instances |  | 是 |
| platform.operations · 运行与运维 | Sandbox 治理 | /center/sandboxes |  | 是 |
| platform.operations · 运行与运维 | 容量与调度 | /center/capacity |  | 是 |
| platform.operations · 运行与运维 | 可观测与告警 | /center/observability |  | 是 |
| platform.operations · 运行与运维 | 运行事件追踪 | /center/runtime-events |  | 是 |
| platform.cost-governance · 平台成本与用量 | 平台用量分析 | /center/usage |  | 是 |
| platform.branding · 网站外观设置 | 网站外观设置 | /center/branding |  | 否 |
| tenant.overview · 工作区总览 | 总览 | /tenant |  | 否 |
| tenant.overview · 工作区总览 | 风险与待办 | /tenant/risks |  | 是 |
| tenant.models-and-providers · 模型与供应商 | 供应商 | /tenant/endpoints |  | 否 |
| tenant.models-and-providers · 模型与供应商 | 模型 | /tenant/models | models/new | 否 |
| tenant.models-and-providers · 模型与供应商 | 语音识别 | /tenant/speech-recognition |  | 否 |
| tenant.models-and-providers · 模型与供应商 | 网关安全策略 | /tenant/gateway-security |  | 否 |
| tenant.models-and-providers · 模型与供应商 | 链路追踪 | /tenant/traces | traces/detail, traces/span | 否 |
| tenant.tags · 全局标签 | 全局标签 | /tenant/tags |  | 否 |
| tenant.agent-apps · 智能体与应用 | 智能体管理 | /tenant/agent | agent/studio, agent/git-studio, agent/oci-studio, agent/source-studio | 否 |
| tenant.agent-apps · 智能体与应用 | 工作流管理 | /tenant/workflows | workflow | 否 |
| tenant.agent-apps · 智能体与应用 | 运行监控 | /tenant/agent/observability |  | 否 |
| tenant.agent-apps · 智能体与应用 | 插件治理 | /tenant/plugins |  | 否 |
| tenant.agent-apps · 智能体与应用 | 技能管理 | /tenant/skills |  | 否 |
| tenant.agent-apps · 智能体与应用 | WebSearch 策略 | /tenant/websearch |  | 否 |
| tenant.organization · 组织与访问 | 用户管理 | /tenant/users |  | 否 |
| tenant.organization · 组织与访问 | 登录记录 | /tenant/login-events |  | 否 |
| tenant.organization · 组织与访问 | 默认初始密码 | /tenant/default-password |  | 是 |
| tenant.organization · 组织与访问 | 团队与成员 | /tenant/teams |  | 否 |
| tenant.organization · 组织与访问 | 企业集成 | /tenant/enterprise-integration |  | 否 |
| tenant.cost-governance · 成本与治理 | 用量分析 | /tenant/usage |  | 否 |
| tenant.cost-governance · 成本与治理 | 汇率管理 | /tenant/exchange-rates |  | 是 |
| tenant.cost-governance · 成本与治理 | 预算与配额 | /tenant/quotas |  | 是 |
| tenant.operations · 运行与运维 | 实例与运行时 | /tenant/instances |  | 是 |
| tenant.operations · 运行与运维 | Sandbox 治理 | /tenant/sandboxes |  | 是 |
| tenant.operations · 运行与运维 | 容量与调度 | /tenant/capacity |  | 是 |
| tenant.operations · 运行与运维 | 可观测与告警 | /tenant/observability |  | 是 |
| tenant.operations · 运行与运维 | 运行事件追踪 | /tenant/runtime-events |  | 是 |
| tenant.audit · 操作审计 | 操作审计 | /tenant/audit |  | 是 |
| personal.center · 个人中心 | 概览 | /profile |  | 否 |
| personal.center · 个人中心 | Token 用量 | /profile/token |  | 否 |
| personal.center · 个人中心 | 费用账单 | /profile/billing |  | 否 |
| personal.center · 个人中心 | 模型接入 | /profile/model-access |  | 否 |
| personal.center · 个人中心 | API Keys | /profile/api-keys |  | 否 |
| personal.center · 个人中心 | 登录设备 | /profile/devices |  | 否 |

pending 仅记录注册表值，不代表源码是否存在，也不代表 API 或浏览器验收结果。存在页面源码而路由仍挂待接通组件的情况见下方未连接项。

## 全部路由入口（两种宿主去重）

同一路径在不同宿主下可能更换外壳。表中列出首次展开的元素，JSON 保留宿主覆盖。`AssetConversionPage` 内部执行兼容跳转；`CenterLandingPage` 按权限选择内容或跳转；因此不能把路由行数当作独立页面数。

| 路径 | 类别 | 路由元素 | 来源 |
| --- | --- | --- | --- |
| / | page | DesktopHomePage | [src/client/app/desktop/DesktopHomePage.tsx](../../src/client/app/desktop/DesktopHomePage.tsx) |
| /aaas | redirect | LegacyAgentCatalogRedirect |  |
| /aaas/launch | redirect | LegacyAgentLaunchRedirect |  |
| /admin/* | redirect | LegacyManagementSurfaceRedirect |  |
| /agent | redirect | LegacySessionRedirect | [src/client/app/session/LegacySessionRedirect.tsx](../../src/client/app/session/LegacySessionRedirect.tsx) |
| /applications | page | ApplicationsWindow | [src/client/app/desktop/ApplicationsWindow.tsx](../../src/client/app/desktop/ApplicationsWindow.tsx) |
| /asset-conversion | page | AssetConversionPage | [src/client/app/pages/AssetConversionPage.tsx](../../src/client/app/pages/AssetConversionPage.tsx) |
| /asset-conversion/create | page | AssetConversionPage | [src/client/app/pages/AssetConversionPage.tsx](../../src/client/app/pages/AssetConversionPage.tsx) |
| /auth/callback | page | AuthProcessingPage | [src/client/shared/auth/core/index.ts](../../src/client/shared/auth/core/index.ts) |
| /auth/callback/:provider | page | AuthProcessingPage | [src/client/shared/auth/core/index.ts](../../src/client/shared/auth/core/index.ts) |
| /auth/processing | page | AuthProcessingPage | [src/client/shared/auth/core/index.ts](../../src/client/shared/auth/core/index.ts) |
| /automations | page | AutomationPage | [src/client/app/pages/AutomationPage.tsx](../../src/client/app/pages/AutomationPage.tsx) |
| /automations/create/* | redirect | LegacyAutomationConversationRedirect |  |
| /automations/edit | page | AutomationPage | [src/client/app/pages/AutomationPage.tsx](../../src/client/app/pages/AutomationPage.tsx) |
| /automations/new | page | AutomationPage | [src/client/app/pages/AutomationPage.tsx](../../src/client/app/pages/AutomationPage.tsx) |
| /center | shell | BrandingProvider → ManagementWindowGate | [src/client/shared/branding/provider/index.ts](../../src/client/shared/branding/provider/index.ts) |
| /center | page | CenterLandingPage | [src/client/admin/pages/center/CenterLandingPage.tsx](../../src/client/admin/pages/center/CenterLandingPage.tsx) |
| /center/audit | page | RequirePermission → EnterpriseCapabilityPendingPage | [src/client/shared/auth/core/index.ts](../../src/client/shared/auth/core/index.ts)<br>[src/client/admin/pages/EnterpriseCapabilityPendingPage.tsx](../../src/client/admin/pages/EnterpriseCapabilityPendingPage.tsx) |
| /center/branding | page | RequirePermission → BrandingPage | [src/client/shared/auth/core/index.ts](../../src/client/shared/auth/core/index.ts)<br>[src/client/admin/pages/center/BrandingPage.tsx](../../src/client/admin/pages/center/BrandingPage.tsx) |
| /center/capacity | page | RestoredManagementCapabilityPage | [src/client/admin/pages/RestoredManagementCapabilityPage.tsx](../../src/client/admin/pages/RestoredManagementCapabilityPage.tsx) |
| /center/feishu-app | redirect | Navigate |  |
| /center/instances | page | RestoredManagementCapabilityPage | [src/client/admin/pages/RestoredManagementCapabilityPage.tsx](../../src/client/admin/pages/RestoredManagementCapabilityPage.tsx) |
| /center/login-hosts | page | RequirePermission → LoginHostsPage | [src/client/shared/auth/core/index.ts](../../src/client/shared/auth/core/index.ts)<br>[src/client/admin/pages/center/LoginHostsPage.tsx](../../src/client/admin/pages/center/LoginHostsPage.tsx) |
| /center/model-specs | page | RequirePermission → ModelSpecsPage | [src/client/shared/auth/core/index.ts](../../src/client/shared/auth/core/index.ts)<br>[src/client/admin/pages/center/ModelSpecsPage.tsx](../../src/client/admin/pages/center/ModelSpecsPage.tsx) |
| /center/observability | page | RestoredManagementCapabilityPage | [src/client/admin/pages/RestoredManagementCapabilityPage.tsx](../../src/client/admin/pages/RestoredManagementCapabilityPage.tsx) |
| /center/risks | page | RestoredManagementCapabilityPage | [src/client/admin/pages/RestoredManagementCapabilityPage.tsx](../../src/client/admin/pages/RestoredManagementCapabilityPage.tsx) |
| /center/runtime-events | page | RestoredManagementCapabilityPage | [src/client/admin/pages/RestoredManagementCapabilityPage.tsx](../../src/client/admin/pages/RestoredManagementCapabilityPage.tsx) |
| /center/sandboxes | page | RestoredManagementCapabilityPage | [src/client/admin/pages/RestoredManagementCapabilityPage.tsx](../../src/client/admin/pages/RestoredManagementCapabilityPage.tsx) |
| /center/tenants | redirect | Navigate |  |
| /center/usage | page | RestoredManagementCapabilityPage | [src/client/admin/pages/RestoredManagementCapabilityPage.tsx](../../src/client/admin/pages/RestoredManagementCapabilityPage.tsx) |
| /center/workspaces | page | RequirePermission → TenantsPage | [src/client/shared/auth/core/index.ts](../../src/client/shared/auth/core/index.ts)<br>[src/client/admin/pages/center/TenantsPage.tsx](../../src/client/admin/pages/center/TenantsPage.tsx) |
| /desktop | page | DesktopHomePage | [src/client/app/desktop/DesktopHomePage.tsx](../../src/client/app/desktop/DesktopHomePage.tsx) |
| /files | page | FilesPage | [src/client/app/pages/FilesPage.tsx](../../src/client/app/pages/FilesPage.tsx) |
| /forbidden | page | ForbiddenPage | [src/client/admin/pages/forbidden/ForbiddenPage.tsx](../../src/client/admin/pages/forbidden/ForbiddenPage.tsx) |
| /highlights | page | HighlightsPage | [src/client/app/pages/highlights/HighlightsPage.tsx](../../src/client/app/pages/highlights/HighlightsPage.tsx) |
| /knowledge | page | KnowledgeHubPage | [src/client/app/pages/knowledge/KnowledgeHubPage.tsx](../../src/client/app/pages/knowledge/KnowledgeHubPage.tsx) |
| /login | page | LoginPage | [src/client/app/pages/login/LoginPage.tsx](../../src/client/app/pages/login/LoginPage.tsx) |
| /login/continue | page | LoginTransitionPage | [src/client/app/pages/login/LoginTransitionPage.tsx](../../src/client/app/pages/login/LoginTransitionPage.tsx) |
| /maas | redirect | Navigate |  |
| /maas/coding-agent | page | CodingAgentPage | [src/client/app/pages/CodingAgentPage.tsx](../../src/client/app/pages/CodingAgentPage.tsx) |
| /market | page | MarketPage | [src/client/app/pages/MarketPage.tsx](../../src/client/app/pages/MarketPage.tsx) |
| /market/agent | page | RequireAnyPermission → MarketAuthoringPage | [src/client/shared/auth/core/index.ts](../../src/client/shared/auth/core/index.ts)<br>[src/client/app/pages/MarketAuthoringPage.tsx](../../src/client/app/pages/MarketAuthoringPage.tsx) |
| /market/agents | page | MarketPage | [src/client/app/pages/MarketPage.tsx](../../src/client/app/pages/MarketPage.tsx) |
| /market/agents/detail | page | MarketAgentDetailPage | [src/client/app/pages/MarketAgentDetailPage.tsx](../../src/client/app/pages/MarketAgentDetailPage.tsx) |
| /market/agents/launch | redirect | LegacyAgentLaunchRedirect |  |
| /market/agents/launch/:agentId | redirect | LegacyAgentLaunchRedirect |  |
| /market/genui | page | MarketPage | [src/client/app/pages/MarketPage.tsx](../../src/client/app/pages/MarketPage.tsx) |
| /market/models | page | MarketPage | [src/client/app/pages/MarketPage.tsx](../../src/client/app/pages/MarketPage.tsx) |
| /market/models/detail | page | MaasPage | [src/client/app/pages/MaasPage.tsx](../../src/client/app/pages/MaasPage.tsx) |
| /market/plugin | page | MarketPluginDetailPage | [src/client/app/pages/MarketPluginDetailPage.tsx](../../src/client/app/pages/MarketPluginDetailPage.tsx) |
| /market/plugins | page | MarketPage | [src/client/app/pages/MarketPage.tsx](../../src/client/app/pages/MarketPage.tsx) |
| /market/skill | page | MarketSkillDetailPage | [src/client/app/pages/MarketSkillDetailPage.tsx](../../src/client/app/pages/MarketSkillDetailPage.tsx) |
| /market/skills | page | MarketPage | [src/client/app/pages/MarketPage.tsx](../../src/client/app/pages/MarketPage.tsx) |
| /market/workflow | page | RequireAnyPermission → MarketAuthoringPage | [src/client/shared/auth/core/index.ts](../../src/client/shared/auth/core/index.ts)<br>[src/client/app/pages/MarketAuthoringPage.tsx](../../src/client/app/pages/MarketAuthoringPage.tsx) |
| /market/workflows | page | MarketPage | [src/client/app/pages/MarketPage.tsx](../../src/client/app/pages/MarketPage.tsx) |
| /market/workflows/detail | page | MarketWorkflowDetailPage | [src/client/app/pages/MarketWorkflowDetailPage.tsx](../../src/client/app/pages/MarketWorkflowDetailPage.tsx) |
| /matter | page | MatterPage | [src/client/app/pages/MatterPage.tsx](../../src/client/app/pages/MatterPage.tsx) |
| /matters | page | MattersPage | [src/client/app/pages/MattersPage.tsx](../../src/client/app/pages/MattersPage.tsx) |
| /memory | redirect | Navigate |  |
| /memory/agent | redirect | Navigate |  |
| /memory/global | redirect | Navigate |  |
| /memory/personal | page | MemoryPage | [src/client/app/pages/memory/MemoryPage.tsx](../../src/client/app/pages/memory/MemoryPage.tsx) |
| /memory/team | redirect | Navigate |  |
| /notifications | page | NotificationsPage | [src/client/app/pages/NotificationsPage.tsx](../../src/client/app/pages/NotificationsPage.tsx) |
| /platform/* | redirect | LegacyManagementSurfaceRedirect |  |
| /plugins | redirect | Navigate |  |
| /profile | shell | ManagementWindowGate |  |
| /profile | page | ProfilePage | [src/client/app/pages/ProfilePage.tsx](../../src/client/app/pages/ProfilePage.tsx) |
| /profile/api-keys | page | ProfilePage | [src/client/app/pages/ProfilePage.tsx](../../src/client/app/pages/ProfilePage.tsx) |
| /profile/billing | page | ProfilePage | [src/client/app/pages/ProfilePage.tsx](../../src/client/app/pages/ProfilePage.tsx) |
| /profile/channels | redirect | Navigate |  |
| /profile/devices | page | ProfilePage | [src/client/app/pages/ProfilePage.tsx](../../src/client/app/pages/ProfilePage.tsx) |
| /profile/experiences | redirect | Navigate |  |
| /profile/materials | redirect | Navigate |  |
| /profile/memory | redirect | Navigate |  |
| /profile/model-access | page | ProfilePage | [src/client/app/pages/ProfilePage.tsx](../../src/client/app/pages/ProfilePage.tsx) |
| /profile/models | redirect | Navigate |  |
| /profile/notifications | redirect | Navigate |  |
| /profile/security | redirect | Navigate |  |
| /profile/token | page | ProfilePage | [src/client/app/pages/ProfilePage.tsx](../../src/client/app/pages/ProfilePage.tsx) |
| /session | shell | SessionLayout | [src/client/app/session/SessionLayout.tsx](../../src/client/app/session/SessionLayout.tsx) |
| /session | page | SessionPage | [src/client/app/session/SessionPage.tsx](../../src/client/app/session/SessionPage.tsx) |
| /session/:sessionId | page | SessionPage | [src/client/app/session/SessionPage.tsx](../../src/client/app/session/SessionPage.tsx) |
| /session/heart-to-heart | page | PersonalCompanionEntry | [src/client/app/session/PersonalCompanionEntry.tsx](../../src/client/app/session/PersonalCompanionEntry.tsx) |
| /settings | page | SettingsPage | [src/client/app/pages/SettingsPage.tsx](../../src/client/app/pages/SettingsPage.tsx) |
| /skills | redirect | Navigate |  |
| /tenant | shell | BrandingProvider → ManagementWindowGate | [src/client/shared/branding/provider/index.ts](../../src/client/shared/branding/provider/index.ts) |
| /tenant | page | OverviewPage | [src/client/admin/pages/tenant/OverviewPage.tsx](../../src/client/admin/pages/tenant/OverviewPage.tsx) |
| /tenant/agent | page | AgentCenterPage | [src/client/admin/pages/tenant/AgentCenterPage.tsx](../../src/client/admin/pages/tenant/AgentCenterPage.tsx) |
| /tenant/agent/git-studio | page | AgentImportStudioPage | [src/client/admin/pages/tenant/agents/AgentImportStudioPage.tsx](../../src/client/admin/pages/tenant/agents/AgentImportStudioPage.tsx) |
| /tenant/agent/observability | page | AgentObservabilityPage | [src/client/admin/pages/tenant/agents/AgentObservabilityPage.tsx](../../src/client/admin/pages/tenant/agents/AgentObservabilityPage.tsx) |
| /tenant/agent/oci-studio | page | AgentImportStudioPage | [src/client/admin/pages/tenant/agents/AgentImportStudioPage.tsx](../../src/client/admin/pages/tenant/agents/AgentImportStudioPage.tsx) |
| /tenant/agent/sorcestudio | redirect | QueryPreservingNavigate |  |
| /tenant/agent/source-studio | page | AgentImportStudioPage | [src/client/admin/pages/tenant/agents/AgentImportStudioPage.tsx](../../src/client/admin/pages/tenant/agents/AgentImportStudioPage.tsx) |
| /tenant/agent/studio | page | AgentWorkbenchPage | [src/client/admin/pages/tenant/agents/AgentWorkbenchPage.tsx](../../src/client/admin/pages/tenant/agents/AgentWorkbenchPage.tsx) |
| /tenant/audit | page | RequirePermission → EnterpriseCapabilityPendingPage | [src/client/shared/auth/core/index.ts](../../src/client/shared/auth/core/index.ts)<br>[src/client/admin/pages/EnterpriseCapabilityPendingPage.tsx](../../src/client/admin/pages/EnterpriseCapabilityPendingPage.tsx) |
| /tenant/capacity | page | RestoredManagementCapabilityPage | [src/client/admin/pages/RestoredManagementCapabilityPage.tsx](../../src/client/admin/pages/RestoredManagementCapabilityPage.tsx) |
| /tenant/default-password | page | RequirePermission → EnterpriseCapabilityPendingPage | [src/client/shared/auth/core/index.ts](../../src/client/shared/auth/core/index.ts)<br>[src/client/admin/pages/EnterpriseCapabilityPendingPage.tsx](../../src/client/admin/pages/EnterpriseCapabilityPendingPage.tsx) |
| /tenant/endpoints | page | EndpointsPage | [src/client/admin/pages/tenant/EndpointsPage.tsx](../../src/client/admin/pages/tenant/EndpointsPage.tsx) |
| /tenant/enterprise-integration | page | EnterpriseIntegrationPage | [src/client/admin/pages/tenant/EnterpriseIntegrationPage.tsx](../../src/client/admin/pages/tenant/EnterpriseIntegrationPage.tsx) |
| /tenant/exchange-rates | page | EnterpriseCapabilityPendingPage | [src/client/admin/pages/EnterpriseCapabilityPendingPage.tsx](../../src/client/admin/pages/EnterpriseCapabilityPendingPage.tsx) |
| /tenant/gateway-requests | redirect | GatewayRequestsRedirect | [src/client/admin/pages/tenant/GatewayRequestsRedirect.tsx](../../src/client/admin/pages/tenant/GatewayRequestsRedirect.tsx) |
| /tenant/gateway-security | page | RequirePermission → GatewaySecurityPolicyPage | [src/client/shared/auth/core/index.ts](../../src/client/shared/auth/core/index.ts)<br>[src/client/admin/pages/tenant/GatewaySecurityPolicyPage.tsx](../../src/client/admin/pages/tenant/GatewaySecurityPolicyPage.tsx) |
| /tenant/instances | page | RestoredManagementCapabilityPage | [src/client/admin/pages/RestoredManagementCapabilityPage.tsx](../../src/client/admin/pages/RestoredManagementCapabilityPage.tsx) |
| /tenant/login-events | page | LoginEventsPage | [src/client/admin/pages/tenant/LoginEventsPage.tsx](../../src/client/admin/pages/tenant/LoginEventsPage.tsx) |
| /tenant/models | page | ModelsPage | [src/client/admin/pages/tenant/ModelsPage.tsx](../../src/client/admin/pages/tenant/ModelsPage.tsx) |
| /tenant/models/new | page | ModelCatalogCreatePage | [src/client/admin/pages/tenant/ModelCatalogCreatePage.tsx](../../src/client/admin/pages/tenant/ModelCatalogCreatePage.tsx) |
| /tenant/observability | page | RestoredManagementCapabilityPage | [src/client/admin/pages/RestoredManagementCapabilityPage.tsx](../../src/client/admin/pages/RestoredManagementCapabilityPage.tsx) |
| /tenant/plugins | page | PluginsPage | [src/client/admin/pages/tenant/PluginsPage.tsx](../../src/client/admin/pages/tenant/PluginsPage.tsx) |
| /tenant/quotas | page | RestoredManagementCapabilityPage | [src/client/admin/pages/RestoredManagementCapabilityPage.tsx](../../src/client/admin/pages/RestoredManagementCapabilityPage.tsx) |
| /tenant/risks | page | RestoredManagementCapabilityPage | [src/client/admin/pages/RestoredManagementCapabilityPage.tsx](../../src/client/admin/pages/RestoredManagementCapabilityPage.tsx) |
| /tenant/roles | redirect | QueryPreservingNavigate |  |
| /tenant/runtime-events | page | RestoredManagementCapabilityPage | [src/client/admin/pages/RestoredManagementCapabilityPage.tsx](../../src/client/admin/pages/RestoredManagementCapabilityPage.tsx) |
| /tenant/runtime-policy | redirect | QueryPreservingNavigate |  |
| /tenant/sandboxes | page | RestoredManagementCapabilityPage | [src/client/admin/pages/RestoredManagementCapabilityPage.tsx](../../src/client/admin/pages/RestoredManagementCapabilityPage.tsx) |
| /tenant/settings | redirect | TenantSettingsRedirect |  |
| /tenant/skills | page | SkillsPage | [src/client/admin/pages/tenant/SkillsPage.tsx](../../src/client/admin/pages/tenant/SkillsPage.tsx) |
| /tenant/speech-recognition | page | SpeechRecognitionPage | [src/client/admin/pages/tenant/SpeechRecognitionPage.tsx](../../src/client/admin/pages/tenant/SpeechRecognitionPage.tsx) |
| /tenant/sso | redirect | QueryPreservingNavigate |  |
| /tenant/tags | page | TagsPage | [src/client/admin/pages/tenant/TagsPage.tsx](../../src/client/admin/pages/tenant/TagsPage.tsx) |
| /tenant/teams | page | TeamsPage | [src/client/admin/pages/tenant/TeamsPage.tsx](../../src/client/admin/pages/tenant/TeamsPage.tsx) |
| /tenant/traces | page | GatewayRequestTracesPage | [src/client/admin/pages/tenant/GatewayRequestTracesPage.tsx](../../src/client/admin/pages/tenant/GatewayRequestTracesPage.tsx) |
| /tenant/traces/detail | page | TraceDetailPage | [src/client/admin/pages/tenant/TraceDetailPage.tsx](../../src/client/admin/pages/tenant/TraceDetailPage.tsx) |
| /tenant/traces/span | page | SpanDetailPage | [src/client/admin/pages/tenant/SpanDetailPage.tsx](../../src/client/admin/pages/tenant/SpanDetailPage.tsx) |
| /tenant/usage | page | UsagePage | [src/client/admin/pages/tenant/UsagePage.tsx](../../src/client/admin/pages/tenant/UsagePage.tsx) |
| /tenant/users | page | UserManagementPage | [src/client/admin/pages/tenant/UserManagementPage.tsx](../../src/client/admin/pages/tenant/UserManagementPage.tsx) |
| /tenant/websearch | page | WebSearchPolicyPage | [src/client/admin/pages/tenant/WebSearchPolicyPage.tsx](../../src/client/admin/pages/tenant/WebSearchPolicyPage.tsx) |
| /tenant/workflow | page | AgentWorkbenchPage | [src/client/admin/pages/tenant/agents/AgentWorkbenchPage.tsx](../../src/client/admin/pages/tenant/agents/AgentWorkbenchPage.tsx) |
| /tenant/workflows | page | WorkflowListPage | [src/client/admin/pages/tenant/agents/WorkflowListPage.tsx](../../src/client/admin/pages/tenant/agents/WorkflowListPage.tsx) |
| /welcome | page | WelcomePage | [src/client/app/onboarding/WelcomePage.tsx](../../src/client/app/onboarding/WelcomePage.tsx) |
| /workspace | page | AgentWorkspacePage | [src/client/app/pages/AgentWorkspacePage.tsx](../../src/client/app/pages/AgentWorkspacePage.tsx) |

## 无独立路由的交互入口

以下是静态调用点，需要回到调用页面记录打开条件、控件来源、明暗主题、320/390px 与桌面验收证据。检索包含 Modal/Drawer/Dialog/Popover/Popconfirm 和 modal 静态调用；自定义 overlay、portal、条件面板仍须结合页面运行核对，不能凭此表声称弹窗已穷尽。

| 组件/调用 | 标题/入口 | 显示条件 | 位置 |
| --- | --- | --- | --- |
| Modal | "选择上下文" | {open} | [src/client/app/components/EntryContextControl.tsx:83](../../src/client/app/components/EntryContextControl.tsx#L83) |
| Modal | {title} | true | [src/client/app/components/EntryPreparation.tsx:32](../../src/client/app/components/EntryPreparation.tsx#L32) |
| Modal | "平台功能反馈" | {modalOpen} | [src/client/app/components/PlatformFeedback.tsx:101](../../src/client/app/components/PlatformFeedback.tsx#L101) |
| Modal | {title} | true | [src/client/app/desktop/WorkspaceSearch.tsx:244](../../src/client/app/desktop/WorkspaceSearch.tsx#L244) |
| Modal | {<span className="model-setup-accessible-title">模型配置引导</span>} | true | [src/client/app/onboarding/ModelConnectionForm.tsx:401](../../src/client/app/onboarding/ModelConnectionForm.tsx#L401) |
| Modal | {<span className="model-setup-accessible-title">开始使用 KeeCo</span>} | true | [src/client/app/onboarding/PersonalWelcomeFlow.tsx:131](../../src/client/app/onboarding/PersonalWelcomeFlow.tsx#L131) |
| Modal | {titleOverride ?? title} | {open} | [src/client/app/pages/AutomationEditorModal.tsx:159](../../src/client/app/pages/AutomationEditorModal.tsx#L159) |
| modal.confirm | '删除自动化任务' | 触发式/条件挂载 | [src/client/app/pages/AutomationPage.tsx:186](../../src/client/app/pages/AutomationPage.tsx#L186) |
| AutomationEditorModal | 由宿主传入 | true | [src/client/app/pages/AutomationPage.tsx:365](../../src/client/app/pages/AutomationPage.tsx#L365) |
| AutomationEditorModal | 由宿主传入 | true | [src/client/app/pages/AutomationPage.tsx:384](../../src/client/app/pages/AutomationPage.tsx#L384) |
| AppMissingTaskModal | 由宿主传入 | 触发式/条件挂载 | [src/client/app/pages/AutomationPage.tsx:406](../../src/client/app/pages/AutomationPage.tsx#L406) |
| Modal | {`${run.automationName} · 执行结果`} | true | [src/client/app/pages/AutomationPage.tsx:617](../../src/client/app/pages/AutomationPage.tsx#L617) |
| Modal | "找不到这个自动化任务" | true | [src/client/app/pages/AutomationPage.tsx:668](../../src/client/app/pages/AutomationPage.tsx#L668) |
| Modal | "任务已创建" | true | [src/client/app/pages/CollaborationAutomationCreateModal.tsx:150](../../src/client/app/pages/CollaborationAutomationCreateModal.tsx#L150) |
| AutomationEditorModal | "确认定时任务" | true | [src/client/app/pages/CollaborationAutomationCreateModal.tsx:172](../../src/client/app/pages/CollaborationAutomationCreateModal.tsx#L172) |
| Drawer | 由宿主传入 | 触发式/条件挂载 | [src/client/app/pages/CollaborationDetailPanel.tsx:57](../../src/client/app/pages/CollaborationDetailPanel.tsx#L57) |
| Modal | { <div className="plugin-combination-modal__title"> <span className="plugin-combination-modal__mark"> <Plug size={19} aria-hidden /> </span> | {open} | [src/client/app/pages/CollaborationPluginModal.tsx:56](../../src/client/app/pages/CollaborationPluginModal.tsx#L56) |
| ConfirmActionButton | 由宿主传入 | 触发式/条件挂载 | [src/client/app/pages/CollaborationPluginModal.tsx:699](../../src/client/app/pages/CollaborationPluginModal.tsx#L699) |
| Modal | {resource ? '管理资源' : kind === 'artifact' ? '上传成果' : '上传资料'} | true | [src/client/app/pages/CollaborationResourceWorkspace.tsx:355](../../src/client/app/pages/CollaborationResourceWorkspace.tsx#L355) |
| Modal | "从已验收事项生成技能草稿" | {open} | [src/client/app/pages/ExperienceSkillDraft.tsx:224](../../src/client/app/pages/ExperienceSkillDraft.tsx#L224) |
| modal.confirm | '删除个人供应商' | 触发式/条件挂载 | [src/client/app/pages/MaasPage.tsx:798](../../src/client/app/pages/MaasPage.tsx#L798) |
| modal.confirm | '删除个人模型' | 触发式/条件挂载 | [src/client/app/pages/MaasPage.tsx:831](../../src/client/app/pages/MaasPage.tsx#L831) |
| ProviderModal | 由宿主传入 | {providerModalOpen} | [src/client/app/pages/MaasPage.tsx:994](../../src/client/app/pages/MaasPage.tsx#L994) |
| ModelModal | 由宿主传入 | {modelModalOpen} | [src/client/app/pages/MaasPage.tsx:1007](../../src/client/app/pages/MaasPage.tsx#L1007) |
| Drawer | { <Space> <BookOpen size={16} /> <span>MaaS API Docs</span> <Text type="secondary">API 调试</Text> </Space> } | {Boolean(apiDrawerModel)} | [src/client/app/pages/MaasPage.tsx:1023](../../src/client/app/pages/MaasPage.tsx#L1023) |
| Drawer | { <Space> <Route size={16} /> <span>协议路由图</span> {routeGraphDrawerModel ? ( <Text type="secondary">{routeGraphDrawerModel.displayName}</Text | {Boolean(routeGraphDrawerModel)} | [src/client/app/pages/MaasPage.tsx:1046](../../src/client/app/pages/MaasPage.tsx#L1046) |
| Modal | {editing ? '编辑个人供应商' : '新建个人供应商'} | {open} | [src/client/app/pages/MaasPage.tsx:1358](../../src/client/app/pages/MaasPage.tsx#L1358) |
| Modal | {editing ? '编辑个人模型' : '新建个人模型'} | {open} | [src/client/app/pages/MaasPage.tsx:1557](../../src/client/app/pages/MaasPage.tsx#L1557) |
| OpenSkillImportDrawer | 由宿主传入 | {skillImportOpen} | [src/client/app/pages/MarketPage.tsx:181](../../src/client/app/pages/MarketPage.tsx#L181) |
| WorkflowCreateModal | 由宿主传入 | {activeTab === 'workflows' && searchParams.get('create') === 'workflow'} | [src/client/app/pages/MarketPage.tsx:182](../../src/client/app/pages/MarketPage.tsx#L182) |
| modal.confirm | '确认依赖修订' | 触发式/条件挂载 | [src/client/app/pages/MarketPluginDetailPage.tsx:126](../../src/client/app/pages/MarketPluginDetailPage.tsx#L126) |
| modal.confirm | '确认依赖修订' | 触发式/条件挂载 | [src/client/app/pages/MarketPluginDetailPage.tsx:315](../../src/client/app/pages/MarketPluginDetailPage.tsx#L315) |
| modal         .confirm | '取消这个事项？' | 触发式/条件挂载 | [src/client/app/pages/MatterDetails.tsx:359](../../src/client/app/pages/MatterDetails.tsx#L359) |
| modal                           .confirm | '解除这个目标约定？' | 触发式/条件挂载 | [src/client/app/pages/MatterDetails.tsx:1073](../../src/client/app/pages/MatterDetails.tsx#L1073) |
| modal                           .confirm | '移除事项成员？' | 触发式/条件挂载 | [src/client/app/pages/MatterDetails.tsx:1170](../../src/client/app/pages/MatterDetails.tsx#L1170) |
| Modal | "编辑事项" | {editVersion !== undefined} | [src/client/app/pages/MatterDetails.tsx:1251](../../src/client/app/pages/MatterDetails.tsx#L1251) |
| Modal | "验收事项" | {completionVersion !== undefined} | [src/client/app/pages/MatterDetails.tsx:1298](../../src/client/app/pages/MatterDetails.tsx#L1298) |
| Modal | "添加待办" | {todoOpen} | [src/client/app/pages/MatterDetails.tsx:1356](../../src/client/app/pages/MatterDetails.tsx#L1356) |
| Modal | "添加事项成员" | {memberOpen} | [src/client/app/pages/MatterDetails.tsx:1394](../../src/client/app/pages/MatterDetails.tsx#L1394) |
| Modal | {card.modalTitle} | {requestOpen} | [src/client/app/pages/ModuleFeedbackRail.tsx:92](../../src/client/app/pages/ModuleFeedbackRail.tsx#L92) |
| ConfirmActionButton | 由宿主传入 | 触发式/条件挂载 | [src/client/app/pages/PlatformAgentRuntime.tsx:158](../../src/client/app/pages/PlatformAgentRuntime.tsx#L158) |
| Modal | { <div className="plugin-combination-modal__title"> <span className="plugin-combination-modal__mark"> <Plug size={19} aria-hidden /> </span> | {open} | [src/client/app/pages/PluginCombinationModal.tsx:93](../../src/client/app/pages/PluginCombinationModal.tsx#L93) |
| ConfirmActionButton | "清理不可用的插件？" | 触发式/条件挂载 | [src/client/app/pages/PluginCombinationModal.tsx:605](../../src/client/app/pages/PluginCombinationModal.tsx#L605) |
| Drawer | "插件详情" | {Boolean(plugin)} | [src/client/app/pages/PluginDetailDrawer.tsx:36](../../src/client/app/pages/PluginDetailDrawer.tsx#L36) |
| Popconfirm | "删除 API Key" | 触发式/条件挂载 | [src/client/app/pages/ProfileAPIKeysSection.tsx:172](../../src/client/app/pages/ProfileAPIKeysSection.tsx#L172) |
| Modal | {replacing ? '创建替代密钥' : '新建 API Key'} | {createOpen} | [src/client/app/pages/ProfileAPIKeysSection.tsx:261](../../src/client/app/pages/ProfileAPIKeysSection.tsx#L261) |
| modal.confirm | '退出所有未识别的旧登录？' | 触发式/条件挂载 | [src/client/app/pages/ProfileDevicesSection.tsx:193](../../src/client/app/pages/ProfileDevicesSection.tsx#L193) |
| Modal | { pending?.action === 'primary' ? '设为主设备' : pending?.action === 'block' ? '禁止此设备访问' : '恢复设备访问' } | {!!pending} | [src/client/app/pages/ProfileDevicesSection.tsx:323](../../src/client/app/pages/ProfileDevicesSection.tsx#L323) |
| SkillDetailDrawer | 由宿主传入 | 触发式/条件挂载 | [src/client/app/pages/SkillsHubPage.tsx:249](../../src/client/app/pages/SkillsHubPage.tsx#L249) |
| Drawer | {plugin ? `${plugin.name} · 技能详情` : '技能详情'} | {Boolean(plugin)} | [src/client/app/pages/SkillsHubPage.tsx:471](../../src/client/app/pages/SkillsHubPage.tsx#L471) |
| HubItemDrawer | 由宿主传入 | 触发式/条件挂载 | [src/client/app/pages/SkillsHubPage.tsx:733](../../src/client/app/pages/SkillsHubPage.tsx#L733) |
| Drawer | {item ? `${item.assetName \|\| item.name} · 远程技能` : '远程技能'} | {Boolean(item)} | [src/client/app/pages/SkillsHubPage.tsx:783](../../src/client/app/pages/SkillsHubPage.tsx#L783) |
| Modal | "作为事项跟进" | {Boolean(review)} | [src/client/app/pages/WorkComponentHost.tsx:249](../../src/client/app/pages/WorkComponentHost.tsx#L249) |
| ConfirmActionButton | {`停用 ${plugin.name}？`} | 触发式/条件挂载 | [src/client/app/pages/collaborationKnowledgeWorkspaces.tsx:182](../../src/client/app/pages/collaborationKnowledgeWorkspaces.tsx#L182) |
| PluginCombinationModal | 由宿主传入 | {combinationOpen} | [src/client/app/pages/collaborationKnowledgeWorkspaces.tsx:445](../../src/client/app/pages/collaborationKnowledgeWorkspaces.tsx#L445) |
| Drawer | {<span id={ABILITY_DRAWER_TITLE_ID}>能力详情</span>} | {Boolean(detail)} | [src/client/app/pages/collaborationKnowledgeWorkspaces.tsx:453](../../src/client/app/pages/collaborationKnowledgeWorkspaces.tsx#L453) |
| PluginDetailDrawer | 由宿主传入 | 触发式/条件挂载 | [src/client/app/pages/collaborationKnowledgeWorkspaces.tsx:586](../../src/client/app/pages/collaborationKnowledgeWorkspaces.tsx#L586) |
| modal       .confirm | '解除事项关联？' | 触发式/条件挂载 | [src/client/app/pages/collaborationMatterWorkspace.tsx:338](../../src/client/app/pages/collaborationMatterWorkspace.tsx#L338) |
| Modal | "新建事项" | {createOpen} | [src/client/app/pages/collaborationMatterWorkspace.tsx:945](../../src/client/app/pages/collaborationMatterWorkspace.tsx#L945) |
| Modal | "绑定已有事项" | {bindOpen} | [src/client/app/pages/collaborationMatterWorkspace.tsx:1046](../../src/client/app/pages/collaborationMatterWorkspace.tsx#L1046) |
| Modal | "使用事项" | {Boolean(runContextMatter)} | [src/client/app/pages/collaborationMatterWorkspace.tsx:1085](../../src/client/app/pages/collaborationMatterWorkspace.tsx#L1085) |
| Drawer | {DRAWER_TITLE} | {open} | [src/client/app/pages/collaborationMemberDetailDrawer.tsx:78](../../src/client/app/pages/collaborationMemberDetailDrawer.tsx#L78) |
| Drawer | {DRAWER_TITLE} | {open} | [src/client/app/pages/collaborationMemberDetailDrawer.tsx:102](../../src/client/app/pages/collaborationMemberDetailDrawer.tsx#L102) |
| CollaborationMemberDetailDrawer | 由宿主传入 | {detailOpen} | [src/client/app/pages/collaborationMemberWorkspace.tsx:362](../../src/client/app/pages/collaborationMemberWorkspace.tsx#L362) |
| Popover | 由宿主传入 | {searchOpen} | [src/client/app/pages/collaborationWorkspaceHeader.tsx:139](../../src/client/app/pages/collaborationWorkspaceHeader.tsx#L139) |
| Modal | {preview?.title} | {Boolean(preview)} | [src/client/app/pages/dev/ArtifactDesignFixture.tsx:193](../../src/client/app/pages/dev/ArtifactDesignFixture.tsx#L193) |
| Popconfirm | "删除文档" | 触发式/条件挂载 | [src/client/app/pages/knowledge/KnowledgeBaseDetail.tsx:201](../../src/client/app/pages/knowledge/KnowledgeBaseDetail.tsx#L201) |
| KnowledgeChunksDrawer | 由宿主传入 | 触发式/条件挂载 | [src/client/app/pages/knowledge/KnowledgeBaseDetail.tsx:280](../../src/client/app/pages/knowledge/KnowledgeBaseDetail.tsx#L280) |
| modal.confirm | '删除知识库' | 触发式/条件挂载 | [src/client/app/pages/knowledge/KnowledgeBaseDetail.tsx:605](../../src/client/app/pages/knowledge/KnowledgeBaseDetail.tsx#L605) |
| KnowledgeBaseFormModal | 由宿主传入 | {editOpen} | [src/client/app/pages/knowledge/KnowledgeBaseDetail.tsx:674](../../src/client/app/pages/knowledge/KnowledgeBaseDetail.tsx#L674) |
| Modal | {editing ? '编辑知识库' : '新建知识库'} | {open} | [src/client/app/pages/knowledge/KnowledgeBaseFormModal.tsx:36](../../src/client/app/pages/knowledge/KnowledgeBaseFormModal.tsx#L36) |
| Drawer | { <Space wrap> <span>{document.name} · 切片</span> <Tag variant="filled">{documentTypeLabel(document.mimeType)}</Tag> </Space> } | true | [src/client/app/pages/knowledge/KnowledgeChunksDrawer.tsx:101](../../src/client/app/pages/knowledge/KnowledgeChunksDrawer.tsx#L101) |
| Modal | {editing === 'new' ? '新增切片' : '编辑切片'} | {editing !== null} | [src/client/app/pages/knowledge/KnowledgeChunksDrawer.tsx:172](../../src/client/app/pages/knowledge/KnowledgeChunksDrawer.tsx#L172) |
| modal.confirm | '删除知识库' | 触发式/条件挂载 | [src/client/app/pages/knowledge/KnowledgeHubPage.tsx:80](../../src/client/app/pages/knowledge/KnowledgeHubPage.tsx#L80) |
| KnowledgeBaseFormModal | 由宿主传入 | {createOpen} | [src/client/app/pages/knowledge/KnowledgeHubPage.tsx:209](../../src/client/app/pages/knowledge/KnowledgeHubPage.tsx#L209) |
| Modal | "选择知识库" | {open} | [src/client/app/pages/knowledge/KnowledgeSourcePicker.tsx:76](../../src/client/app/pages/knowledge/KnowledgeSourcePicker.tsx#L76) |
| ConfirmActionButton | "重新加载服务端记录？" | 触发式/条件挂载 | [src/client/app/session/DocumentCollaborationSync.tsx:252](../../src/client/app/session/DocumentCollaborationSync.tsx#L252) |
| Modal | {editing ? '编辑收藏' : '收藏详情'} | {!!selected} | [src/client/app/session/HighlightsList.tsx:421](../../src/client/app/session/HighlightsList.tsx#L421) |
| ConfirmActionButton | "删除" | 触发式/条件挂载 | [src/client/app/session/InputQueue.tsx:104](../../src/client/app/session/InputQueue.tsx#L104) |
| Modal | {`编辑${label}`} | {Boolean(editor)} | [src/client/app/session/MemoryDocument.tsx:137](../../src/client/app/session/MemoryDocument.tsx#L137) |
| modal.confirm | `归档“${project.name}”？` | 触发式/条件挂载 | [src/client/app/session/ProjectActionsMenu.tsx:112](../../src/client/app/session/ProjectActionsMenu.tsx#L112) |
| Modal | "重命名项目" | {renaming} | [src/client/app/session/ProjectActionsMenu.tsx:152](../../src/client/app/session/ProjectActionsMenu.tsx#L152) |
| Modal | "新建项目" | {open} | [src/client/app/session/ProjectControls.tsx:109](../../src/client/app/session/ProjectControls.tsx#L109) |
| Popover | 由宿主传入 | {open && !disabled} | [src/client/app/session/ProjectControls.tsx:203](../../src/client/app/session/ProjectControls.tsx#L203) |
| CreateProjectDialog | 由宿主传入 | {creating} | [src/client/app/session/ProjectControls.tsx:301](../../src/client/app/session/ProjectControls.tsx#L301) |
| CreateProjectDialog | 由宿主传入 | {creating} | [src/client/app/session/ProjectNavigation.tsx:398](../../src/client/app/session/ProjectNavigation.tsx#L398) |
| ConfirmActionButton | 由宿主传入 | 触发式/条件挂载 | [src/client/app/session/ProjectViews.tsx:197](../../src/client/app/session/ProjectViews.tsx#L197) |
| Modal | "添加项目资料" | {picking} | [src/client/app/session/ProjectViews.tsx:209](../../src/client/app/session/ProjectViews.tsx#L209) |
| ConfirmActionButton | {`归档“${project.name}”？`} | 触发式/条件挂载 | [src/client/app/session/ProjectViews.tsx:392](../../src/client/app/session/ProjectViews.tsx#L392) |
| Modal | "编辑项目" | {editing} | [src/client/app/session/ProjectViews.tsx:572](../../src/client/app/session/ProjectViews.tsx#L572) |
| SessionProjectDialog | 由宿主传入 | 触发式/条件挂载 | [src/client/app/session/ProjectViews.tsx:1023](../../src/client/app/session/ProjectViews.tsx#L1023) |
| Modal | "提交反馈" | {!!rating} | [src/client/app/session/ReplyFeedback.tsx:117](../../src/client/app/session/ReplyFeedback.tsx#L117) |
| FilePreviewDialog | 由宿主传入 | 触发式/条件挂载 | [src/client/app/session/SessionAttachment.tsx:77](../../src/client/app/session/SessionAttachment.tsx#L77) |
| Modal | "目标项目已有草稿" | {!!projectConflict} | [src/client/app/session/SessionComposerAdapter.tsx:1037](../../src/client/app/session/SessionComposerAdapter.tsx#L1037) |
| lifecycleModal.confirm | '归档当前会话？' | 触发式/条件挂载 | [src/client/app/session/SessionPage.tsx:1064](../../src/client/app/session/SessionPage.tsx#L1064) |
| SessionProjectDialog | 由宿主传入 | 触发式/条件挂载 | [src/client/app/session/SessionPage.tsx:1232](../../src/client/app/session/SessionPage.tsx#L1232) |
| Modal | "回到此检查点？" | {!!recoveryRequest} | [src/client/app/session/SessionPage.tsx:1370](../../src/client/app/session/SessionPage.tsx#L1370) |
| Modal | "重命名会话" | {editingTitle} | [src/client/app/session/SessionPage.tsx:1413](../../src/client/app/session/SessionPage.tsx#L1413) |
| Modal | "保存会话摘要" | {summaryRange !== null} | [src/client/app/session/SessionPage.tsx:1449](../../src/client/app/session/SessionPage.tsx#L1449) |
| RenameSessionDialog | 由宿主传入 | 触发式/条件挂载 | [src/client/app/session/SessionProjectMenu.tsx:109](../../src/client/app/session/SessionProjectMenu.tsx#L109) |
| SessionProjectDialog | 由宿主传入 | 触发式/条件挂载 | [src/client/app/session/SessionProjectMenu.tsx:111](../../src/client/app/session/SessionProjectMenu.tsx#L111) |
| Modal | {remove ? '移出项目' : session.projectId ? '移动到其他项目' : '添加到项目'} | {!creating} | [src/client/app/session/SessionProjectMenu.tsx:171](../../src/client/app/session/SessionProjectMenu.tsx#L171) |
| CreateProjectDialog | 由宿主传入 | {creating} | [src/client/app/session/SessionProjectMenu.tsx:261](../../src/client/app/session/SessionProjectMenu.tsx#L261) |
| Modal | "重命名会话" | true | [src/client/app/session/SessionProjectMenu.tsx:306](../../src/client/app/session/SessionProjectMenu.tsx#L306) |
| Modal | {file.name} | {open} | [src/client/app/session/zcode/ToolFileLink.tsx:55](../../src/client/app/session/zcode/ToolFileLink.tsx#L55) |
| Popover | 由宿主传入 | {openDropdown === 'account'} | [src/client/app/shells/AppLayout.tsx:492](../../src/client/app/shells/AppLayout.tsx#L492) |
| Popover | 由宿主传入 | {openDropdown === 'account'} | [src/client/app/shells/AppLayout.tsx:582](../../src/client/app/shells/AppLayout.tsx#L582) |
| Drawer | "平台菜单" | {sandboxMenuOpen} | [src/client/app/shells/AppLayout.tsx:627](../../src/client/app/shells/AppLayout.tsx#L627) |
| Modal | {appSiteConfig.header.signOut} | {logoutConfirmOpen} | [src/client/app/shells/AppLayout.tsx:721](../../src/client/app/shells/AppLayout.tsx#L721) |
| Modal | 由宿主传入 | {open} | [src/client/app/shells/AppSearch.tsx:167](../../src/client/app/shells/AppSearch.tsx#L167) |
| AgentFullAccessConfirmation | 由宿主传入 | 触发式/条件挂载 | [src/client/app/shells/CollaborationDefaultsSettings.tsx:484](../../src/client/app/shells/CollaborationDefaultsSettings.tsx#L484) |
| ConfirmActionButton | "退出当前账号？" | 触发式/条件挂载 | [src/client/app/shells/CollaborationDefaultsSettings.tsx:629](../../src/client/app/shells/CollaborationDefaultsSettings.tsx#L629) |
| modal.confirm | `关闭${item.application.name}？` | 触发式/条件挂载 | [src/client/app/workspace/DesktopWorkspace.tsx:320](../../src/client/app/workspace/DesktopWorkspace.tsx#L320) |
| Modal | "应用" | {switcherOpen} | [src/client/app/workspace/DesktopWorkspace.tsx:641](../../src/client/app/workspace/DesktopWorkspace.tsx#L641) |
| Modal | {failed ? '无法渲染' : entry.name} | true | [src/client/app/workspace/FilePreviewDialog.tsx:21](../../src/client/app/workspace/FilePreviewDialog.tsx#L21) |
| Modal | { dialog?.action === 'delete' ? '删除所选项目' : dialog?.action === 'rename' ? '重命名' : dialog?.action === 'create-file' ? '新建文件' : '新建文件夹' } | {Boolean(dialog)} | [src/client/app/workspace/FileSystemExplorer.tsx:488](../../src/client/app/workspace/FileSystemExplorer.tsx#L488) |
| FilePreviewDialog | 由宿主传入 | 触发式/条件挂载 | [src/client/app/workspace/PersonalFilesBrowser.tsx:192](../../src/client/app/workspace/PersonalFilesBrowser.tsx#L192) |
| modal.confirm | '放弃未保存的文件修改？' | 触发式/条件挂载 | [src/client/app/workspace/ProjectFileEditor.tsx:53](../../src/client/app/workspace/ProjectFileEditor.tsx#L53) |
| Modal | {t('brandingPage.unsavedLeave')} | {blocker.state === 'blocked'} | [src/client/admin/pages/center/BrandingPage.tsx:194](../../src/client/admin/pages/center/BrandingPage.tsx#L194) |
| Popconfirm | {t('brandingPage.resetConfirmTitle')} | 触发式/条件挂载 | [src/client/admin/pages/center/BrandingPage.tsx:386](../../src/client/admin/pages/center/BrandingPage.tsx#L386) |
| modal.confirm | t('loginHostDetailPage.unsavedTitle') | 触发式/条件挂载 | [src/client/admin/pages/center/LoginHostBasicDrawer.tsx:57](../../src/client/admin/pages/center/LoginHostBasicDrawer.tsx#L57) |
| Drawer | {host ? `${host.displayName} · ${t('loginHostsPage.basicInfoTitle')}` : ''} | {open} | [src/client/admin/pages/center/LoginHostBasicDrawer.tsx:90](../../src/client/admin/pages/center/LoginHostBasicDrawer.tsx#L90) |
| modal.confirm | t('loginHostDetailPage.unsavedTitle') | 触发式/条件挂载 | [src/client/admin/pages/center/LoginHostOAuthDrawer.tsx:106](../../src/client/admin/pages/center/LoginHostOAuthDrawer.tsx#L106) |
| Drawer | {host ? `${host.displayName} · ${t('loginHostsPage.oauthTitle')}` : ''} | {open} | [src/client/admin/pages/center/LoginHostOAuthDrawer.tsx:117](../../src/client/admin/pages/center/LoginHostOAuthDrawer.tsx#L117) |
| ModalForm | {t('loginHostsPage.createTitle')} | {createOpen} | [src/client/admin/pages/center/LoginHostsPage.tsx:169](../../src/client/admin/pages/center/LoginHostsPage.tsx#L169) |
| LoginHostBasicDrawer | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/center/LoginHostsPage.tsx:201](../../src/client/admin/pages/center/LoginHostsPage.tsx#L201) |
| LoginHostOAuthDrawer | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/center/LoginHostsPage.tsx:202](../../src/client/admin/pages/center/LoginHostsPage.tsx#L202) |
| AuditDetailDrawer | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/center/PlatformAuditPage.tsx:176](../../src/client/admin/pages/center/PlatformAuditPage.tsx#L176) |
| Drawer | "风险详情" | {Boolean(activeRisk)} | [src/client/admin/pages/center/RiskTodoPage.tsx:843](../../src/client/admin/pages/center/RiskTodoPage.tsx#L843) |
| Modal | "分派风险" | {Boolean(assigningRisk)} | [src/client/admin/pages/center/RiskTodoPage.tsx:874](../../src/client/admin/pages/center/RiskTodoPage.tsx#L874) |
| Modal | "关闭风险" | {Boolean(closingRisk)} | [src/client/admin/pages/center/RiskTodoPage.tsx:897](../../src/client/admin/pages/center/RiskTodoPage.tsx#L897) |
| TenantGovernanceDrawer | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/center/TenantsPage.tsx:644](../../src/client/admin/pages/center/TenantsPage.tsx#L644) |
| Modal | "新增租户" | {createOpen} | [src/client/admin/pages/center/TenantsPage.tsx:653](../../src/client/admin/pages/center/TenantsPage.tsx#L653) |
| Modal | "编辑租户名称" | {Boolean(editTenant)} | [src/client/admin/pages/center/TenantsPage.tsx:677](../../src/client/admin/pages/center/TenantsPage.tsx#L677) |
| Modal | {`调整配额${quotaTenant ? `：${quotaTenant.name}` : ''}`} | {Boolean(quotaTenant)} | [src/client/admin/pages/center/TenantsPage.tsx:698](../../src/client/admin/pages/center/TenantsPage.tsx#L698) |
| ModalFormSection | "容量边界" | 触发式/条件挂载 | [src/client/admin/pages/center/TenantsPage.tsx:720](../../src/client/admin/pages/center/TenantsPage.tsx#L720) |
| ModalFormSection | "结算周期与预算" | 触发式/条件挂载 | [src/client/admin/pages/center/TenantsPage.tsx:743](../../src/client/admin/pages/center/TenantsPage.tsx#L743) |
| ModalFormSection | "审计确认" | 触发式/条件挂载 | [src/client/admin/pages/center/TenantsPage.tsx:776](../../src/client/admin/pages/center/TenantsPage.tsx#L776) |
| Modal | {`冻结租户${freezeTenant ? `：${freezeTenant.name}` : ''}`} | {Boolean(freezeTenant)} | [src/client/admin/pages/center/TenantsPage.tsx:804](../../src/client/admin/pages/center/TenantsPage.tsx#L804) |
| Drawer | "租户详情" | {Boolean(tenant)} | [src/client/admin/pages/center/TenantsPage.tsx:1126](../../src/client/admin/pages/center/TenantsPage.tsx#L1126) |
| ConfirmActionButton | "退出当前账号并重新登录？" | 触发式/条件挂载 | [src/client/admin/pages/forbidden/ForbiddenPage.tsx:27](../../src/client/admin/pages/forbidden/ForbiddenPage.tsx#L27) |
| Modal | {state?.title} | {Boolean(state)} | [src/client/admin/pages/ops/OpsGovernancePages.tsx:462](../../src/client/admin/pages/ops/OpsGovernancePages.tsx#L462) |
| Drawer | "运行时详情" | {Boolean(selected)} | [src/client/admin/pages/ops/OpsGovernancePages.tsx:804](../../src/client/admin/pages/ops/OpsGovernancePages.tsx#L804) |
| OpsActionModal | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/ops/OpsGovernancePages.tsx:860](../../src/client/admin/pages/ops/OpsGovernancePages.tsx#L860) |
| OpsActionModal | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/ops/OpsGovernancePages.tsx:1076](../../src/client/admin/pages/ops/OpsGovernancePages.tsx#L1076) |
| CloseAlertModal | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/ops/OpsGovernancePages.tsx:1352](../../src/client/admin/pages/ops/OpsGovernancePages.tsx#L1352) |
| Drawer | "事件详情" | {Boolean(selected)} | [src/client/admin/pages/ops/OpsGovernancePages.tsx:1613](../../src/client/admin/pages/ops/OpsGovernancePages.tsx#L1613) |
| OpsActionModal | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/ops/OpsGovernancePages.tsx:1672](../../src/client/admin/pages/ops/OpsGovernancePages.tsx#L1672) |
| Modal | "关闭告警" | {Boolean(alert)} | [src/client/admin/pages/ops/OpsGovernancePages.tsx:1709](../../src/client/admin/pages/ops/OpsGovernancePages.tsx#L1709) |
| Drawer | "Sandbox 详情" | {Boolean(selected)} | [src/client/admin/pages/ops/SandboxGovernancePages.tsx:179](../../src/client/admin/pages/ops/SandboxGovernancePages.tsx#L179) |
| Modal | {chart ? `${chart.title} · 过去 ${range.label}` : ''} | {open && Boolean(chart)} | [src/client/admin/pages/ops/instances/InstanceMonitorCharts.tsx:167](../../src/client/admin/pages/ops/instances/InstanceMonitorCharts.tsx#L167) |
| ChartModal | 由宿主传入 | {Boolean(enlarged)} | [src/client/admin/pages/ops/instances/InstanceMonitorCharts.tsx:253](../../src/client/admin/pages/ops/instances/InstanceMonitorCharts.tsx#L253) |
| Modal | {state?.title} | {Boolean(state)} | [src/client/admin/pages/ops/instances/InstancesRuntimePage.tsx:83](../../src/client/admin/pages/ops/instances/InstancesRuntimePage.tsx#L83) |
| OpsActionModal | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/ops/instances/InstancesRuntimePage.tsx:206](../../src/client/admin/pages/ops/instances/InstancesRuntimePage.tsx#L206) |
| Modal | {chart ? chart.title : ''} | {open && Boolean(chart)} | [src/client/admin/pages/ops/services/ServiceCharts.tsx:143](../../src/client/admin/pages/ops/services/ServiceCharts.tsx#L143) |
| ChartModal | 由宿主传入 | {Boolean(enlarged)} | [src/client/admin/pages/ops/services/ServiceCharts.tsx:393](../../src/client/admin/pages/ops/services/ServiceCharts.tsx#L393) |
| Drawer | "审计详情" | {Boolean(entry)} | [src/client/admin/pages/shared/AuditDetailDrawer.tsx:15](../../src/client/admin/pages/shared/AuditDetailDrawer.tsx#L15) |
| Drawer | {`${grantAgent?.name \|\| '智能体'} · 授权与升级`} | {Boolean(grantAgentId)} | [src/client/admin/pages/tenant/AgentCenterPage.tsx:317](../../src/client/admin/pages/tenant/AgentCenterPage.tsx#L317) |
| Modal | "新建智能体" | {createOpen} | [src/client/admin/pages/tenant/AgentCenterPage.tsx:339](../../src/client/admin/pages/tenant/AgentCenterPage.tsx#L339) |
| AuditDetailDrawer | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/tenant/AuditPage.tsx:84](../../src/client/admin/pages/tenant/AuditPage.tsx#L84) |
| Popconfirm | "停用此插件？" | 触发式/条件挂载 | [src/client/admin/pages/tenant/CordisInstallationControls.tsx:152](../../src/client/admin/pages/tenant/CordisInstallationControls.tsx#L152) |
| Popconfirm | "卸载此插件？" | 触发式/条件挂载 | [src/client/admin/pages/tenant/CordisInstallationControls.tsx:161](../../src/client/admin/pages/tenant/CordisInstallationControls.tsx#L161) |
| Drawer | {`${plugin.name} · 租户配置`} | {open} | [src/client/admin/pages/tenant/CordisInstallationControls.tsx:171](../../src/client/admin/pages/tenant/CordisInstallationControls.tsx#L171) |
| Popconfirm | "切换插件版本？" | 触发式/条件挂载 | [src/client/admin/pages/tenant/CordisInstallationControls.tsx:194](../../src/client/admin/pages/tenant/CordisInstallationControls.tsx#L194) |
| Modal | "导入 插件包" | {open} | [src/client/admin/pages/tenant/CordisInstallationControls.tsx:281](../../src/client/admin/pages/tenant/CordisInstallationControls.tsx#L281) |
| ModalForm | {t( editingSetting.corpId?.trim() ? 'settings.enterprise.providerEditTitle' : 'settings.enterprise.providerBindTitle', { provider: editingMe | true | [src/client/admin/pages/tenant/EnterpriseIntegrationPage.tsx:91](../../src/client/admin/pages/tenant/EnterpriseIntegrationPage.tsx#L91) |
| modal.confirm | t('settings.enterprise.unbindConfirmTitle', { provider: meta.shortName }) | 触发式/条件挂载 | [src/client/admin/pages/tenant/EnterpriseIntegrationPage.tsx:173](../../src/client/admin/pages/tenant/EnterpriseIntegrationPage.tsx#L173) |
| ModalForm | {t('settings.enterprise.emailDomainsTitle')} | {editing} | [src/client/admin/pages/tenant/EnterpriseIntegrationPage.tsx:276](../../src/client/admin/pages/tenant/EnterpriseIntegrationPage.tsx#L276) |
| LoginEventDrawer | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/tenant/LoginEventsPage.tsx:287](../../src/client/admin/pages/tenant/LoginEventsPage.tsx#L287) |
| Drawer | "登录详情" | {Boolean(event)} | [src/client/admin/pages/tenant/LoginEventsPage.tsx:294](../../src/client/admin/pages/tenant/LoginEventsPage.tsx#L294) |
| Modal | {editModalTitle} | {Boolean(editSection)} | [src/client/admin/pages/tenant/ModelDetailPage.tsx:822](../../src/client/admin/pages/tenant/ModelDetailPage.tsx#L822) |
| Modal | "编辑渠道模型" | {catalogModal.open} | [src/client/admin/pages/tenant/ModelsPage.tsx:1101](../../src/client/admin/pages/tenant/ModelsPage.tsx#L1101) |
| Popover | "价格详情" | 触发式/条件挂载 | [src/client/admin/pages/tenant/ModelsPage.tsx:1360](../../src/client/admin/pages/tenant/ModelsPage.tsx#L1360) |
| Drawer | "添加插件" | {installOpen} | [src/client/admin/pages/tenant/PluginLifecycleSurface.tsx:162](../../src/client/admin/pages/tenant/PluginLifecycleSurface.tsx#L162) |
| Drawer | "插件详情" | {selectedRemote === item.operationHandle} | [src/client/admin/pages/tenant/PluginLifecycleSurface.tsx:244](../../src/client/admin/pages/tenant/PluginLifecycleSurface.tsx#L244) |
| Popconfirm | "只撤销本地绑定，不会关闭对方服务" | 触发式/条件挂载 | [src/client/admin/pages/tenant/PluginLifecycleSurface.tsx:268](../../src/client/admin/pages/tenant/PluginLifecycleSurface.tsx#L268) |
| Drawer | "插件详情" | {selectedInstallation === plugin.installationHandle} | [src/client/admin/pages/tenant/PluginLifecycleSurface.tsx:304](../../src/client/admin/pages/tenant/PluginLifecycleSurface.tsx#L304) |
| Popconfirm | "撤销插件激活？" | 触发式/条件挂载 | [src/client/admin/pages/tenant/PluginLifecycleSurface.tsx:405](../../src/client/admin/pages/tenant/PluginLifecycleSurface.tsx#L405) |
| Popconfirm | "退役插件安装？" | 触发式/条件挂载 | [src/client/admin/pages/tenant/PluginLifecycleSurface.tsx:427](../../src/client/admin/pages/tenant/PluginLifecycleSurface.tsx#L427) |
| Drawer | {`${plugin.displayName} · 租户配置`} | {Boolean(configuringPluginKey)} | [src/client/admin/pages/tenant/PluginLifecycleSurface.tsx:484](../../src/client/admin/pages/tenant/PluginLifecycleSurface.tsx#L484) |
| DrawerForm | {editor.mode === 'create' ? '新增供应商' : '供应商详情'} | {drawerOpen} | [src/client/admin/pages/tenant/ProvidersPage.tsx:635](../../src/client/admin/pages/tenant/ProvidersPage.tsx#L635) |
| ModelListCheckModal | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/tenant/ProvidersPage.tsx:742](../../src/client/admin/pages/tenant/ProvidersPage.tsx#L742) |
| Drawer | {provider ? `${provider.name} · 模型列表检测` : '模型列表检测'} | {Boolean(provider)} | [src/client/admin/pages/tenant/ProvidersPage.tsx:1221](../../src/client/admin/pages/tenant/ProvidersPage.tsx#L1221) |
| Drawer | {skill ? `${skill.name} · 技能` : '技能'} | {Boolean(skill)} | [src/client/admin/pages/tenant/SkillDrawer.tsx:101](../../src/client/admin/pages/tenant/SkillDrawer.tsx#L101) |
| SkillRevisionEditorModal | 由宿主传入 | {editorOpen} | [src/client/admin/pages/tenant/SkillDrawer.tsx:218](../../src/client/admin/pages/tenant/SkillDrawer.tsx#L218) |
| Modal | "停用技能内容" | {revokeOpen} | [src/client/admin/pages/tenant/SkillDrawer.tsx:224](../../src/client/admin/pages/tenant/SkillDrawer.tsx#L224) |
| Modal | {assetPreview ? `资产正文 · ${assetPreview.path}` : '资产正文'} | {Boolean(assetPreview)} | [src/client/admin/pages/tenant/SkillDrawer.tsx:246](../../src/client/admin/pages/tenant/SkillDrawer.tsx#L246) |
| Modal | {skill ? `编辑技能 · ${skill.name}` : '编辑技能'} | {open} | [src/client/admin/pages/tenant/SkillRevisionEditorModal.tsx:204](../../src/client/admin/pages/tenant/SkillRevisionEditorModal.tsx#L204) |
| ConfirmActionButton | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/tenant/SkillRevisionEditorModal.tsx:403](../../src/client/admin/pages/tenant/SkillRevisionEditorModal.tsx#L403) |
| Modal | "新建技能" | {createOpen} | [src/client/admin/pages/tenant/SkillsPage.tsx:154](../../src/client/admin/pages/tenant/SkillsPage.tsx#L154) |
| SkillDrawer | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/tenant/SkillsPage.tsx:197](../../src/client/admin/pages/tenant/SkillsPage.tsx#L197) |
| OpenSkillImportDrawer | 由宿主传入 | {importOpen} | [src/client/admin/pages/tenant/SkillsPage.tsx:198](../../src/client/admin/pages/tenant/SkillsPage.tsx#L198) |
| Modal | {editing ? '编辑标签' : templateTag ? '复制标签' : '新增标签'} | {modalOpen} | [src/client/admin/pages/tenant/TagsPage.tsx:473](../../src/client/admin/pages/tenant/TagsPage.tsx#L473) |
| Drawer | { drawerTeam ? ( <Space className="tenant-team-detail-drawer-title" size={8} wrap> <Typography.Text strong>{drawerTeam.name}</Typography.Tex | {Boolean(drawerTeam)} | [src/client/admin/pages/tenant/TeamsPage.tsx:888](../../src/client/admin/pages/tenant/TeamsPage.tsx#L888) |
| Drawer | { usageMember ? ( <Space className="tenant-team-detail-drawer-title" size={8} wrap> <Typography.Text strong>{usageMember.displayName}</Typog | {Boolean(usageMember)} | [src/client/admin/pages/tenant/TeamsPage.tsx:951](../../src/client/admin/pages/tenant/TeamsPage.tsx#L951) |
| MemberUsageDrawerPanel | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/tenant/TeamsPage.tsx:971](../../src/client/admin/pages/tenant/TeamsPage.tsx#L971) |
| OrgSyncDrawer | 由宿主传入 | {orgSyncOpen} | [src/client/admin/pages/tenant/TeamsPage.tsx:979](../../src/client/admin/pages/tenant/TeamsPage.tsx#L979) |
| ModalForm | { renamingTeam ? `修改团队名称：${formatTeamPath(teams, renamingTeam)}` : '修改团队名称' } | {renameOpen} | [src/client/admin/pages/tenant/TeamsPage.tsx:989](../../src/client/admin/pages/tenant/TeamsPage.tsx#L989) |
| ModalForm | { editingTeam && editingQuotaScope ? editingQuotaScope === 'team' ? `编辑团队额度：${formatTeamPath(teams, editingTeam)}` : `编辑成员默认额度：${formatTeamP | {editorOpen} | [src/client/admin/pages/tenant/TeamsPage.tsx:1031](../../src/client/admin/pages/tenant/TeamsPage.tsx#L1031) |
| ModalForm | {transferringMember ? `设置主部门：${transferringMember.displayName}` : '设置主部门'} | {Boolean(transferringMember)} | [src/client/admin/pages/tenant/TeamsPage.tsx:1165](../../src/client/admin/pages/tenant/TeamsPage.tsx#L1165) |
| ModalForm | { editingQuotaMember ? `编辑成员额度：${editingQuotaMember.displayName}` : '编辑成员额度' } | {Boolean(editingQuotaMember)} | [src/client/admin/pages/tenant/TeamsPage.tsx:1269](../../src/client/admin/pages/tenant/TeamsPage.tsx#L1269) |
| Popover | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/tenant/TeamsPage.tsx:1489](../../src/client/admin/pages/tenant/TeamsPage.tsx#L1489) |
| CreateUserModal | 由宿主传入 | {createOpen} | [src/client/admin/pages/tenant/UserManagementPage.tsx:432](../../src/client/admin/pages/tenant/UserManagementPage.tsx#L432) |
| UserDetailDrawer | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/tenant/UserManagementPage.tsx:439](../../src/client/admin/pages/tenant/UserManagementPage.tsx#L439) |
| Modal | "创建用户" | {open} | [src/client/admin/pages/tenant/UserManagementPage.tsx:463](../../src/client/admin/pages/tenant/UserManagementPage.tsx#L463) |
| Drawer | "用户详情" | {Boolean(user)} | [src/client/admin/pages/tenant/UserManagementPage.tsx:621](../../src/client/admin/pages/tenant/UserManagementPage.tsx#L621) |
| Modal | "裁决不确定的外部效果" | {Boolean(executionId)} | [src/client/admin/pages/tenant/agents/AgentObservabilityPage.tsx:138](../../src/client/admin/pages/tenant/agents/AgentObservabilityPage.tsx#L138) |
| UnknownEffectResolutionModal | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/tenant/agents/AgentObservabilityPage.tsx:437](../../src/client/admin/pages/tenant/agents/AgentObservabilityPage.tsx#L437) |
| WorkflowCreateModal | 由宿主传入 | {searchParams.get('create') === 'workflow'} | [src/client/admin/pages/tenant/agents/WorkflowListPage.tsx:263](../../src/client/admin/pages/tenant/agents/WorkflowListPage.tsx#L263) |
| Modal | "导入工作流" | {importOpen} | [src/client/admin/pages/tenant/agents/WorkflowListPage.tsx:274](../../src/client/admin/pages/tenant/agents/WorkflowListPage.tsx#L274) |
| Popconfirm | "删除这个关联文件？" | 触发式/条件挂载 | [src/client/admin/pages/tenant/agents/components/OciConfigInjectionWorkspace.tsx:675](../../src/client/admin/pages/tenant/agents/components/OciConfigInjectionWorkspace.tsx#L675) |
| Modal | {createModalTitle(createPhase)} | {Boolean(createPhase)} | [src/client/admin/pages/tenant/agents/components/OciConfigInjectionWorkspace.tsx:703](../../src/client/admin/pages/tenant/agents/components/OciConfigInjectionWorkspace.tsx#L703) |
| Modal | "全屏编辑" | true | [src/client/admin/pages/tenant/agents/components/OciConfigInjectionWorkspace.tsx:870](../../src/client/admin/pages/tenant/agents/components/OciConfigInjectionWorkspace.tsx#L870) |
| Modal | "新增变量" | {variableModalOpen} | [src/client/admin/pages/tenant/agents/components/OciConfigInjectionWorkspace.tsx:1104](../../src/client/admin/pages/tenant/agents/components/OciConfigInjectionWorkspace.tsx#L1104) |
| Drawer | "解析详情" | {detailOpen} | [src/client/admin/pages/tenant/agents/components/OciImageSelectionStep.tsx:516](../../src/client/admin/pages/tenant/agents/components/OciImageSelectionStep.tsx#L516) |
| Modal | {fileEditor?.index === undefined ? '添加配置文件' : '编辑配置文件'} | {Boolean(fileEditor)} | [src/client/admin/pages/tenant/agents/components/OciInjectionContractWorkspace.tsx:464](../../src/client/admin/pages/tenant/agents/components/OciInjectionContractWorkspace.tsx#L464) |
| ConfirmActionButton | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/tenant/agents/components/OciInjectionContractWorkspace.tsx:476](../../src/client/admin/pages/tenant/agents/components/OciInjectionContractWorkspace.tsx#L476) |
| ConfirmActionButton | {`删除环境变量 ${index + 1}`} | 触发式/条件挂载 | [src/client/admin/pages/tenant/agents/components/OciRuntimeDefinitionEditor.tsx:913](../../src/client/admin/pages/tenant/agents/components/OciRuntimeDefinitionEditor.tsx#L913) |
| ConfirmActionButton | {`删除安装参数 ${index + 1}`} | 触发式/条件挂载 | [src/client/admin/pages/tenant/agents/components/OciRuntimeDefinitionEditor.tsx:1025](../../src/client/admin/pages/tenant/agents/components/OciRuntimeDefinitionEditor.tsx#L1025) |
| Drawer | "发布工作流" | {open} | [src/client/admin/pages/tenant/agents/components/ReleaseDrawer.tsx:128](../../src/client/admin/pages/tenant/agents/components/ReleaseDrawer.tsx#L128) |
| ConfirmActionButton | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/tenant/agents/components/SandboxManifestDeclarationTab.tsx:353](../../src/client/admin/pages/tenant/agents/components/SandboxManifestDeclarationTab.tsx#L353) |
| ConfirmActionButton | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/tenant/agents/components/SandboxManifestDeclarationTab.tsx:548](../../src/client/admin/pages/tenant/agents/components/SandboxManifestDeclarationTab.tsx#L548) |
| ConfirmActionButton | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/tenant/agents/components/SandboxManifestDeclarationTab.tsx:666](../../src/client/admin/pages/tenant/agents/components/SandboxManifestDeclarationTab.tsx#L666) |
| ConfirmActionButton | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/tenant/agents/components/SandboxManifestDeclarationTab.tsx:837](../../src/client/admin/pages/tenant/agents/components/SandboxManifestDeclarationTab.tsx#L837) |
| ConfirmActionButton | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/tenant/agents/components/SandboxManifestDeclarationTab.tsx:878](../../src/client/admin/pages/tenant/agents/components/SandboxManifestDeclarationTab.tsx#L878) |
| ConfirmActionButton | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/tenant/agents/components/SandboxManifestEnvironmentTab.tsx:221](../../src/client/admin/pages/tenant/agents/components/SandboxManifestEnvironmentTab.tsx#L221) |
| modal.confirm | '升级到发布' | 触发式/条件挂载 | [src/client/admin/pages/tenant/agents/components/SandboxManifestGrantsTab.tsx:77](../../src/client/admin/pages/tenant/agents/components/SandboxManifestGrantsTab.tsx#L77) |
| ConfirmActionButton | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/tenant/agents/components/SandboxManifestImageTab.tsx:524](../../src/client/admin/pages/tenant/agents/components/SandboxManifestImageTab.tsx#L524) |
| Drawer | "运行包清单预览" | {open} | [src/client/admin/pages/tenant/agents/components/SandboxManifestPreviewDrawer.tsx:56](../../src/client/admin/pages/tenant/agents/components/SandboxManifestPreviewDrawer.tsx#L56) |
| ConfirmActionButton | 由宿主传入 | 触发式/条件挂载 | [src/client/admin/pages/tenant/agents/components/SandboxRuntimeWorkspacePanel.tsx:244](../../src/client/admin/pages/tenant/agents/components/SandboxRuntimeWorkspacePanel.tsx#L244) |
| Popconfirm | "发送事件并继续？" | 触发式/条件挂载 | [src/client/admin/pages/tenant/agents/components/WorkflowPendingActions.tsx:261](../../src/client/admin/pages/tenant/agents/components/WorkflowPendingActions.tsx#L261) |
| Popconfirm | "拒绝这次执行？" | 触发式/条件挂载 | [src/client/admin/pages/tenant/agents/components/WorkflowPendingActions.tsx:308](../../src/client/admin/pages/tenant/agents/components/WorkflowPendingActions.tsx#L308) |
| Popconfirm | "通过并继续执行？" | 触发式/条件挂载 | [src/client/admin/pages/tenant/agents/components/WorkflowPendingActions.tsx:320](../../src/client/admin/pages/tenant/agents/components/WorkflowPendingActions.tsx#L320) |
| Drawer | {t('settings.enterprise.orgSyncTitle')} | {open} | [src/client/admin/pages/tenant/teams/OrgSyncDrawer.tsx:80](../../src/client/admin/pages/tenant/teams/OrgSyncDrawer.tsx#L80) |
| modal.confirm | t('settings.enterprise.orgReplaceConfirmTitle') | 触发式/条件挂载 | [src/client/admin/pages/tenant/teams/OrgSyncDrawer.tsx:233](../../src/client/admin/pages/tenant/teams/OrgSyncDrawer.tsx#L233) |
| Popconfirm | "从团队模型池移除该模型？" | 触发式/条件挂载 | [src/client/admin/pages/tenant/teams/TeamModelsPanel.tsx:260](../../src/client/admin/pages/tenant/teams/TeamModelsPanel.tsx#L260) |
| Modal | "从全局模型池挑选模型" | {pickerOpen} | [src/client/admin/pages/tenant/teams/TeamModelsPanel.tsx:284](../../src/client/admin/pages/tenant/teams/TeamModelsPanel.tsx#L284) |
| Modal | {t('auth.logout')} | {logoutConfirmOpen} | [src/client/admin/shells/SidebarAccountMenu.tsx:179](../../src/client/admin/shells/SidebarAccountMenu.tsx#L179) |
| Modal | {label} | {open} | [src/client/shared/agent/AgentMessageContent.tsx:769](../../src/client/shared/agent/AgentMessageContent.tsx#L769) |
| Popover | 由宿主传入 | {open} | [src/client/shared/agent/OfficeAnnotationChrome.tsx:84](../../src/client/shared/agent/OfficeAnnotationChrome.tsx#L84) |
| ConfirmActionButton | "删除批注" | 触发式/条件挂载 | [src/client/shared/agent/OfficeAnnotationChrome.tsx:133](../../src/client/shared/agent/OfficeAnnotationChrome.tsx#L133) |
| Popover | 由宿主传入 | {open} | [src/client/shared/agent/OfficeChartComposer.tsx:103](../../src/client/shared/agent/OfficeChartComposer.tsx#L103) |
| ConfirmActionButton | {`删除系列 ${index + 1}？`} | 触发式/条件挂载 | [src/client/shared/agent/OfficeChartComposer.tsx:182](../../src/client/shared/agent/OfficeChartComposer.tsx#L182) |
| Popover | "修改详情" | 触发式/条件挂载 | [src/client/shared/agent/OfficeDocumentEditor.tsx:206](../../src/client/shared/agent/OfficeDocumentEditor.tsx#L206) |
| modal.confirm | '移除过期的 AI 建议？' | 触发式/条件挂载 | [src/client/shared/agent/OfficeDocumentEditor.tsx:808](../../src/client/shared/agent/OfficeDocumentEditor.tsx#L808) |
| OfficeSlideShow | 由宿主传入 | 触发式/条件挂载 | [src/client/shared/agent/OfficeDocumentEditor.tsx:1155](../../src/client/shared/agent/OfficeDocumentEditor.tsx#L1155) |
| modal.confirm | `删除第 ${position + 1} 页？` | 触发式/条件挂载 | [src/client/shared/agent/OfficeDocumentEditor.tsx:1554](../../src/client/shared/agent/OfficeDocumentEditor.tsx#L1554) |
| Modal | {annotationEditor?.id ? '编辑修改批注' : '添加修改批注'} | {Boolean(annotationEditor)} | [src/client/shared/agent/OfficeDocumentEditor.tsx:1568](../../src/client/shared/agent/OfficeDocumentEditor.tsx#L1568) |
| Popover | 由宿主传入 | {open} | [src/client/shared/agent/OfficeInlineProposalReview.tsx:132](../../src/client/shared/agent/OfficeInlineProposalReview.tsx#L132) |
| Modal | "模板与生成大纲" | true | [src/client/shared/agent/OfficeOutlineEditor.tsx:117](../../src/client/shared/agent/OfficeOutlineEditor.tsx#L117) |
| ConfirmActionButton | {`移除大纲第 ${index + 1} 页`} | 触发式/条件挂载 | [src/client/shared/agent/OfficeOutlineEditor.tsx:172](../../src/client/shared/agent/OfficeOutlineEditor.tsx#L172) |
| ConfirmActionButton | 由宿主传入 | 触发式/条件挂载 | [src/client/shared/agent/OfficePdfEditor.tsx:314](../../src/client/shared/agent/OfficePdfEditor.tsx#L314) |
| ConfirmActionButton | 由宿主传入 | 触发式/条件挂载 | [src/client/shared/agent/OfficePdfEditor.tsx:563](../../src/client/shared/agent/OfficePdfEditor.tsx#L563) |
| ConfirmActionButton | "删除选中对象" | 触发式/条件挂载 | [src/client/shared/agent/OfficePptEditor.tsx:543](../../src/client/shared/agent/OfficePptEditor.tsx#L543) |
| ConfirmActionButton | "删除选中对象" | 触发式/条件挂载 | [src/client/shared/agent/OfficePptEditor.tsx:712](../../src/client/shared/agent/OfficePptEditor.tsx#L712) |
| Popover | 由宿主传入 | {annotationPanel?.elementId === item.elementId} | [src/client/shared/agent/OfficePptEditor.tsx:1031](../../src/client/shared/agent/OfficePptEditor.tsx#L1031) |
| ConfirmActionButton | "删除批注" | 触发式/条件挂载 | [src/client/shared/agent/OfficePptEditor.tsx:1110](../../src/client/shared/agent/OfficePptEditor.tsx#L1110) |
| Popover | "修改详情" | 触发式/条件挂载 | [src/client/shared/agent/OfficePreview.tsx:1122](../../src/client/shared/agent/OfficePreview.tsx#L1122) |
| Popover | 由宿主传入 | 触发式/条件挂载 | [src/client/shared/agent/OfficeStylePickers.tsx:173](../../src/client/shared/agent/OfficeStylePickers.tsx#L173) |
| Popover | 由宿主传入 | 触发式/条件挂载 | [src/client/shared/agent/OfficeStylePickers.tsx:540](../../src/client/shared/agent/OfficeStylePickers.tsx#L540) |
| Popover | 由宿主传入 | 触发式/条件挂载 | [src/client/shared/agent/OfficeStylePickers.tsx:795](../../src/client/shared/agent/OfficeStylePickers.tsx#L795) |
| modal.confirm | '放弃未保存的本地修改并载入最新版？' | 触发式/条件挂载 | [src/client/shared/agent/useOfficeSession.ts:617](../../src/client/shared/agent/useOfficeSession.ts#L617) |
| modal.confirm | '文档有未保存或尚未确认的修改，仍然关闭？' | 触发式/条件挂载 | [src/client/shared/agent/useOfficeSession.ts:722](../../src/client/shared/agent/useOfficeSession.ts#L722) |
| Modal | {existing ? '验证账号密码' : '设置账号密码'} | {open} | [src/client/shared/auth/AccountCredentialSetup.tsx:59](../../src/client/shared/auth/AccountCredentialSetup.tsx#L59) |
| modal.warning | t('auth.sessionExpired') | 触发式/条件挂载 | [src/client/shared/auth/AuthChallenge.tsx:71](../../src/client/shared/auth/AuthChallenge.tsx#L71) |
| LoginDialog | 由宿主传入 | {loginOpen} | [src/client/shared/auth/AuthChallenge.tsx:123](../../src/client/shared/auth/AuthChallenge.tsx#L123) |
| Modal | "登录" | {open} | [src/client/shared/auth/LoginDialog.tsx:15](../../src/client/shared/auth/LoginDialog.tsx#L15) |
| modal.confirm | '退出当前登录并返回？' | 触发式/条件挂载 | [src/client/shared/auth/LoginTransitionPage.tsx:130](../../src/client/shared/auth/LoginTransitionPage.tsx#L130) |
| Drawer | {title} | {open} | [src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx:250](../../src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx#L250) |
| Modal | {title} | {open} | [src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx:274](../../src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx#L274) |
| modal.confirm | '还有修改没有保存' | 触发式/条件挂载 | [src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx:1640](../../src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx#L1640) |
| modal.confirm | '恢复本地修改？' | 触发式/条件挂载 | [src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx:3031](../../src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx#L3031) |
| LazyDebugDrawer | 由宿主传入 | {debugOpen} | [src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx:3737](../../src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx#L3737) |
| Drawer | "节点组件" | {catalogOpen} | [src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx:3769](../../src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx#L3769) |
| WorkflowValidationModal | 由宿主传入 | true | [src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx:3785](../../src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx#L3785) |
| Drawer | {target.kind === 'agent' ? '配置智能体插件' : '配置工作流插件'} | {pluginComposerOpen} | [src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx:3794](../../src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx#L3794) |
| DeferredModalFallback | "发布智能体" | {releaseOpen} | [src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx:3820](../../src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx#L3820) |
| LazyPublishAgentModal | 由宿主传入 | {releaseOpen} | [src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx:3828](../../src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx#L3828) |
| DeferredDrawerFallback | "版本与发布" | {releaseOpen} | [src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx:3844](../../src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx#L3844) |
| LazyWorkflowReleaseDrawer | 由宿主传入 | {releaseOpen} | [src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx:3852](../../src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx#L3852) |
| Modal | "生成草稿建议" | {draftOpen} | [src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx:3861](../../src/client/shared/authoring/agentWorkflow/AgentWorkflowAuthoring.tsx#L3861) |
| AnchoredPanel | "选择下一个节点" | 触发式/条件挂载 | [src/client/shared/authoring/agentWorkflow/canvas/FlowgramConnectionPicker.tsx:53](../../src/client/shared/authoring/agentWorkflow/canvas/FlowgramConnectionPicker.tsx#L53) |
| Modal | "编辑提示词模板" | {largeEditorOpen} | [src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx:837](../../src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx#L837) |
| Modal | "编辑系统提示词" | {fullscreenOpen} | [src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx:1009](../../src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx#L1009) |
| ConfirmActionButton | {`删除聚合${index + 1}`} | 触发式/条件挂载 | [src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx:1850](../../src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx#L1850) |
| ConfirmActionButton | {`删除分组${index + 1}`} | 触发式/条件挂载 | [src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx:2018](../../src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx#L2018) |
| ConfirmActionButton | {`删除意图${index + 1}`} | 触发式/条件挂载 | [src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx:2098](../../src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx#L2098) |
| ConfirmActionButton | {`删除合并${index + 1}`} | 触发式/条件挂载 | [src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx:2306](../../src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx#L2306) |
| ConfirmActionButton | {`删除合并${index + 1}的来源${sourceIndex + 1}`} | 触发式/条件挂载 | [src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx:2361](../../src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx#L2361) |
| ConfirmActionButton | {`删除${item.name \|\| `分支${index + 1}`}`} | 触发式/条件挂载 | [src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx:4263](../../src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx#L4263) |
| ConfirmActionButton | {`删除配置${index + 1}`} | 触发式/条件挂载 | [src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx:4322](../../src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx#L4322) |
| ConfirmActionButton | {`删除输入${index + 1}`} | 触发式/条件挂载 | [src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx:4472](../../src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx#L4472) |
| ConfirmActionButton | {`删除输出${index + 1}`} | 触发式/条件挂载 | [src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx:5236](../../src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx#L5236) |
| Popconfirm | {`删除“${nodeTitle}”节点？`} | 触发式/条件挂载 | [src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeForm.tsx:189](../../src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeForm.tsx#L189) |
| Popover | 由宿主传入 | 触发式/条件挂载 | [src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeForm.tsx:294](../../src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeForm.tsx#L294) |
| AdaptiveFormPanel | {`${nodeTitle}节点配置`} | 触发式/条件挂载 | [src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeForm.tsx:329](../../src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeForm.tsx#L329) |
| VariableTreePopover | 由宿主传入 | {visible} | [src/client/shared/authoring/agentWorkflow/canvas/PromptVariableTree.tsx:217](../../src/client/shared/authoring/agentWorkflow/canvas/PromptVariableTree.tsx#L217) |
| ConfirmActionButton | "从当前配置移除连接器？" | 触发式/条件挂载 | [src/client/shared/authoring/agentWorkflow/components/ConnectorConfigRow.tsx:114](../../src/client/shared/authoring/agentWorkflow/components/ConnectorConfigRow.tsx#L114) |
| Drawer | "连接器账号" | {open} | [src/client/shared/authoring/agentWorkflow/components/ConnectorConfigRow.tsx:135](../../src/client/shared/authoring/agentWorkflow/components/ConnectorConfigRow.tsx#L135) |
| Popover | 由宿主传入 | {avatarPickerOpen && !disabled} | [src/client/shared/authoring/agentWorkflow/components/ConversationalConfigPanel.tsx:337](../../src/client/shared/authoring/agentWorkflow/components/ConversationalConfigPanel.tsx#L337) |
| Drawer | "调试" | {previewDrawerOpen} | [src/client/shared/authoring/agentWorkflow/components/ConversationalStudioLayout.tsx:38](../../src/client/shared/authoring/agentWorkflow/components/ConversationalStudioLayout.tsx#L38) |
| Drawer | "调试对话" | {open} | [src/client/shared/authoring/agentWorkflow/components/DebugDrawer.tsx:150](../../src/client/shared/authoring/agentWorkflow/components/DebugDrawer.tsx#L150) |
| ConfirmActionButton | "清空" | 触发式/条件挂载 | [src/client/shared/authoring/agentWorkflow/components/DebugDrawer.tsx:550](../../src/client/shared/authoring/agentWorkflow/components/DebugDrawer.tsx#L550) |
| WorkflowPickerDrawer | 由宿主传入 | {workflowPickerOpen} | [src/client/shared/authoring/agentWorkflow/components/PluginConfigSection.tsx:768](../../src/client/shared/authoring/agentWorkflow/components/PluginConfigSection.tsx#L768) |
| Drawer | { picker?.kind === 'plugin' ? pluginProtocol === 'mcp' ? 'MCP 工具' : '已安装插件' : picker?.source === 'market' ? '技能市场' : '自建技能' } | {Boolean(picker)} | [src/client/shared/authoring/agentWorkflow/components/PluginConfigSection.tsx:780](../../src/client/shared/authoring/agentWorkflow/components/PluginConfigSection.tsx#L780) |
| Drawer | "配置智能体插件" | {marketComposerOpen} | [src/client/shared/authoring/agentWorkflow/components/PluginConfigSection.tsx:857](../../src/client/shared/authoring/agentWorkflow/components/PluginConfigSection.tsx#L857) |
| Modal | "发布智能体" | {open} | [src/client/shared/authoring/agentWorkflow/components/PublishAgentModal.tsx:84](../../src/client/shared/authoring/agentWorkflow/components/PublishAgentModal.tsx#L84) |
| Modal | "新建工作流" | {open} | [src/client/shared/authoring/agentWorkflow/components/WorkflowCreateModal.tsx:70](../../src/client/shared/authoring/agentWorkflow/components/WorkflowCreateModal.tsx#L70) |
| Modal | "定位节点" | {open} | [src/client/shared/authoring/agentWorkflow/components/WorkflowNodeFinder.tsx:48](../../src/client/shared/authoring/agentWorkflow/components/WorkflowNodeFinder.tsx#L48) |
| Popconfirm | "发送事件并继续？" | 触发式/条件挂载 | [src/client/shared/authoring/agentWorkflow/components/WorkflowPendingActions.tsx:297](../../src/client/shared/authoring/agentWorkflow/components/WorkflowPendingActions.tsx#L297) |
| Popconfirm | "拒绝这次执行？" | 触发式/条件挂载 | [src/client/shared/authoring/agentWorkflow/components/WorkflowPendingActions.tsx:348](../../src/client/shared/authoring/agentWorkflow/components/WorkflowPendingActions.tsx#L348) |
| Popconfirm | "通过并继续执行？" | 触发式/条件挂载 | [src/client/shared/authoring/agentWorkflow/components/WorkflowPendingActions.tsx:360](../../src/client/shared/authoring/agentWorkflow/components/WorkflowPendingActions.tsx#L360) |
| Drawer | "添加工作流" | {open} | [src/client/shared/authoring/agentWorkflow/components/WorkflowPickerDrawer.tsx:134](../../src/client/shared/authoring/agentWorkflow/components/WorkflowPickerDrawer.tsx#L134) |
| Drawer | "发布工作流" | {open} | [src/client/shared/authoring/agentWorkflow/components/WorkflowReleaseDrawer.tsx:170](../../src/client/shared/authoring/agentWorkflow/components/WorkflowReleaseDrawer.tsx#L170) |
| Popconfirm | "撤销这个发布？" | 触发式/条件挂载 | [src/client/shared/authoring/agentWorkflow/components/WorkflowReleaseDrawer.tsx:286](../../src/client/shared/authoring/agentWorkflow/components/WorkflowReleaseDrawer.tsx#L286) |
| Modal | "校验结果" | {open} | [src/client/shared/authoring/agentWorkflow/components/WorkflowValidationModal.tsx:33](../../src/client/shared/authoring/agentWorkflow/components/WorkflowValidationModal.tsx#L33) |
| Modal | {selectedFromCatalog ? '插件详情' : '社区插件详情'} | {Boolean(selected)} | [src/client/shared/pluginMarket/EnterpriseCatalogSurface.tsx:467](../../src/client/shared/pluginMarket/EnterpriseCatalogSurface.tsx#L467) |
| PluginDetailDrawer | 由宿主传入 | 触发式/条件挂载 | [src/client/shared/pluginMarket/PluginCatalogSurface.tsx:297](../../src/client/shared/pluginMarket/PluginCatalogSurface.tsx#L297) |
| Drawer | {offer ? friendlyName(offer) : reference?.offerId} | {Boolean(reference)} | [src/client/shared/pluginMarket/PluginCatalogSurface.tsx:400](../../src/client/shared/pluginMarket/PluginCatalogSurface.tsx#L400) |
| Popconfirm | "停用当前配置？" | 触发式/条件挂载 | [src/client/shared/pluginMarket/PluginConfigurationForm.tsx:283](../../src/client/shared/pluginMarket/PluginConfigurationForm.tsx#L283) |
| Popconfirm | { configuration.configurationScope === 'tenant' ? '恢复插件默认配置？' : '删除当前配置？' } | 触发式/条件挂载 | [src/client/shared/pluginMarket/PluginConfigurationForm.tsx:300](../../src/client/shared/pluginMarket/PluginConfigurationForm.tsx#L300) |
| Modal | {t('auth.logout')} | {logoutConfirmOpen} | [src/client/shared/shell.tsx:347](../../src/client/shared/shell.tsx#L347) |
| Popover | 由宿主传入 | {open} | [src/client/shared/shell.tsx:365](../../src/client/shared/shell.tsx#L365) |
| Modal | {t('auth.logout')} | {logoutConfirmOpen} | [src/client/shared/shell.tsx:390](../../src/client/shared/shell.tsx#L390) |
| Modal | "统一的应用体验" | {open} | [src/client/shared/systemAppearance/SystemAppearancePreview.tsx:36](../../src/client/shared/systemAppearance/SystemAppearancePreview.tsx#L36) |
| Drawer | {title} | true | [src/client/components/advanced/AdaptiveFormPanel.tsx:23](../../src/client/components/advanced/AdaptiveFormPanel.tsx#L23) |
| Modal | "启用完全访问权限" | true | [src/client/components/advanced/AgentFullAccessConfirmation.tsx:17](../../src/client/components/advanced/AgentFullAccessConfirmation.tsx#L17) |
| Popover | 由宿主传入 | {openDraftActionId === item.id} | [src/client/components/advanced/AgentInputComposer.tsx:1541](../../src/client/components/advanced/AgentInputComposer.tsx#L1541) |
| Popover | 由宿主传入 | {permissionOpen} | [src/client/components/advanced/AgentInputComposer.tsx:2170](../../src/client/components/advanced/AgentInputComposer.tsx#L2170) |
| Popover | 由宿主传入 | {Boolean(pluginCapability) && pluginMenuOpen} | [src/client/components/advanced/AgentInputComposer.tsx:2293](../../src/client/components/advanced/AgentInputComposer.tsx#L2293) |
| Popover | 由宿主传入 | {modelMenuOpen} | [src/client/components/advanced/AgentInputComposer.tsx:2337](../../src/client/components/advanced/AgentInputComposer.tsx#L2337) |
| AgentFullAccessConfirmation | 由宿主传入 | 触发式/条件挂载 | [src/client/components/advanced/AgentInputComposer.tsx:2900](../../src/client/components/advanced/AgentInputComposer.tsx#L2900) |
| Modal | "语音输入不可用" | {voiceHelpOpen} | [src/client/components/advanced/AgentInputComposer.tsx:2905](../../src/client/components/advanced/AgentInputComposer.tsx#L2905) |
| Modal | "语音输入失败" | {voiceErrorOpen} | [src/client/components/advanced/AgentInputComposer.tsx:2932](../../src/client/components/advanced/AgentInputComposer.tsx#L2932) |
| Modal | {previewing?.name} | {Boolean(previewImage)} | [src/client/components/advanced/AgentInputComposer.tsx:3540](../../src/client/components/advanced/AgentInputComposer.tsx#L3540) |
| ConfirmActionButton | {locked ? `锁定：${lockedReason}` : '删除条目'} | 触发式/条件挂载 | [src/client/components/advanced/KeyValueEditor.tsx:405](../../src/client/components/advanced/KeyValueEditor.tsx#L405) |
| Modal | "从 .properties / .env 粘贴" | {pasteOpen} | [src/client/components/advanced/KeyValueEditor.tsx:474](../../src/client/components/advanced/KeyValueEditor.tsx#L474) |
| ConfirmActionButton | {`删除价格分段 ${index + 1}`} | 触发式/条件挂载 | [src/client/components/advanced/ModelCatalogForm.tsx:513](../../src/client/components/advanced/ModelCatalogForm.tsx#L513) |
| Drawer | "导入开源技能" | {open} | [src/client/components/advanced/OpenSkillImportDrawer.tsx:170](../../src/client/components/advanced/OpenSkillImportDrawer.tsx#L170) |
| ProModalForm | 由宿主传入 | 触发式/条件挂载 | [src/client/components/advanced/OverlayForms.tsx:34](../../src/client/components/advanced/OverlayForms.tsx#L34) |
| ProDrawerForm | 由宿主传入 | 触发式/条件挂载 | [src/client/components/advanced/OverlayForms.tsx:80](../../src/client/components/advanced/OverlayForms.tsx#L80) |
| Modal | "会话插件组合" | {open} | [src/client/components/advanced/SessionPluginComposer.tsx:116](../../src/client/components/advanced/SessionPluginComposer.tsx#L116) |
| ConfirmActionButton | {`确认移除 ${item?.name ?? '不可用插件'}？`} | 触发式/条件挂载 | [src/client/components/advanced/SessionPluginComposer.tsx:228](../../src/client/components/advanced/SessionPluginComposer.tsx#L228) |
| Modal | "导出尚未完成，确定离开？" | {blocker.state === 'blocked'} | [src/client/components/advanced/UsageInsightExport.tsx:68](../../src/client/components/advanced/UsageInsightExport.tsx#L68) |
| Modal | {format === 'excel' ? '导出 Excel' : '导出 PNG 长图'} | {open} | [src/client/components/advanced/UsageInsightExport.tsx:342](../../src/client/components/advanced/UsageInsightExport.tsx#L342) |
| Popover | 由宿主传入 | {open} | [src/client/components/advanced/VariableTreePopover.tsx:32](../../src/client/components/advanced/VariableTreePopover.tsx#L32) |
| Drawer | "文件目录" | {open} | [src/client/components/advanced/resourceDocument/ResourceFileBrowser.tsx:147](../../src/client/components/advanced/resourceDocument/ResourceFileBrowser.tsx#L147) |
| Modal | {confirm.title} | {open} | [src/client/components/basic/ActionComponents.tsx:41](../../src/client/components/basic/ActionComponents.tsx#L41) |
| HighImpactConfirmModal | 由宿主传入 | true | [src/client/components/basic/ActionComponents.tsx:118](../../src/client/components/basic/ActionComponents.tsx#L118) |
| HighImpactConfirmModal | 由宿主传入 | {open} | [src/client/components/basic/ActionComponents.tsx:201](../../src/client/components/basic/ActionComponents.tsx#L201) |
| HighImpactConfirmModal | 由宿主传入 | true | [src/client/components/basic/ActionComponents.tsx:327](../../src/client/components/basic/ActionComponents.tsx#L327) |
| HighImpactActionButton | {action.ariaLabel} | 触发式/条件挂载 | [src/client/components/basic/ActionComponents.tsx:356](../../src/client/components/basic/ActionComponents.tsx#L356) |
| Modal | {confirmTitle ?? <>确认{props['aria-label'] ?? children ?? '删除'}？</>} | {open} | [src/client/components/basic/ConfirmActionButton.tsx:44](../../src/client/components/basic/ConfirmActionButton.tsx#L44) |
| AntModal | 由宿主传入 | 触发式/条件挂载 | [src/client/components/basic/Overlays.tsx:61](../../src/client/components/basic/Overlays.tsx#L61) |
| AntDrawer | 由宿主传入 | 触发式/条件挂载 | [src/client/components/basic/Overlays.tsx:165](../../src/client/components/basic/Overlays.tsx#L165) |
| AntPopconfirm | {title} | {false} | [src/client/components/basic/Popconfirm.tsx:41](../../src/client/components/basic/Popconfirm.tsx#L41) |
| Modal | {heading} | {open ?? localOpen} | [src/client/components/basic/Popconfirm.tsx:52](../../src/client/components/basic/Popconfirm.tsx#L52) |

## 标签页与分段导航

| 组件 | 位置 |
| --- | --- |
| Tabs | [src/client/app/pages/AgentWorkspacePage.tsx:157](../../src/client/app/pages/AgentWorkspacePage.tsx#L157) |
| Tabs | [src/client/app/pages/MarketSkillDetailPage.tsx:113](../../src/client/app/pages/MarketSkillDetailPage.tsx#L113) |
| Segmented | [src/client/app/pages/SkillsHubPage.tsx:266](../../src/client/app/pages/SkillsHubPage.tsx#L266) |
| Segmented | [src/client/app/pages/SkillsHubPage.tsx:364](../../src/client/app/pages/SkillsHubPage.tsx#L364) |
| Tabs | [src/client/app/pages/collaborationKnowledgeWorkspaces.tsx:480](../../src/client/app/pages/collaborationKnowledgeWorkspaces.tsx#L480) |
| Tabs | [src/client/app/pages/collaborationMemberDetailDrawer.tsx:159](../../src/client/app/pages/collaborationMemberDetailDrawer.tsx#L159) |
| Tabs | [src/client/app/pages/knowledge/KnowledgeBaseDetail.tsx:634](../../src/client/app/pages/knowledge/KnowledgeBaseDetail.tsx#L634) |
| SettingsTabs | [src/client/admin/pages/center/LoginHostOAuthDrawer.tsx:137](../../src/client/admin/pages/center/LoginHostOAuthDrawer.tsx#L137) |
| Tabs | [src/client/admin/pages/ops/instances/InstanceDetailPanel.tsx:158](../../src/client/admin/pages/ops/instances/InstanceDetailPanel.tsx#L158) |
| Segmented | [src/client/admin/pages/ops/instances/InstanceListPanel.tsx:61](../../src/client/admin/pages/ops/instances/InstanceListPanel.tsx#L61) |
| Segmented | [src/client/admin/pages/ops/instances/InstanceMonitorCharts.tsx:176](../../src/client/admin/pages/ops/instances/InstanceMonitorCharts.tsx#L176) |
| Segmented | [src/client/admin/pages/ops/instances/InstanceMonitorCharts.tsx:214](../../src/client/admin/pages/ops/instances/InstanceMonitorCharts.tsx#L214) |
| Segmented | [src/client/admin/pages/ops/services/TimeRangeBar.tsx:57](../../src/client/admin/pages/ops/services/TimeRangeBar.tsx#L57) |
| Segmented | [src/client/admin/pages/shared/analysis/BreakdownInsightRow.tsx:106](../../src/client/admin/pages/shared/analysis/BreakdownInsightRow.tsx#L106) |
| Tabs | [src/client/admin/pages/shared/analysis/UsageTrendRankCard.tsx:84](../../src/client/admin/pages/shared/analysis/UsageTrendRankCard.tsx#L84) |
| Tabs | [src/client/admin/pages/tenant/GatewayRequestTracesPage.tsx:590](../../src/client/admin/pages/tenant/GatewayRequestTracesPage.tsx#L590) |
| Tabs | [src/client/admin/pages/tenant/GatewayRequestTracesPage.tsx:598](../../src/client/admin/pages/tenant/GatewayRequestTracesPage.tsx#L598) |
| Tabs | [src/client/admin/pages/tenant/GatewayRequestTracesPage.tsx:764](../../src/client/admin/pages/tenant/GatewayRequestTracesPage.tsx#L764) |
| Tabs | [src/client/admin/pages/tenant/GatewayRequestTracesPage.tsx:1099](../../src/client/admin/pages/tenant/GatewayRequestTracesPage.tsx#L1099) |
| Tabs | [src/client/admin/pages/tenant/GatewayRequestTracesPage.tsx:1167](../../src/client/admin/pages/tenant/GatewayRequestTracesPage.tsx#L1167) |
| Tabs | [src/client/admin/pages/tenant/GatewayRequestTracesPage.tsx:1773](../../src/client/admin/pages/tenant/GatewayRequestTracesPage.tsx#L1773) |
| Tabs | [src/client/admin/pages/tenant/GatewayRequestTracesPage.tsx:1912](../../src/client/admin/pages/tenant/GatewayRequestTracesPage.tsx#L1912) |
| Tabs | [src/client/admin/pages/tenant/PluginsPage.tsx:25](../../src/client/admin/pages/tenant/PluginsPage.tsx#L25) |
| Tabs | [src/client/admin/pages/tenant/ProvidersPage.tsx:711](../../src/client/admin/pages/tenant/ProvidersPage.tsx#L711) |
| Segmented | [src/client/admin/pages/tenant/TeamsPage.tsx:851](../../src/client/admin/pages/tenant/TeamsPage.tsx#L851) |
| Tabs | [src/client/admin/pages/tenant/WebSearchPolicyPage.tsx:161](../../src/client/admin/pages/tenant/WebSearchPolicyPage.tsx#L161) |
| Segmented | [src/client/admin/pages/tenant/agents/WorkflowListPage.tsx:322](../../src/client/admin/pages/tenant/agents/WorkflowListPage.tsx#L322) |
| Segmented | [src/client/admin/pages/tenant/agents/components/OciInjectionContractWorkspace.tsx:413](../../src/client/admin/pages/tenant/agents/components/OciInjectionContractWorkspace.tsx#L413) |
| Segmented | [src/client/admin/pages/tenant/agents/components/SandboxManifestPreviewDrawer.tsx:82](../../src/client/admin/pages/tenant/agents/components/SandboxManifestPreviewDrawer.tsx#L82) |
| Tabs | [src/client/admin/pages/tenant/teams/OrgSyncDrawer.tsx:260](../../src/client/admin/pages/tenant/teams/OrgSyncDrawer.tsx#L260) |
| Segmented | [src/client/admin/pages/tenant/teams/TeamModelsPanel.tsx:334](../../src/client/admin/pages/tenant/teams/TeamModelsPanel.tsx#L334) |
| Segmented | [src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx:1294](../../src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx#L1294) |
| Segmented | [src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx:3018](../../src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx#L3018) |
| Segmented | [src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx:3656](../../src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx#L3656) |
| Segmented | [src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx:3989](../../src/client/shared/authoring/agentWorkflow/canvas/FlowgramNodeConfiguration.tsx#L3989) |
| Tabs | [src/client/shared/authoring/agentWorkflow/components/WorkflowPickerDrawer.tsx:152](../../src/client/shared/authoring/agentWorkflow/components/WorkflowPickerDrawer.tsx#L152) |
| Segmented | [src/client/shared/shell.tsx:222](../../src/client/shared/shell.tsx#L222) |
| Segmented | [src/client/components/advanced/KeyValueEditor.tsx:267](../../src/client/components/advanced/KeyValueEditor.tsx#L267) |
| Tabs | [src/client/components/advanced/SettingsTabs.tsx:11](../../src/client/components/advanced/SettingsTabs.tsx#L11) |
| Tabs | [src/client/components/advanced/market/MarketDetailLayout.tsx:65](../../src/client/components/advanced/market/MarketDetailLayout.tsx#L65) |

## 未连接的页面/容器候选

- [src/client/admin/pages/center/CapacityDashboardPage.tsx](../../src/client/admin/pages/center/CapacityDashboardPage.tsx)
- [src/client/admin/pages/center/InstancesRuntimePage.tsx](../../src/client/admin/pages/center/InstancesRuntimePage.tsx)
- [src/client/admin/pages/center/LoginHostDetailPage.tsx](../../src/client/admin/pages/center/LoginHostDetailPage.tsx)
- [src/client/admin/pages/center/ObservabilityAlertsPage.tsx](../../src/client/admin/pages/center/ObservabilityAlertsPage.tsx)
- [src/client/admin/pages/center/OverviewDashboardPage.tsx](../../src/client/admin/pages/center/OverviewDashboardPage.tsx)
- [src/client/admin/pages/center/PlatformAuditPage.tsx](../../src/client/admin/pages/center/PlatformAuditPage.tsx)
- [src/client/admin/pages/center/PlatformUsagePage.tsx](../../src/client/admin/pages/center/PlatformUsagePage.tsx)
- [src/client/admin/pages/center/RiskTodoPage.tsx](../../src/client/admin/pages/center/RiskTodoPage.tsx)
- [src/client/admin/pages/center/RuntimeEventsPage.tsx](../../src/client/admin/pages/center/RuntimeEventsPage.tsx)
- [src/client/admin/pages/center/SandboxesPage.tsx](../../src/client/admin/pages/center/SandboxesPage.tsx)
- [src/client/admin/pages/ops/instances/InstancesRuntimePage.tsx](../../src/client/admin/pages/ops/instances/InstancesRuntimePage.tsx)
- [src/client/admin/pages/ops/services/ServicesRuntimePage.tsx](../../src/client/admin/pages/ops/services/ServicesRuntimePage.tsx)
- [src/client/admin/pages/tenant/AuditPage.tsx](../../src/client/admin/pages/tenant/AuditPage.tsx)
- [src/client/admin/pages/tenant/CapacitySchedulingPage.tsx](../../src/client/admin/pages/tenant/CapacitySchedulingPage.tsx)
- [src/client/admin/pages/tenant/DefaultPasswordPage.tsx](../../src/client/admin/pages/tenant/DefaultPasswordPage.tsx)
- [src/client/admin/pages/tenant/ExchangeRatesPage.tsx](../../src/client/admin/pages/tenant/ExchangeRatesPage.tsx)
- [src/client/admin/pages/tenant/InstancesRuntimePage.tsx](../../src/client/admin/pages/tenant/InstancesRuntimePage.tsx)
- [src/client/admin/pages/tenant/ObservabilityAlertsPage.tsx](../../src/client/admin/pages/tenant/ObservabilityAlertsPage.tsx)
- [src/client/admin/pages/tenant/QuotasPage.tsx](../../src/client/admin/pages/tenant/QuotasPage.tsx)
- [src/client/admin/pages/tenant/RiskTodoPage.tsx](../../src/client/admin/pages/tenant/RiskTodoPage.tsx)
- [src/client/admin/pages/tenant/RuntimeEventsPage.tsx](../../src/client/admin/pages/tenant/RuntimeEventsPage.tsx)
- [src/client/admin/pages/tenant/SandboxesPage.tsx](../../src/client/admin/pages/tenant/SandboxesPage.tsx)

只从 `app/main.tsx` 追踪静态导入、动态 import 和 re-export。barrel 会高估可达性，运行时插件加载不能由此证明。未连接并不表示无业务价值，不应未经核对移除。

## 历史遗漏与持续验收规则

- 会话插件组合：`useSessionPlugins` → `SessionPluginComposer`，核对时发现虽在共享目录，内部仍使用原生输入和按钮、直接覆盖后代控件样式。本次已修复这一入口；目录归属不能代替控件一致性验收。
- 初查发现应用和管理根组件各自传入 Input/Select/Button 等 component tokens；已迁入共享主题配置。边界检查持续阻止应用重新取得控件外观所有权。
- 初查发现应用侧直接依赖 Pro、裁图、编辑器等第三方控件；已将通用控件和外部渲染适配迁入 basic/advanced。源码归属通过不等于各业务场景完成浏览器验收，状态见同目录 ui-acceptance 记录。
- 整改按“应用 → 页面/子页面 → 弹窗/抽屉 → 控件 → 交互状态”推进。每项需保留真实入口证据，组件预览页不能替代整页验收。

## 限制

- 注册数不等于当前用户授权后可见数。
- 路由按 URL 模式和是否容器去重；同一组件的不同页面保留，不按组件名合并。
- page 指具有非跳转路由元素的入口，包含待接通页面和认证处理页，不表示业务可用或已验收。
- 弹窗统计为源码调用点，包括组件封装及内嵌调用；不是独立弹窗数量。
- 导入图不等于渲染图：barrel 导出会高估可达性；未连接项需要人工核对，不能直接删除。
- 查询参数、条件渲染、编辑状态、动态标签页需逐项补充运行验证。全部明暗主题和移动端状态均未由本扫描验收。
