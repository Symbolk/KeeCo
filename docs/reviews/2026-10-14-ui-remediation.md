# 共享控件整改与入口核查（2026-10-14）

本轮关闭原清单的 55 条样式覆盖，并处理扩大扫描发现的同类覆盖；22 个页面候选已逐项定性。19 个菜单的后端缺口仍然存在，不能标为业务功能通过，也没有把旧页面直接挂回去制造“已接通”。

## 样式整改

- CatalogItem / CatalogLayout 在 `@keeco/components/advanced` 中统一列表、网格、密度、图标色调、选中、暂停和资源项呈现。CatalogLayout 不新增 DOM 容器，保留业务网格、导航及操作回调。
- 原 7 个文件的 55 条覆盖全部清除；继续清理 SkillsHub、协作目录、成员目录/抽屉、系统风格对 CatalogItem 内部的覆盖。Android 色调在共享 CatalogItem 内保留。
- 审计默认覆盖 CatalogItem、AdminMetricCard、StatisticCard、别名导入以及 catalog-item 内部选择器；不再需要额外开关才能发现这一类问题。[最终扫描](evidence/2026-10-14-ui-remediation/overrides.json) 为 `[]`。
- 保存仍使用透明背景、主题色文字/图标；登录保留用户要求的实心提交例外。弹窗尺寸由 basic/advanced 共享组件控制。

## 真实交互发现并修复

1. 插件配置表单使用运行时编译器，被浏览器 CSP 阻止；单元测试未暴露。将表单实现和样式迁到 advanced/PluginConfigEditor，并换用无需 eval/new Function 的 JSON Schema 校验器。未放宽 CSP。浏览器验证非法 capacity=0 阻止保存，修改为 17 后可保存，重开回填 17。另用 Node 的 `--disallow-code-generation-from-strings` 验证必填、最小值和额外字段检查。
2. 智能体调试历史内嵌查询字符串，被统一 API 层拒绝。改用结构化 query，补充使用真实请求层的历史加载/会话切换测试。浏览器显示两条调试记录，能切换到原问题和回复。

## 22 个未连接候选逐项结论

前 19 行与 19 个待接通菜单一一对应。后 3 行是替代入口或共享/旧实现，不能算成另外 3 个缺失应用。所有路径以 `src/client/admin/pages/` 为基准。

| 文件                                                                                                          | 对应入口                                     | 职责                         | 核查结论                                                                             |
| ------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------ |
| [center/OverviewDashboardPage.tsx](../../src/client/admin/pages/center/OverviewDashboardPage.tsx)             | `/center`                                    | 汇总面板                     | 平台用量返回空对象；告警返回固定零值。                                               |
| [center/RiskTodoPage.tsx](../../src/client/admin/pages/center/RiskTodoPage.tsx)                               | `/center/risks`                              | 风险与处置                   | 依赖告警、审计与用量；尚无完整风险来源和处置闭环。                                   |
| [center/InstancesRuntimePage.tsx](../../src/client/admin/pages/center/InstancesRuntimePage.tsx)               | `/center/instances`                          | 服务监控包装页               | 转用 ServicesRuntimePage；探活只有 id/status/detail，不具备旧页的节点/服务详情契约。 |
| [center/SandboxesPage.tsx](../../src/client/admin/pages/center/SandboxesPage.tsx)                             | `/center/sandboxes`                          | 沙箱治理包装页               | 当前是执行通道投影，缺完整生命周期/诊断契约。                                        |
| [center/CapacityDashboardPage.tsx](../../src/client/admin/pages/center/CapacityDashboardPage.tsx)             | `/center/capacity`                           | 容量包装页                   | 容量返回固定零值和空队列；动作记录不等于执行调度。                                   |
| [center/ObservabilityAlertsPage.tsx](../../src/client/admin/pages/center/ObservabilityAlertsPage.tsx)         | `/center/observability`                      | 告警包装页                   | 指标及告警集合为空的占位实现，不能显示为全部正常。                                   |
| [center/RuntimeEventsPage.tsx](../../src/client/admin/pages/center/RuntimeEventsPage.tsx)                     | `/center/runtime-events`                     | 运行事件包装页               | 通用事件和关联集合未接通；现有智能体监控仍独立可用。                                 |
| [center/PlatformUsagePage.tsx](../../src/client/admin/pages/center/PlatformUsagePage.tsx)                     | `/center/usage`                              | 平台用量                     | currentPeriod/previousPeriod/trend 为占位空值。                                      |
| [center/PlatformAuditPage.tsx](../../src/client/admin/pages/center/PlatformAuditPage.tsx)                     | `/center/audit`                              | 平台审计                     | GET /api/center/v1/audit 固定返回 data: []。                                         |
| [tenant/RiskTodoPage.tsx](../../src/client/admin/pages/tenant/RiskTodoPage.tsx)                               | `/tenant/risks`                              | 复用平台风险组件的租户包装页 | 租户告警、审计及风险动作不足；不是第二套独立应用。                                   |
| [tenant/DefaultPasswordPage.tsx](../../src/client/admin/pages/tenant/DefaultPasswordPage.tsx)                 | `/tenant/default-password`                   | 默认初始密码                 | 读取固定 configured:false，保存不可用；不改密码策略或绕过统一账号原则。              |
| [tenant/ExchangeRatesPage.tsx](../../src/client/admin/pages/tenant/ExchangeRatesPage.tsx)                     | `/tenant/exchange-rates`                     | 汇率管理                     | 列表有真实表，但字段契约与旧页不一致；同步返回 501。                                 |
| [tenant/QuotasPage.tsx](../../src/client/admin/pages/tenant/QuotasPage.tsx)                                   | `/tenant/quotas`                             | 预算与配额                   | /quota 返回 503 billing_policy_unavailable；读取和执行策略未就绪。                   |
| [tenant/InstancesRuntimePage.tsx](../../src/client/admin/pages/tenant/InstancesRuntimePage.tsx)               | `/tenant/instances`                          | 服务监控包装页               | 复用 ServicesRuntimePage，当前探活不能满足旧版监控契约。                             |
| [tenant/SandboxesPage.tsx](../../src/client/admin/pages/tenant/SandboxesPage.tsx)                             | `/tenant/sandboxes`                          | 沙箱治理包装页               | 执行通道数据不等于独立沙箱治理。                                                     |
| [tenant/CapacitySchedulingPage.tsx](../../src/client/admin/pages/tenant/CapacitySchedulingPage.tsx)           | `/tenant/capacity`                           | 容量包装页                   | 固定零值与空集合，无实际调度闭环。                                                   |
| [tenant/ObservabilityAlertsPage.tsx](../../src/client/admin/pages/tenant/ObservabilityAlertsPage.tsx)         | `/tenant/observability`                      | 告警包装页                   | 告警固定为空，处置尚未接通。                                                         |
| [tenant/RuntimeEventsPage.tsx](../../src/client/admin/pages/tenant/RuntimeEventsPage.tsx)                     | `/tenant/runtime-events`                     | 运行事件包装页               | 固定空 events/correlation，不能代表没有故障。                                        |
| [tenant/AuditPage.tsx](../../src/client/admin/pages/tenant/AuditPage.tsx)                                     | `/tenant/audit`                              | 租户审计                     | GET /api/v1/audit 固定返回 data: []。                                                |
| [center/LoginHostDetailPage.tsx](../../src/client/admin/pages/center/LoginHostDetailPage.tsx)                 | `现入口 /center/login-hosts`                 | 旧详情整页                   | 已由 LoginHostsPage 的基础信息和 OAuth 抽屉替代；无入口引用，不再重复接通整页。      |
| [ops/instances/InstancesRuntimePage.tsx](../../src/client/admin/pages/ops/instances/InstancesRuntimePage.tsx) | `无独立入口`                                 | 旧实例监控实现               | 不是额外应用；当前 center/tenant 包装页均转向 services 实现，保留为待迁移旧实现。    |
| [ops/services/ServicesRuntimePage.tsx](../../src/client/admin/pages/ops/services/ServicesRuntimePage.tsx)     | `被 center/tenant InstancesRuntimePage 引用` | 共享业务实现                 | 不是独立页面菜单；其两个上游包装页仍待后端监控契约接通。                             |

## 19 个菜单的契约证据

已在独立 TEST schema 对平台及企业账号做 21 项只读 GET 核对，原始状态和响应见 [contracts.json](evidence/2026-10-14-ui-remediation/contracts.json)。空库返回为空本身不足以认定占位；上述定性同时核对了实现源码：

- [ops.ts](../../apps/api/src/ops.ts)：平台运行投影、容量、告警、事件、基础探活及动作记录。
- [tenant-mirrors.ts](../../apps/api/src/tenant-mirrors.ts)：租户对应投影，多个指标仍是固定空值。
- [residual.ts](../../apps/api/src/residual.ts)：平台用量与告警占位、默认初始密码读取/保存。
- [admin-surfaces.ts](../../apps/api/src/admin-surfaces.ts)：两类审计固定空数组、汇率同步 501。
- [monthly-quota-admin.ts](../../apps/api/src/monthly-quota-admin.ts)：真实汇率读取字段；与旧页的 id/fetchedAt 契约不同。
- [sandboxes.ts](../../apps/api/src/sandboxes.ts)：执行通道事实投影，不是完整旧版沙箱管理能力。

处理方式：保留明确的待接通提示和原有权限边界；未擅自删除旧实现、伪造正常状态或以基础探活替代监控系统。接通这些菜单需要各业务服务补齐契约，不能通过共享组件样式修改完成。

## 交互验收记录

本轮使用合成个人/企业账号与独立附件目录。智能体调用本地协议替身，走真实快照、会话、运行和存储链路，不调用真实付费模型。

| 流程         | 本轮验证                                                              | 结论/范围                                                                                          |
| ------------ | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 插件目录     | 搜索、列表/网格、键盘进入详情、配置说明                               | 桌面明亮、手机明亮/暗色                                                                            |
| 会话插件组合 | 加入插件、展开配置、错误 JSON、修正、保存、重开回填                   | 手机暗色，弹窗 351px/视口 375px；保存透明                                                          |
| 回复操作     | 复制反馈、评价选择并提交、分支生成、来源跳回                          | 隔离会话实际写入成功，图标尺寸正常                                                                 |
| 检查点       | 打开恢复说明、取消                                                    | 原会话保留；未执行不可恢复操作                                                                     |
| 智能体工作台 | 修改提示词、保存、调试回复、打开历史、切换记录                        | 真实 API；本地模型替身；桌面/手机、明亮/暗色                                                       |
| 知识库       | 必填错误、创建、详情、编辑描述/状态、保存、危险删除确认并取消         | 手机暗色；回填与持久化正确                                                                         |
| 自动化       | 暂停创建、周/月计划、编辑回填、保存、网格、删除确认并取消             | 手机暗色；未执行定时任务                                                                           |
| 工作流       | 新建、节点库、添加节点、撤销/重做、填写、串联、保存、键盘打开连线选择 | 隔离企业管理台：试运行返回“隔离验收文本”，三个节点均已完成；版本发布面板和节点搜索弹窗可用；未发布 |

浏览器证据记录为本轮实际走过的分支。前轮的 29 个窗口、47 个菜单、97 个路由和 350 处弹窗源码盘点仍有效；入口四态截图、自动化测试和本轮操作不能代替每个权限/第三方依赖分支的真实联调。

浏览器补查还覆盖工作流桌面/手机明暗主题、320px 节点定位弹窗，所有记录的根页面宽度均未超出视口；保存按钮采样未发现实心背景。[浏览器操作与尺寸记录](evidence/2026-10-14-ui-remediation/browser.json)。

## 最终检查

- 前端全量 506 个测试文件、3805 项测试通过（包含新增历史回归）。
- 共享组件边界 3 项、目录覆盖扫描通过。
- TypeScript、改动客户端文件 ESLint、Vite 生产构建通过；构建保留第三方模块指令警告。
- 本轮没有部署测试服务器；本地继续使用当前工作区。

## 尚不能判定通过的能力

19 个待接通菜单如上；真实模型源、第三方凭据、生产沙箱、OAuth 回调、外部消息/邮件投递、文档远程检索等依赖未在隔离环境接通。其 UI 单元测试不是服务端闭环证明。不把这些项目改标为全站完成。

## 隔离清理与本地服务

已停止两组隔离 API，直接查询 TEST PostgreSQL 确认两个临时 schema 均不存在，两个附件目录均已删除。两次模型调用均为本地替身；含临时凭据的私有运行日志已删除。临时浏览器标签关闭，视口恢复。[清理证据](evidence/2026-10-14-ui-remediation/cleanup.json)。

8080 页面含 `/@vite/client`，5173 Vite 进程 cwd 为本工作区 `src/client`；没有切换到发布快照。
