# 客户端取消本地账号：本机所有者与连接

日期：2026-10-29。状态：实施中（2026-10-31）；代码与分项验收见[本机所有者迁移记录](../reviews/2026-10-30-client-local-owner-migration.md)，尚未整体验收通过。总体架构见 [人、企业、多端与多设备的身份与归属架构](2026-10-30-person-enterprise-multi-device-architecture.md)，本文是其中设备端身份（实施顺序第 2 步）的细化；两者冲突时以总体架构为准。

## 决策

用户 2026-10-29 明确：除 Web 端外，桌面、手机、平板等客户端不再保留账号信息，只通过“本机设备”和“连接”工作。

- 客户端首次启动不创建任何 `identity_accounts` 记录，不出现 `default` 等占位身份。
- 本地数据归属于“本机所有者”。它是受信宿主生成的内部归属主体，不是账号，不显示成一个人，不填入任何 `accountId` 字段。
- 统一账号只存在于 Web／云端身份权威中。客户端使用账号能力时，通过“连接”引用远端 `accountId`，并保存受保护的设备凭据。
- Web 端（managed 模式）保留现有账号、登录、会话和企业成员体系，不在本设计范围内改动。

本设计落实 [客户端与统一账号关系的边界修订](2026-10-18-client-unified-identity-boundary.md) 中的 ADR-CI-01，并取代 `AGENTS.md` 中“首次启动可由受信后端创建展示名为 `default` 的本地账号”这一表述（规则修订见文末）。

## 设计提出时的现状（2026-10-29 历史证据）

- 本地主体只能通过 `identity_local_defaults` 单例指针解析，解析链为 `identity_local_defaults → identity_accounts → identity_users`（`apps/api/src/local-entry.ts` 中的 `createLocalActorResolver`）。没有账号就没有主体，所有业务路由都返回 401。
- 首次访问时，`SqliteAccountIdentityStore.localDefault` 会创建账号、占位邮箱、不可用密码、个人租户、所有者用户、角色、登录设备和会话，显示名都写成 `default`。PostgreSQL 的 `account-store-pg.ts` 也有一条同样的路径。
- 认领流程（`remote-account-claim.ts`、`account-claim-*`、`identity_account_id_history`）把本地账号合并进云端账号，并把 `identity_local_defaults` 指针改指向云端 `accountId`。这条链路之所以存在，就是因为本地先造了一个账号。
- 已有一张连接表 `identity_account_connections`，字段包括 `local_account_id`、`remote_account_id`、`device_id`、`base_url`、`target_scope` 和状态，凭据由本机密钥库密封保存。它以外键挂在本地账号上。
- 会话、项目等业务数据主要以 `tenantId + userId` 归属；以 `accountId` 为键的主要是个人配置和对外能力：分身设置与目标、日程账号、通知、模型配置、外部智能体配置、能力授权主体、设备信任／对等连接（`peer-trust-sqlite.ts` 直接 join `identity_local_defaults`）、已连接模型、能力权限（`capability-permissions-sqlite.ts`）。
- 桌面宿主已使用系统密钥库（Electron `safeStorage`）保管主密钥；后端以哈希形式保存 `deviceKey`，存放在 `identity_login_devices` 和设备凭据代数表中。设备密钥是否全部由宿主生成并保存在系统密钥库、各端是否一致，需要在实施第一步核实。
- 本地模式下点“退出登录”会清除会话，但刷新后前端会自动调用 `/auth/local-default` 重新登录，所以这个操作在本地没有实际意义。

## 模型

### 本机所有者

- 标识：`ownerId`，由受信宿主生成的 UUID v7，每个“安装 × 系统用户”一个。数据目录与系统密钥库都按系统用户隔离，同一台电脑上的两个系统用户自然是两个所有者。
- 内部归属沿用现有的个人租户和所有者用户行（`tenantId`、`userId`），会话、项目等业务数据不需要改键。新安装只创建租户、所有者用户和本机所有者记录，不创建账号行。
- 不使用 MAC 地址、硬件序列号等硬件标识作为身份或凭据：它们不稳定（随机 MAC、多网卡、换硬件），区分不了同机的多个系统用户，可以被伪造，移动端也拿不到。硬件信息最多作为“数据目录被复制到其他机器”之类的辅助提示。

### 本机设备

- 沿用现有设备实体（UUID v7）和设备密钥。设备密钥是随机高熵秘密，由宿主生成并保存在系统密钥库，后端只存摘要。
- 设备密钥用来证明“这台设备、这个系统用户”，用于本机回环会话、对等配对和云端设备授权。它不是账号，也不代表某个人。

### 连接

- 一次连接 = 本机所有者 → 某个 Web／云端服务上的远端统一账号。记录远端 `accountId`、服务地址、作用域、设备 ID、状态，以及密封保存的设备凭据。
- 同一个身份权威实例上最多一条账号连接，切换该实例上的账号前须先断开；不同实例（如公有云与企业私有部署）可各有一条，见总体架构第 6 节。企业资源经由对应账号的成员关系获得，同一实例上的多个企业不需要多个连接。
- 远端 `accountId` 只用于远端请求和展示连接状态，不作为本地数据的归属键。断开连接后本地数据保持不变。
- 对等设备连接（局域网／跨网络配对）属于设备之间的信任关系，主体是本机所有者与设备，不经过账号。

### 本机访问会话

保留现有回环边界检查：仅限回环监听、精确 Origin、`x-keeco-local-bootstrap` 头、HttpOnly Cookie。会话主体从账号改为本机所有者：`authentication.kind = 'local-owner'`，`authenticated_by = 'local-host'`。会话仍是随机令牌，仅保存摘要。

## 数据与迁移

1. **新表**：`host_owners`（单例；`owner_id`、`tenant_id`、`owner_user_id`、`created_at`），由身份所有者以新编号迁移创建。已应用的迁移不修改。
2. **新安装**：只写租户、所有者用户、`host_owners`、设备和本机会话，不写 `identity_accounts`、凭据、`identity_local_defaults`。
3. **既有安装中的 `default` 账号**：沿用其租户和所有者用户，生成 `ownerId` 并写入 `host_owners`。原账号行、凭据、会话历史、`identity_local_defaults`、`identity_account_id_history` 全部保留，标记为旧的本地账号来源，不删除，不改主键。
4. **已认领的安装**（本地指针已指向云端 `accountId`）：同样生成本机所有者；把该云端 `accountId` 写成一条已连接状态的连接记录，不再把它当作本地主体。
5. **以 `accountId` 为键的本地个人数据**：逐个存储所有者改为以 `ownerId` 为键，用新迁移复制或重键，并保留“旧 accountId → ownerId”的映射表，可核对、可回滚。真正属于远端的数据（云端设备授权、远端会话引用）保留远端 `accountId`。
6. **连接表**：`identity_account_connections.local_account_id` 改为引用 `ownerId`。按 SQLite 惯例重建表，旧值保留在映射中。
7. **审计**：新写入的审计主体为 `local-owner`；历史审计保持原样。

迁移必须是幂等事务，在隔离的 SQLite 副本中演练升级、重复执行、中断恢复和回滚。

## 接口与前端

- `/api/v1/me` 在客户端宿主返回本机所有者视图：`{ kind: 'local-owner', ownerId, deviceName, connection: { state, accountId?, label? } }`。不再返回 `email`、`displayName`、`accountId` 等账号字段。Web 端 `/me` 不变。前端用 `kind` 区分两种视图，不靠字段是否缺失来猜。
- `/api/v1/auth/local-default` 改名为 `/api/v1/auth/local-host`，旧路径作为兼容别名保留一个版本。`/api/public/v1/auth-mode` 返回 `local-host`。
- 账户菜单（`WorkspaceAccountMenu`）：客户端宿主上显示设备名，不显示账号名或头像缩写，也不显示“退出登录”。账号的连接、断开和状态集中在设置的“连接”中；未连接时只显示“连接账号”一个操作。
- 资料页（`/profile`）中的账号 ID、登录方式、登录设备等仅在 Web 端显示。客户端改为显示本机设备与连接信息。
- 需要云端账号的功能（企业模型、云同步等）在未连接时显示“连接账号”入口和明确的不可用状态，不再静默返回 401。

## 不再需要的部分

账号模型调整后，下列客户端路径失去存在理由。迁移完成、旧数据都能读取之后再停用：

- 本地 `localDefault` 账号创建（SQLite 和 PG 两条路径）。
- 本地账号与云端账号的认领和合并（`remote-account-claim`、`account-claim-authorizer`、`account-claim-writes`、合并账本、伙伴数据认领冲突处理）。连接改为单纯的关联与断开。
- 前端“账号认领材料”相关界面。

停用的是新写入路径；历史表、映射和审计保留，保证旧数据可解析、可核对。

## 实施顺序

1. 盘点：逐一列出以 `accountId` 为键的本地存储、路由和插件，标明它们应该改用 `ownerId` 还是属于远端；核实各端设备密钥的生成和保存位置。只读，不改代码。
2. 契约：在 `@keeco/identity` 中定义本机所有者、本机会话和连接的类型，`LocalActor` 改为 `{ ownerId, tenantId, userId, connection? }`，移除本地 `accountId`。
3. 存储与迁移：新增 `host_owners`、映射表和重建后的连接表；新安装引导；既有安装的升级迁移。
4. 后端消费方：`local-entry.ts` 和各插件改用 `ownerId`；远端调用改为从连接中取远端 `accountId` 和凭据。
5. 前端：`/me` 新视图、账户菜单、资料页、连接入口和未连接状态。按 `product-first-frontend` 规则验收。
6. 移动端：`apps/mobile/host/local-identity.ts` 改用同一套本机所有者契约。
7. 停用认领合并的新写入路径。

## 验收

全部使用独立 SQLite 数据目录、附件目录和 Cookie 名称，结束后清理；不触碰日常数据目录。

- 新安装：首次打开直接可用，数据库中没有 `identity_accounts` 行，界面不出现 `default`。
- 升级：已有 `default` 账号的安装升级后，会话、项目、分身、模型配置、外部智能体配置、对等配对全部可用，旧行仍在，映射完整。
- 已认领的安装：升级后显示为已连接，远端功能可用，本地数据不丢失。
- 连接：连接、断开、重新连接、切换到另一个账号时，本地数据不随账号变化，另一个账号拿不到前一个账号的远端缓存和授权。
- 隔离：同一台电脑上的两个系统用户互相看不到数据；复制数据目录到另一台机器后，设备密钥不可用，宿主拒绝冒用原设备身份。
- 回环边界：非回环来源、错误 Origin、缺少引导头时仍被拒绝。
- 前端：桌面与窄屏布局下没有“退出登录”，未连接时有可用的连接入口，键盘可完成连接流程。
- 涉及模型调用的验证使用真实模型，遵守现有调试约束。

## 规则修订

2026-10-29 已按用户授权更新 `AGENTS.md` 的本地账号规则和用户中心账号 ID 规则，并在 [统一账号标识与账号系统升级](2026-10-13-unified-account-identity.md)、[IAM、联邦认证与 Agent 授权架构](2026-10-13-iam-federation-agent-authorization-design.md) 顶部注明本设计取代其中的本地 `default` 账号模型。

## 待定事项

- 本地开发用的 PG `local-default` 模式是否随客户端一起切换，还是直接停用。
- 设备名的来源：系统主机名，还是由用户在本机设置中修改。
