# KeeCo 设备互联分阶段实施与验收计划

日期：2026-10-24。

状态：已按用户后续指令启动研发。P0 与 P1 首批进展见[实施记录](../reviews/2026-10-24-device-interconnection-first-batch.md)；Node 无云配对、有限授权及 TLS 的实现与隔离验收见[本批记录](../reviews/2026-10-24-device-interconnection-peer-lan.md)。Node 无云目录只读、材料分块及续传进展见 [P2 实施记录](../reviews/2026-10-24-device-interconnection-peer-files.md)。各阶段全平台退出条件尚未整体验收，不因开始研发视为已完成。

设计基线：[设备互联与协同协议设计](2026-10-24-device-interconnection-protocol-design.md)。本计划将其 D01—D16 转成实施任务和退出条件，不新增业务逻辑、技术栈或产品范围。G01—G15 为主文档当前源码复用与缺口编号。

## 1. 交付原则与阶段关系

1. 无云 LAN 闭环是首版必要条件，不得用“已连接一个云”的验收替代。
2. 多实例身份和独立凭据从契约阶段落实，不能先做全局单云再把隔离问题留给补丁。
3. 先让个人无企业、无管理员介入完成闭环，再验证企业资源扩展及策略限制。
4. 继续使用现有 Cordis、身份、授权、凭据、资源、Session delegation 与 AgentRunService 所有者，不另建第二套账本。
5. 只补足已讨论流程的缺口；库选型、Schema 映射和迁移清点不得改变已确定的主体、权限和执行规则。
6. 新增端口、协议、版本和配置必须具有真实加载、保存、消费、重启恢复与错误路径；未装配能力明确不可用。
7. 验收依[隔离约定](../../scripts/acceptance/README.md)进行。任何阶段都不得将构建、单测或协议替身成功写成真机/安装包/线上服务验收成功。

| 阶段 | 交付                                    | 依赖                | 退出条件概览                                                         |
| ---- | --------------------------------------- | ------------------- | -------------------------------------------------------------------- |
| P0   | 契约映射、依赖验证、历史引用与事务清点  | 已确认设计          | 字段、状态、所有者、升级和测试范围清楚；未确定项有明确记录           |
| P1   | 无云发现、配对、有限授权与 LAN 安全连接 | P0                  | 无公网/云账号完成身份验证和受限互访；不能访问未授权资源              |
| P2   | 文件只读、材料传输、分块恢复与业务提交  | P1                  | 获准目录可读取，固定版本传输可恢复，部分对象不冒充正式资源           |
| P3   | 本机及 LAN 原生整轮委托、结果回传与取消 | P1、P2              | 重复投递仍指向原运行，未知外部动作不盲重试，源端关闭行为依据实际依赖 |
| P4   | 独立多云、WSS/中继与跨通道恢复          | P0、P3              | 两独立云隔离成立，获准中继可用，断云不破坏 LAN                       |
| P5   | 选择性同步与独立导入的跨端补齐          | P2，涉及云时依赖 P4 | 只同步选中范围，原领域冲突及权限生效，历史不重新执行                 |
| P6   | 后续连接优化及独立协作增强              | 相应前置阶段        | WebRTC、细粒度远程能力、子任务、迁移分别验收，不互相冒充             |

P1—P4 构成此次首版互联与整轮委托闭环。P5 落实已定义的数据交换范围；不因首版上线自动开启同步。P6 延续前述后续能力边界，不是首版自动接管或后台运行承诺。

本计划不指定日期、工期、全新包名或未确认的线上接口路径。新增实现按各阶段的既有所有者组织；具体文件由 P0 的契约映射确定，不能为了预填文件清单另造系统。

## 2. P0：契约、依赖与迁移基线

### 2.1 实施任务

1. 对照主文档第 5—8 节，逐操作建立请求、响应、认证、授权、持久回执和错误恢复映射。
2. 核对现有严格 DTO 的版本规则；明确统一逻辑信封在旧 HTTP API 和新通道中的映射，保留旧请求窗口、摘要和去重事实。
3. 清点 `cloud:<tenantId>`、`device:`、`cloudOrigin`、凭据 AAD、endpoint、账号和委托引用，形成多实例迁移清单。迁移保持权威 ID 和可恢复性，不直接改旧 key、删解密密钥或重建账号。
4. 核对目标接单事务：inbox、Run 准入、outbox、预算预留及材料准备各自的所有者和提交点。需要统一事务时扩展原所有者端口；跨服务步骤保留恢复事实，不虚构分布式原子提交。
5. 核对现有账号绑定配对与“独立主体设备互信”的差异，明确目标侧主体、代行关系及资源授权的映射，避免隐式账号合并。
6. 逐平台验证 DNS-SD、网卡事件、TLS、OS 密钥接口和中继内层加密的成熟依赖。只评估能承载既定逻辑的方案，不替换协议边界。
7. 确定各逻辑操作的接收端硬上限和恢复保留条件；4 MiB/4 并发保持测试候选，未验证数值不得作为发布承诺。
8. 确定新增测试的落点及夹具，标记每个用例的模拟部分、真实运行部分和暂不可验证的平台。

### 2.2 源码与已有测试入口

| 内容           | 入口                                                                                                                                                                                                                                                            |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DTO 与版本     | [connection-transport](../../packages/contracts/src/connection-transport.ts)、[delegation-transport](../../packages/contracts/src/delegation-transport.ts)、[sync-transport](../../packages/contracts/src/sync-transport.ts)                                    |
| 出站定位与装配 | [device-authorization](../../packages/execution-plane/src/device-authorization.ts)、[account-connections-sqlite](../../packages/identity/src/account-connections-sqlite.ts)、[local-entry](../../apps/api/src/local-entry.ts)、[app](../../apps/api/src/app.ts) |
| 协议回归起点   | [连接 API 测试](../../tests/connection-transport-api.test.ts)、[委托 API 测试](../../tests/delegation-transport-api.test.ts)、[同步 API 测试](../../tests/sync-transport-api.test.ts)                                                                           |
| 路由与凭据     | [目录凭据门禁](../../tests/personal-local-delegation-directory-credential-guard.test.ts)、[远端路由测试](../../tests/personal-local-delegation-remote-routing.test.ts)                                                                                          |

### 2.3 退出条件

- D01—D16 均有对应协议/所有者和后续验收项。
- 现有字段、逻辑字段、需新增能力及待确认编码分开列出。
- 旧字段/摘要/主体及新协议的兼容或拒绝行为明确，不通过宽松解析悄悄改变权限。
- 多实例映射不依赖名称、邮箱或 tenant 文本相同。
- 已确定逻辑无新增分支；无法落地的依赖明确报告缺口，不以弱化认证绕过。

覆盖：G01、G03、G06—G08、G11、G15；验收 A01、A09、A25、A26。

## 3. P1：无云发现、配对与有限授权

### 3.1 实施任务

1. 在受信宿主实现网卡、地址和生命周期适配，按允许接口发布/浏览 DNS-SD；权限拒绝和接口不可用明确反馈。
2. 建立只承载互联协议的 LAN 受限入口；保留现有 device-host 的 Unix/loopback 边界，不将本机全 API 直接暴露。
3. 将附近发现、扫码、明确地址汇入候选连接流程；仅在身份验证后归并同一设备的多个端点。
4. 复用 identity/credentials 实现一次性邀请、对端验证、双方确认和持久恢复，保留两端原 accountId。
5. 在原授权领域接入精确资源/动作批准、短期使用资格和撤销；授权具有方向性，配对不授予全设备访问。
6. 装配 HTTPS/WSS 和设备身份校验，完成版本、能力及接收限制协商；错误不降级为匿名。
7. 从持久关系恢复连接，区分已配对、可达、能力可用和已授权。设置保存及重启后消费必须闭环。
8. 为手机补齐实际依赖的原生网络、凭据接口及共享 UI 入口；逐平台声明可用范围，不复用桌面结论冒充手机完成。

### 3.2 复用与回归

复用 [DeviceTrustPort](../../packages/identity/src/device-trust.ts)、[设备连接插件](../../packages/plugins/src/builtin/connections/devices/index.ts)、[ConnectionSupervisor](../../packages/plugins/src/builtin/connections/devices/supervisor.ts)、[授权插件](../../packages/identity/src/authorization-plugin.ts)、[凭据插件](../../packages/plugins/src/builtin/credentials/service/src/plugin.ts)。

已有测试起点：[personal-local-device-trust](../../tests/personal-local-device-trust.test.ts)、[identity-device-trust-pg](../../tests/identity-device-trust-pg.test.ts)、[connection-supervisor](../../tests/connection-supervisor.test.ts)、[device-host](../../tests/device-host.test.ts)、[device-gateway](../../tests/device-gateway.test.ts)。这些测试并不已经覆盖新 LAN 入口和真实手机。

### 3.3 退出条件

测试网络阻断公网，无云连接及云账号，仍能发现/扫码接入、配对和获得有限访问。观察网络请求证明没有必需公共云依赖。保留原账号、目录和凭据；未批准动作拒绝。多网卡、IP 变化、邀请重放、配对中断、重启恢复、密钥变化和单向撤销有明确结果。

覆盖：G02—G05、G11—G13；验收 A02—A08、A10、A11、A24、A27。

## 4. P2：文件读取与可靠材料传输

### 4.1 实施任务

1. 通过原文件/附件/Office 读取端口落实指定内容范围的只读授权；能力必须注册到原智能体工具目录并接受原运行和能力授权，不以人工文件传输按钮交付。手机结果呈现沿用原读取契约，不新增手机编辑路径。
2. 在原材料/制品所有者中补齐 prepare/status/putChunk/verify/commit/abort 语义；复用原策略、幂等提交和保留引用。
3. 固定源版本和清单，持久保存块确认，支持缺块续传、摘要冲突及源版本变化处理。
4. 完整校验后再次验权，由原资源所有者提交；对象与数据库之间的失败可恢复，暂存不可当正式资源读取。
5. 完成有界并发、磁盘/容量不足、控制消息优先、保留引用和垃圾回收行为。
6. 下载先验权并绑定固定版本，验证范围续传和访问撤销边界。

### 4.2 复用与回归

复用 [MaterialTransfer](../../packages/artifacts/src/material.ts)、[制品引用](../../packages/artifacts/src/references.ts)、[项目材料](../../packages/plugins/src/builtin/sessions/service/src/project-materials.ts)及现有文件读取领域。

已有测试起点：[material-transfer](../../tests/material-transfer.test.ts)、[project-materials-isolated.pg](../../tests/project-materials-isolated.pg.test.ts)。新增分块和真实网络故障用例不能只替换这些测试的名称。

### 4.3 退出条件

在无云 LAN 由原生智能体完成获准目录发现、固定版本材料传输、断线续传和原材料读取；人的界面只承担必要的信任及授权管理。同块重传不重复写入，同位置不同内容拒绝；源变更不产生混合对象；校验失败、提交失败、撤权及磁盘不足不会出现伪成功或未授权可读对象。

覆盖：G09、G11—G13；验收 A12—A15、A23、A24、A29。

## 5. P3：本机与 LAN 原生整轮委托

2026-10-24 进展：受限模型任务、原账本回执/结果、取消屏障及双端恢复见 [P3 首批实施与隔离验收](../reviews/2026-10-24-device-interconnection-peer-delegation.md)。后续已接通 Node 无云 LAN 的原工具执行、固定材料自动准备与缺块恢复、具体操作审批响应、原事件游标订阅，见 [P3 补齐记录](../reviews/2026-10-24-device-interconnection-p3.md)。智能体沿用原 sessions 插件调用，人的界面仅管理信任和授权。当前隔离验收不替代物理双机、多平台后台及任意外部副作用的验收，P3 全平台退出条件仍须逐项验证；不改变以下既定任务。

### 5.1 实施任务

1. 将连接选择及验证上下文接入原目标目录/transport resolver，确保本机执行仍直接使用本机账本。
2. 复用 RemoteDelegationService 和原 Run 准入，提交固定任务、目标、材料版本、权限上限、预算及截止。
3. 完成原关联投递、持久接单、缺依赖等待、重启恢复和结果保留；UI 区分送达、接单、可离开发起端、完成和结果发布。
4. 映射任务事件订阅、游标补读及审批响应，不为跨设备复制第二套消息流或输入框。
5. 复用取消屏障、原调用账本、预算与未知结果恢复；取消先到和提交先到均不得重复派发。
6. 按真实依赖验证源端关闭和移动后台行为。需要在线模型、源材料或批准时如实等待，不扩大离线资格。

### 5.2 复用与回归

复用 [委托传输](../../apps/api/src/delegation-transport.ts)、[委托接收](../../packages/plugins/src/builtin/sessions/service/src/delegation-remote.ts)、[原执行绑定](../../packages/plugins/src/builtin/sessions/service/src/delegation-execution-agentrun.ts)、[移动执行](../../apps/mobile/host/execution.ts)。

已有测试起点：[personal-local-delegation-inbox](../../tests/personal-local-delegation-inbox.test.ts)、[personal-local-delegation-restart](../../tests/personal-local-delegation-restart.test.ts)、[personal-local-delegation-run-budget](../../tests/personal-local-delegation-run-budget.test.ts)、[personal-local-delegation-renewal-usage](../../tests/personal-local-delegation-renewal-usage.test.ts)、[unified-session-delegation-pump](../../tests/unified-session-delegation-pump.test.ts)、[local-delegation-approval](../../tests/local-delegation-approval.test.ts)。

### 5.3 退出条件

无云 LAN 双受信宿主可整轮委托，目标只有一个逻辑运行；接单回执丢失、重复投递、进程终止和恢复不会自动重做外部动作。源端关闭只有在授权/材料/工具/预算独立条件满足时不影响运行。取消请求、停止确认、未知副作用和成果送达准确区分。

覆盖：G07、G08、G11、G12；验收 A16—A22、A24、A28、A30。

## 6. P4：多云与混合通道

### 6.1 实施任务

1. 按 P0 映射将目标定位接入系统实例和独立连接/认证绑定，完成经清点的可恢复历史迁移，不重新分配账号或任务 ID。
2. 支持设备分别添加两个独立云，按中继、执行、资源和存储用途分别授权。
3. 装配设备主动建立的 WSS 通道、获准会合和限定中继，验证内层对端身份及加密、配额与背压。
4. 路由先做权限/接收方/策略/费用过滤，再选择获准直连或中继；路由更新只恢复原目标任务。
5. 验证跨云资源使用的三项决定：目标执行准入、源资源访问、源资料向目标交付和保存。
6. 跨云转发仅在明确关系下开放；没有路径时不可达，不使用双云连接设备偷偷桥接。
7. 云断开、撤销或退出时保留本机与 LAN 能力，分别显示未决委托、材料依赖和结果状态。

### 6.2 复用与回归

复用 [本地目标目录](../../apps/api/src/local-entry.ts)、[HTTP transport/resolver](../../apps/api/src/delegation-transport.ts)、[设备资源接口](../../apps/api/src/device-resources.ts)、[出站授权](../../packages/execution-plane/src/device-authorization.ts)。

已有测试起点：[personal-local-delegation-directory](../../tests/personal-local-delegation-directory.test.ts)、[personal-local-delegation-directory-credential-guard](../../tests/personal-local-delegation-directory-credential-guard.test.ts)、[personal-local-delegation-remote-routing](../../tests/personal-local-delegation-remote-routing.test.ts)、[personal-local-delegation-scope.pg](../../tests/personal-local-delegation-scope.pg.test.ts)、[device-resource-usage-isolated.pg](../../tests/device-resource-usage-isolated.pg.test.ts)。

### 6.3 退出条件

两个隔离云具有独立身份、密钥、数据和授权；即使测试中有同名设备、相同历史 tenant/account 文本，也不会串凭据、串数据或合并主体。直连/中继切换保留原任务关联；未批准数据接收方变化不自动发生。一个或全部云不可用时 P1—P3 的 LAN 闭环仍成立。

覆盖：G06—G08、G11、G15；验收 A09—A11、A17、A19、A25—A28、A31。

## 7. P5 与 P6：明确后续范围

### 7.1 P5：选择性同步与独立导入

按主文档区分读取材料、副本同步、独立导入。扩展原领域适配与宿主装配，完成获准范围、快照基线、游标链、附件可用性、权限变化、冲突和删除恢复。不能为接通一类资源而默认同步全库。

复用 [sync/runtime](../../packages/plugins/src/builtin/sessions/service/src/sync/runtime.ts)、[sync/selection](../../packages/plugins/src/builtin/sessions/service/src/sync/selection.ts)、[sync/engine](../../packages/plugins/src/builtin/sessions/service/src/sync/engine.ts)和 [sync API](../../apps/api/src/sync-transport.ts)。

已有测试起点：[sync-selection-authority](../../tests/sync-selection-authority.test.ts)、[sync-restart](../../tests/sync-restart.test.ts)、[sync-cursor-enumeration](../../tests/sync-cursor-enumeration.test.ts)、[sync-watermark-late-commit](../../tests/sync-watermark-late-commit.pg.test.ts)、[sync-domains-sqlite](../../tests/sync-domains-sqlite.test.ts)。

退出条件：获准副本按原权威处理，独立导入由接收方生成新实体；权限/身份/预算不由普通同步修改；旧数据不复活，历史模型/工具/通知不重演。按资源类型和平台逐项列实际通过范围。

覆盖：G09—G11；验收 A23、A29、A32—A35。

### 7.2 P6：连接优化及独立协作增强

- WebRTC 仅作为后续传输适配，继续接受相同身份、授权、摘要、回执及错误测试；直连失败保留获准中继或明确不可达。
- 细粒度远程能力与分布式子任务复用原调用和委托账本，子授权/预算/接收方不超过父范围。
- 运行接续与资源权威迁移独立验收。复用 [handoff](../../packages/plugins/src/builtin/sessions/service/src/sync/handoff.ts)、[delegation-authority-fence](../../packages/plugins/src/builtin/sessions/service/src/delegation-authority-fence.ts)；未决外部动作必须核对，旧代次在可控执行点拒绝。
- 现有 [sync-sqlite-handoff](../../tests/sync-sqlite-handoff.test.ts)、[delegation-cloud-fence](../../tests/delegation-cloud-fence.pg.test.ts)可作起点，不代表完整运行迁移已可用。

这些能力分别开放，不能为了首版通过而让断线自动触发任务迁移或扩大外部智能体云端范围。覆盖验收 A36—A38。

## 8. 验收矩阵

所有用例记录实际端、版本、配置、路径、材料、授权及证据。以下是待执行验收要求，不是完成记录。

| 编号 | 场景/故障输入                                     | 必须观察到的结果                                                       |
| ---- | ------------------------------------------------- | ---------------------------------------------------------------------- |
| A01  | 协议版本不兼容、未知敏感字段、超限消息            | 在业务副作用前拒绝，给出可解释错误，不降级匿名                         |
| A02  | 测试网络无公网、无云账号、无云连接                | 发现、配对、有限访问、支持的任务及结果回传均闭环；网络记录无必需云请求 |
| A03  | 组播被阻断                                        | 扫码/明确地址在网络可达时可接入；真正不可达如实失败                    |
| A04  | 两网卡、同名候选、IP 变化                         | 仅验证同一身份后归并；换地址不新建账号或任务                           |
| A05  | 邀请过期、重复消费、错对端、配对中断              | 无越权绑定；原事务可查询恢复；不能显示未确认成功                       |
| A06  | 两端原有独立 `default` 账号                       | 配对后各自 accountId、资源和凭据仍保持；无按名称合并                   |
| A07  | 只批准手机读取电脑一个目录                        | 越目录、反向相册访问、进程操作和未批准任务均被后端拒绝                 |
| A08  | 已配对设备密钥异常变化、设备或权限撤销            | 身份需重验；新操作被正确阻断；断网不伪造撤权事实                       |
| A09  | 两个云同名设备/相同历史 tenant 或 account 文本    | 实例及发行方隔离成立，凭据不串用，主体不按文本合并                     |
| A10  | 把 grant 引用或凭据交给错误设备/受众              | 引用不赋权；持有者或受众不符拒绝                                       |
| A11  | 续签扩大期限、预算、目标、动作或再委托            | 超出原批准范围拒绝；原有限授权不变成万能权限                           |
| A12  | 分块断线、重启、重复块                            | status 返回已持久事实，只补缺块，得到同一固定对象                      |
| A13  | 同位置不同块、整体验证失败、源文件改变            | 冲突/校验失败准确，无混合对象或正式资源伪成功                          |
| A14  | verify 后数据库提交失败、提交回执丢失             | 查询/重试原提交恢复，不创建重复资源；暂存不公开                        |
| A15  | 上传/下载中撤权、磁盘满、到期清理与在途引用       | 按当前权限停止；错误可恢复；不误删有效引用或未决提交                   |
| A16  | LAN 整轮委托及本机执行                            | 两者复用原执行账本；本机不要求云或网络绕行                             |
| A17  | 提交重复、接单回执丢失、直连换中继                | 同一逻辑运行与去重证据，材料/权限不随路由扩大                          |
| A18  | 原 key 更换任务内容/材料版本/目标                 | 冲突拒绝，不悄悄当成新任务                                             |
| A19  | 执行设备失联或一个云不可用                        | 显示最后确认与等待，不自动改派或重做                                   |
| A20  | 源端关闭，分别具备/缺失材料、授权、工具、预算依赖 | 独立条件满足才继续；否则按具体原因等待/失败                            |
| A21  | 取消先于提交、取消与派发竞争、取消回执丢失        | 原取消屏障有效；接受取消与确认停止分开                                 |
| A22  | 模型或工具已发出但响应丢失                        | 查询原调用，无法证明未执行时保持未知，不重复计费/副作用                |
| A23  | 完成但源会话离线、结果到期                        | 执行完成、结果保留、送达分别呈现；到期不自动重跑                       |
| A24  | 手机前后台切换、系统回收、权限拒绝、缺少原生接口  | 按真实宿主能力暂停/恢复或明确不可用；文件无内容编辑入口                |
| A25  | 路由变化、跨云资源请求、未批准接收方              | 三项授权分别成立才交付；路由不能改变获准数据接收方                     |
| A26  | 旧 scope、旧摘要、旧窗口的迁移及恢复              | 原权威 ID、账号、密钥可恢复性和去重事实保留；旧操作不重新执行          |
| A27  | 插件配置/版本更新、停用及宿主重启                 | 新任务用生效版本，旧任务保留绑定且持续验权；设置真实恢复               |
| A28  | 卸载连接或关闭 UI，但远端已接单                   | 真实执行状态保留；不把断开写成远端已取消                               |
| A29  | 大文件并发同时取消、审批、撤权；对象 GC           | 控制操作可推进，容量有界；无有效引用误删或长期无主暂存                 |
| A30  | 同一事件重放、审批参数更换、超期答复              | 事件不重复应用，批准不能套用于另一动作                                 |
| A31  | 两端仅各连不同云、无共同路径；全云断开            | 前者明确不可达且无暗中桥接；后者 LAN 仍可用                            |
| A32  | 只选一组资源同步、请求其他范围或复用他人游标      | 仅返回授权范围，游标不能跨主体/选择范围枚举                            |
| A33  | 快照中断、增量重复/断链、游标过期、权限变化       | 正确补读或重建基线，无半份完整副本及越权激活                           |
| A34  | 并发资源修改、独立导入、同 ID 不同来源            | 原领域冲突处理；独立副本新 ID；来源冲突不覆盖权威                      |
| A35  | 长离线、删除后旧数据重连、同步历史任务            | 不复活删除，不自动触发模型/工具/通知或修改权限                         |
| A36  | 后续 WebRTC 可达/失败/切回中继                    | 业务协议行为与其他通道一致，身份和授权不降级                           |
| A37  | 后续子任务扩大预算/权限/接收方                    | 父委托边界生效，代行链可追溯                                           |
| A38  | 后续迁移封存、旧代次请求、未决外部调用            | 可控点拒绝旧写入；未知调用不重放；超时不自发双写                       |

每项涉及撤销时同时记录权威提交、通知到达、目标确认及后续操作结果。资格有效期、离线许可及外部不可控动作的限制不能被成功标记掩盖。

## 9. 验证层次与证据要求

### 9.1 契约与领域测试

使用现有测试入口补齐字段、版本、摘要、状态、幂等和授权断言。复用同一语义用例覆盖 HTTP/WSS/中继适配，不为不同通道修改领域期望值。

以下是已存在测试文件的回归命令示例，仅供未来阶段执行；本次文档整理未运行。仓库使用 Node 24，先完成需要的测试构建。

```bash
npm run build:test
npx vitest run tests/connection-transport-api.test.ts tests/delegation-transport-api.test.ts tests/sync-transport-api.test.ts
npx vitest run tests/connection-supervisor.test.ts tests/personal-local-device-trust.test.ts tests/material-transfer.test.ts
npx vitest run tests/personal-local-delegation-restart.test.ts tests/personal-local-delegation-directory-credential-guard.test.ts tests/sync-restart.test.ts
```

PG 用例只使用批准的独立测试数据库和临时 schema，未准备隔离环境时不运行。新发现的缺口应新增有行为区分力的用例，而不是只断言新函数存在。

### 9.2 双宿主与多云集成

- 分别启动独立数据根目录的宿主，使用独立 SQLite 或测试 PG schema、附件目录、cookie、身份与测试密钥。
- 两个云实例分别具有独立的可信身份和数据；即使物理运行在同一测试机，也明确记录为隔离集成，不冒充两个真实线上云。
- 在真实传输上注入丢回复、重复消息、延迟、断线、进程终止、磁盘/配额失败。注入范围只限验收宿主。
- 无公网测试在专用测试网络实施，记录阻断条件及网络观察，不改日常机器的网络策略来完成验收。
- 断线恢复检查原数据库/领域回执和外部调用次数，不能只看 UI 最后显示成功。

### 9.3 真机与产品流程

逐项列 macOS、Windows、Android、iOS、访问本机后端的 Web 和在线 Web 的实际结果。至少分别核验：系统局域网权限、真实发现/扫码、TLS 与密钥持有、重启/休眠/移动后台、共享目录与文件预览、任务交互和撤销。

没有在某个平台运行就记录未验收；协议设施替身、模拟移动屏幕、构建通过都不能代替原生安装验收。真实在线模型/企业资源调用需要已有授权，并单独记录依赖、费用及结果；它不是证明无云连接必需的前置条件。

### 9.4 清理与报告

测试结束关闭自有进程/监听和广播，清理临时 schema、SQLite、附件、cookie/profile、测试密钥库项、邀请及测试连接。仅清理本次验收明确拥有的资源，不删除用户日常配对、账号或业务数据。

报告包含：阶段、D/G/A 编号、代码/构建来源、平台与依赖、实际拓扑、身份及数据隔离方式、故障输入、预期/实际状态、持久回执证据、调用/费用事实、未覆盖范围和清理结果。采用现有入口格式时同时核对 `passed` 与 `cleaned`；未清理不能写成完整通过。

## 10. 升级、失败与交付门禁

- 原协议仍按其显式版本规则接受或拒绝；不能将目标 DTO 直接混入旧严格 Schema。
- 迁移先清点凭据、账号、资源、任务、摘要及未决请求引用；保存可恢复映射和所需解密能力，不未经迁移重写主键。
- 新旧插件可以服务不同已绑定任务，但同一工作项执行权仍由原租约/代次保证。依赖或 schema 不兼容时按原宿主规则排空，不能强行热替换。
- 回滚不能恢复已撤销权限，也不能把旧库恢复当作重新执行未决副作用的依据。
- 任何安全准入、幂等、数据归属或无云能力用例失败，不以通过类型检查、关闭校验或切换日常服务配置替代。
- 本计划不安排部署、发布或分支合并；后续实际发布另遵循仓库发布流程和安装验收要求。

## 11. 本轮文档交付核对

| 项目     | 本轮范围                                                          |
| -------- | ----------------------------------------------------------------- |
| 对话逻辑 | D01—D16 对应已讨论内容；未加入主云、全局共享库或自动接管          |
| 设计     | 完整流程、Cordis 划分、逻辑字段、状态机、恢复与边界               |
| 源码     | 只读核对复用入口及 G01—G15；不把源码存在当实机验收                |
| 实施计划 | P0—P6 依赖、任务、复用、退出条件与 A01—A38                        |
| 文档检查 | 新文档格式、相对链接、图代码块、差异及术语一致性                  |
| 未执行   | 业务代码修改、构建/业务测试、真实配对、服务配置、数据库迁移、发布 |

后续执行以主设计和本计划共同约束；实现遇到未确定的线级编码、依赖或参数时先完成对应验证和映射，不能自行改变已确认的产品及授权逻辑。

## 12. 跨设备会话接入纳入整体交付（2026-10-25）

依主设计第 17 节，补齐原会话导航的设备分组、获准目录、远端正文及事件读取、原会话继续输入、独立停止和审批权限。与 P1 的手机原生互联、P4 多云及 P5/P6 原领域适配一起推进；不以部分完成替代整体验收。

| 编号 | 场景 | 必须观察到的结果 |
| --- | --- | --- |
| A39 | 手机读取电脑和两个云的会话目录 | 按已验证设备分组，仅显示获准会话；同名云不合并，同一设备多通道不重复 |
| A40 | 手机打开并继续电脑会话 | 使用共享会话页面；保持源 sessionId，在原设备生成原输入及 Run；两端账号不变 |
| A41 | 只读、跨会话请求、修改执行配置、无附件权限 | 服务端逐项拒绝；不靠 UI 隐藏，不隐式扩大资源或外部智能体范围 |
| A42 | 提交回执丢失、事件重复、切换路径、重启 | 原 token 查询恢复，同一输入只接收一次；原游标补读，历史不执行 |
| A43 | 撤权、会话删除、源设备离线 | 停止读取/提交及后续可控派发；明确状态；不自动迁移或显示为已停止 |
| A44 | 手机前后台、设备切换、返回与窄屏键盘 | 读取与订阅释放恢复正确；草稿、位置与来源不串用；真实原生与物理拓扑分别留证 |

### 当前退出条件核对（2026-10-25）

Android／iOS 已以原生模拟器完成邀请配对、TLS 与原会话继续，在线双云按单实例节点和独立账号会话授权接通；PostgreSQL 四类原 ID 所有者已装配、原事务与运行封存屏障已隔离验收。各项结果与日志见[最新验收记录](../reviews/2026-10-25-device-interconnection-acceptance.md)，不将 Node、领域或模拟器的通过合并为全平台通过。

尚未达到整体退出条件：手机原生发现、文件／材料／同步／移交装配、手机 WebRTC、云端资源移交端到端通道及物理网络／权限／安装验收。云端资源通道还依赖待确认的“账号连接绑定现有宿主节点及密钥持有证明”关系；该问题不改变已经确认的单云实例节点和各账号独立会话授权。保留原任务范围，不另建手机业务逻辑或增加人工执行入口。
