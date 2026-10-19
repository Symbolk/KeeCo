# 全应用 UI 复查（2026-10-13）

**本轮确认的回归已修复；共享控件整改尚未完成，不能判定全站验收通过。**

## 范围

- 12 个普通应用和 17 个管理/个人应用，共 29 个窗口注册；47 个菜单页、8 个菜单详情入口。
- 97 个页面路由模式、30 个跳转、4 个容器。路由数量不等于独立应用或已实现的业务数量。
- 静态扫描覆盖 350 处弹窗调用、40 处标签页调用。90 处原生控件实现均位于组件库内部。
- 12 个普通应用入口和 47 个菜单页保存了 236 组状态：1280×800、375×812，明亮与暗色。另打开 24 个二级、创作或历史入口。
- 这些是入口、空库、错误及占位状态记录，不是全部交互通过证明。部分初始截图仍包含异步加载或动画状态，以加载完成后的补查和本报告确认项为准。
- 使用独立 TEST 数据库临时 schema、附件目录和 cookie；未调用真实模型，未向日常数据库写入测试实体。前端始终代理当前工作区 Vite。

[完整源码清单](2026-10-13-ui-surface-inventory.md) · [页面证据](evidence/2026-10-13-all-app-ui-review/browser.json) · [补查证据](evidence/2026-10-13-all-app-ui-review/followup-browser.json) · [弹窗证据](evidence/2026-10-13-all-app-ui-review/overlays-browser.json)

## 本轮修复

1. 插件列表残留第三方 `lk-card-button` 类，污染共享 CatalogItem，把列表项拉成 290px 高的竖排卡片。移除旧类后恢复共享网格排版，手机首项约 159px；未增加页面覆盖。
2. 技能统计沿用旧管理容器的四列布局，手机文字被挤成竖排。新增共享 AdminMetricGrid，按可用宽度排列，页面只组合组件。
3. 链路统计把七列 grid 施加在 ProCard 外层，内容却处于内部 flex 容器。共享 StatisticCard.Group 管理内部自适应网格，删除页面对应布局与外观覆盖。
4. 工作流表格工具栏将授权、导入、新建挤在一行，中文逐字换行。共享 DataProTable 在窄容器中按完整操作换行。
5. 测试结果面板六条按钮背景、边框、颜色覆盖删除，改用共享 Button 的 primary 文字色。
6. 修正四处过时测试契约：任务偏好存储键、已停用的服务器偏好写入、跟随默认模型文案、密码能力测试数据。未为通过旧断言改动业务行为。

## 保存、危险操作和弹窗

- 实际打开了会话插件组合、知识库创建、工作流创建、标签创建、技能创建、供应商抽屉、域名基础信息、第三方登录配置、退出确认。
- 375px 下 Modal 宽 351px；320px 下供应商及域名抽屉宽 320px，内容可滚动。插件组合窄屏上下排列。
- 抽查的保存按钮均为透明背景、主题色文字和图标。退出登录先显示确认弹窗，确认按钮为 danger 文字色；未执行最终退出或配置写入。
- 登录按钮保留用户指定的实心主要提交例外；显式 `variant="solid"` 位于登录组件。
- OAuth 抽屉已补查稳定态：320px 视口下左边界 0、右边界 320、内容宽度与滚动宽度均为 320px；初次动画中记录不作为结论。
- 剩余依赖已有模型、工作流、技能版本、文件、消息的编辑、删除、异常及权限分支，仍需专用合成数据逐项覆盖。上述抽查不能替代 350 处调用的完整验收。

> 后续整改与 22/19 逐项核查见 [2026-10-14 记录](2026-10-14-ui-remediation.md)。以下保留当时状态，不代表最新剩余数量。

## 尚未完成

### 55 条高级目录组件覆盖，分布在 7 个文件

扩大扫描范围到 CatalogItem、AdminMetricCard、StatisticCard 后发现原规则的遗漏。常规边界测试通过，**不代表页面样式覆盖已清零**。

```sh
node scripts/audit/control-overrides.cjs --include-catalog
```

| 文件                                         | 残留声明 |
| -------------------------------------------- | -------: |
| app/pages/AutomationPage.css                 |        8 |
| app/pages/MaasPage.css                       |       11 |
| app/pages/MarketAgentResources.css           |        7 |
| app/pages/MarketPage.css                     |        3 |
| app/pages/MarketProductCard.css              |        6 |
| app/workspace/ResourceExplorer.css           |        2 |
| shared/pluginMarket/pluginCatalogSurface.css |       18 |

[完整声明](evidence/2026-10-13-all-app-ui-review/catalog-overrides.json)。后续须用共享组件的布局、密度及选中状态接口替代，再验证真实列表和网格；不能只将页面 CSS 换目录存放。

### 尚未接通和未连接页面

- 19 个菜单页明确显示“尚未接通”（平台 9、企业 10），只检查占位说明和导航，不计作功能完成。
- 22 个未连接页面候选仍存在：19 个对应待接通的历史页面、2 个 ops 运行页面、1 个 LoginHostDetailPage（现入口使用抽屉）。清单见源码盘点；未擅自删除或恢复入口。
- 编排画布、导入实现、详情页及文档编辑器的复杂状态，不因普通入口可打开而自动通过。

### 环境和数据限制

- 平台模型目录返回 HTTP 503、`community_model_hub_unavailable`，隔离环境未接通社区模型源，该页按失败状态记录。
- 未配置真实模型，交心问候失败、会话发送禁用；未将其计作会话生成通过。
- 无安装记录的工作区、无 ID 的历史事项或详情、无 OAuth 参数的认证入口，不能代表正常业务详情验收。

## 验证

- 最终全量前端：506 个文件、3804 项测试通过。
- 修复相关测试：目录/基准面板 7 项、管理响应式组件 20 项、更新测试契约的两个文件 96 项通过；不与全量数字重复累加。
- TypeScript、改动客户端文件 ESLint、Vite 生产构建通过。CJS 审计脚本通过 Node 语法检查；默认 ESLint 未配置 CJS 环境，不能称其通过。
- 常规共享组件边界 3 项通过；扩展目录扫描仍报告 55 条。
- 本地 8080 返回含 `/@vite/client` 的工作区页面，健康检查 ready=true，Vite 进程 cwd 为本工作区 src/client。
- 本轮修改未部署测试服务器。

## 隔离清理

已停止隔离 API 和浏览器桥接，直接查询 TEST 数据库确认 schema `ui_system_f4dfb1626af77d1b` 不存在，临时附件目录已删除；本轮临时标签已关闭，视口已恢复。工作区本地开发服务保持运行。证据见 [cleanup.json](evidence/2026-10-13-all-app-ui-review/cleanup.json)。

## 应用与菜单逐项索引

四态只表示已保存入口状态记录，不等于完整交互通过。

| Application / menu            | URL                              | Recorded modes | Pending implementation |
| ----------------------------- | -------------------------------- | -------------: | ---------------------- |
| 文件与资料                    | `/files`                         |            4/4 | -                      |
| 知识库                        | `/knowledge`                     |            4/4 | -                      |
| 记忆                          | `/memory/personal`               |            4/4 | -                      |
| 智能体中心                    | `/market/agents`                 |            4/4 | -                      |
| 事项                          | `/matters`                       |            4/4 | -                      |
| 应用商店                      | `/market/plugins`                |            4/4 | -                      |
| 会话                          | `/session`                       |            4/4 | -                      |
| 自动化任务                    | `/automations`                   |            4/4 | -                      |
| 能力转化                      | `/?purpose=conversion`           |            4/4 | -                      |
| 通知中心                      | `/notifications`                 |            4/4 | -                      |
| 系统设置                      | `/settings`                      |            4/4 | -                      |
| 全部应用                      | `/applications`                  |            4/4 | -                      |
| 平台总览 / 平台总览           | `/center`                        |            4/4 | yes                    |
| 平台总览 / 风险与待办         | `/center/risks`                  |            4/4 | yes                    |
| 租户 / 工作区 / 租户 / 工作区 | `/center/workspaces`             |            4/4 | -                      |
| AI 资源供给 / 标准模型资产    | `/center/model-specs`            |            4/4 | -                      |
| 域名与准入 / 域名与准入       | `/center/login-hosts`            |            4/4 | -                      |
| 平台审计 / 平台审计           | `/center/audit`                  |            4/4 | yes                    |
| 运行与运维 / 实例与运行时     | `/center/instances`              |            4/4 | yes                    |
| 运行与运维 / Sandbox 治理     | `/center/sandboxes`              |            4/4 | yes                    |
| 运行与运维 / 容量与调度       | `/center/capacity`               |            4/4 | yes                    |
| 运行与运维 / 可观测与告警     | `/center/observability`          |            4/4 | yes                    |
| 运行与运维 / 运行事件追踪     | `/center/runtime-events`         |            4/4 | yes                    |
| 平台成本与用量 / 平台用量分析 | `/center/usage`                  |            4/4 | yes                    |
| 网站外观设置 / 网站外观设置   | `/center/branding`               |            4/4 | -                      |
| 工作区总览 / 总览             | `/tenant`                        |            4/4 | -                      |
| 工作区总览 / 风险与待办       | `/tenant/risks`                  |            4/4 | yes                    |
| 模型与供应商 / 供应商         | `/tenant/endpoints`              |            4/4 | -                      |
| 模型与供应商 / 模型           | `/tenant/models`                 |            4/4 | -                      |
| 模型与供应商 / 语音识别       | `/tenant/speech-recognition`     |            4/4 | -                      |
| 模型与供应商 / 网关安全策略   | `/tenant/gateway-security`       |            4/4 | -                      |
| 模型与供应商 / 链路追踪       | `/tenant/traces`                 |            4/4 | -                      |
| 全局标签 / 全局标签           | `/tenant/tags`                   |            4/4 | -                      |
| 智能体与应用 / 智能体管理     | `/tenant/agent`                  |            4/4 | -                      |
| 智能体与应用 / 工作流管理     | `/tenant/workflows`              |            4/4 | -                      |
| 智能体与应用 / 运行监控       | `/tenant/agent/observability`    |            4/4 | -                      |
| 智能体与应用 / 插件治理       | `/tenant/plugins`                |            4/4 | -                      |
| 智能体与应用 / 技能管理       | `/tenant/skills`                 |            4/4 | -                      |
| 智能体与应用 / WebSearch 策略 | `/tenant/websearch`              |            4/4 | -                      |
| 组织与访问 / 用户管理         | `/tenant/users`                  |            4/4 | -                      |
| 组织与访问 / 登录记录         | `/tenant/login-events`           |            4/4 | -                      |
| 组织与访问 / 默认初始密码     | `/tenant/default-password`       |            4/4 | yes                    |
| 组织与访问 / 团队与成员       | `/tenant/teams`                  |            4/4 | -                      |
| 组织与访问 / 企业集成         | `/tenant/enterprise-integration` |            4/4 | -                      |
| 成本与治理 / 用量分析         | `/tenant/usage`                  |            4/4 | -                      |
| 成本与治理 / 汇率管理         | `/tenant/exchange-rates`         |            4/4 | yes                    |
| 成本与治理 / 预算与配额       | `/tenant/quotas`                 |            4/4 | yes                    |
| 运行与运维 / 实例与运行时     | `/tenant/instances`              |            4/4 | yes                    |
| 运行与运维 / Sandbox 治理     | `/tenant/sandboxes`              |            4/4 | yes                    |
| 运行与运维 / 容量与调度       | `/tenant/capacity`               |            4/4 | yes                    |
| 运行与运维 / 可观测与告警     | `/tenant/observability`          |            4/4 | yes                    |
| 运行与运维 / 运行事件追踪     | `/tenant/runtime-events`         |            4/4 | yes                    |
| 操作审计 / 操作审计           | `/tenant/audit`                  |            4/4 | yes                    |
| 个人中心 / 概览               | `/profile`                       |            4/4 | -                      |
| 个人中心 / Token 用量         | `/profile/token`                 |            4/4 | -                      |
| 个人中心 / 费用账单           | `/profile/billing`               |            4/4 | -                      |
| 个人中心 / 模型接入           | `/profile/model-access`          |            4/4 | -                      |
| 个人中心 / API Keys           | `/profile/api-keys`              |            4/4 | -                      |
| 个人中心 / 登录设备           | `/profile/devices`               |            4/4 | -                      |
