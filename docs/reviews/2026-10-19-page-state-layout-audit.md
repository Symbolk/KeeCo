# 2026-10-19 页面状态布局排查

## 结果与范围

从应用路由、企业/平台管理路由、个人中心和登录入口枚举 **134 个路由入口**，每项都有浏览器访问及截图记录；动态路由用隔离环境的样本链接检查。另检查设置的 9 个分项。此次排查针对整页/内容区的空白、无权限、缺失记录、加载和错误布局，以及显著的操作文字挤压。

**这不是 134 个页面的全部业务功能通过验收。** 使用临时测试账号，未配置真实模型、企业集成和运行节点；有数据详情、外部认证成功回调、桌面专属性能数据及完整业务操作不在本次实际验证范围。桌面截图主要为 1280×800、1920×902；另外对 12 个入口/状态补查了 390×844。早期标成 narrow/mobile 的采集请求未作用于目标标签页，记录以实际 width 为准，不计为窄屏通过。

## 已修复

- `ContentState` / `QueryState` / `DataProDetail` 增加填满所属内容区的状态布局；加载、错误、缺失记录和返回/重试操作水平、垂直居中。页面错误边界复用同一状态布局。局部表格、图表和表单提示保留在自己的区域内。
- 修正管理授权页、应用工作区、历史事项、市场目录及详情、知识库、记忆、文件、收藏夹、事项、通知、个人委托、管理待接入页面、供应商/技能目录、链路详情和性能设置的高度传递。
- 企业授权策略、平台模型目录和品牌页在首次加载/读取失败时呈现居中状态。
- 修正无 `tid` 的管理入口丢失企业范围：仅从管理凭证边界已经验证的 scope 读取，显式 URL scope 仍保留供边界校验；没有管理凭证时不推断企业。
- 修正 `/tenant/agent/sorcestudio` 误跳 `/tenant/source-studio` 的错误，改为正确的 `/tenant/agent/source-studio`，保留查询参数。
- 修正窄屏委托页操作被挤成竖排、文件面包屑文字折行，以及性能设置窄屏高度塌缩。头像选择按钮文字保持一行。

## 验证

- 当前客户端 TypeScript `tsc --noEmit -p src/client/tsconfig.json` 通过。
- 14 个测试文件、111 项测试通过，覆盖路由兼容入口、管理范围、管理授权边界、访问可见性、共享状态组件、访客入口、记忆、模型目录和源码导入。测试环境有既存的 jsdom 样式解析/伪元素提示，不影响断言结果。
- 浏览器读取工作区 Vite 最新源码，API 使用 `scripts/acceptance/management-entry.mjs` 的独立 TEST 数据库临时 schema、临时附件目录和独立 cookie。未向日常个人库写入测试实体。
- 验收结束已关闭临时浏览器标签页和服务，清理脚本返回 `{"cleaned":true}`，临时 schema 与附件目录已移除。
- 全量原始截图及尺寸记录：`.local/ui-page-audit/results.json`；路由与截图对应：`.local/ui-page-audit/coverage.json`；可重复枚举入口：`node scripts/acceptance/ui-page-inventory.mjs`。
- **仅完成当前工作区修复，未发布到 testplatform 测试服务器。**

## 尚未完成的业务验证

- 平台模型目录、品牌、登录 Host，以及企业授权策略，在该隔离环境采集时仍处于读取中；只确认其加载状态布局，不宣称数据加载成功。
- 交互运维/节点配对在该环境返回不可用（404），计算机使用向导缺少配置；错误/说明界面已检查，服务能力未验收。
- `/login` 和 `/login/continue` 以已登录身份检查重定向；OAuth 回调只检查缺失状态时的错误界面，没有发起外部认证。
- 动态会话使用合成账号的临时会话，详情缺参/缺记录检查不等同于所有真实详情数据的展示验收。不是全站每一种屏宽、数据状态和弹窗组合的穷举测试。

## 逐路由证据

下表表示已访问并检查到的首屏/状态，不能单凭截图文件的存在认定全部业务功能通过。原始采集包含修复前及过渡动画画面；对重复项使用较后的桌面证据，窄屏证据另见结果记录。标注“读取中”的项保留上述限制。

| 路由 | 样本/落点与观察 | 截图 |
| --- | --- | --- |
| `/` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/029-_-before.png) |
| `/desktop` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/030-_desktop-before.png) |
| `/agent` | 已检查首屏/状态 → /session | [查看](../../.local/ui-page-audit/screenshots/129-_agent-redirect.png) |
| `/session` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/031-_session-before.png) |
| `/session/heart-to-heart` | 已检查首屏/状态 → /session/01a154b1-8375-7076-a3b3-892429170fb9 | [查看](../../.local/ui-page-audit/screenshots/032-_session_heart_to_heart-before.png) |
| `/session/:sessionId` | 已检查首屏/状态；动态样本 /session/01a154b1-8375-7076-a3b3-892429170fb9 | [查看](../../.local/ui-page-audit/screenshots/128-_session_01a154b1_8375_7076_a3b3_892429170fb9-after.png) |
| `/matters` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/167-_matters-after.png) |
| `/matter` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/120-_matter-after.png) |
| `/automations` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/010-_automations-before.png) |
| `/automations/new` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/209-_automations_new-verified-final.png) |
| `/automations/edit` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/012-_automations_edit-before.png) |
| `/automations/create/*` | 已检查首屏/状态；动态样本 /automations/create/audit → /session | [查看](../../.local/ui-page-audit/screenshots/161-_automations_create_audit-after.png) |
| `/market` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/121-_market-after.png) |
| `/market/agents` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/201-_market_agents-mobile.png) |
| `/market/agents/detail` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/022-_market_agents_detail-before.png) |
| `/market/workflows/detail` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/023-_market_workflows_detail-before.png) |
| `/market/models/detail` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/178-_market_models_detail-verified.png) |
| `/market/models` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/113-_market_models-after.png) |
| `/market/skills` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/114-_market_skills-after.png) |
| `/market/genui` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/021-_market_genui-before.png) |
| `/market/workflows` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/115-_market_workflows-after.png) |
| `/market/plugins` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/018-_market_plugins-before.png) |
| `/market/plugin` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/025-_market_plugin-before.png) |
| `/market/skill` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/090-_market_skill-after.png) |
| `/market/agent` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/027-_market_agent-before.png) |
| `/market/workflow` | 已检查首屏/状态 → /market/workflows?create=workflow | [查看](../../.local/ui-page-audit/screenshots/207-_market_workflow-verified.png) |
| `/market/agents/launch` | 已检查首屏/状态 → /market/agents | [查看](../../.local/ui-page-audit/screenshots/131-_market_agents_launch-redirect.png) |
| `/market/agents/launch/:agentId` | 已检查首屏/状态；动态样本 /market/agents/launch/01a154b1-8375-7076-a3b3-892429170fb9 → /market/agents | [查看](../../.local/ui-page-audit/screenshots/192-_market_agents_launch_01a154b1_8375_7076_a3b3_892429170fb9-redirect.png) |
| `/aaas` | 已检查首屏/状态 → /market/agents | [查看](../../.local/ui-page-audit/screenshots/132-_aaas-redirect.png) |
| `/aaas/launch` | 已检查首屏/状态 → /market/agents | [查看](../../.local/ui-page-audit/screenshots/133-_aaas_launch-redirect.png) |
| `/workspace` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/204-_workspace-mobile.png) |
| `/maas` | 已检查首屏/状态 → /market/models | [查看](../../.local/ui-page-audit/screenshots/134-_maas-redirect.png) |
| `/maas/coding-agent` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/015-_maas_coding_agent-before.png) |
| `/plugins` | 已检查首屏/状态 → /market/plugins | [查看](../../.local/ui-page-audit/screenshots/135-_plugins-redirect.png) |
| `/skills` | 已检查首屏/状态 → /market/skills | [查看](../../.local/ui-page-audit/screenshots/136-_skills-redirect.png) |
| `/knowledge` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/087-_knowledge-after.png) |
| `/files` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/203-_files-mobile.png) |
| `/memory` | 已检查首屏/状态 → /memory/personal | [查看](../../.local/ui-page-audit/screenshots/137-_memory-redirect.png) |
| `/memory/personal` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/202-_memory_personal-mobile.png) |
| `/memory/team` | 已检查首屏/状态 → /memory/personal?section=team | [查看](../../.local/ui-page-audit/screenshots/138-_memory_team-redirect.png) |
| `/memory/agent` | 已检查首屏/状态 → /memory/personal?section=agent | [查看](../../.local/ui-page-audit/screenshots/139-_memory_agent-redirect.png) |
| `/memory/global` | 已检查首屏/状态 → /memory/personal?section=global | [查看](../../.local/ui-page-audit/screenshots/140-_memory_global-redirect.png) |
| `/highlights` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/169-_highlights-verified.png) |
| `/asset-conversion` | 已检查首屏/状态 → /session | [查看](../../.local/ui-page-audit/screenshots/162-_asset_conversion-after.png) |
| `/asset-conversion/create` | 已检查首屏/状态 → /session | [查看](../../.local/ui-page-audit/screenshots/151-_asset_conversion_create-redirect.png) |
| `/notifications` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/205-_notifications-mobile.png) |
| `/settings` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/193-_settings_section_performance-verified.png) |
| `/applications` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/033-_applications-before.png) |
| `/center` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/100-_center-after.png) |
| `/center/risks` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/101-_center_risks-after.png) |
| `/center/workspaces` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/102-_center_workspaces-after.png) |
| `/center/tenants` | 已检查首屏/状态 → /center/workspaces | [查看](../../.local/ui-page-audit/screenshots/163-_center_tenants-redirect.png) |
| `/center/model-specs` | 读取中（平台/策略数据未验收） | [查看](../../.local/ui-page-audit/screenshots/224-_center_model_specs-final.png) |
| `/center/instances` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/104-_center_instances-after.png) |
| `/center/sandboxes` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/105-_center_sandboxes-after.png) |
| `/center/capacity` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/106-_center_capacity-after.png) |
| `/center/observability` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/107-_center_observability-after.png) |
| `/center/runtime-events` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/108-_center_runtime_events-after.png) |
| `/center/usage` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/109-_center_usage-after.png) |
| `/center/audit` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/110-_center_audit-after.png) |
| `/center/login-hosts` | 读取中（平台/策略数据未验收） | [查看](../../.local/ui-page-audit/screenshots/181-_center_login_hosts-verified.png) |
| `/center/branding` | 读取中（平台/策略数据未验收） | [查看](../../.local/ui-page-audit/screenshots/180-_center_branding-verified.png) |
| `/center/feishu-app` | 读取中（平台/策略数据未验收） → /center/login-hosts | [查看](../../.local/ui-page-audit/screenshots/164-_center_feishu_app-redirect.png) |
| `/tenant/capability-policies` | 读取中（平台/策略数据未验收） | [查看](../../.local/ui-page-audit/screenshots/176-_tenant_capability_policies-verified.png) |
| `/tenant` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/044-_tenant-before.png) |
| `/tenant/risks` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/045-_tenant_risks-before.png) |
| `/tenant/users` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/046-_tenant_users-before.png) |
| `/tenant/login-events` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/047-_tenant_login_events-before.png) |
| `/tenant/teams` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/048-_tenant_teams-before.png) |
| `/tenant/roles` | 已检查首屏/状态 → /tenant/users | [查看](../../.local/ui-page-audit/screenshots/141-_tenant_roles-redirect.png) |
| `/tenant/sso` | 已检查首屏/状态 → /tenant/enterprise-integration | [查看](../../.local/ui-page-audit/screenshots/142-_tenant_sso-redirect.png) |
| `/tenant/enterprise-integration` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/124-_tenant_enterprise_integration-after.png) |
| `/tenant/default-password` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/122-_tenant_default_password-after.png) |
| `/tenant/speech-recognition` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/123-_tenant_speech_recognition-after.png) |
| `/tenant/settings` | 已检查首屏/状态 → /tenant/enterprise-integration?tid=01a154a9-4b17-75d0-adfb-b404879cf94f | [查看](../../.local/ui-page-audit/screenshots/143-_tenant_settings-redirect.png) |
| `/tenant/endpoints` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/172-_tenant_endpoints-verified.png) |
| `/tenant/models/new` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/052-_tenant_models_new-before.png) |
| `/tenant/models` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/053-_tenant_models-before.png) |
| `/tenant/tags` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/054-_tenant_tags-before.png) |
| `/tenant/agent/studio` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/056-_tenant_agent_studio-before.png) |
| `/tenant/agent/git-studio` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/057-_tenant_agent_git_studio-before.png) |
| `/tenant/agent/oci-studio` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/058-_tenant_agent_oci_studio-before.png) |
| `/tenant/agent/source-studio` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/059-_tenant_agent_source_studio-before.png) |
| `/tenant/agent/sorcestudio` | 已检查首屏/状态 → /tenant/agent/source-studio | [查看](../../.local/ui-page-audit/screenshots/171-_tenant_agent_sorcestudio-verified.png) |
| `/tenant/workflow` | 已检查首屏/状态 → /tenant/workflows?create=workflow | [查看](../../.local/ui-page-audit/screenshots/060-_tenant_workflow-before.png) |
| `/tenant/workflows` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/061-_tenant_workflows-before.png) |
| `/tenant/agent/observability` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/062-_tenant_agent_observability-before.png) |
| `/tenant/agent` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/063-_tenant_agent-before.png) |
| `/tenant/plugins` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/064-_tenant_plugins-before.png) |
| `/tenant/skills` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/173-_tenant_skills-verified.png) |
| `/tenant/websearch` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/125-_tenant_websearch-after.png) |
| `/tenant/runtime-policy` | 已检查首屏/状态 → /tenant/sandboxes | [查看](../../.local/ui-page-audit/screenshots/144-_tenant_runtime_policy-redirect.png) |
| `/tenant/instances` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/067-_tenant_instances-before.png) |
| `/tenant/sandboxes` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/068-_tenant_sandboxes-before.png) |
| `/tenant/capacity` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/069-_tenant_capacity-before.png) |
| `/tenant/usage` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/070-_tenant_usage-before.png) |
| `/tenant/exchange-rates` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/071-_tenant_exchange_rates-before.png) |
| `/tenant/traces` | 已检查首屏/状态 → /tenant/traces?from=2026-10-12T15%3A07%3A00.000Z&to=2026-10-19T15%3A07%3A59.999Z | [查看](../../.local/ui-page-audit/screenshots/072-_tenant_traces-before.png) |
| `/tenant/traces/span` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/175-_tenant_traces_span-verified.png) |
| `/tenant/traces/detail` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/174-_tenant_traces_detail-verified.png) |
| `/tenant/gateway-requests` | 已检查首屏/状态 → /tenant/traces?tid=01a154a9-4b17-75d0-adfb-b404879cf94f&from=2026-10-12T15%3A18%3A00.000Z&to=2026-10-19T15%3A18%3A59.999Z | [查看](../../.local/ui-page-audit/screenshots/145-_tenant_gateway_requests-redirect.png) |
| `/tenant/gateway-security` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/099-_tenant_gateway_security-after.png) |
| `/tenant/quotas` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/075-_tenant_quotas-before.png) |
| `/tenant/observability` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/091-_tenant_observability-after.png) |
| `/tenant/runtime-events` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/092-_tenant_runtime_events-after.png) |
| `/tenant/interaction-ops` | 服务不可用状态（未验收服务能力） | [查看](../../.local/ui-page-audit/screenshots/177-_tenant_interaction_ops-verified.png) |
| `/tenant/computer-use-guide` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/094-_tenant_computer_use_guide-after.png) |
| `/tenant/interaction-endpoints` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/095-_tenant_interaction_endpoints-after.png) |
| `/tenant/interaction-devices` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/096-_tenant_interaction_devices-after.png) |
| `/tenant/node-pairing` | 服务不可用状态（未验收服务能力） | [查看](../../.local/ui-page-audit/screenshots/097-_tenant_node_pairing-after.png) |
| `/tenant/audit` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/098-_tenant_audit-after.png) |
| `/forbidden` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/003-_forbidden-before.png) |
| `/profile` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/035-_profile-before.png) |
| `/profile/token` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/036-_profile_token-before.png) |
| `/profile/billing` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/037-_profile_billing-before.png) |
| `/profile/model-access` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/127-_profile_model_access-after.png) |
| `/profile/memory` | 已检查首屏/状态 → /memory/personal | [查看](../../.local/ui-page-audit/screenshots/146-_profile_memory-redirect.png) |
| `/profile/materials` | 已检查首屏/状态 → /memory/personal | [查看](../../.local/ui-page-audit/screenshots/147-_profile_materials-redirect.png) |
| `/profile/experiences` | 已检查首屏/状态 → /memory/personal | [查看](../../.local/ui-page-audit/screenshots/148-_profile_experiences-redirect.png) |
| `/profile/api-keys` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/039-_profile_api_keys-before.png) |
| `/profile/devices` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/040-_profile_devices-before.png) |
| `/profile/connections` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/041-_profile_connections-before.png) |
| `/profile/delegations` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/170-_profile_delegations-verified.png) |
| `/profile/exit` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/043-_profile_exit-before.png) |
| `/device/authorize` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/152-_device_authorize-after.png) |
| `/enterprise/authorizations` | 已检查首屏/状态 → /profile/connections | [查看](../../.local/ui-page-audit/screenshots/149-_enterprise_authorizations-redirect.png) |
| `/welcome` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/153-_welcome-after.png) |
| `/login` | 已检查首屏/状态 → / | [查看](../../.local/ui-page-audit/screenshots/159-_login-after.png) |
| `/login/continue` | 已检查首屏/状态 → / | [查看](../../.local/ui-page-audit/screenshots/160-_login_continue-after.png) |
| `/auth/processing` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/156-_auth_processing-after.png) |
| `/auth/callback` | 已检查首屏/状态 | [查看](../../.local/ui-page-audit/screenshots/157-_auth_callback-after.png) |
| `/auth/callback/:provider` | 已检查首屏/状态；动态样本 /auth/callback/feishu | [查看](../../.local/ui-page-audit/screenshots/158-_auth_callback_feishu-after.png) |
| `/admin/*` | 已检查首屏/状态；动态样本 /admin/audit → /tenant | [查看](../../.local/ui-page-audit/screenshots/190-_admin_audit-redirect.png) |
| `/platform/*` | 已检查首屏/状态；动态样本 /platform/audit → /center/audit | [查看](../../.local/ui-page-audit/screenshots/191-_platform_audit-redirect.png) |
