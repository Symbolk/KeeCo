# 跨设备数字分身实施计划

用户最新角色定义、运行机制与验收优先级见 [长期在线个人助理](2026-10-25-companion-long-lived-assistant-design.md)。下文保留原有能力拆解与实施历史；不能将消息转待办、首页生成或常驻进程单独作为数字分身的整体定义。

**Goal:** 在同一权威账号下延续一个数字分身，统一长期职责、记忆、任务、配置与 Skill 驱动的首页，桌面、Web、移动端复用领域契约。

**Architecture:** 沿用身份、Session/Run、记忆、GenUI、技能、设备连接和选择性同步的原权威；Cordis 负责装配，SQLite/PostgreSQL 只负责存储适配。先补齐账号配置与运行准入，再接通本地分身、感知与首页，最后完成跨设备同步、执行交接和恢复。无云个人闭环先行，不以新增产品模式或集中云端作为前提。

**Tech Stack:** 现有 TypeScript、Zod、Cordis、React 共享组件、SQLite/PostgreSQL、原生 Session/Run 与同步端口。首期不引入区块链、独立任务引擎或第二套记忆服务。

日期：2026-10-25。状态：用户授权实施；各阶段只有相应验证通过后才能标记完成。工作区有大量并行改动，本计划只修改列明范围，不重置、切换检出目录或提交无关文件。

本轮进展：P1 配置与准入基础已完成；P2 已接通手动原生任务、独立设置、SQLite/PG 共享关系与执行策略，并补齐账号认领时的分身配置/会话引用保留。35 项后端、17 项前端测试及桌面/窄屏隔离验收通过。后台感知、通知、Skill 首页和跨设备数据同步尚未交付。证据及边界见[第二阶段验收](../reviews/2026-10-25-digital-companion-phase2.md)；[首批记录](../reviews/2026-10-25-digital-companion-phase1.md)保留当时状态。

相关设计：[主动智能体](2026-10-22-personal-companion-design.md)、[低功耗运行](2026-10-22-proactive-agent-low-power-runtime-design.md)、[设备互联](2026-10-24-device-interconnection-protocol-design.md)、[生成首页](2026-10-25-companion-generated-home-design.md)。按本计划推进，无须额外新建会话或子智能体。研发期间先完成代码与测试准备，再做静态交接及统一验证，不自动提交或发布。

## 1. 已核对的复用与缺口

| 领域     | 当前代码                                                                                                             | 可复用                                              | 必须补齐                                                                                      |
| -------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 人的账号 | `packages/identity/src/account-store-sqlite.ts`、`account-identity.ts`、`resource-identity.ts`                       | UUID v7 accountId、本地首次启动、认证及资源主体解析 | 跨设备证明同一账号，已存在本地账号的数据认领及完整引用迁移；不得按 default 名称合并           |
| 交心     | `packages/h2h/src/index.ts`、`context.ts`；`packages/plugins/src/builtin/sessions/service/src/personal-companion.ts` | PG 常驻关系、Session 别名、所有者检查、历史会话     | 当前依赖 PG 且能力上限禁止任务执行；补齐 SQLite 适配及受权原生执行，不靠提示词扩大权限        |
| 本地装配 | `apps/api/src/local-entry.ts`、`local-product-routes.ts`                                                             | SQLite owner、密钥库、原生执行端口                  | `personalCompanion`、通知当前列为不可用；补齐后按实际装配声明，不能先删除不可用标记           |
| 模型     | `packages/model-gateway/src/catalog/account-preferences.ts`；`apps/api/src/model-routing.ts`                         | 账号默认模型、可用模型目录、模型授权和显式选择      | 分身覆盖与账号默认分开；明确每个新 Run 的绑定，失效不静默换模型                               |
| 原生任务 | `packages/execution-plane/src/session-run-port.ts`、`harness/runs.ts`；`packages/plugin-platform/src/run-ledger*.ts` | Run、租约、隔离令牌、审批、恢复与执行回执           | 长期职责、感知游标与等待条件接入；跨设备交接必须在实际副作用执行点隔离旧执行者                |
| 数据同步 | `packages/plugins/src/builtin/sessions/service/src/sync/types.ts`、`engine.ts`、`handoff.ts`、`replicas-sqlite.ts`   | 快照、增量、授权游标、删除记录、离线意图、权威交接  | 分身配置/首页投影的领域接入；新源复用中立端口，不把配置行直接全库复制                         |
| 设备连接 | `packages/identity/src/peer-trust*.ts`；`packages/plugins/src/builtin/connections/service/src/peer-*.ts`             | 配对、设备身份、TLS、直连与中继相关实现             | 同账号数据接纳、撤销和密钥更新端到端验证；连接不等于授权或账号合并                            |
| 记忆     | `apps/api/src/local-peer-memory-sync.ts`；记忆 engine                                                                | 原生记忆 owner、作用域和版本                        | 多端事实冲突、修正/遗忘传播、旧副本重连不复活已删除内容                                       |
| 动态页面 | `packages/plugins/src/builtin/interactions/genui/src/index.ts`、`surfaces.ts`、`a2ui.ts`                             | 受信编译器、结构化数据、持久 surface、动作分派      | 账号首页投影、来源与数值口径验证、发布 CAS、兼容回退；现有 Session surface 不直接视为账号首页 |
| 首页数据 | `src/client/app/desktop/HomeOverview.tsx`、`homeDashboardData.ts`；`apps/api/src/personal-todos.ts`                  | 日程、待办、运行状态及原对象操作                    | 当前是固定展示，尚非 Skill 生成；数据采集需经后端原领域授权，不能只在前端隐藏                 |
| 设置     | `src/client/app/settings/settingsNavigation.ts`、`SettingsCenter.tsx`、`shells/UserTaskDefaultsSettings.tsx`         | 共用设置布局、账号查询缓存与基础控件                | 独立数字分身分类、配置持久化、加载/冲突恢复与实际消费者；没有消费者的选项不开放为已生效设置   |

上述为定向源码核查，不是完整平台验收结论。

## 2. 身份与运行适配收敛

`personal-local` 当前是本地入口及状态协议名，不定义另一类人、账号或工作空间。该入口与 PG 入口的业务装配差距必须逐项收敛，不能用改名冒充完成。新分身契约不引入此模式字段。

`default` 当前是首次免注册使用时的展示名，内部账号由后端生成 UUID v7；凭据标记为不可密码登录的本地凭据。保留现有数据、accountId 与授权，不能直接删除账号。新设备加入已有账号和独立本地账号的认领是两种流程；设备配对不触发自动合并。展示名称调整与身份迁移分别实施。

## 3. 分身设置契约

设置以服务端解析的 accountId 为键；请求不接受另传账号。新增配置复用该 ID，不再分配第二个人或产品模式。默认关闭主动运行、没有信息来源、没有通知渠道。

| 设置          | 实际消费点              | 生效规则                                                                                                        |
| ------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------- |
| 模型          | 原生 Run 创建及模型网关 | 跟随账号默认或固定已获准模型；显式会话选择优先，已开始 Run 保留绑定；固定模型不可用明确失败                     |
| 检测方式/频率 | 来源适配器和感知任务    | 优先事件，频率只控制允许补拉的来源；选择手动时不后台补拉；合并变化、退避和隐藏/电池策略，不按固定周期空调用模型 |
| 通知方式      | 原生通知分派及宿主适配  | 静默、应用内、系统通知按实际装配开放；静默时段使用保存的时区；同一通知跨端去重，推送载荷不默认含敏感正文        |
| 获准信息      | 原领域读取及执行准入    | 引用来源、资源和已有 Grant；设置只是更窄的选择，不能签发权限；每次读取和行动重新校验                            |
| 首页 Skill    | 原生技能解析和生成任务  | 固定安装版本或跟随当前生效版本；绑定在任务开始时确定，停用/撤销仍立即检查                                       |
| 启用/暂停     | 原生后台任务准入        | 设置写入不等于任务启动，正在运行任务按原取消/暂停契约收敛；不可用宿主拒绝启用，不伪造运行状态                   |

保存使用 expectedRevision/CAS，冲突返回 409，失败保留表单内容。配置版本、实际运行状态和未接通原因分开返回。前端不生成实体 UUID。展示主标题及必要分区，不堆叠产品介绍。

## 4. 分阶段实施

### P1：账号配置与执行准入基础（本轮研发批次）

文件：新增 `packages/contracts/src/companion-settings.ts`、`packages/h2h/src/settings.ts`、`apps/api/src/companion-settings.ts`、对应 PG migration 和 `tests/companion-settings.test.ts`；在 contracts/h2h 导出及 API 两个既有装配入口接入。

1. 建立版本化设置、严格写入 schema、空来源/静默默认值，拒绝未知字段和无效版本引用。
2. 在 H2H 所属领域定义账号配置 store 端口与服务，SQLite/PG 适配同一读取/CAS 合约。损坏配置报错，不恢复成更宽权限默认值。
3. 提供 GET/POST `/api/v1/personal-companion/settings`；账号仅由已认证身份解析，禁止用 userId/tenantId 回退。读取默认值无副作用，不创建账号或分身会话。
4. 建立运行策略解析端口：每次复核模型、来源 Grant、通知渠道、Skill 版本及宿主能力；关闭时不调用这些端口；缺少消费者的宿主不得启用。设置不是权限权威，也不产生第二个任务运行器。
5. 两个既有 API 入口装配同一服务。现阶段只开放配置基础 API，返回 `unavailable` 及缺失原因，不把尚未接通的配置渲染成可生效的 UI 开关。
6. 编写隔离测试：持久化/重启、双写冲突、账号隔离、伪造账号字段、损坏记录、过期授权、模型不可用、关闭后不执行、Skill 版本解析、不可用时拒绝启用。

P1 完成标准：上述基础契约与隔离测试通过。**不等于数字分身已启动、设置界面已交付或跨设备同步已接通。** 模型、检测及通知的生产消费者和界面在 P2/P3 共同完成，避免无实际消费的设置。

### P2：本地分身与独立设置形成运行闭环

文件：`packages/plugins/src/builtin/sessions/service/src/personal-companion.ts`、`sqlite.ts` 及新增 SQLite 分身适配；`packages/h2h/src/context.ts`；`packages/execution-plane/src/session-run-port.ts`；`apps/api/src/personal-companion.ts`、`local-entry.ts`、`local-product-routes.ts`；新增 `src/client/app/settings/CompanionSettings.tsx`，修改 `settingsNavigation.ts`、`routes.tsx`、`SettingsCenter.tsx`。

1. 抽取共享关系端口，SQLite/PG 均通过现有 Session owner 创建/读取分身会话；保留历史别名与会话 ID，不按设备再开一个分身。
2. 修改当前只允许交流的策略与服务端能力装配，逐能力接入受权原生任务；保留原审批、预算、资源权限。禁止直接放开全部工具。
3. 将 P1 模型配置接入原生 Run 创建；执行前重查配置/权限，已经开始的 Run 固定执行绑定。
4. 设置新增“数字分身”；只开放已有消费者的选项；显示真实保存/冲突/失效状态。当前模型不可用时保留选择并说明，不静默切换。
5. 个人无企业场景验证设置保存→重开→宿主重启→实际模型调用→暂停；再检查企业模型撤权。装配成功后才移除相应不可用标记。

### P3：感知、频率、通知及长期工作连续性

文件：`packages/plugins/src/builtin/automation/scheduler/src/plugin.ts`、`dispatcher.ts`、`store.ts`、`sqlite.ts`；`packages/channels/src/outbound.ts`；`packages/execution-plane/src/harness/runs.ts`；既有通知 owner 和桌面/移动宿主通知适配（接口核对后记录准确文件）。

1. 首批接入已可用日程、待办和原生任务事件；每个来源有可见范围、游标、编辑/撤回及断线缺口。外部办公消息按连接实际能力逐一扩展。
2. 检测频率进入来源补拉与退避，语义判断依据长期职责、变化和记忆；持续行动及必要等待进入原生 Run/检查点，不新建调度权威。
3. 通知配置进入实际分派，静默时段/时区和去重可恢复；宿主拒绝通知时显示拒绝，不宣称发送成功。
4. 用户撤权或暂停后复核已排队工作，保留已经发生的回执；断网不得冒充停止确认。
5. 隔离验证来源撤回、重复事件、重启游标恢复、频率变更、静默窗口、电池行为及实际能耗。未实测不写节能比例。

### P4：Skill 驱动首页

文件：已有 GenUI owner 和 `src/client/app/genui/SurfaceRenderer.tsx`、`A2uiSurface.tsx`；`packages/plugins/src/builtin/skills/service/src/*`；`src/client/app/desktop/HomeOverview.tsx`、`homeDashboardData.ts`；新增首页 schema、生成编排与领域投影适配，具体归属依原生端口核对确定。

1. Skill 明确数据选择、结构、排序、图表口径、来源引用和可用动作；通过原生版本解析进入执行绑定。
2. 读取获准数据形成有界证据集；模型生成结构化页面描述，受信编译器校验后发布。图表数值使用确定性计算并保留口径，不能由模型补造。
3. 发布 CAS 防旧结果覆盖，持久保留最近有效版本；增量更新不打断输入、焦点、滚动和审核。停用 Skill/撤销来源后旧页面按权限失效。
4. 操作绑定既有对象/任务，执行重新鉴权；不允许模型生成任意代码、URL 请求、SQL 或权限声明。
5. 首批以日程、待办、待确认事项验证真实生成与更新；模型协议夹具和真实模型内容质量分别记录。全局项目/会话导航不变，移动文件仅预览。

### P5：同一分身的多设备数据与配置同步

文件：identity 的 account claim/peer trust；`apps/api/src/local-peer-sync.ts`、`sync-transport.ts`；sessions service 的 `sync/*`；`apps/mobile/host/local-identity.ts` 与现有原生桥接；首页投影及配置 owner 的领域适配。

1. 完成同账号证明及明确的数据接纳；现有独立账号须先列出会话/凭据/权限/记忆引用并制定可恢复迁移，禁止静默按名称合并。
2. 对话/观察按增量事实同步；配置按版本冲突处理；记忆保留来源及修正/遗忘；首页同步逻辑内容及 Skill 绑定，大文件按需分块下载。
3. 连接同一后端与跨两个独立数据库是不同验收；浏览器不是独立受信执行节点。权限游标变化后重建投影，长期离线超过删除记录保留期必须全量重建，防止复活。
4. 本地直连可独立使用；可选中继转发密文。密钥轮换、撤销、备份恢复按现有 secrets/identity owner 实现；已解密历史数据不能远程收回。
5. 在两个临时 SQLite 节点及独立 PG schema 验证并发修改、断网补同步、账号隔离、删除/撤权、版本不兼容及移动缓存。

### P6：跨节点运行交接与完整验收

文件：原 `sync/handoff.ts`、`packages/plugin-platform/src/run-ledger*.ts`、delegation、channels 发件箱及通知 owner。

1. 每项外部动作有明确执行权威；跨节点交接保留审批内容版本、已发生回执、待核实结果和原任务 ID。
2. 隔离令牌在实际写入/发送点生效。分区时不因超时自行接管；缺少外部幂等/查询能力时保留未知状态，不承诺绝对一次投递。
3. 不要求所有设备在线投票，不新增固定唯一主云；首版受控交接，以可用性取舍换取防重复效果。
4. 完整场景：电脑感知→首页生成→手机/Web 查看→手机审批→受权节点执行→三端同回执；期间重启、掉线和重复提交不能丢状态或盲目重发。

## 5. 验证、回退与交付

本轮不连接业务云库，不自动导入个人资料，不变更运行配置，不覆盖现有账号。每批开发结束后统一验证；新测试仅使用临时 SQLite/附件/cookie，PG 采用 `scripts/acceptance/README.md` 指定隔离入口。不同端、协议夹具、真实模型、安装包、功耗分别记录。

P1 计划命令：`npx tsc -b packages/contracts packages/h2h`；`npx vitest run tests/companion-settings.test.ts`；相关文件 ESLint/Prettier 检查。API 组合变更补充 API 类型检查；全工作区既有错误单独记录，不以失败跳过新代码问题。未运行的检查必须明确列出。

停用分身不删除数据；版本回退保留配置和原会话；新契约使用版本字段，无法读取时明确拒绝。同步/迁移/发布操作均有独立验收门槛。后续 UI 与安装版交付不能以此基础阶段的通过代替。
