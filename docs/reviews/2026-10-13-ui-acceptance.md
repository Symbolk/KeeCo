# 全站 UI 逐项验收记录

**状态：整改进行中，未全站验收完成。** 本表与源码清单分开维护；共享组件或测试通过不能替代业务页面验收。

环境：当前工作区 Vite 前端，独立 TEST 数据库临时 schema、附件目录、cookie；所有验收实体只写入该隔离环境。

源码范围：29 个注册窗口应用，47 个管理/个人菜单主页，97 个 URL 渲染入口，详情、内部标签与弹窗继续单列检查。

## 路由验收账本

下表中的“局部观察”仅指备注中的场景。其余默认未验；四种主题/视口组合全部通过后才能标记完成。

| URL | 入口组件 | 状态 | 证据与待办 |
| --- | --- | --- | --- |
| `/` | DesktopHomePage | 局部观察 | 桌面、Dock、Agent 输入补齐明暗桌面与 320px 短屏；深色硬编码白底已移除。未发送模型任务，详见 desktop-composer-fixed 证据。 |
| `/applications` | ApplicationsWindow | 局部观察 | 桌面明亮：个人账号实际应用分组及搜索框已观察；未代表所有目录项通过。 |
| `/asset-conversion` | AssetConversionPage | 受限或待复验 | 四种模式记录：兼容跳转待复验 / 兼容跳转待复验 / 兼容跳转待复验 / 兼容跳转待复验；不能作为正常页面通过。 |
| `/asset-conversion/create` | AssetConversionPage | 受限或待复验 | 四种模式记录：兼容跳转待复验 / 兼容跳转待复验 / 兼容跳转待复验 / 兼容跳转待复验；不能作为正常页面通过。 |
| `/auth/callback` | AuthProcessingPage | 未验 | 明亮/暗色 × 桌面/移动，含内部标签与弹窗，均待逐项验收。 |
| `/auth/callback/:provider` | AuthProcessingPage | 未验 | 明亮/暗色 × 桌面/移动，含内部标签与弹窗，均待逐项验收。 |
| `/auth/processing` | AuthProcessingPage | 未验 | 明亮/暗色 × 桌面/移动，含内部标签与弹窗，均待逐项验收。 |
| `/automations` | AutomationPage | 局部观察 | 320px 暗色进入列表与模板，创建表单和运行记录待验。 |
| `/automations/edit` | AutomationPage | 局部观察 | 隔离库暂停任务创建及编辑、四种模式保存样式；单次/每周/每月条件表单及删除确认已观察。未启用、运行任务。 |
| `/automations/new` | AutomationPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/center` | CenterLandingPage | 受限或待复验 | 四种模式记录：待接通提示 / 待接通提示 / 待接通提示 / 待接通提示；不能作为正常页面通过。 |
| `/center/audit` | RequirePermission, EnterpriseCapabilityPendingPage | 受限或待复验 | 四种模式记录：待接通提示 / 待接通提示 / 待接通提示 / 待接通提示；不能作为正常页面通过。 |
| `/center/branding` | RequirePermission, BrandingPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/center/capacity` | RestoredManagementCapabilityPage | 受限或待复验 | 四种模式记录：待接通提示 / 待接通提示 / 待接通提示 / 待接通提示；不能作为正常页面通过。 |
| `/center/instances` | RestoredManagementCapabilityPage | 受限或待复验 | 四种模式记录：待接通提示 / 待接通提示 / 待接通提示 / 待接通提示；不能作为正常页面通过。 |
| `/center/login-hosts` | RequirePermission, LoginHostsPage | 局部观察 | 基础设置、SMTP 与 OAuth 条件表单四种模式；首改保存状态、放弃确认与取消保留已检查，未提交真实凭据或启用渠道。 |
| `/center/model-specs` | RequirePermission, ModelSpecsPage | 受限或待复验 | 四种模式记录：目录失败待查 / 目录失败待查 / 目录失败待查 / 目录失败待查；不能作为正常页面通过。 |
| `/center/observability` | RestoredManagementCapabilityPage | 受限或待复验 | 四种模式记录：待接通提示 / 待接通提示 / 待接通提示 / 待接通提示；不能作为正常页面通过。 |
| `/center/risks` | RestoredManagementCapabilityPage | 受限或待复验 | 四种模式记录：待接通提示 / 待接通提示 / 待接通提示 / 待接通提示；不能作为正常页面通过。 |
| `/center/runtime-events` | RestoredManagementCapabilityPage | 受限或待复验 | 四种模式记录：待接通提示 / 待接通提示 / 待接通提示 / 待接通提示；不能作为正常页面通过。 |
| `/center/sandboxes` | RestoredManagementCapabilityPage | 受限或待复验 | 四种模式记录：待接通提示 / 待接通提示 / 待接通提示 / 待接通提示；不能作为正常页面通过。 |
| `/center/usage` | RestoredManagementCapabilityPage | 受限或待复验 | 四种模式记录：待接通提示 / 待接通提示 / 待接通提示 / 待接通提示；不能作为正常页面通过。 |
| `/center/workspaces` | RequirePermission, TenantsPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/desktop` | DesktopHomePage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/files` | FilesPage | 局部观察 | 桌面/320px 明亮：空目录、操作菜单、新建文件夹弹窗；保存透明底色、主题文字，宽 296px。详情与批量操作待验。 |
| `/forbidden` | ForbiddenPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/highlights` | HighlightsPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/knowledge` | KnowledgeHubPage | 局部观察 | 320px 暗色：列表、新建/编辑表单、文档空态、设置、危险操作确认弹窗；独立库创建成功。检索、上传、切片等待验。 |
| `/login` | LoginPage | 局部观察 | 明暗桌面与短屏登录弹窗、必填校验、空邮箱找回提示已检查；未输入真实密码、发送邮件或接入外部登录。 |
| `/login/continue` | LoginTransitionPage | 未验 | 明亮/暗色 × 桌面/移动，含内部标签与弹窗，均待逐项验收。 |
| `/maas/coding-agent` | CodingAgentPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/market` | MarketPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/market/agent` | RequireAnyPermission, MarketAuthoringPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/market/agents` | MarketPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/market/agents/detail` | MarketAgentDetailPage | 未验 | 明亮/暗色 × 桌面/移动，含内部标签与弹窗，均待逐项验收。 |
| `/market/genui` | MarketPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/market/models` | MarketPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/market/models/detail` | MaasPage | 未验 | 明亮/暗色 × 桌面/移动，含内部标签与弹窗，均待逐项验收。 |
| `/market/plugin` | MarketPluginDetailPage | 局部观察 | 390px 明亮：运行监测详情的介绍、配置说明、能力与权限、信息全部展开；正文与表格未导致页面横向溢出。 |
| `/market/plugins` | MarketPage | 局部观察 | 1280px 明亮：平台插件真实目录、筛选/排序/搜索控件及整行进入详情。390px 明亮返回同一目录；其他状态待验。 |
| `/market/skill` | MarketSkillDetailPage | 未验 | 明亮/暗色 × 桌面/移动，含内部标签与弹窗，均待逐项验收。 |
| `/market/skills` | MarketPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/market/workflow` | RequireAnyPermission, MarketAuthoringPage | 受限或待复验 | 四种模式记录：入口观察 / 入口观察 / 空壳待复验 / 入口观察；不能作为正常页面通过。 |
| `/market/workflows` | MarketPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/market/workflows/detail` | MarketWorkflowDetailPage | 未验 | 明亮/暗色 × 桌面/移动，含内部标签与弹窗，均待逐项验收。 |
| `/matter` | MatterPage | 未验 | 明亮/暗色 × 桌面/移动，含内部标签与弹窗，均待逐项验收。 |
| `/matters` | MattersPage | 局部观察 | 桌面/移动暗色读取到真实空态；筛选和详情待验。 |
| `/memory/personal` | MemoryPage | 局部观察 | 320px 暗色：空态、编辑记忆。320×480 默认 margin 叠加已在共享组件修复并实页复测，操作区在可视范围内。 |
| `/notifications` | NotificationsPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/profile` | ProfilePage | 局部观察 | 390px 明亮：个人资料、自然周期选择、空态用量图；未执行导出。 |
| `/profile/api-keys` | ProfilePage | 局部观察 | 390px 明亮：空列表、新建表单、用途单选；弹窗稳定宽 366px、左右各 12px。未创建凭据。 |
| `/profile/billing` | ProfilePage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/profile/devices` | ProfilePage | 局部观察 | 390px 明亮：当前设备、复制入口、其他/禁止标签空态；不代表多设备禁用流程验收。 |
| `/profile/model-access` | ProfilePage | 局部观察 | 个人供应商与模型空态/新建长表单补齐四种模式，正文滚动、页脚可达。缺供应商模板与模型资产，未提交凭据或模型。 |
| `/profile/token` | ProfilePage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/session` | SessionPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/session/:sessionId` | SessionPage | 局部观察 | 独立会话插件组合四种模式、配置滚动及移除确认已检查；未覆盖模型真实运行、所有工具结果与暂停恢复状态。 |
| `/session/heart-to-heart` | PersonalCompanionEntry | 受限或待复验 | 四种模式记录：入口观察 / 入口观察 / 加载中待复验 / 入口观察；不能作为正常页面通过。 |
| `/settings` | SettingsPage | 局部观察 | 390px 明亮：外观与账号导航；退出先确认，取消保留登录，确认后显示登录入口。任务偏好、完全访问确认及语音兼容接口长表单已补四种组合，详见下方追加证据。 |
| `/tenant` | OverviewPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/tenant/agent` | AgentCenterPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/tenant/agent/git-studio` | AgentImportStudioPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/tenant/agent/observability` | AgentObservabilityPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/tenant/agent/oci-studio` | AgentImportStudioPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/tenant/agent/source-studio` | AgentImportStudioPage | 受限或待复验 | 四种模式记录：待接通提示 / 待接通提示 / 待接通提示 / 待接通提示；不能作为正常页面通过。 |
| `/tenant/agent/studio` | AgentWorkbenchPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/tenant/audit` | RequirePermission, EnterpriseCapabilityPendingPage | 受限或待复验 | 四种模式记录：待接通提示 / 待接通提示 / 待接通提示 / 待接通提示；不能作为正常页面通过。 |
| `/tenant/capacity` | RestoredManagementCapabilityPage | 受限或待复验 | 四种模式记录：待接通提示 / 待接通提示 / 待接通提示 / 待接通提示；不能作为正常页面通过。 |
| `/tenant/default-password` | RequirePermission, EnterpriseCapabilityPendingPage | 受限或待复验 | 四种模式记录：待接通提示 / 待接通提示 / 待接通提示 / 待接通提示；不能作为正常页面通过。 |
| `/tenant/endpoints` | EndpointsPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/tenant/enterprise-integration` | EnterpriseIntegrationPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/tenant/exchange-rates` | EnterpriseCapabilityPendingPage | 受限或待复验 | 四种模式记录：待接通提示 / 待接通提示 / 待接通提示 / 待接通提示；不能作为正常页面通过。 |
| `/tenant/gateway-security` | RequirePermission, GatewaySecurityPolicyPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/tenant/instances` | RestoredManagementCapabilityPage | 受限或待复验 | 四种模式记录：待接通提示 / 待接通提示 / 待接通提示 / 待接通提示；不能作为正常页面通过。 |
| `/tenant/login-events` | LoginEventsPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/tenant/models` | ModelsPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/tenant/models/new` | ModelCatalogCreatePage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/tenant/observability` | RestoredManagementCapabilityPage | 受限或待复验 | 四种模式记录：待接通提示 / 待接通提示 / 待接通提示 / 待接通提示；不能作为正常页面通过。 |
| `/tenant/plugins` | PluginsPage | 受限或待复验 | 四种模式记录：加载中待复验 / 加载中待复验 / 加载中待复验 / 入口观察；不能作为正常页面通过。 |
| `/tenant/quotas` | RestoredManagementCapabilityPage | 受限或待复验 | 四种模式记录：待接通提示 / 待接通提示 / 待接通提示 / 待接通提示；不能作为正常页面通过。 |
| `/tenant/risks` | RestoredManagementCapabilityPage | 受限或待复验 | 四种模式记录：待接通提示 / 待接通提示 / 待接通提示 / 待接通提示；不能作为正常页面通过。 |
| `/tenant/runtime-events` | RestoredManagementCapabilityPage | 受限或待复验 | 四种模式记录：待接通提示 / 待接通提示 / 待接通提示 / 待接通提示；不能作为正常页面通过。 |
| `/tenant/sandboxes` | RestoredManagementCapabilityPage | 受限或待复验 | 四种模式记录：待接通提示 / 待接通提示 / 待接通提示 / 待接通提示；不能作为正常页面通过。 |
| `/tenant/skills` | SkillsPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/tenant/speech-recognition` | SpeechRecognitionPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/tenant/tags` | TagsPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/tenant/teams` | TeamsPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/tenant/traces` | GatewayRequestTracesPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/tenant/traces/detail` | TraceDetailPage | 未验 | 明亮/暗色 × 桌面/移动，含内部标签与弹窗，均待逐项验收。 |
| `/tenant/traces/span` | SpanDetailPage | 未验 | 明亮/暗色 × 桌面/移动，含内部标签与弹窗，均待逐项验收。 |
| `/tenant/usage` | UsagePage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/tenant/users` | UserManagementPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/tenant/websearch` | WebSearchPolicyPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/tenant/workflow` | AgentWorkbenchPage | 未验 | 明亮/暗色 × 桌面/移动，含内部标签与弹窗，均待逐项验收。 |
| `/tenant/workflows` | WorkflowListPage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/welcome` | WelcomePage | 入口观察 | 四种模式入口已记录；详情、条件弹窗和业务状态仍按下文证据单列，未视为整页完成。 |
| `/workspace` | AgentWorkspacePage | 受限或待复验 | 四种模式记录：前置条件不足 / 前置条件不足 / 前置条件不足 / 前置条件不足；不能作为正常页面通过。 |


## 本轮扩大范围后的验证（持续更新）

- 全客户端：495 个文件、3786 项测试通过（`full-regression-disclosure.log`）；随后弹窗旧销毁属性兼容的定向测试通过。TypeScript、客户端 ESLint 及 13 项 Node 边界检查通过。
- 新增共享 `Disclosure`，迁移 41 个消费文件，移除 204 条页面 summary 外观声明；共享 `OutlineButton` 负责文档目录缩进。技能修订资产表单使用共享 Card/FormSection，修复三列布局在窄容器未降为单列的优先级问题。
- 工作流变量选择改为 Ant TreeSelect；提示词和 JSON 编辑器归 `advanced/WorkflowFields`。A2UI、百度搜索卡片和 Office 富文本渲染归高级组件，宿主不再直接依赖第三方 UI 实现。
- 文档关闭、切换、放弃草稿和品牌页离开统一使用共享确认弹窗；异步关闭保护沿文件、会话和 Office 预览传播，取消保留编辑内容。
- 模型搜索框已清除重复前缀图标与外框；补修移动端选择器误把清除按钮当普通 44px 按钮的问题。320×480 暗色实页已复验，单前缀图标、无双边框，框高恢复为 47px。
- 日期时间选择器自带确定按钮在共享层改为透明底色、主题文字；移动端实页计算样式已核验。
- 独立环境增加了个人账号关联企业成员；企业插件目录和部分成员接口仍返回 403，不能据此声称配置及安装流程通过。未更改权限规则。

## 本轮继续发现并修复的实际问题

- 搜索自动补全、取色器、分隔条、缩放手柄、可交互信息卡片、浮动节点面板、幻灯片放映、全屏配置编辑器均移入 basic/advanced；移除对应页面对控件外观的设置。业务内容排版与控件外观分开审核。
- Office、Git 差异、工作流提示词、OCI 配置统一采用共享 CodeEditor 的主题、字号、行高和内边距；类型约束禁止宿主再传入这些外观选项。
- 320×480 实测取色器最初被顶部裁切；共享组件现负责短屏居中及内部滚动，Esc 关闭后焦点返回原按钮。证据：`theme-color-picker-safe-short-light.png`、`color-escape-focus.png`。
- 工作流节点表单最初仍嵌在大画布内，变量下拉可落到可视区外。新增共享 AdaptiveFormPanel，手机使用滚动抽屉，桌面内联；表单打开时选择手机抽屉或桌面内联，编辑期间保留该容器和嵌套编辑器；不再搬移 FlowGram 表单节点。
- 工作流创建、节点库、模型配置抽屉、系统提示词 Monaco 实际加载和输入、Ant TreeSelect 的“开始 → request → question”展开选择均在隔离库执行。320×480 明暗模式及桌面明亮已有实页证据；其余工作流节点不据此视为全部验收。
- 自动化单次日期时间控件在 320×480 暗色实测出现弹层越界与七列日历裁切；共享 PickerControls 现统一短屏定位、面板宽度、日历列宽和纵向滚动。已实际选择 2026-10-14、确认并回填表单，然后取消创建，未安排任何任务。证据：`automation-calendar-seven-columns-dark.png`、`automation-datetime-confirmed-dark.png`。明亮短屏也已复验七列及边界（`automation-datetime-short-light.png`）；范围选择后续已补验，见下方追加记录。
- 清理不可用插件、移除连接器、删除图表系列及移除过期 AI 建议补齐共享危险确认。全权限确认改为共享复选框与文字危险按钮，验收取消退出，未改变账号授权。
- 此前 498 文件回归中的 3 个失败已处理；随后全客户端 500 文件、3800 项通过（`full-regression-complete.log`）。归档确认追加回归 2 文件 38 项通过；旧 danger 属性与 API Key 删除失败重试 3 文件 19 项通过。新的复合选择器/卡片整改之后，6 文件 81 项通过；最新全量回归为 500 文件、3804 项通过（`full-regression-controls-latest.log`）。其后的插件确认失败重试属于追加改动，单独验证。
- 当前源码范围更新为 310 个弹层调用点、99 个原生控件点（均在组件库）、22 个未连接页面候选。未连接页面继续保留分类与代码审查，不因未出现在导航中排除，也不擅自恢复旧业务入口。

## 四种模式的入口观察矩阵

本轮逐一访问 81 个不需要业务实体 ID 的地址，保存了截图、可访问树和页面宽度。以下仅表示入口观察，**不代表该入口全部详情、标签、弹窗或业务状态通过**。兼容跳转、前置条件和后端待接通入口单列；仍在加载的记录不算通过。

| 地址 | 桌面明亮 | 桌面暗色 | 移动明亮 | 移动暗色 |
| --- | --- | --- | --- | --- |
| `/` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/applications` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/asset-conversion` | 兼容跳转待复验 | 兼容跳转待复验 | 兼容跳转待复验 | 兼容跳转待复验 |
| `/asset-conversion/create` | 兼容跳转待复验 | 兼容跳转待复验 | 兼容跳转待复验 | 兼容跳转待复验 |
| `/automations` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/automations/new` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/center` | 待接通提示 | 待接通提示 | 待接通提示 | 待接通提示 |
| `/center/audit` | 待接通提示 | 待接通提示 | 待接通提示 | 待接通提示 |
| `/center/branding` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/center/capacity` | 待接通提示 | 待接通提示 | 待接通提示 | 待接通提示 |
| `/center/instances` | 待接通提示 | 待接通提示 | 待接通提示 | 待接通提示 |
| `/center/login-hosts` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/center/model-specs` | 目录失败待查 | 目录失败待查 | 目录失败待查 | 目录失败待查 |
| `/center/observability` | 待接通提示 | 待接通提示 | 待接通提示 | 待接通提示 |
| `/center/risks` | 待接通提示 | 待接通提示 | 待接通提示 | 待接通提示 |
| `/center/runtime-events` | 待接通提示 | 待接通提示 | 待接通提示 | 待接通提示 |
| `/center/sandboxes` | 待接通提示 | 待接通提示 | 待接通提示 | 待接通提示 |
| `/center/usage` | 待接通提示 | 待接通提示 | 待接通提示 | 待接通提示 |
| `/center/workspaces` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/desktop` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/files` | 入口观察 | 入口观察 | 加载中待复验 | 入口观察 |
| `/forbidden` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/highlights` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/knowledge` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/maas/coding-agent` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/market` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/market/agent` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/market/agents` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/market/genui` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/market/models` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/market/plugins` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/market/skills` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/market/workflow` | 入口观察 | 入口观察 | 空壳待复验 | 入口观察 |
| `/market/workflows` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/matters` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/memory/personal` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/notifications` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/profile` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/profile/api-keys` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/profile/billing` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/profile/devices` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/profile/model-access` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/profile/token` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/session` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/session/heart-to-heart` | 入口观察 | 入口观察 | 加载中待复验 | 入口观察 |
| `/settings` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/tenant` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/tenant/agent` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/tenant/agent/git-studio` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/tenant/agent/observability` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/tenant/agent/oci-studio` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/tenant/agent/source-studio` | 待接通提示 | 待接通提示 | 待接通提示 | 待接通提示 |
| `/tenant/agent/studio` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/tenant/audit` | 待接通提示 | 待接通提示 | 待接通提示 | 待接通提示 |
| `/tenant/capacity` | 待接通提示 | 待接通提示 | 待接通提示 | 待接通提示 |
| `/tenant/default-password` | 待接通提示 | 待接通提示 | 待接通提示 | 待接通提示 |
| `/tenant/endpoints` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/tenant/enterprise-integration` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/tenant/exchange-rates` | 待接通提示 | 待接通提示 | 待接通提示 | 待接通提示 |
| `/tenant/gateway-security` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/tenant/instances` | 待接通提示 | 待接通提示 | 待接通提示 | 待接通提示 |
| `/tenant/login-events` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/tenant/models` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/tenant/models/new` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/tenant/observability` | 待接通提示 | 待接通提示 | 待接通提示 | 待接通提示 |
| `/tenant/plugins` | 加载中待复验 | 加载中待复验 | 加载中待复验 | 入口观察 |
| `/tenant/quotas` | 待接通提示 | 待接通提示 | 待接通提示 | 待接通提示 |
| `/tenant/risks` | 待接通提示 | 待接通提示 | 待接通提示 | 待接通提示 |
| `/tenant/runtime-events` | 待接通提示 | 待接通提示 | 待接通提示 | 待接通提示 |
| `/tenant/sandboxes` | 待接通提示 | 待接通提示 | 待接通提示 | 待接通提示 |
| `/tenant/skills` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/tenant/speech-recognition` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/tenant/tags` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/tenant/teams` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/tenant/traces` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/tenant/usage` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/tenant/users` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/tenant/websearch` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/tenant/workflows` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/welcome` | 入口观察 | 入口观察 | 入口观察 | 入口观察 |
| `/workspace` | 前置条件不足 | 前置条件不足 | 前置条件不足 | 前置条件不足 |

## 较早回归记录（不替代本轮验证）

- 第三轮全客户端：492 文件、3779 项测试全部通过（full-regression-third.log）；该结果不替代全站主题/视口与业务状态验收。
- 文件/颜色/单复选/删除确认的定向检查已修复并通过；新增共享 Popconfirm 确认、取消、失败重试与防重复提交检查通过。
- 原固定 960px 的工作流测试改为共享容量断言；模型目录观察器模拟改为真实异步通知，目录增量加载检查通过。
- 插件配置与目录组合测试超过原 5 秒限制；单项 20 秒验证成功后，为这些完整交互设置 15 秒测试窗口，重新验证中。
- 组件入口、原生控件绕过、保存外观属性、弹窗容量边界检查通过。

## 本轮追加证据

- 管理台实际巡检已扩展到平台模型资产、登录 Host、工作区管理、企业用户、模型、供应商、语音、网关、追踪、团队、企业集成、插件与技能。逐次 DOM 记录在 `.local/control-audit/route-observations.json`，记录区分加载中的入口与加载后的入口；均不代表完整页面验收通过。
- 工作区新建、用户新建、邮箱域编辑、技能新建弹窗已在 390px 暗色下展开；未修改密码、安全策略或绑定外部渠道。其余主题与完整编辑流程待验。
- 记忆弹窗 320×480 复验：顶部 12px、外框底部 480px、操作区底部 452px，正文独立滚动；保存为透明背景、浅紫文字。截图为 `.local/control-audit/memory-short-mobile-dark-fixed.png`。
- 管理台 ProTable 自生成查询按钮仍为实心的问题，已在 DataProTable 统一修正并在浏览器确认透明背景、主题文字；新增查询/重置回归通过。
- 清除了插件组合两条 max-width 和工作流节点查找 max-width。新增导入别名样式检查与浮层自定义类几何检查，目前 5 项边界检查通过。
- 新增共享 ChoiceCard、ColorSwatch、ColorSwatchRow；语音未配置与颜色控件共 16 项定向检查通过。会话、语音模式共 44 项通过。
- 语音识别管理页未配置 provider 为空导致渲染崩溃已修复；390px 暗色实页复验通过，未配置时保存禁用，选择框与开关补充可访问名称。
- 隔离环境补充了独立企业，保留个人与企业两个场景。企业管理接口对个人归属的拒绝不能作为企业页面验收证据。
- 第二轮失败已逐项处理，第三轮客户端回归通过。之后新增 TreeRow 的独立键盘/嵌套交互回归及类型检查通过；并发开发变更仍需要继续纳入检查。

## 尚未收口

- 所有未验入口、管理台、编辑器与完整详情状态。
- 源码清单中的 360 个浮层/确认入口调用点、40 个分段/标签调用点继续展开，不将调用数当独立弹窗数。
- 22 个未连接页面候选需区分待接通能力与遗留孤立页面；当前没有自动删除。
- 页面/遗留预设视觉规则已大量清理，仍需检查未覆盖的复合选择器、布局影响及第三方编辑器。
- 最后改动后的全量回归、构建与隔离环境清理。8080 实测 503，原因与迁移阻塞见下方；前端类型检查、构建成功不能替代运行服务核验。

## 孤立页面候选的入口分类

- 19 项属于平台/企业运维治理与默认密码、审计、汇率旧实现；当前路由明确使用待接通说明组件，旧实现及其下游组件仍纳入静态控件边界检查，不擅自恢复业务路由。
- `center/LoginHostDetailPage.tsx`：旧独立详情无当前路由引用，现入口 `LoginHostsPage`；保留并记录旧实现，未宣称浏览器覆盖。
- `center/OverviewDashboardPage.tsx`：旧平台总览无当前路由引用，现入口为 `CenterLandingPage`。
- `ops/instances/InstancesRuntimePage.tsx`：未接通的旧实例双面板；强制停止已使用 danger，确认弹窗补齐 danger，并修正必须明确勾选风险确认。
- 上述合计 22 项。它们不等于 22 个在线页面，也不因未连接而豁免共享组件规则。

隔离环境第一轮 `ui_system_1a109836b19c4102` 已在退出流程验收后清理；后续环境由同一脚本重新创建，数据库与附件清理回执保存在 system-browser.log。新版脚本使用正常登录恢复验收账号，不复活已撤销会话。


## 后续实页与共享层整改（2026-10-13 中午）

- 工作区新建及配额修改、项目编辑、个人供应商及模型表单均补齐桌面 1280×900 与短屏 320×480 的明暗主题记录。表单主体滚动、页脚可达、无页面横向溢出；没有把未提交的模型/凭据表单算成业务成功。个人供应商模板为空、标准模型资产为空，仍明确记录前置条件不足。
- 配额前后对比从页面自有表格样式改为 `advanced/ComparisonSummary`；短屏每行展开完整数值，避免原有省略号把额度差异隐藏。证据：`workspace-quota-*.png`。
- 5 个业务图表消费文件迁到 `advanced/ChartCanvas`，统一实例生命周期、容器缩放、明暗坐标/图例/提示框；应用不再独立注册和初始化 ECharts。图表及日期范围有四种模式记录，实际选择完整起止日期并确认回填。移动范围输入改为上下两行，完整时间可读。证据：`shared-chart-range-*.png`、`shared-range-complete-values-short-dark.png`。
- 工作流手机节点展开按钮原来位于屏外；通过“定位节点”在移动端直接打开共享配置抽屉，明暗模式实测包含 Monaco 提示词。编辑中切换视口保留容器和内容，避免重建表单。证据：`workflow-phone-finder-opens-form-*.png`、`workflow-final-monaco-short-*.png`、`workflow-stable-form-rotation-short-dark.png`。
- 会话插件组合真实业务弹窗补验桌面明暗、短屏及配置滚动，保存组合是主题色文字、透明背景；移除插件先危险确认。某插件提示“配置声明暂时无法解析”，未据此宣称配置执行成功。证据：`session-plugins-final-*.png`、`session-plugins-config-*.png`。
- 独立库创建项目后，概览、会话、记忆、收藏夹、资料、文件、设置 7 个标签分别记录四种模式的入口；编辑表单四种模式可达。发现归档直接执行，已在项目页、项目菜单、会话菜单补齐共享危险确认，取消不发请求。证据：`project-edit-*.png`、`project-archive-confirm-short-dark.png`。这些记录不覆盖各标签全部条件操作。
- 共享 Modal/useModal/App/Popconfirm 保留旧 `okType="danger"` 的语义，危险确认使用红色文字、透明背景。API Key 删除与品牌资源重置返回异步结果，失败保留确认框供重试；等待中防重复执行。
- 旧扫描漏掉 `:is()`、`:where()` 内的控件。规则现递归解析正向选择器，也检查 Card、Alert、Tabs、高级输入组件及兼容预设。清理 18 个宿主 CSS 文件中的 96 条、19 个兼容预设中的 114 条外观声明；混合规则保留非控件业务内容分支。另清理人工输入旧自绘单复选样式与新增 Git 树按钮内边距覆盖。新边界用例覆盖别名、嵌套选择器及排除选择器。
- `basic/Card` 使用正文密度枚举，`ChoiceInput presentation="card"` 统一单/多选卡片的选中、禁用和键盘焦点。人工输入两套真实业务组件与全站 CSS 一起挂载复验；“确认继续”“提交并继续”计算背景均为透明，文字为主题色，两个提交回调正常执行。四种模式及短屏滚动记录：`interaction-choice-*.png`。
- 实际暗色桌面仍出现白色 Agent 输入框，定位到共享 DesktopWorkspace 的硬编码白底与页面局部主题变量。已删除这两层覆盖，重新加载后实测背景 `rgb(17, 24, 39)`、文字 `rgb(226, 232, 240)`；桌面和 320×480 明暗主题均已复验。只输入演示文字后清空，未发送消息。证据：`desktop-composer-fixed-*.png`。

## 本地运行的独立阻塞

当前 5173 页面正常，4310 与 8080 返回 503；进程工作目录仍是当前工作区，没有切换发布快照。只读核验发现数据库缺少 `0250_feishu_account_registration.sql`，已执行迁移无校验和变化、无额外迁移。尝试正常 CLI 安全迁移到 0250，被 `runtime_owner_present` 拒绝；只读锁查询确认持锁连接来自另一客户端。未绕过运行所有者锁、未停止其他实例、未对日常库写入验收实体。该阻塞不能通过 UI 构建或独立测试环境通过来消除。

最新校验：14 项 Node 边界检查通过；客户端类型检查通过；ESLint 0 错误、4 个既有 Flowgram any 警告；Vite 构建通过。证据分别为 `boundaries-controls-final.log`、`typecheck-controls-latest.log`、`eslint-expanded.log`、`build-controls-final.log`。构建之后的增量修改须另行核验。


## 文件应用与动态确认追加检查（2026-10-13 下午）

- 清单补入此前没有单列的 ConfirmActionButton / HighImpactActionButton 触发入口；浮层/确认入口调用点从 310 增至 354，不代表新增了 44 个独立业务弹窗。清单为每个调用点增加标题、显示条件与源码位置，避免只统计 Modal 文件名。
- 新工作区标签栏仍有页面样式和 Ant 下拉菜单内部覆盖，现使用 `advanced/EditorTabStrip` 的 Tab、Action、Header、List、Menu。共享层负责明暗色、焦点、选中、触屏关闭按钮及长菜单滚动；页面保留业务选择和关闭策略。静态扫描增加 `[role=tab/radio/…]` 控件主体，继续检查未命中 className 的覆盖。
- 该新增规则找出自动化建议的自绘单选卡片、插件上下文标签内边距覆盖，已改用 ChoiceCard/Radio.Group 并删除页面和兼容预设中的覆盖。确认创建使用共享加载态与主题色文字。
- 文件应用在独立库创建 Markdown 文档，实际修改、保存到 v2–v5，关闭未保存文档先确认；取消确认保留草稿。桌面 1280×900 和短屏 320×480、明暗主题均记录了编辑中保存按钮和关闭确认。原文编辑、项目文件编辑和文档批注的保存动作补齐主题色文字/图标；实测背景及边框均透明。证据：`file-editor-final-controls-*.png`、`file-discard-confirm-*.png`。
- 实页短屏发现文件浮动工具栏遮住“收起版本对比”，点击实际触发刷新确认。已改为共享 `advanced/EditorActionBar` / `EditorActionGroup` 承载操作，独立占位并可横向滚动；删除应用层浮动、透明度、鼠标命中样式。修正后版本对比可准确展开和收起，编辑区可用。证据：`file-version-toolbar-fixed-short-dark.png`。桌面与移动操作均来自同一共享组件。
- 文件列表仍会展示与原文档同名的历史导出附件；本轮没有把这一文件归并问题视作样式修复成功，需按文件业务规则另行处理。
- 继续补齐会话能力列表、推荐区和详情的停用确认与 danger 状态；项目归档、资料移除、工作流人工决定/发送事件失败会保留确认框。插件停用、卸载、工作流撤销、PDF 删除页异步失败处理及重试已做定向回归。
- 已完成增量回归：文件/标签栏 4 文件 54 项，原文编辑/项目编辑/工作流待办 4 文件 20 项，会话能力/项目 3 文件 30 项；后续新增的取消停用回归另计。原 500 文件 3804 项全量结果仅代表此前快照，正在运行最新全量检查。
- `file-tab-menu-short-light` 记录时被热更新重载回文件列表，该文件不作为标签菜单验收通过证据。


## 条件表单与输入组合追加检查（2026-10-13 下午第二轮）

- 独立环境 `ui_system_48c95a1ecd5e99d7` 已清理（`system-browser-scoped.log`）；换用当前编译产物创建 `ui_system_39fe43eb8c44bed0`。用户/团队列表仍失败，直接请求带企业 ID 时返回 `personal_space`。源码确认 `apps/api/src/app.ts` 注册 AdminRoutes 时仍使用 principal 的个人 tenantId，未读取该管理请求的企业上下文；没有改权限或绕过校验，相关完整行操作继续列为受阻。
- 登录 Host 的基础设置、SMTP 条件长表单和第三方登录条件字段补齐四种模式。发现放弃修改确认缺 danger，两个抽屉均已补齐。OAuth 首次改动时父组件读旧 imperative ref，导致保存禁用、关闭不提示；改用显式 dirty 状态上报，新增首改/取消保留回归，实页取消后保持草稿。没有保存 SMTP、OAuth 凭据或启用任何外部渠道。
- 短屏分享链接输入框挤压“生成链接”“复制”至竖排，新增 basic/FieldActions，在空间不足时整组换行。同步迁移登录验证码、用户临时密码、镜像探测，清理旧 OTP 页面布局类。四种模式证据 `login-host-field-actions-fixed-*.png`；保存仍为主题文字、透明背景。补齐飞书消息能力中文翻译，并去掉不存在的翻译键。
- 任务偏好页仍有三个伪单选按钮组，现改用 Radio.Group / ChoiceCard。此前默认完全访问直接写入，现复用 advanced/AgentFullAccessConfirmation，勾选确认后才能提交，取消保持原权限；浏览器只验取消，未启用。四种模式证据 `settings-preferences-*.png`、`settings-permission-confirm-*.png`。
- 语音输入的 OpenAI 兼容接口条件长表单补齐四种模式，未配置时保存禁用、正文可滚动，未输入凭据或访问麦克风。证据 `settings-voice-openai-*.png`。组织同步补齐四种模式与 Ant 下拉，未上传文件或执行同步，证据 `org-sync-fresh-*.png`、`org-sync-replace-*.png`。
- basic/UnitInputNumber 替代应用侧 SandboxUnitInputNumber，单位使用 Ant InputNumber suffix；团队配额等旧 addonAfter 也已迁移。ModalForm/DrawerForm 在共享层归一化旧 destroyOnClose，避免宿主自行兼容。
- 删除管理根组件的 ConfigProvider outlined 按钮默认值；边界检查同时覆盖原生交互 role 和 Button 伪 radio。另审核 30 个原生元素事件容器，其职责为键盘快捷键、拖拽画布、清空选择或阻止事件冒泡，未据此把它们误当按钮迁移。
- 复制状态在内容改变后会复位；异步旧值复制完成不再把新值标为已复制。兼容复制抛错时始终删除临时 textarea，避免隐藏输入框残留。会话代码块改用共享 CopyButton。
- 定向验证：FieldActions 消费端 7 文件 22 项；OAuth 首改保护 1 项；默认权限确认与复制清理 3 文件 6 项。`typecheck-preferences.log` 类型检查通过，`eslint-preferences.log` 0 错误/4 个既有警告，`boundaries-preferences.log` 14 项通过。随后增量仍须重新核验。
- 最近完整回归 `full-regression-confirmed.log` 为 502 文件中 501 通过、3814 项中 3813 通过；唯一失败为并发变更中的标签未保存标识。当前相关定向重跑 `latest-components-retest.log` 4 文件 16 项通过。**不能把此前 500 文件全绿当成最终当前源码全绿。**


## 共享操作收口与追加回归（2026-10-13 下午第三轮）

- 最新源码统计：20 个目录身份、29 个注册窗口（12 应用 + 17 管理）、47 个菜单主页、8 个菜单详情、97 个渲染 URL、30 个重定向、4 个外壳。360 个浮层/确认调用点、40 个标签调用点。90 个原生控件节点均位于共享组件实现中，不能把它们直接当成 90 个孤立页面控件；仍需按用途检查。22 个未连接页面候选保留前述分类。
- Agent 输入候选消息删除改用共享危险确认；取消保留内容，确认删除的组件回归通过。队列操作按钮也改用基础 Button，并清理高级组件中的重复按钮外观。四种模式证据 `composer-draft-confirm-*.png`；浏览器没有发送消息或确认删除服务器数据。
- 技能来源预览、市场搜索及模型标识验证改用 FieldActions。技能导入四种模式记录 `skill-import-*.png`；未导入外部技能、未据无提示的无效链接点击声称校验通过。暗色短屏抽屉实际宽 320px、桌面 640px，均在视口内。
- 商店详情返回、技能 YAML 展开、执行机制刷新改用基础 IconButton/Button，删除高级组件中各自的普通按钮外观样式。专用运行模式菜单项等仍由高级组件维护语义和键盘导航。
- 清除应用、管理台和 shared 中直接写剪贴板的实现，统一使用 basic/CopyButton 或 copyTextToClipboard；包括模型、Coding 接入、设备码、API Key、登录 Host、用户临时密码、技能/插件详情、会话与 OCI 配置。消息代码块从独立复制控件改为共享 CopyButton。复制失败不再报告成功；后备临时文本域始终移除并恢复原焦点/文本选择。新增边界规则禁止宿主重新接入底层剪贴板。
- 新增复制消费端回归 8 文件 65 项通过；共享复制与焦点回归 2 文件 8 项通过；高级组件复用回归 4 文件 60 项通过。此前 506 文件的全量检查唯一失败是偏好页仍检查旧自绘标识，已改查真实 Radio 选中状态，2 文件 51 项重跑通过；不将此前失败记录描述为全绿。
- 保存默认外观最新四种模式证据 `shared-save-delivery-*.png`：背景均为 `rgba(0, 0, 0, 0)`，文字为明/暗主题对应色。独立演示只证明共享默认值，不能替代全部业务调用状态。
- `boundaries-delivery-current.log` 14 项边界检查通过；`typecheck-delivery-current.log` 通过；`eslint-delivery-current.log` 0 错误、4 个既有 Flowgram any 警告；`build-delivery-current.log` 构建通过。最后的设备码复制增量与全量回归结果另行追加。

- 设备码及市场复制最终定向回归 `clipboard-devices-market.log`：3 文件 18 项通过。最新清单已再次生成，统计不变。


## 本次执行的最终检查与限制

- `full-regression-delivery-current.log`：506 文件、3838 项全部通过，运行 335.62 秒。全量运行期间追加的剪贴板消费端修改已用上列 65 项/18 项定向回归覆盖；共享焦点恢复 8 项单独通过。最后一次类型检查与 Vite 构建通过，14 项边界检查通过。
- 两个临时 schema `ui_system_39fe43eb8c44bed0`、`ui_controls_2ed66acb1dd041c5` 的进程已正常退出并返回 `cleaned: true`。临时附件、演示入口和本轮 cookie 文件已清理，浏览器视口恢复，临时标签关闭。没有停止或切换日常开发服务。
- 结束前实测 5173 = 200、4310/health = 503、8080 = 503。日常运行仍受既有迁移所有者锁阻塞。企业管理的 personal_space 拒绝仍未解决；涉及外部模型、渠道、凭据和运行结果的条件状态没有真实成功证据。
- **结论仍为未全站验收完成。** 静态边界与自动回归通过，不表示本表所有未验状态已完成，更不表示受阻页面正常。完整明暗/移动业务验收仍需按本表逐项继续。

## 用户指定恢复：会话侧栏与登录主按钮（2026-10-13 晚间）

- 按用户的新指示恢复会话侧栏的中性文字、12px 会话标题、紧凑内边距、浅色选中背景，以及桌面悬停/键盘焦点显示更多操作。侧栏图标按钮收窄，避免挤压项目名称；移动端操作保持可见并增加触控高度。
- 新增 advanced/SidebarNavigation 的 Link、IconButton、SectionButton、Row，接入会话历史、置顶会话、项目树及两个菜单触发器；清理宿主中对应外观和重复尺寸。新增组件也纳入样式覆盖扫描。
- 仅登录提交显式使用共享 Button 的 primary + solid，恢复实心主题底与白字；共享默认按钮和 SaveButton 规则不变。实测浅色背景 rgb(124,58,237)、暗色背景 rgb(108,52,204)，文字白色。320×480 登录按钮范围 x=28..292、y=403..443。
- 证据：sidebar-restored-{desktop,mobile}-{light,dark}.png 与 login-restored-{desktop,mobile}-{light,dark}.png，位于 .local/control-audit。侧栏为共享组件结合实际侧栏 CSS 的隔离预览，登录为真实 LoginDialog/LoginPage；未登录、未写入日常数据。
- 定向回归 5 文件 28 项通过；本次相关 ESLint、客户端类型检查、构建通过。全仓样式边界仍报告本次未修改的 BenchmarkEvaluation.css 六条覆盖，不将其描述为全仓通过。
- 此时重新读取的 8080 页面为 200，先前 503 的记录只代表当时检查，不再描述为当前状态。

## 消息操作图标回归复查（2026-10-13）

- 用户指出消息下方操作区几乎空白。隔离页面使用真实 SessionTimeline 复现：此前原生 28px 图标按钮被通用文字 Button 替换，左右各 15px 的内边距将复制、收藏、检查点、分支 SVG 宽度压为 0，双反馈 SVG 仅剩约 2px。不能把无边框规则理解为抹除原有控件尺寸。
- basic/IconButton 负责图标按钮几何、不可压缩图标与 ref 转发；advanced/MessageActionButton 保留紧凑尺寸、双反馈图标和成功/失败颜色。页面原有按钮尺寸及反馈图标覆盖已移除。桌面实际 28×28、普通 SVG 14px；375px 移动视口实际 40×40，双反馈 SVG 为 15px/11px。
- 同类扫描修复排队消息编辑/删除、应用列表固定、成员更多、任务建议关闭及对话导航收藏入口。危险删除继续经过 ConfirmActionButton。导航刻度与多行预览使用 advanced/TimelineNavigationButton，避免文字按钮的内边距与横向 flex 改变原有布局；原迁移预设不再承担此外观。
- 暗色实际预览另发现用户消息气泡固定浅色底、继承浅色文字的问题；气泡与固定提问遮罩改用共享主题派生颜色。
- 真实消息组件的收藏与分支回调计数、反馈菜单和弹窗打开均验证；隔离预览禁止业务 API，反馈读取明确失败，不把它当成服务器反馈提交验收。定向回归 7 文件 71 项、客户端类型检查、相关 ESLint、Vite 构建通过。
- 明暗桌面与375px移动预览截图位于 `.local/control-audit/message-actions-{desktop,mobile}-{light,dark}.png`。共享保存仍为透明背景主题色文字，登录显式 solid 保持不变。全仓边界扫描仍有 BenchmarkEvaluation.css 的六条既有覆盖，不能据此声明全站完成。
- 本轮为工作区修复，未再次部署测试站；测试站仍为 `eed7dc06451c`。
