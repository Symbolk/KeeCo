# 多端本地存储分层：完整节点、轻量节点与移动端

日期：2026-10-01。状态：**存储设计，待 D0 验证与实施；当前没有 SQLite 适配器、轻量 profile 或移动端存储代码。**

本文属于[多端统一产品及实施规格](2026-09-22-multi-device-product-spec.md)，负责“每类设备把哪些数据存在哪里、用什么格式、如何保证与 PG 节点同样的业务语义”。它修订[Cordis 设备互联方案](2026-09-23-cordis-device-network-design.md) 8.1 节“每台电脑安装隔离 PG 实例”的默认做法：个人电脑默认改为轻量节点，PG 保留给完整节点。网络、配对和产品流程不在本文范围。

## 0. 结论

1. **三种存储形态，按设备角色选择，不按操作系统选择。** 完整节点（服务器、企业、高级个人电脑）继续使用 PostgreSQL；个人电脑默认是轻量节点，使用单文件 SQLite；手机不运行 Node，用平台 SQLite 保存连接、准备、缓存和手机本地会话。
2. **SQLite 是轻量节点和手机的事务权威，JSON/JSONL 不做权威。** KeeCo 依赖唯一约束、CAS、事务 outbox 和幂等键（`commandId`、`transferId`、setup 状态、Run 台账），纯文件无法在多条记录上提供原子提交。JSONL 只用于导出、备份、诊断和轻量节点→完整节点迁移。
3. **只为“轻量能力集”写 SQLite 适配器，不移植全部 PG store。** 当前有 184 个 PG 迁移、85 个 `Pg*` store，`FOR UPDATE`、`SKIP LOCKED`、advisory lock、`jsonb` 使用广泛。轻量 profile 只装配有 SQLite 适配器的领域；其余能力显示“需要完整节点”，不静默退化成内存实现。
4. **基础设施配置仍是 YAML，模型业务配置仍在数据库。** 仓库规则“YAML 只放基础设施、模型配置入库”不变；对轻量节点而言，“数据库”就是 SQLite 文件。不引入 JSON 配置作为第二套配置面。
5. **秘密不落明文。** 主密钥放在操作系统密钥库，凭据行继续使用 `packages/secrets` 的 AES-256-GCM 格式加密后存入 SQLite；手机直接使用 Keychain / Keystore 引用。

## 1. 参考实现：它们实际怎么做

下表来自对本机 `/Users/zhpeng/workspace/opensource` 下源码的核对（2026-10-01），路径相对于各仓库根目录。

| 项目 | 会话/对话 | 结构化状态 | 配置 | 凭据 | 多端 |
| --- | --- | --- | --- | --- | --- |
| Codex | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`，只追加；JSONL 是权威（`codex-rs/rollout/src/recorder.rs`） | `state_5.sqlite` 等多个 SQLite（sqlx、WAL、`busy_timeout` 5s），从 JSONL 回填的**派生索引**，损坏可重建（`codex-rs/state/src/lib.rs`、`runtime/backfill.rs`） | TOML 分层（管理员 → 系统 → 用户 → profile → 项目），`deny_unknown_fields` | `cli_auth_credentials_store = file/keyring/auto`；文件模式 0600，keyring 写成功后删除文件（`codex-rs/login/src/auth/storage.rs`） | 无本地状态同步 |
| OpenClaw | `agents/<id>/sessions/sessions.json` 索引 + `<sessionId>.jsonl` 转录；索引用 tmp+rename 原子重写，转录追加并加 sidecar 锁（`src/config/sessions/`） | `node:sqlite`（`DatabaseSync`，WAL，`busy_timeout` 30s）：`state/openclaw.sqlite` 存配对、设备令牌、任务、投递队列等**权威**数据；记忆索引是派生的，可从 Markdown 重建（`src/state/openclaw-state-schema.sql`、`memory-schema.ts`） | JSON5 读、规范 JSON 写，Zod 严格校验，热加载，5 份备份环（`src/config/io.ts`、`backup-rotation.ts`） | `auth-profiles.json` 0600；iOS Keychain、Android EncryptedSharedPreferences 只存令牌和实例 ID | 网关拥有全部会话；macOS/iOS/Android 是**薄节点**，只保存配对令牌和身份 |
| OpenCode | 已从“每实体一个 JSON 文件”迁到单个 `opencode.db`（drizzle + `bun:sqlite`/`node:sqlite`，WAL），启动时一次性导入旧 JSON（`packages/opencode/src/json-migration.ts`） | 同一 SQLite；消息正文是 JSON 列 | JSON | `account.json` 0600 | 事件溯源同步，单写者 |
| Gemini CLI | 只追加 JSONL，无 SQLite | — | JSON | 系统钥匙串，失败回落 AES-GCM 文件（0600） | 无 |
| Cline / Continue | 每任务/会话 JSON 文件；SQLite 只用于锁或代码索引 | — | JSON | Cline 已从 VS Code SecretStorage 迁到 `secrets.json` 0600；Continue 用 SecretStorage 包装 AES 文件 | 无（Cline 只有对象存储备份） |
| Zed | `threads.db`，一行一个线程，zstd 压缩的版本化 JSON BLOB | SQLite | — | 系统钥匙串 | 无 |
| LobeHub | Drizzle PG schema，客户端曾用 PGlite，当前桌面 `storageMode: local` 已移除，只剩云/自托管 | PG / PGlite | — | Electron `safeStorage` | 云端为权威，`client_id` 区分设备 |

从中得到的可直接采用的做法：

- **单用户、单写者场景，SQLite + WAL 足够且是主流。** OpenClaw 和 OpenCode 都在 Node 侧用 `node:sqlite`，不需要额外的原生依赖；OpenCode 的迁移方向（JSON 文件 → SQLite）说明文件存储在会话量增大后会成为负担。
- **“权威库 + 派生索引”分开。** Codex 的派生索引损坏不影响会话；OpenClaw 的记忆索引可以强制重建。KeeCo 的全文检索、向量、统计应当同样是可重建的独立文件。
- **手机做薄节点是成熟路线。** OpenClaw 的手机只存配对材料，会话全部在网关。KeeCo 与它的区别是手机还要能独立对话，因此需要一个受限的手机账本（第 5 节），而不是把完整后端搬上手机。
- **数据目录单写者锁、原子写、拒绝打开更新的 schema、迁移前备份**，这四项 Codex 和 OpenClaw 都有，KeeCo 轻量节点照做。

不采用的做法：

- **不采用 Codex 的“JSONL 为权威”。** Codex 的会话只有一个写者、没有跨记录事务；KeeCo 的 Run 台账、outbox、配置准备和审批都需要事务和唯一约束。
- **不采用 OpenClaw 的明文 `auth-profiles.json`。** KeeCo 已有加密格式和密钥轮换（`packages/secrets`），不能退回 0600 明文。
- **不采用 PGlite。** LobeHub 已经放弃本地模式；PGlite 能复用 PG SQL，但单线程、包体和移动端支持都不如 SQLite，且 advisory lock、`SKIP LOCKED` 等语义同样需要单独验证。D0 可以把它作为对照实验，不作为默认路线。

## 2. 三种存储形态

| 形态 | 适用设备 | 存储 | 运行的 KeeCo 能力 | 不提供 |
| --- | --- | --- | --- | --- |
| 完整节点 | 个人服务器、企业服务、选择“完整模式”的电脑 | PostgreSQL（现有 schema、迁移、全部 `Pg*` store） | 全部现有能力，多租户、团队空间、频道、自动化等 | — |
| 轻量节点 | 个人电脑默认形态（Windows / macOS，Linux 桌面可选） | 单个 SQLite 数据库 + 内容寻址文件目录 + 系统密钥库 | 轻量能力集（第 3 节）：本机单一属主、模型目录与凭据、Session 与 Run 台账、记忆、制品、设备互联与配置准备 | 多租户、企业管理、未完成 SQLite 适配的领域 |
| 移动端 | Android / iOS | 平台 SQLite + Keychain / Keystore | 设备身份与连接、配置准备与绑定、会话投影缓存、手机本地会话（纯对话）、命令 outbox | Node、PG、工具执行、Run 台账、Agent 编排 |

选择规则：

- 安装器默认把个人电脑装成轻量节点，不安装、不启动 PostgreSQL，不要求 Docker。
- 用户需要轻量能力集以外的功能时，界面明确提示“此功能需要完整节点”，并提供“连接已有服务器”或“升级为完整模式”（第 7 节）。不能用 `InMemory*` store 冒充可用。
- 个人服务器默认推荐完整节点；如果只做个人长期执行，也允许轻量节点，限制相同。
- 存储形态是节点的固定属性，写在节点状态中并通过 `keeco-peer/1` 能力视图告知对端；对端据此判断能否委派某类任务。

## 3. 轻量节点

### 3.1 轻量能力集

只有下表中的领域在轻量 profile 中装配。每个领域必须提供 SQLite 适配器，并通过与 PG、InMemory 相同的端口契约测试（第 3.4 节）。D0 负责逐个核对端口，表中“范围”是上限，不是已实现。

| 领域 | 端口 | 轻量范围 |
| --- | --- | --- |
| 身份 | `packages/identity` | 一个本机属主、本机会话、设备密钥绑定与撤销；不含团队空间、组织管理、多租户 |
| 模型目录与凭据 | `packages/model-gateway` catalog / credentials | provider、model、route、grant、偏好，以及第 7 节配置准备所需的暂存/激活和来源映射 |
| Session | `packages/session` | Session、participants（本人与已发布 Agent）、admission、事件与投影、delegation 中“整轮委派到其他节点”的出站部分 |
| 执行台账 | `packages/agent-runtime` `RunStore` | runs / calls / attempts / checkpoints、每 Run 单调事件日志、事务 outbox、租约 |
| 记忆 | `packages/memory` | 条目、作用域、`expectedRevision`；全文检索使用 FTS5 派生索引 |
| 制品与附件 | 制品元数据 + 对象存储端口 | 元数据入库，字节放内容寻址目录（第 3.3 节），复用 `packages/storage` 的对象存储端口 |
| 设备互联 | 新增 `peer-*` | DeviceLink、SetupSession、ConfigTransfer、ConfigBinding、SyncCursor、投递 inbox/outbox |
| 插件与发布 | `packages/plugins` | 轻量 profile 自身的组合状态与发布记录 |

不进入首版轻量能力集：频道、自动化调度、Office 内核、团队空间与组织权限、计费配额的多租户部分、技能市场的发布端。它们继续只在完整节点可用。

### 3.2 PG 语义在 SQLite 上的对应

轻量节点的关键约束是**一个数据目录只有一个写进程**。在此前提下，PG 的行锁和跨进程协调可以用进程级手段替代；不满足这个前提的部署形态不允许使用轻量存储。

| PG 用法（当前计数） | 轻量节点做法 |
| --- | --- |
| `FOR UPDATE`（20 个 store 文件）、`SKIP LOCKED`（8 个） | 所有写事务使用 `BEGIN IMMEDIATE`，由唯一写进程串行执行；领取类查询改为“条件更新 + 检查受影响行数” |
| `pg_advisory_*`（10 个） | 数据目录锁文件（`keeco.lock`，进程启动时独占获取）+ 进程内互斥；迁移锁同样由数据目录锁承担 |
| `LISTEN / NOTIFY`（1 个） | 单进程内事件总线；写事务提交后再发布 |
| `jsonb`（28 个） | `TEXT` 存规范 JSON，查询用 `json_extract`；需要索引的字段拆成独立列 |
| `now()`（38 个） | 由应用注入时钟写入，存 UTC 毫秒整数；不依赖数据库时钟 |
| `ON CONFLICT ... DO UPDATE`、`RETURNING` | SQLite 3.35+ 原生支持，D0 锁定最低版本 |
| Run 租约 | 保留租约字段，用于崩溃恢复后重新领取；因为只有一个写进程，租约不再承担跨进程互斥 |

执行进程边界：完整节点允许 API 与 worker 两个进程共享 PG 台账。轻量节点中 worker 若独立成子进程，**不直接打开数据库**，通过受控 IPC 向写进程提交领取、回执和事件；这样保持单写者，也保持“台账是唯一执行权威”。

SQLite 连接参数：`journal_mode=WAL`、`synchronous=NORMAL`（台账提交路径可配置为 `FULL`，由 D0 的掉电测试决定）、`foreign_keys=ON`、`busy_timeout` 5 秒、定期 `wal_checkpoint` 和增量 `auto_vacuum`。

驱动：Node 24 内置 `node:sqlite`（OpenClaw、OpenCode 已在用），无需打包原生模块。它在 Node 24 中仍不是完全稳定的 API，D0 锁定 Node 小版本并验证 WAL、FTS5、扩展加载和崩溃恢复；如不满足，备选 `better-sqlite3`，代价是随安装包分发原生制品。

### 3.3 数据目录布局

数据目录由安装器/桌面宿主按平台约定确定（macOS `~/Library/Application Support/KeeCo`，Windows `%APPDATA%\KeeCo`，Linux `$XDG_DATA_HOME/keeco`），通过 `--config` 指向的 YAML 传给服务。服务代码不读取环境变量，遵守现有边界守卫。

```text
<data-dir>/
  config.yaml              基础设施与插件配置（现有 schema），tmp+rename 原子写，保留 5 份备份
  keeco.lock               单写者锁，记录进程 ID 与启动时间
  db/
    keeco.sqlite           轻量能力集的全部权威数据（-wal / -shm 同目录）
    index/                 派生库：全文检索、向量、统计；可删除后重建
  blobs/sha256/ab/<hash>   附件与制品字节，内容寻址，写完校验后再登记元数据
  backups/                 迁移前自动快照（SQLite online backup），保留最近 N 份
  exports/                 用户发起的 JSONL 导出包
  logs/                    有界诊断日志，不含正文和秘密
```

一个库还是多个库：权威数据放在**同一个** `keeco.sqlite`，使跨领域事务（例如配置激活同时更新来源映射与默认偏好）可以在一个事务内完成。只有可重建的派生数据拆成独立文件。Codex 把日志、目标、记忆拆成多个库，是因为它们彼此没有事务关系；KeeCo 的权威领域之间有。

### 3.4 迁移与一致性保证

- **独立的 SQLite 迁移集。** PG 迁移 SQL 无法直接复用。新增 `migrations-sqlite/NNNN_<domain>_<name>.sql`，编号独立于 PG，同样记录 SHA-256 校验和，已应用的不可修改。迁移由数据目录锁保护，开始前做一次在线备份。
- **拒绝打开更新的 schema。** 库中记录的 schema 版本高于当前程序支持的版本时拒绝启动并提示升级，不尝试降级读取（Codex、OpenClaw 都这样处理）。
- **端口契约测试三份实现共用。** 每个轻量领域端口有一套行为测试，同时针对 `InMemory*`、`Pg*` 和 `Sqlite*` 运行，覆盖唯一约束冲突、CAS 失败、幂等重放、租约过期、事务回滚。不能只测 SQLite 适配器“能存能取”。
- **语义漂移控制。** 领域服务不感知存储形态；一旦某个服务需要 `if (sqlite)` 分支，就说明端口抽象不够，应先修端口。
- **装配方式。** 新增一个 `storage-sqlite` 受信模块提供数据库服务，各领域的 `Sqlite*` store 作为预注册模块加入 `packages/plugins` 的轻量 bundle，组成新的 `desktop-lite` profile；不另建插件注册表或运行时抽象。

### 3.5 秘密

- 主密钥保存在系统密钥库：macOS Keychain、Windows Credential Manager（DPAPI 保护）、Linux Secret Service。数据库中的凭据行沿用 `packages/secrets` 的 AES-256-GCM 格式和密钥环轮换，不新增加密格式。
- 无图形会话的 Linux 服务器没有 Secret Service 时，回落到 0600 的主密钥文件，启动时在诊断中明确标记“主密钥未受系统密钥库保护”。不提供明文凭据文件模式。
- 密钥库条目按数据目录区分（参考 Codex 用 `sha256(codex_home)` 前缀区分账户），同一台电脑上的多个数据目录互不覆盖。
- 主密钥丢失（例如系统重装、密钥库被清空）时，加密的凭据无法恢复，界面要求重新登录或重新导入；其余非秘密数据不受影响。

## 4. 文件格式的使用边界

| 用途 | 格式 | 是否权威 |
| --- | --- | --- |
| 基础设施与插件配置 | YAML（现有 schema 严格校验） | 是，但只含基础设施；模型配置不进 YAML |
| 业务数据（会话、台账、配置准备、记忆、设备关系） | SQLite | 是 |
| 搜索、向量、统计 | 独立 SQLite 派生库 | 否，可重建 |
| 附件与制品字节 | 内容寻址文件 | 字节是权威，元数据在主库 |
| 会话导出、备份、升级迁移 | JSONL（每行一个带版本的记录，首行为清单） | 否，导入时重新走准入 |
| 诊断报告 | JSON | 否，默认脱敏 |

会话导出格式参考 Codex 的 rollout：首行清单（导出格式版本、来源节点、Session ID、范围、摘要），之后按事件顺序每行一条记录；附件以内容哈希引用，单独打包。导入方按导入 ID 幂等处理，不重放工具调用和审批。

## 5. 移动端

### 5.1 两种工作方式

- **连接模式（默认，参考 OpenClaw 的薄节点）。** 会话归属电脑、服务器或企业服务，手机保存投影缓存、草稿、命令 outbox 和游标；执行由所选节点负责。
- **独立模式。** 手机用自己的云模型配置进行纯对话，会话由手机拥有。只支持对话，不调用工具，不运行 Agent 编排，不产生 Run 台账记录。

### 5.2 手机本地账本

独立模式必然需要手机侧的持久记录，这是唯一允许的“非 PG 台账”，必须范围受限且有明确契约：

| 表 | 内容 | 约束 |
| --- | --- | --- |
| `local_sessions` | 本机会话 ID、标题、创建时间、来源（本机 / 导入）、导出状态 | 本机 ID 带设备前缀，不与任何节点的 Session ID 冲突 |
| `local_messages` | 消息、角色、内容摘要、所用配置修订 | 只追加；编辑形成新消息 |
| `local_requests` | `commandId`、模型配置修订、供应商请求 ID、状态（待发送 / 已发出 / 已完成 / 结果未知 / 失败） | `(local_session_id, command_id)` 唯一；“结果未知”不自动重发 |
| `projection_cache` | 远端 Session 的授权投影与游标 | 可丢弃重建；撤权后清理 |
| `outbox` | 待提交到远端会话的命令 | 稳定 `commandId`；按 `(target, command_id)` 去重 |
| 设备互联表 | DeviceLink、SetupSession、ConfigBinding、SyncCursor | 与轻量节点同一契约 |
| 秘密 | 只存 Keychain / Keystore 引用 | 不进入 SQLite |

契约位置：表结构对应的 DTO 和状态机放在 `packages/contracts` 的独立子路径（browser-safe）；读写逻辑放在一个可移植的 TypeScript 包，通过注入的最小 SQL 驱动接口（执行、查询、事务）工作。移动端注入 React Native SQLite 驱动（op-sqlite、expo-sqlite 等，D0 选定），桌面端测试注入 `node:sqlite`。这个包不依赖 Node 内置模块，满足边界守卫。

### 5.3 带回到节点会话

手机本地会话不是任何远端 Session 的离线副本。把它带回节点时：

1. 默认导入为节点上的**新 Session**，保留“来自某手机本地会话”的来源记录。
2. 只有当手机会话是从某个远端 Session“在手机继续”分出、且原会话在分出点之后没有新进展时，才允许以追加方式并入原 Session；追加使用稳定导入 ID 和原会话的版本检查，失败即回落为第 1 种。
3. 无论哪种方式，都只导入消息，不重放工具调用、审批或模型请求。

这条规则取代各文档中关于“自动幂等追加”与“只能导入为新会话”的分歧，见主规格 4.2 节。

## 6. 节点之间如何共享（不做数据库复制）

存储分层不改变主规格的权威规则：**每个对象只有一个权威节点**，其他设备持有投影。因此不需要 SQLite↔PG 的数据库级同步：

- 轻量节点与完整节点之间交换的是 `keeco-peer/1` 领域消息（命令、事件、配置准备），不是行复制。
- 每端各自用自己的存储实现同一端口；对端只看到能力视图和协议消息，看不到对方用的是 PG 还是 SQLite。
- 投影缓存、游标和 outbox 的结构在三种形态中一致，便于同一套恢复逻辑复用。

## 7. 轻量节点升级为完整节点

用户需要轻量能力集以外的功能时，可以在同一台电脑上升级：

1. 安装并启动完整节点（PG），新节点生成自己的节点身份。
2. 轻量节点停止接受新写入，导出一致快照（SQLite online backup + JSONL 业务导出）。
3. 完整节点按导入 ID 幂等导入：本机属主映射为完整节点上的用户，Session、记忆、模型配置、设备关系逐项导入；凭据需要在新节点重新加密（主密钥不同）。
4. 已配对设备收到“权威节点迁移”通知，确认新节点身份后切换；未确认前继续指向旧节点。
5. 导入完成并验证后，旧数据目录保留为只读备份，用户确认后才删除。

这参考了 OpenCode 启动时把旧 JSON 一次性导入 SQLite 的做法，但多了冻结源端和设备侧确认两步，因为 KeeCo 的数据有其他设备在引用。首版可以只提供第 1—3 步，设备逐台重新配对，第 4 步作为后续改进。

## 8. 成本与风险

| 风险 | 说明 | 缓解 |
| --- | --- | --- |
| 双适配器维护 | 轻量能力集每个端口都有 PG 与 SQLite 两份实现、两套迁移 | 限定能力集；三份实现共用契约测试；新增字段时 PR 必须同时修改两套迁移 |
| 语义差异 | SQLite 无行锁，并发正确性依赖“单写进程”前提 | 数据目录锁强制单写者；worker 不直连数据库；启动时检测并拒绝第二个写进程 |
| `node:sqlite` 稳定性 | Node 24 中尚未完全稳定 | D0 锁定 Node 小版本并做崩溃/掉电测试，保留 `better-sqlite3` 备选 |
| 能力缺口被误解 | 用户在轻量节点上看到部分功能不可用 | 不可用功能明确标注“需要完整节点”，不隐藏、不伪造 |
| 大会话性能 | 单库体积增长 | 消息正文与大附件分离；派生索引独立；定期 checkpoint 与 vacuum；D0 用 10 万条消息级别数据测量 |
| 手机账本扩张 | 手机侧逐步加入工具、编排，演变为第二套运行时 | 手机账本契约只覆盖纯对话；扩展工具能力必须另立设计并评审 |

## 9. 交付位置与验收

| 阶段 | 存储工作 |
| --- | --- |
| D0 | 验证 `node:sqlite`（WAL、FTS5、崩溃恢复、Windows/macOS 打包）和移动端 SQLite 驱动；逐个核对轻量能力集端口，输出缺口清单；数据目录锁与 IPC worker 原型 |
| D1 | 设备互联表的 SQLite / PG / 移动端三份实现；`storage-sqlite` 模块与 `desktop-lite` profile 骨架 |
| D2 | 模型目录与凭据的 SQLite 适配器、系统密钥库主密钥；配置准备的暂存/激活在 SQLite 上的事务实现 |
| D3 | Session、`RunStore`、记忆、制品的 SQLite 适配器；手机本地账本；会话 JSONL 导出 |
| D5 | 轻量 → 完整节点升级；安装器不含 PG 的默认包 |

| 编号 | 场景 | 通过条件 |
| --- | --- | --- |
| L01 | 干净的 Windows / macOS 安装轻量节点 | 不安装 PG、Docker，不要求命令行；本机属主、模型配置、对话、记忆可用 |
| L02 | 同一数据目录启动第二个进程 | 第二个进程拒绝以写模式启动，并给出明确提示 |
| L03 | 写事务中强制结束进程、模拟掉电 | 重启后台账、outbox、配置准备处于某个已提交状态；无孤立秘密，无重复执行 |
| L04 | 契约测试 | 轻量能力集每个端口的 InMemory / PG / SQLite 三份实现全部通过同一套行为测试 |
| L05 | 删除派生索引目录 | 自动重建，权威数据不受影响 |
| L06 | 旧版本程序打开新 schema | 拒绝启动并提示升级，库文件不被修改 |
| L07 | 手机独立对话后带回节点 | 默认导入为新 Session；满足条件时追加到原 Session；不重放工具和请求 |
| L08 | 轻量节点升级为完整节点 | 数据逐项导入且幂等，凭据重新加密，旧目录保留为只读备份 |
