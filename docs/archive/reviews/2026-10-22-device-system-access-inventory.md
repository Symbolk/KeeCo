# KeeCo 设备与系统接入实现盘点

日期：2026-10-22。范围：当前工作区源码及已有验收记录。配套设计：[设备与系统统一接入架构](../plans/2026-10-22-unified-device-system-access-design.md)。

## 1. 证据口径

本次按设备和系统接入的主要入口、宿主装配、关键领域实现、凭据存储及执行边界进行只读梳理。基线分支为 `test`，读取时 HEAD 为 `99332e22382bb23b65bed205e0c2988d92ba0216`；工作区已有未提交改动，包括本地装配、桌面宿主和日历接入，本报告将读取到的工作区实现纳入分析，不能据此推定远端部署版本相同。

- **源码事实**：已读取的类型、实现、路由及装配行为。
- **历史验收**：已有报告声称通过的具体范围；本次没有复跑，不累加重叠测试数量。
- **设计目标**：已有设计或本次建议，不能算作实现。
- **待核验**：需要隔离集成、实机、多进程或真实对端才能确定的性质。

本次没有访问真实账号凭据、连接企业业务库、发起登录或外部写入，没有运行接入验收、修改代码、配置或服务。测试文件的存在仅证明有相关测试入口，不证明当前版本测试通过。本报告不是全仓逐行安全审计，也不声称覆盖了所有动态安装插件。

## 2. 现状结论

当前已经存在统一连接服务 `ctx.connections`，但统一主要覆盖供应商注册、Cordis 生命周期、连接目录、部分连接状态与受信服务调用。设备身份、企业账号关联、交互节点、MCP、A2A、模型等仍有各自的数据所有者和凭据路径。

不能把现状描述为“完全没有统一能力”；也不能把“同一页面列出了设备和服务”描述为“所有接入已经统一”。继续优化应保留现有资源授权、任务账本和协议边界，将接入对象、生命周期、能力事实和跨域协调收敛，而不是复制这些权威。

## 3. 实现地图

### 3.1 通用服务连接

源码：[连接服务](../../packages/plugins/src/builtin/connections/service/src/connectors.ts)、[Cordis 服务装配](../../packages/plugins/src/builtin/connections/service/src/plugin.ts)、[HTTP 路由](../../apps/api/src/connectors.ts)、[执行目标](../../packages/execution-plane/src/connector-target.ts)。

- `ConnectionsHost` 暴露 `ctx.connections`；`createConnectorPlugin()` 按 Cordis Fiber 注册供应商。卸载会撤下注册并中止该适配器调用，保存的账号连接不随插件卸载删除。
- `ConnectorAdapter` 同时包含 `connect`、`refresh`、`updateCredential`、操作目录及 `invoke`。这适合当前有凭据的服务操作，但未独立表达系统实例、认证会话、通信通道和能力协商快照。
- `ConnectionRecord` 将所有者、可见性、操作集合、状态和原始凭据一起封装到 `credential_records` 的 `connection/<UUID v7>` 记录中。目录查询需要读取并解密记录；身份事实与秘密生命周期在存储上耦合。
- 当前主体入口仍接收 `tenantId/userId`，再调用宿主的 `resolveAccountId` 取得权威账号。个人连接验证所有者；组织可见性及 `grantedOperations` 参与检查，不能据此宣称已有完整的按消费插件、资源和任务划分的连接授权模型。
- `select` 对多个可用账号要求明确选择；`invoke` 检查绑定操作、当前记录、注册状态与取消，区分外部副作用结果未知。执行目标还复用任务绑定和审批链。
- 通用 `disconnect` 将本地记录标为 revoked、清空凭据并增加版本；适配器契约没有通用远端令牌撤销方法。因此该状态不证明提供方令牌已经失效。

### 3.2 账号设备配对、证明与保活

源码：[设备信任端口](../../packages/identity/src/device-trust.ts)、[SQLite 实现](../../packages/identity/src/device-trust-sqlite.ts)、[PG 实现](../../packages/identity/src/device-trust-pg.ts)、[设备认证](../../packages/identity/src/device-authorization.ts)、[设备主体授权](../../packages/identity/src/device-subject.ts)、[设备连接插件](../../packages/plugins/src/builtin/connections/devices/index.ts)、[保活监督器](../../packages/plugins/src/builtin/connections/devices/supervisor.ts)、[协议路由](../../apps/api/src/connection-transport.ts)。

- 设备插件是 `ManagedConnectorProvider`：把 `DeviceTrustPort` 放入连接注册器，身份领域继续拥有配对、凭据代次、设备状态和证明验证。
- `/api/v1/connectors/devices/*` 提供邀请、消费、凭据轮换/状态、lease/release 等自有协议入口；契约有显式协议版本检查。
- `ConnectionSupervisor` 只处理 bound/reachable、续租及重连观察，不把网络错误推断为撤权；释放 lease 不撤销设备信任。
- `DeviceSubjectAuthorizer` 解析设备证明后仍调用现有身份授权服务；当前存在 `ownerUserId` 兼容解析，不应把设备本身视为人的全部权限。
- 出站凭据独立走 `OutboundCredentialPort`，记录目标地址、目标 scope、代次和期限，使用宿主密封能力，不是共享 `CredentialStore` 的同一条存储路径。
- 另有较底层的[出站登记入口](../../apps/api/src/outbound-enrollment.ts)，由本机及服务器装配，供登记、轮换和遗忘出站证明使用。它校验对端响应与目标 tenant，拒绝重定向；远端已消费邀请而本地保存失败时明确返回 `remoteConsumed: true, enrolled: false`，不能把它与下一节带持久补偿的账号关联流程视为同一恢复实现。
- 该底层入口的 URL 校验允许 HTTP/HTTPS，未在此函数限定 HTTP 仅用于 loopback；与账号连接入口的 HTTPS 限制不同。必须核对宿主准入和部署策略，并在统一接入时明确秘密传输约束，不能将上层校验当作所有入口已经具备的保证。

历史证据：[设备连接统一验收](2026-10-18-connections-device-unification.md)、[应用级验收](2026-10-18-connections-application-acceptance.md)。报告明确保留同步、任务接管和目的端授权的独立边界。

### 3.3 本机接入远端 KeeCo 账号与企业服务

源码：[本地连接路由](../../apps/api/src/local-account-connection.ts)、[本地关联记录](../../packages/identity/src/account-connections-sqlite.ts)、[Web 设备码流程](../../apps/api/src/web-device-authorization.ts)、[Web 设备入口](../../apps/api/src/web-device-access.ts)、[远端设备访问服务](../../packages/identity/src/device-access-pg.ts)、[本地装配](../../apps/api/src/local-entry.ts)、[服务器装配](../../apps/api/src/app.ts)。

有两种入口：粘贴 `keeco-connect:` 一次性授权信息；或本机输入远端地址后发起设备码确认。后者过程为：

1. 本地 `/account/connection/authorization/start` 调用远端 `/device-access/authorization/start`，取得人可读码和仅宿主持有的秘密。
2. Web 登录会话在 `/account/device-authorization/inspect|approve` 核验并确认账号，服务端将批准转成普通的一次性设备配对邀请。
3. 本地主机轮询批准状态，完成 preview 和 pairing consume，将设备凭据密封并激活本地关联。
4. 后续查询远端 identity；设备凭据失效时结束本地关联。断开先停止本地出站，再尝试远端撤销。

重要边界：

- 这是 KeeCo 自有设备授权协议。拥有用户码、轮询和确认页面，不等于符合 RFC 8628。
- `authorizationOrigin` 限定 HTTPS 根地址及受限本机 HTTP，拒绝带凭据、查询、片段的地址；远端调用不跟随重定向。未看到在这条入口中使用独立的系统实例身份与信任配置对象，不能把 URL 格式检查当成完整企业身份验证。
- 人可读码定位请求，宿主秘密才能消费；远端使用哈希、过期、事务和会话复核。本地授权前半段保存在进程内 `pending Map`，重启后需要重新发起，后半段配对补偿有持久记录。
- 当前 `targetScope = cloud:<tenantId>`，出站凭据按 targetScope 保存。它缺少独立的系统实例维度；多个隔离部署的同名历史 tenant 引用会产生建连冲突，需要专门测试，不能据此直接宣称存在跨实例凭据泄露。
- `SqliteAccountConnections` 对本地主体关联不同远端 accountId 有显式拒绝，避免静默改属；多发行方身份映射和多实例关联不能靠放宽这个判断实现。
- `connecting/connected/revocation_pending/revoked` 混合了连接建立与补偿状态；首次 consume 前也调用 suspend，保证响应丢失时有撤销证明。需要保留恢复语义，而非机械改枚举。
- 断网撤销会将 `{key, code?}` 密封为 `revocation_secret`，同时删除普通出站凭据。保留的是原设备访问证明，而非独立的仅撤销凭据；这是现有补偿设计，与后续目标中的“仅撤销证明”存在差异。
- 连接只建立关联，不合并账号、不迁移个人数据，也不取得 Web 管理 cookie。

历史证据：[P3 接入验收](2026-10-18-local-account-device-access-p3.md)报告真实界面接入、双向撤销及重连，明确没有验证全部企业资源；[代理配置修复](2026-10-19-device-authorization-proxy-repair.md)显示 Origin 校验依赖受信代理配置，不能以关闭校验修复部署问题。

### 3.4 企业资源目录、模型与原生任务使用

源码：[本地资源入口](../../apps/api/src/local-account-resources.ts)、[连接模型](../../apps/api/src/local-connected-models.ts)、[企业资源协议](../../apps/api/src/device-resources.ts)、[模型流](../../apps/api/src/device-model-stream.ts)、[资源身份](../../packages/identity/src/resource-identity.ts)。

- 本地资源入口只允许既有连接和固定操作，不接受任意 URL 代理。
- `LocalConnectedModels` 使用连接、设备、资源来源与资源标识形成外部定位符，不复制企业模型密钥、账号、成员或模型记录到本地。
- 企业 `/device-resources/*` 包含目录、摘要、模型/对话、原生智能体调用、结果、取消、审批，另有语音资源接入；设备认证之后仍解析账号成员和资源可用性，执行主体显式 `admin: false`。
- 模型路径有设备代次、成员与授权复核、流读取边界及错误脱敏；是否达到统一的在途撤销时限需要实测。
- 这条链不是任意企业系统网关，也没有证明资料、记忆、全部工具等资源都完成相同覆盖。
- 当前企业资源来源维度已经存在，不能让“连接某企业”重新变成全局工作空间选择。

历史模型验收存在未完成案例；[工具发现与授权记录](2026-10-22-tool-discovery-authorization.md)也明确了真实模型任务失败及推理预算能力未声明的边界。本报告不将资源 API 存在等同于完整业务闭环通过。

### 3.5 同步、数据认领与跨设备任务委托

源码：[同步入口](../../apps/api/src/sync-transport.ts)、[同步运行时](../../packages/plugins/src/builtin/sessions/service/src/sync/runtime.ts)、[同步选择](../../packages/plugins/src/builtin/sessions/service/src/sync/selection.ts)、[认领入口](../../apps/api/src/remote-account-claim.ts)、[委托入口](../../apps/api/src/delegation-transport.ts)、[委托目的端](../../packages/plugins/src/builtin/sessions/service/src/delegation-remote.ts)。

- 同步有域适配器、选择范围、游标代次、水位和认领/退出治理；连接成功不会自动选中同步资料。
- 委托有独立 inbox/outbox、幂等接单、取消屏障、执行权代次、预算和回执；目的端使用其原生任务执行权威。
- `local-entry.ts` 装配相关路由和可用执行端口，部分路径取决于宿主注入和配置。不能据文件存在声称所有宿主都支持完整跨设备任务。
- 接入层可提供已验证对端与可用通道，但不应接管同步冲突、资源认领、任务状态机或结算。

### 3.6 远程交互节点与企业共享设备

源码：[节点握手](../../packages/interaction-node/src/handshake.ts)、[节点控制会话](../../packages/interaction-node/src/control-plane.ts)、[节点持久化](../../packages/interaction-node/src/store-pg.ts)、[WebSocket 入口](../../apps/api/src/interaction-node-ws.ts)、[企业设备登记](../../apps/api/src/interaction-enterprise-devices.ts)、[企业设备存储](../../packages/interaction-node/src/enterprise-devices.ts)。

- 交互节点采用另一个 `PairingAuthority`，记录 accountId/deviceId/nodeId、authorityDomain 和能力范围；通过持有秘密的握手、命令封套、回执与节点日志协调执行。
- PG 存储使用 `SecretsBox` 密封节点秘密；装配取决于 browser-use 配置及数据库/密钥条件，缺少持久端口时是进程内状态。不能用内存默认实现承诺真实部署的重启保全。
- 企业设备登记是可用性覆盖层，读取实时成员关系；具体派发还应经过节点、资源和命令授权。
- 当前装配已把登录设备封禁与该设备的节点撤销相联，但代码标明为 best-effort；缺少一次跨域原子提交的保证，需要持久恢复和传播测试。
- 节点持久化 `saveChallenge` 仍向 `interaction_node_pairings.id` 写入 `'pairing_' + newEntityId()`，与当前自有实体无前缀 UUID v7 约束不符。属于明确源码整改项，本轮不改写已有记录，也不推断历史引用已可直接迁移。

### 3.7 第三方系统：代码托管、日历、消息渠道

| 系统 | 实际入口及能力 | 边界 |
| --- | --- | --- |
| GitHub/Gitee | [仓库适配器](../../packages/plugins/src/builtin/connections/service/src/repository-hosting.ts)验证 PAT 对应 `/user`，提供仓库、分支及按宿主装配的克隆、推送、评审等操作 | 连接表单采用 PAT；不是浏览器 OAuth。默认新连接先授予三项读取操作；写操作仍须对应授权与执行检查 |
| 通用 HTTPS | [HTTP 适配器](../../packages/plugins/src/builtin/connections/service/src/http-request.ts)支持限定 audience 的 Bearer GET/POST，校验公网 DNS、固定拨号地址、拒绝重定向、有时限和响应大小上限 | 当前安全策略拒绝内网地址；不能直接充当企业内网通用适配器，也不能为支持内网直接关闭 SSRF 控制 |
| 飞书/Google/Outlook/钉钉日历 | [OAuth 协调](../../packages/plugins/src/builtin/meeting-agenda/calendar-auth.ts)与各提供方适配器；共享凭据存储、账号复核、连接记录与读取操作 | 本轮日历源码含未提交工作；协议参数和 PKCE 支持按提供方声明，不能推定各家一致；真实生产应用配置和账号验收另行核对 |
| 企业微信/腾讯会议日历 | [CalDAV 认证](../../packages/plugins/src/builtin/meeting-agenda/caldav-auth.ts)、[协议客户端](../../packages/plugins/src/builtin/meeting-agenda/caldav-api.ts)，显式输入同步账号/应用密码，固定服务及资源边界 | 不读取外部客户端私有凭据；不是自动复用已有操作系统登录 |
| 消息渠道 | [渠道凭据](../../packages/channels/src/credential-grant.ts)、[兼容来源](../../packages/channels/src/credential-source.ts)，新的 grant 使用共享凭据存储，入站与出站复用渠道领域适配 | 仍有旧 `channel_credentials` 兼容读取；`readSole` 歧义拒绝体现当前单提供方安装入口限制，不是一般化的多系统实例路由 |

### 3.8 MCP、A2A、ACP 与桌面外部智能体

| 接入 | 现有权威与实现 | 收敛时必须保留 |
| --- | --- | --- |
| MCP | [协议端口](../../packages/protocol-mcp/src/types.ts)、[已安装组件服务](../../packages/protocol-mcp/src/installed.ts)：安装/制品摘要、工具授权、端点及地址、stdio 进程隔离、调用账本和有界输入 | header/env 凭据在 approval 绑定中独立密封；迁移不得丢失包版本、受众和白名单绑定。协议连接与账号认证分别验证 |
| A2A | [身份授权端口](../../packages/protocol-a2a/src/authz.ts)、[对端凭据](../../packages/protocol-a2a/src/peer-credentials.ts)：按操作验证主体，对端凭据绑定 scope、peer、origin、revision | 入站 API Key 的摘要不能作为出站凭据；对端任务仍由协议和任务领域维护，不以连接状态冒充远端任务已停止 |
| ACP | [身份授权端口](../../packages/protocol-acp/src/authz.ts)：主体由宿主握手得出，逐会话操作重新授权 | stdio/进程事实不能由协议载荷自报；会话恢复、配置、权限请求等继续由协议适配器负责 |
| 桌面外部智能体 | [发现](../../packages/plugins/src/builtin/external-agents/discovery.ts)、[原生 ACP 适配](../../packages/plugins/src/builtin/external-agents/native-acp.ts)：受信启动入口、协议与平台检查、任务文件端口、可选模型转接 | 安装存在不等于协议已验证。外部私有状态和凭据不因接入而可读；首期仅桌面，不增加云端调度或 Web 到桌面转发 |

### 3.9 宿主本地能力、模型和企业身份接入

- [桌面宿主](../../apps/desktop/src/main.ts)负责 personal-local 后端生命周期和系统密钥库；[系统日历](../../apps/desktop/src/system-calendar.ts)调用宿主指定 helper 并受操作系统权限限制。此类宿主能力可以贡献能力描述，但不能强制套入“账号 Token 登录”。
- [模型凭据解析](../../packages/model-gateway/src/credentials.ts)使用 `SecretsBox`，其密文仍由模型领域记录持有；统一密码学并不等于统一凭据存储。模型目录、路由、预算和计量应继续留在模型领域。
- [企业身份配置](../../apps/api/src/enterprise-auth.ts)支持配置记录及加密秘密，部分 test/sync 等操作显式返回 `sso_provider_unavailable`。企业 SSO 配置页面存在不等于 OIDC/SAML/LDAP 等协议已完成。
- [管理凭据设计与实施范围](../plans/2026-10-18-cloud-credential-separation.md)明确使用、管理、设备证明分离；本次接入重构必须保留此边界。
- [连接来源页面](../../src/client/app/pages/ProfileConnectionsSection.tsx)聚合设备、服务及统一账号接入；[服务账号表单](../../src/client/shared/connections/ConnectServiceForm.tsx)从目录读取后仍硬编码筛选 GitHub、Gitee 和通用 HTTP。公共页面已有基础，尚非所有适配器共用的能力驱动接入流程。

## 4. 凭据与数据所有者对照

| 路径 | 当前秘密持有方式 | 接入/身份元数据所有者 | 目标迁移约束 |
| --- | --- | --- | --- |
| 通用服务、仓库、日历连接 | 共享 CredentialStore + SecretsBox | 连接服务；日历另存授权事务 | 分离逻辑元数据与秘密，保留现有 connectionId、所有者及操作范围 |
| 本机到企业/设备出站 | identity 出站记录 + 宿主 sealer | identity_account_connections、DeviceTrust | 保留 origin、代次、期限、补偿证明和原 AAD；先做凭据端口适配 |
| 设备入站验证 | 身份系统持有证明摘要与代次 | identity | 保留摘要，不迁成可逆密文；认证和签发仍由身份系统负责 |
| 交互节点 | 节点 PairingStore + SecretsBox，配置不足时进程内 | interaction-node | 保留持有证明、authorityDomain、命令账本与单写者限制 |
| MCP | 已安装 approval 内密封 headers/env | protocol-mcp + 插件安装权威 | 绑定制品、配置修订、端点及进程隔离；不复制全宿主环境 |
| A2A 出站 | peer vault 的 sealed headers | protocol-a2a/批准范围 | 保留 peer/origin/scope/revision AAD，明确与入站验证不同 |
| 模型/企业身份应用 | 领域表密文 + SecretsBox | model-gateway/identity | 保留资源/应用作用域与密钥轮换；用户端不领取企业 app secret |
| 消息渠道 | 共享 grant 优先，旧记录兼容 | channels | 明确多安装路由及旧记录退出，不能因删新记录回退为旧有效凭据 |

## 5. 设计必须解决的缺口

| 编号 | 证据与判断 | 影响和设计要求 |
| --- | --- | --- |
| G01 | 服务连接、账号设备、节点及协议连接使用不同对象与状态 | 建立统一语义和只读投影，保留各权威；不能靠一个 online/active 布尔值决定使用资格 |
| G02 | `cloud:<tenantId>` 出站定位没有系统实例维度 | 加入发行方/系统实例/连接身份，覆盖两个实例相同 tenant 或 account 文本值的隔离测试 |
| G03 | 服务元数据和凭据一起存储；其他域有独立密文路径 | 统一凭据治理端口，明确存储所有者与受众，渐进迁移，不建立第二套主密钥 |
| G04 | 连接目录和 grantedOperations 不能完整表达消费插件、资源、委托 | `ctx.connector` 调用现有授权权威；服务所有者、可见、可使用、可管理分别判断 |
| G05 | 通用 disconnect 没有远端撤销；设备补偿保留原访问证明 | 分别记录本地停止、远端撤销、在途结果、清理状态；设计仅撤销机制或重新认证撤销 |
| G06 | 日历有持久 OAuth 尝试，企业设备确认前段是进程内状态 | 抽取公共接入事务；协议状态由适配器解释，明确重启恢复和过期终态 |
| G07 | 设备封禁到节点撤销是 best-effort 联动 | 撤销权威提交 + 可恢复传播，派发继续权威复核，跨域不假设分布式事务 |
| G08 | 企业 SSO 部分只有配置；现有设备流是自有协议 | 能力矩阵按实际支持暴露，标准化需逐协议验收，不通过改名宣称兼容 |
| G09 | 通用 HTTPS 严禁内网，账号连接限制 HTTPS，底层出站登记仍接受 HTTP | 统一明确秘密传输底线；按调用位置和目标实例批准网络策略，不用全局内网开关，也不把上层检查当成全入口覆盖 |
| G10 | 交互节点 `pairing_` 前缀写入仍存在 | 后续停止不合规新写入，清点引用后可恢复迁移，不能借“协议 key”解释持久实体主键 |
| G11 | 连接 UI 将服务、设备及统一账号接入聚合；账号配置表单硬编码提供方 | 从适配器能力驱动入口；共用接入状态模型，但显示对象类型和具体授权范围 |
| G12 | 现有任务/同步/MCP 有自身版本、账本和恢复机制 | 接入核心不重造任务引擎，不以重连自动重放结果未知写入，不扩展既有交付范围 |

这些是源码观察和设计缺口，并非已完成利用验证的漏洞清单。G10 是明确的新实体写入不合规；其余需要结合具体装配和隔离测试确认实际影响范围。

## 6. 可复用验收入口与本轮限制

以下测试文件用于后续查找与扩展，本轮未执行：

| 范围 | 已有入口示例 |
| --- | --- |
| 连接/凭据 | `tests/connections-plugin.test.ts`、`tests/connections-plugin.pg.test.ts`、`tests/connections-sqlite.test.ts`、`tests/credentials.test.ts`、`tests/connector-authorization.test.ts`、`tests/connector-effect-boundary.test.ts` |
| 设备/企业 | `tests/personal-local-device-trust.test.ts`、`tests/personal-local-device-authorization.test.ts`、`tests/account-device-connection.pg.test.ts`、`tests/personal-local-outbound-credential-store.test.ts`、`tests/device-resource-usage-isolated.pg.test.ts`、`tests/device-model-stream.test.ts` |
| 使用/管理分离 | `tests/management-credentials-isolated.pg.test.ts`、`tests/management-credential-stream.test.ts` |
| 节点 | `tests/interaction/node-credential.test.ts`、`tests/interaction/node-endpoint-ws.test.ts`、`tests/interaction/node-device-block-linkage.pg.test.ts`、`tests/interaction/node-business-recovery.test.ts` |
| 同步/委托 | `tests/sync-transport-api.test.ts`、`tests/sync-selection-authority.test.ts`、`tests/delegation-transport-api.test.ts`、`tests/personal-local-delegation-restart.test.ts` |
| 系统/协议 | `tests/repository-connections.test.ts`、`tests/local-meeting-agenda.test.ts`、`tests/system-calendar.test.ts`、`tests/mcp-installed.test.ts`、`tests/a2a-protocol.test.ts`、`tests/acp-protocol.test.ts`、`tests/external-agent-native-protocol.test.ts` |

所有后续写入验收遵守 [隔离入口约定](../../scripts/acceptance/README.md)：独立测试数据库、临时 schema/SQLite、附件目录、cookie 和测试密钥，结束清理。实机授权和真实服务调用须单独记录范围、费用与结果，不用构建或模拟测试代替。
