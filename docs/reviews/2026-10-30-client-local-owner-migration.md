# 客户端本机所有者迁移

## 用户要求

2026-10-30 最新要求（取代本轮此前的日常本机数据保留要求）：

> 那就继续把剩下的彻底做完，桌面和移动端都接通，删除所有本地设备数据，Web 云端账号体系不受影响，完整验收通过再告诉我。

当前范围：完成全部客户端接入，识别并清空本机 KeeCo 客户端数据与设备身份，验收新装闭环。清理仅限已确认的 KeeCo 本地宿主数据目录及其密钥；不删除项目源码、用户关联的外部项目文件夹或云端账号/数据。其他既有安装的迁移仍须显式、可恢复，不能把此次授权变成产品启动时静默清空所有用户的数据。最终交付前须完整验收；途中只报告真实进度，不把基础模块完成当作整体完成。

> 那就把客户端账号体系的残留彻底改完，包括这个菜单和底层本机所有者迁移，保留现有数据，Web 云端账号体系不受影响。

问题截图：`/var/folders/7_/zbsy7vr55r36w6nf9cc1k0ym0000gn/T/codex-clipboard-894f7f2a-6bf7-4ed3-9c9d-b54ab069f402.png`，左下角仍显示 `default` 账号与退出登录。

## 验收范围

- 桌面、手机、平板新安装由受信宿主创建 UUID v7 本机所有者，不创建账号、占位凭据或 default。
- 历史安装保留租户、用户、会话、项目、附件、设置、授权、密钥和远端连接；新迁移保存旧账号到所有者的映射，事务、重复执行与恢复可验证，不改写已应用迁移。
- 客户端本机会话、/me、账号型个人存储和设备信任改用所有者；远端 accountId 只用于远端账号连接。停用新认领、合并路径。
- 共享前端按后端主体判别，客户端菜单、资料页、登录引导不再展示本地账号；保留设置、通知、帮助和连接入口，键盘与窄屏可用。
- Web 账号登录、退出、资料与企业授权继续使用原有权威。隔离 SQLite 与临时 PG schema 验证；不写日常库测试实体。
- 运行相关测试、类型检查、lint 与 npm run check，记录浏览器验收与尚未验证的范围。

## 不做范围

不发布、不提交、不更改 Web 账号模型、不删除历史身份或业务数据，不扩展为全站重构或设备组新功能。不把确定性逻辑测试宣称为真实模型验证。

## 进度

- 已定位：WorkspaceAccountMenu 无条件展示 AuthUser；AuthContext 仍引导 local-default；local-entry 的 local-owner 是基于旧默认账号的适配，尚未完成底层迁移；移动宿主也仍创建默认账号。
- 正在盘点身份、以账号为键的本地存储、连接与设备密钥路径。
- 待完成：迁移与所有者存储、宿主装配/业务调用、移动端、前端、隔离验证及运行态核验。

## 本轮实现与验证（进行中）

- 用户补充依据：`docs/plans/2026-10-30-identity-connector-plugin-design.md`。直接对应第 14 节第 3 步及第 13 节旧入口退出，不能以主体适配器存在视为完成。
- 已新增身份域 SQLite v12：host_owners、host_owner_legacy_accounts、host_access_sessions、host_device_keys、host_owner_migration_receipts；v1–v11 未改动。新增 SqliteLocalOwnerStore，当前尚未接入日常宿主。
- 所有者初始化沿用旧 tenantId/userId，生成独立 UUID v7 ownerId，保留旧账号/凭据/会话；已存在对等设备时保留 deviceId。设备秘密使用宿主 sealer，无法取得密钥库时拒绝初始化。
- 已新增 local-host HTTP 边界注册器（尚未接入组合根），继承精确 Origin、回环来源、引导头、HttpOnly/Strict cookie 和未知会话拒绝。
- 共享前端增加明确 local-owner / account 的 /me 类型及映射；WorkspaceAccountMenu 和非会话布局开始复用本机菜单；本机资料页不展示登录设备。尚未接通实际本机 /me，也未浏览器验收。
- 隔离检查：`tsc -b packages/identity` 通过；`vitest run tests/local-owner-store.test.ts tests/principal-facets.test.ts` 26/26 通过（其中新所有者存储 5 项）。这些不包含业务数据重键、真实模型或安装包验收。

## 已确认的待迁移存储

除会话本身沿用 tenant/user 外，下列 SQLite 域仍有账号键或账号外键，必须逐域处理，不能把 ownerId 填回 accountId 冒充账号：

- projects.owner_account_id、个人会话 alias；模型 catalog preferences、路由 settings/receipts；companion settings、todo、通知与语音偏好。
- capability settings/events/authorization records、decision preferences/history；记忆的主体键与版本/命令；data 的 settings、generations、heads、session sources、collections、directories、publications、vectors、admissions/delivery。
- meeting、meeting-agenda sources/events/projects；whiteboard；external-agent setup/session bindings/project grants；browser workflows；terminal；project-files environments/repository clones/push submissions；连接 repository submissions、个人提供方应用归属。
- identity_account_connections.local_account_id；identity_peer_devices/account-cookie 证明；同步 replicas/imports/handoffs 与 material transfers。
- 历史 account claim/merge、审计、远端云端回执不应盲目重键；需单独保留历史并停止本机新的认领/合并入口。

## 继续顺序

1. 补全迁移与所有者存储边界测试，包括历史合并、资源外键、重复执行、失败恢复。
2. 按存储所有者完成个人数据迁移和业务 actor 契约；保持 Web PostgreSQL 身份不变。
3. 在 Cordis 根装配本机所有者权威，再切换桌面与移动引导、会话、/me；旧认领仅保留历史。
4. 完成全部客户端菜单、登录恢复和连接路径；实际隔离浏览器和真实模型验收、全仓检查、记录未通过项。

## 2026-10-30 本轮检查点（仍未整体完成）

用户追问：`docs/plans/2026-10-30-identity-connector-plugin-design.md 是这个没有实现完吗`。代码核对结论：是，直接对应第 14 节第 3 步。原有 local-owner facet 从默认账号的 userId 投影 ownerId，原 /auth/local-host 只读视图、不签发本机会话；存在这些入口不能视为迁移完成。

本轮已新增、已在隔离库验证的部分：

- 所有者与随机设备密钥初始化、宿主密封、老 tenant/user 保留、已确认合并历史映射、已存在对等 deviceId 保留、旧账号会话停止作为账号认证。
- 本机随机 cookie 会话与精确回环/Origin/引导头检查；旧 local-default 路径仅作为新所有者会话的兼容入口。app-core 可显式装配 owner authority，禁止同时装配两个身份权威；owner cookie 不产生 accountPrincipal。
- 域迁移帮助器保留原始迁移证据、校验 checksum、使用驱动的迁移前备份、事务重建并核对外键和行数；拒绝未映射数据、未经审查的触发器和级联子表；仅替换 SQL 标识符，不改写字符串值。
- 项目存储支持从 owner_account_id 迁移为 owner_id，保留项目/命令/会话关联；accountId 旧方法拒绝把 ownerId 冒充账号 ID。旧宿主在 owner 尚未初始化时继续走原兼容路径。
- 前端具备 local-owner 视图判别、设备菜单与连接入口、无本地退出登录、无账号设备在线心跳；Web 菜单仍保留账号入口和退出确认。会话恢复依据受信服务端响应选择 local-host。

验证结果：

- `npm run build:server` 通过；`tsc -p src/client/tsconfig.json --noEmit` 通过。
- `local-owner-store.test.ts` + `principal-facets.test.ts`：34/34，通过；包含新装/升级项目、事务失败、外键保留、重复迁移、设备密钥不可用、并发初始化、HTTP 来源/会话认证。
- `personal-local-identity.test.ts`、`personal-local-api.test.ts`、`project-appearance.test.ts`：25/25，通过。
- `WorkspaceAccountMenu.test.tsx` + `AuthContext.test.tsx`：19/19，通过；覆盖本机菜单、键盘焦点、Web 退出确认、所有者引导不启动账号在线心跳。
- `npm run check` 在 lint 阶段失败：214 errors / 5 warnings，输出 `/tmp/keeco-owner-check.log`；报错未命中本轮新增的 owner/store/migration/auth/menu 文件。后续完整 check 阶段未执行，不能称全仓通过。

仍未完成，切勿误报：

- `local-entry.ts` 仍装配旧账号，尚未初始化新 owner；桌面日常运行 /me 和截图中的菜单尚未切换。本轮未对日常库主动执行所有者或业务重键迁移。
- `LocalActor` 暂存 legacy accountId 与可选 ownerId 的过渡契约，不能视为最终纯所有者契约。
- 其余业务域、密文 AAD、连接/远端账号切换、设备信任、已认领连接恢复尚未迁移；新 claim 写入路由尚未退出。
- 移动宿主、登录恢复页面、原生传输、Cordis device 权威及端到端 /me 装配未完成。
- 尚未进行隔离浏览器截图对比、实际安装升级、真实模型调用或 Web PostgreSQL 账号回归；已有通过结果不证明这些范围。

新增的 sessions→identity/portable 依赖已经同时写入该 workspace 的 package.json、tsconfig references 和根 package-lock。保留其他任务已有修改，未提交、未发布。

## 2026-10-31 持续实施检查点（未完成；替代上面“根仍旧账号”的状态）

- 日常 `scripts/dev.ts` 及其 Electron/API 子进程已通过 TERM 正常停止，避免中间格式被日常宿主写入。**尚未清空任何用户本机目录，尚未重新启动日常环境。** 最后需清理已确认的 KeeCo 宿主数据/密钥并由当前工作区重新启动。
- `local-entry.ts` 已切换为 `SqliteLocalOwnerStore`，强制宿主 sealer，去掉本机新的 claim/merge 路由与登录设备插件；`app-core.ts` 已移除 accounts 分支，LocalActor 只有必填 ownerId/tenantId/userId。中间编译仍有下游契约错误，不能认为实际启动完成。
- 本机连接、对等设备信任、文件传输与同步副本正在改为 ownerId。连接迁移保留远端 accountId 和凭据；撤销连接不再阻止同一来源连接另一账号。peer-trust 新增 v10，本机会话改读 host_access_sessions；原迁移不变。部分 handoff/委托的历史记录与共享 PG 契约还待处理。
- 移动 trusted bootstrap/current 改名为 owner.bootstrap/current，返回 TrustedLocalOwnerView（kind/ownerId/deviceId/deviceName/scope），要求原生 AAD 密钥库，调用同一个 SqliteLocalOwnerStore。原生 iOS/Android 就绪判断、桥接 allowlist 与前端 native transport 已开始同步改动。**还未编译/运行移动完整闭环；mobile host/app 旧装配仍待接通；旧测试需按新契约更新。**
- 新增 PersonalDataOwner（ownerId 与 accountId 互斥）与提取方法，供真正共享业务代码区分两类主体；权限 core 使用 subjectId 作为内部通用存储键，本机权限存储迁移到 owner_id，Web participation 仍返回真实账号。
- 语音 SQLite v2 改 host_speech_preferences，按真实 tenant/user 解析 host owner。旧密文保留原 AAD，解密前校验 AAD 必须属于当前所有者/映射别名与当前 provider；新写入用 owner AAD。桌面/移动语音不再把 account/ownerId 冒充 userId。
- 会议共享 actor 改 PersonalDataOwner，PG 仍读写原账号列，SQLite 迁移到 owner_id；会议组织/研究请求支持 ownerId，研究私有元数据迁移保留。历史执行证据的恢复/撤销边界还需专项验证。
- 模型 SQLite preference resolver 改 SqliteCatalogOwnerResolver / CatalogOwnerResolver.resolveOwnerId，延迟按域迁移 preference 列；model-routing 的 SQLite 适配迁移到 owner_id，Web 保持原列。终端事件和项目环境也新增域迁移。
- HumanDecisions 正在使用显式 local-owner/account 模式与 PersonalDataOwner；SQLite 原生域迁移，PG 子类显式 account 模式。回答证据 respondent 支持 ownerId。尚未验证此块。
- 新增 model-gateway→identity、plugin-platform→identity 的依赖与 tsconfig、lockfile；不要漏掉移动 portable 闭包验证。

当前验证：原 local-owner-store + principal-facets 隔离测试 **34/34 通过**（/tmp/keeco-owner-regression-current.log），仅证明基础身份和迁移帮助器。新增语音持久化/AAD/重开测试正在跑，结果见 /tmp/keeco-owner-speech-check.log。整仓 build 尚未通过：本轮下游错误与并发 office/template-catalog 重复 templates/revisions 标识问题都存在（/tmp/keeco-owner-build8.log）。未进行任何安装包、浏览器、真实模型、Web PG 全量验收，不得宣称完成。

下一步优先：完成 H2H/companion 设置与策略/通知/待办、human-decisions 验证；剩余 handoff、memory/data、external-agent、interaction/browser、repository/provider-apps 的 owner 存储与 actor；移动旧 host/app/desktop-lite/Cordis device 装配；前端 LoginPage/移动 transport 测试；独立 SQLite 新装/升级启动、Web 临时 PG 回归、浏览器桌面/窄屏和原生安装验证、真实模型，再执行本机数据清理和最新工作区运行态核验。必须继续完成，不能以此检查点结束任务。

## 2026-10-31 00:45 检查点（继续实施，未验收完成）

- 用户已回复“连接了”；`devicectl` 检测 iPhone 15 Plus（408F4A71-A533-536D-9E15-9B54C474EF96）connected，KeeCo `ac.cn.tlaic.keeco` 0.0.17 build 19。iPad Air（7CC57FE4-BA13-5E89-BB5A-3AF04EC1E57B）仍 unavailable。**还未卸载、删除设备数据或安装新包。**
- 本轮继续沿用 Code 和 product-first-frontend 规则。未委派代理、未提交或发布；日常 dev 宿主仍停止，尚未删除任何日常数据。
- H2H/companion 设置、通知、策略、个人待办、workflow installation 已开始区分 PersonalDataOwner；SQLite 独立 owner 列/JSON 迁移，PG 继续原账号列。Agent platform 快照写入 schema 3，旧读者须拒绝；历史 companion policy/meeting research 的执行证据迁移仍待专项核验。
- Cordis 新增 `composition/device-owner.ts`，personal-local 先挂载 `ctx.device` 并 ensure，再打开会话/业务存储；local-entry 取同一权威。新连接路由的 principal hook 仅在已有有效 localActor 时解析，避免只因回环请求就取得业务主体。desktop-lite 已去掉本地账号/claim writer，移动 host 去掉未使用的 SqliteClaimPreferencePort 装配。
- 记忆：本地 actor/permission 使用 ownerId；personal memory 账号列迁移；core memory 的个人 scope、正文 JSON、版本及暂存目标迁移到 owner，签名快照保持不动；旧命令摘要保存在专用证据表，原命令在新 scope 下重试可核对旧摘要，不重复写入。新增历史迁移、重开、命令幂等/冲突、撤权测试，`local-owner-store.test.ts` **15/15 通过**（/tmp/keeco-owner-memory-check2.log）。此前 ASR 的保存、重开与 AAD 校验也包含在该文件。
- 连接共享 service 增加显式 resolveOwnerId（Web 保留 resolveAccountId）、ConnectionOwnership 和本机 ownerId 视图；旧密文仅按已验证映射解析，本机 owner grant 拒绝被云账号 service 读取。新执行引脚可携带 ownerId（ownerAccountId=null），云端引脚保持原格式；共享前端按主体类型判定管理权限。
- 凭据域新增原密文备份与原子重键/重新加密方法。local-connector-migration 仅改声明的 KeeCo 所有者字段与提供方本地设置地址，保留远端第三方标识、令牌、OAuth state。任何未映射身份/地址冲突阻断事务，不部分写入。飞书本机 OAuth、腾讯 CLI/CalDAV 本机 actor 和本地凭据改为 ownerId，腾讯密封 bundle 新写 v3。需要继续覆盖旧 pending 授权恢复/CLI 路径。
- `local-owner-connections.test.ts` + `connections-plugin.test.ts` + `connector-effect-boundary.test.ts` **24/24 通过**（/tmp/keeco-owner-connections-check.log）。证明密文备份、重键后读取、重跑、第三方 accountId 保留、跨本机/云主体拒绝、未映射原子回滚与既有共享服务逻辑；没有调用真实第三方或模型。
- 本地 repository clone、push、pull submission 开始改 owner 列/权限；共享 PG push/pull store 保留 account_id，拒绝混用主体类型。日程来源/事件/项目迁移为 owner_id；白板 actor/JSON/列改 ownerId。尚未对这些块补充完整测试。
- business workflow SQLite 改 ownerId，但 shared authoring/browser interaction 仍待接通；interactions 全链仍是当前编译阻塞之一，不能用 ownerId 填进 accountId 蒙混。memory/data/external-agent/interaction 仍需全量排查。
- 最新 build 日志 `/tmp/keeco-owner-build13.log`；并发 office 代码此前出现未赋值 format/content 与 theme-slide undefined，不要回退他人改动。完整 build/check、客户端类型检查、移动 portable/native build、实际浏览器、DMG/真机、Web PG 与真实模型验证仍未通过/未进行。

## 2026-10-31 01:05 持续检查点（未完成）

- 重新确认 iPhone 在线、iPad unavailable；仍未清理、卸载或安装任何日常设备数据；dev 未重启。
- 会议迁移被新增 transcript/revision 的 CASCADE 子表拦住。迁移帮助器增加显式 preserveChildren，仅允许已审查、无触发器、无下级引用的叶子表；同事务备份/恢复内容及位置，核对行数/FK，未声明级联仍拒绝。会议声明两张叶子表。新增隔离回归测试；`local-owner-store.test.ts` **16/16 通过**（/tmp/keeco-owner-cascade-check.log）。
- 移动 bundle 发现并发 Office 接入将 import 放到 UTF-8 shim 之前，使裸 JSC 的模块初始化缺 TextEncoder。已将标准设施 import 保持最前，保留 Office 接入；不再保留临时异常诊断旁路。
- 最新移动 owner/session/model 原生桥接 **19/19 通过**（/tmp/keeco-owner-native-bridge-check3.log）；前端 native transport/AuthContext/menu **74/74 通过**（/tmp/keeco-owner-client-check3.log）。这些均不是模型/真机/DMG 验收。
- 修正 local-entry 连接 resolver、repository clone 的 host_owners.owner_user_id 查询。
- 正在迁移 interaction/browser/computer 全链：内部数据契约 accountId/ownerAccountId/asAccountId 改为 subjectId/ownerSubjectId/asSubjectId，SQLite 对应本机 owner，PG 原 account 列和账号认证保留。共享目录显式 kind=account/local-owner；本机拒绝云账号会话证明，Web wrapper 继续由 AccountParticipation 解析真实账号。控制 HTTP/WebSocket、人工启动开始接 localActor，消除旧本地 accountPrincipal 依赖。
- interaction SQLite 新增原始 snapshot 备份、显式旧账号映射、原子重键与版本2；仅改资源、controller lease、annotation、delivery、sessionLinks 的主体字段，events/receipt 保留历史。尚待测试，未写日常库。桌面 business workflow 隔离创作库绑定已认证 host owner 引用，不另建账号或身份。
- 当前编译检查 `/tmp/keeco-owner-build18.log` 正在运行；之前 build17 仍有 interaction 适配及并发 portable document Uint8Array/Buffer 边界错误。后者 wire 编码已用 Buffer.from 显式适配，未回退他人改动。
- 必须继续：interaction 全套契约/PG/本机升级/授权回归、旧 protocol envelope 兼容与客户端控制器字段检查；其后 data/external-agent/provider-apps/历史策略证据等剩余账号键；全仓 check、隔离真实模型/浏览器、DMG/真机、清理数据与最新工作区运行。没有整体通过，不得最终报完成。

## 2026-10-31 01:15 持续检查点与 iPhone 优先验收

- 用户最新补充：“在iphone投递一个应用真机试一下看看”。先完成当前工作区 iOS 开发签名安装及实际启动，整体任务继续；不提交、不上传 TestFlight、不宣称总体完成。已确认 iPhone 有线连接、开发者模式可用，iPad 仍 unavailable。
- Code/product-first-frontend 继续适用；未委派代理。当前 workspace prepare 已通过，iOS Debug 0.0.18 build20 构建中，派生目录 `.local/ios-owner-device`。尚未安装/删除日常数据。
- server build18/19/21/23/24 已通过。interaction 11组与 local-owner-store 共112项通过（/tmp/keeco-owner-interaction-check2.log）；数据新装/重启/真实隔离PG 5项通过（/tmp/keeco-owner-data-check.log），旧资料正文/向量/设置迁移1项通过（/tmp/keeco-owner-data-upgrade-check.log）。
- DataInvocation/PersonalSkillOwner 内部主体改 subjectId，SQLite data 域迁移 owner_id，PG 原 account_id 保留。generation 内容/行/vector 子表受控备份恢复。旧个人技能 createdBy 迁移仍待处理。
- external-agent 内部本机 actor 改 ownerId；执行/设置/project-grants SQLite 域迁移。旧凭据保留明确 sealed_key_owner_ref，解密前校验映射；旧 profiles 使用 legacy_owner_ref，保留目录与 AAD。这块尚未通过测试（旧测试未初始化真实 owner）。
- 交互资源/lease/controller 内部改 subjectId，明确 account/local-owner 目录；SQLite snapshot v2 备份原数据后仅重键声明字段，events/receipt 保留历史。PG物理列与账号认证不变。旧对端 wire 兼容、其余 interaction 测试仍待完成。
- runtime plugin control 新写 owner_id、历史审计 account_id 保留，PG不改；本机 running agents/peer/sync 已去掉 owner 冒充 account 的调用。待专项验证。
- 完整隔离 local-entry 已启动并成功 local-host bootstrap（真实 UUID owner/device）；临时脚本错误请求 /api/v1/auth/me 导致404，需改实际 /me 路径再验证重启；临时数据已清理。脚本 `.local/owner-host-smoke.mjs`。
- 全仓 tools typecheck暴露大量旧 fixture 依赖 runtime.accounts/localDefault/accountId；日志 /tmp/keeco-owner-tools-types.log。personal-local-api、local-plugin-storage、external-agent-setup 共23项失败，大部分旧测试主体契约，另document Uint8Array断言需修复；不得忽略或称 check 通过。
- 仍未完成：真实模型、Web账号全回归、完整check、DMG/真机安装验收、本机设备清理/密钥、dev恢复与8080核验。日常服务仍停止。

## 2026-10-31 01:26 iPhone 已投递；持续修复与验收

- 已按用户追加要求把当前工作区 Debug 开发签名 KeeCo 0.0.18 build20 安装到 iPhone 15 Plus，bundle ac.cn.tlaic.keeco；用户解锁后 devicectl 成功启动。不是 TestFlight 发布。用户随后信任开发证书，独立 NativeTests 应用也可运行。
- **还未清空日常 iPhone/Mac 数据或密钥**，此时是升级安装。日常 dev 仍停止。不要把投递或基础通过报为总体验收完成。
- 新增真实 iPhone XCTest `testLocalOwnerStartsWithoutAccountAndSurvivesReopen`：真实 JSC/SQLite/系统Keychain/共享WK页面，独立目录/密钥服务；确认新装 identity_accounts 0行，host_owners 1行，无 accountId，owner/device不同且重开稳定，会话保留，菜单无登录/注册/default/退出登录。通过结果 `.local/ios-owner-device-acceptance6.xcresult` 的该项（同批另一导航项旧欢迎弹窗断言失败，整批不算通过）。实际菜单截图 `.local/ios-owner-attachments6/7DA0C74E-0F9A-4FA1-99CB-86D5E65B40A2.png` 已目视确认。
- 第一轮 NativeTests 缺签名 team，第二轮证书未信任；用户信任后首轮脚本错传空payload，随后设置图标innerText/截屏等待方式修正。保留日志，不把失败抹去。新装不再弹出旧 model welcome，导航用例已按当前实际产品路径更新，待重新验收。
- 新发现并修复前端旧账号门槛：新增浏览器安全 `authSubjectId`，仅用于缓存/UI生命周期（不能做远端 accountId）。默认模型、模型设置/引导、companion设置/面板、会议运行/日程、插件设置/界面、授权页和相关查询以真实 owner或cloud account为scope；browser push保持仅真实Web账号，未将owner传成account。WorkflowInstallation前端解析接受严格互斥 ownerId/accountId且核对返回归属，后端仍为权威。
- `ModelSetupGuide.routes` 新本机/云端显式配置场景10项通过；上述前端定向9文件42项通过（/tmp/keeco-owner-ui-scopes-check.log）；客户端 typecheck第二轮通过。当前 prepare3已成功，手机仍build20，准备把这轮新增修复重装。
- 外部agent设置16项通过（/tmp/keeco-owner-external-check3.log）：旧AAD/profile映射原样保留、重复迁移、仅改模型保留密钥、更换密钥用owner AAD、旧AAD拒绝解密、未映射引用拒绝；未知owner不能读取本机配置。服务端build25通过。profile状态路径同步旧别名。
- 完整本机隔离宿主新装/重启/bootstrap与/api/v1/me均200，同owner/device，临时目录已清理（/tmp/keeco-owner-host-smoke2.log）。未调用真实模型。
- 已修复并发OfficeDocumentEditor中同一import重复导致移动prepare失败，仅删除重复import，保留其余改动。
- 正在跑包含最新bundle的真实iPhone基础+导航键盘两项：/tmp/keeco-owner-ios-native-test7.log，`.local/ios-owner-device-acceptance7.xcresult`。后续仍需全局残留/旧测试、WebPG、模型真调用、DMG/Android/iPad边界与实际数据清理，最后恢复当前工作区dev/8080。

## 2026-10-31 01:44 真机导航通过，整体仍未完成

- 最新 iPhone 0.0.18 build21 已从当前工作区 Debug 构建、安装并启动，记录 /tmp/keeco-owner-ios-{build21,install21,launch21}.log。用户已解锁和信任开发者，不需重复询问。
- 真机导航 test10 暴露实际故障：project.sessionPages 已进入共享契约但未加入 iOS carrier/Android 原生白名单，展开项目显示运行服务不可用。补齐 iOS dispatcher、Android allowlist/dispatch/有界严格payload检查与JVM用例。prepare4通过，真实iPhone test11 导航/搜索/设置/真实键盘展开与收起通过，证据 .local/ios-owner-device-acceptance11.xcresult，截图 .local/ios-owner-attachments11 已导出并检查设置页。非模拟键盘，未调用模型。
- Android JVM首轮因未设SDK失败；已发现旧工具链位置，待指定SDK运行。iPad仍未验收。
- personal-local-api 真正owner bootstrap定向7项通过；local-plugin-storage前一轮5项通过。
- 移除local-entry中已不用的claim执行器初始化（历史store留存）。frontend新增默认模型双主体cache隔离、workflow安装owner严格解析等2文件9项通过。
- lint由227错误降至4项，刚修正这4项后待重新运行；没有提高style基线。测试工具typecheck仍大量旧接口fixture，已用TS符号定位仅修改PersonalLocalRuntime的旧accounts.localDefault调用及对应返回字段，不更改Web账号登录fixture。旧claim接口测试需重写为退出证明，未误报通过。interaction内部ownerAccountId/asAccountId fixture改subject字段，认证账号字段仍待逐项审视。
- external-agent protocol测试已改owner契约并使用真实隔离owner初始化；重跑中，codex有1失败待查，其余尚未结束。这些仅验证协议与持久化，不证明模型。
- 当前正在用LLDB附加iPhone日常App，准备执行用户已授权的本机数据/密钥清理；尚未执行删除。日常Mac dev仍停止。Web数据未触碰。全仓check/真实模型/DMG/多端与整体清理仍未完成，不得报总体完成。

## 2026-10-31 02:15 持续检查点（未完成）

- Android 原生桥接 JVM 用例已通过（/tmp/keeco-owner-android-bridge3.log），工具链来自已有 SDK，构建代码仍是当前工作区；adb 无设备，未宣称 Android 真机通过。
- 修复 SqliteLocalOwnerStore 的并发初始化竞态：锁外重新读取并验证获胜所有者，避免递归 coordinate；crypto 形状在打开时检查。真实 SQLite 失败回滚/并发/重启及移动身份相关 41 项通过（/tmp/keeco-owner-mobile-owner-check2.log）。
- 个人技能旧 createdBy 按验证的 host 映射迁移到 ownerId，CAS 事务备份原 snapshot/revision；历史修订作者、签名和内容不改。新升级/重开/权限回归通过（tests/local-owner-skills.test.ts）。
- 云端 companion 目标接续发现 settings revision 与 executionRevision 混用，已修正 activate 的执行授权版本；目标传输与重复确认已通过，测试仍在 CLI worker 启动处失败，尚未全通过（/tmp/keeco-owner-companion-pg7.log）。Web 仍使用真实 accountId。
- 旧客户端 account-claims 接口测试改为 404、无账号创建、owner/项目重启保留验证，1 项通过；历史 claim 存储迁移测试保留。多数旧 runtime.accounts/interaction fixture 已更新，tools typecheck 仍有数百旧契约错误需继续清理，不能表述全仓通过。
- iPhone 日常 App build21 仍在；LLDB 表达式执行卡住，已结束 debugger 并显式 resume App，未执行删除。Mac/iPhone 日常数据及 Keychain 均尚未清空，dev 仍停止。后续原生 bundle 尚需包含最新 owner/技能修复后重装。
- 当前 server build32 通过；此前并发 peer TLS 编译错误由其改动消除，未回退。完整 check、Web PG、历史策略证据、真实模型、DMG、多端与清理/恢复运行仍待完成。

## 2026-10-31 02:36 持续检查点与 iPhone 清理中

- build39 通过。资料/记忆/技能/模型/发布 8 文件72项通过（/tmp/keeco-owner-data-fixtures.log）；移动附件、设备、语音、连接共享流程及远端会话21项通过（/tmp/keeco-owner-mobile-fixtures3.log）；白板/会议/待办/外部项目/桥接相关107项通过，ASR早先2项失败均已修复并定向通过。
- companion-owner-alias v2：备份旧目标 authorization/revision，按 verified host map、session alias、tenant/user 迁移 mutable goal 策略并增revision；输入历史不改。CompanionExecution 仅在local reader中验证并解析旧stamp，拒绝混合owner/account字段。新增真实SQLite迁移/重开/权限测试通过。
- 发现两套SQLite执行账本仍查 companion_settings.account_id，已改 owner_id 并限定旧stamp映射；共享companionBindingAllowed显式区分两类主体。PG仍用account_id，统一比较execution_revision（通知设置变化不撤销执行）。新增策略边界测试待最新一轮重跑。
- Worker缺少新连接授权/host-facts/egress/tools/provider清单，已补；PgConnectionCoreStore改传真实配置schema，避免隔离测试误查默认keeco schema。连接器自动发现曾扩大考拉/研究/受限执行工具面，新增仅宿主可传includeConnectionTools，受限lane禁止自动添加，保持原安全检查。云端目标迁移+丢失确认+源/API离线+Worker重启完整回归现通过；companion policy/local migration/ASR合计9项通过（/tmp/keeco-owner-companion-pg18.log），仅协议/账本测试，不证明真实模型。
- 附件上传500来自sync_handoff_local_owners重建临时破坏其他表的Session/Run触发器引用。新sync-handoff-device-owner迁移备份原表、验证tenant/user/map后原地UPDATE和RENAME COLUMN；旧已执行receipt保持校验，不改旧语句。现附件上传、重启读取、语音保存与撤销均通过。
- tools类型错误降至71项（/tmp/keeco-owner-tools-types8.log），部分已修改但未重跑。lint ESLint 0 errors/5warnings；boundary5项失败（loader平台拆分旧allowlist、external-agents环境读取、memory客户端导入后台control链），未放宽基线。全量vitest运行中 /tmp/keeco-owner-server-all.log，session19445；未整体通过。
- iOS prepare6及Debug0.0.18 build22成功，包含本轮最新代码。按用户明确删除本机数据授权，02:36已卸载iPhone日常KeeCo（/tmp/keeco-owner-ios-uninstall21.json），旧应用沙盒已由iOS删除。正在安装临时维护包（/tmp/keeco-owner-iphone-reset/Reset.app，同bundle和签名）清除精确的co.keeco.mobile.device、co.keeco.mobile.peer及其EC密钥标签；维护源码不进入仓库/发布包，无云端请求。尚需启动、读回清理report、卸载维护包、安装build22并验收。Mac数据/密钥尚未清空，dev仍停止，iPad不可用。不要把当前状态报完成。

## 2026-10-31 02:50 持续检查点（未完成；iPhone 正等待解锁）

- iPhone 临时维护包已安装，但启动被 iOS Locked 拒绝，尚未清除系统 Keychain；02:40 重试仍失败，02:48 lockState 明确 passcodeRequired=true。已异步请用户解锁并保持亮屏，尚未答复。**手机目前是临时维护包，必须启动读回 Documents/keeco-reset-report.json，确认精确3类Keychain项目清空，再卸载维护包、装回真实App，不能留维护包当交付。**真实 build22 位于 .local/ios-owner-device/Build/Products/Debug-iphoneos/App.app；本轮又有生产修复，最终需要新prepare/build。
- Code/product-first-frontend 已重读；未委派代理。Web云端账号未改写、未清理。Mac日常服务仍停止、数据/密钥未清空。
- 飞书/腾讯/CalDAV及vault测试改用真实隔离host owner和AES-GCM；相关7文件48项通过 /tmp/keeco-owner-calendar-fixtures.log。实际第三方网络/模型未调用，不把fixture通过算联网验收。
- 发现实际阻断：SqliteMaterialPolicy仍用account membership查创建者，导致全新无账号宿主文件共享403。已改为host_owners+active tenant/user验证，组织资料保留拒绝；peer-files及sync-governance共18项通过 /tmp/keeco-owner-material-policy-check.log。
- 文档handoff真实迁移失败：portable Uint8Array被普通JSON stringify写成索引对象，importState要求Buffer形状造成空正文。已在documentHandoffState按现有内部持久化格式显式序列化字节；build41成功，文档handoff重跑中。此前会话/记忆/附件handoff与sync store共15项通过 /tmp/keeco-owner-handoff-fixtures.log。
- 手机bare-VM测试旧secrets不支持AAD，已换真实AES-GCM helper，account.bootstrap改owner.bootstrap。现在11/16通过，剩余structuredClone非法对象、retry/suspend超时和已废弃ask设置测试，待按当前契约逐项查；/tmp/keeco-owner-mobile-chat2.log。无真实模型验收。
- tools typecheck从71降至45项 /tmp/keeco-owner-tools-types9.log。transport fixture正在去掉假账号session，改真实本机owner/token，/tmp/keeco-owner-transport-fixtures.log 运行中。
- 全量server suite仍运行（session19445，/tmp/keeco-owner-server-all.log），已有native-process recovery等多项失败。中途生产代码又变更并build40/41，因此此轮只能用于发现问题，不能视为最终整仓验收。完整check、Web身份全回归、真实模型、DMG/Android/iPad、日常数据清理及8080恢复都未完成。

## 2026-10-31 03:09 检查点（未完成，设备等待解锁）

- 更正上次运行态：02:52 已观察到日常 scripts/dev.ts、Vite、桌面/API 进程在运行，API cwd 为当前工作区，8080 auth-mode 返回 local-host。不是本轮重新启动；Mac 数据/密钥仍未清空，不能继续声称服务已停止。
- iPhone 03:08 仍 passcodeRequired=true。临时维护包尚未运行，Keychain 未清除；必须完成清理报告并换回实际应用。prepare8 与 Debug 0.0.18 build24 成功，包含最新 owner 视图/连接摘要/工作流审批人修复。尚未安装 build24。
- 真实模型隔离验收已通过：scripts/acceptance/session-control-real-model.ts；.local/session-control-real-model/report.json 记录 DeepSeek-V4-Flash 实际8次调用、文件 list/read/write 的可见审批、人工完成决定、调用计量、pageErrors=[]、passed=true、cleaned=true。没有向日常库写入测试实体。这不是 iPhone 原生模型或完整 Web 回归结论。
- 隔离设置浏览器验收通过（.local/owner-settings-final/report.json）：320/390/1440无横向溢出，设备入口键盘与返回、远端连接读取失败、旧 profile/card/token/billing/insights/api-keys 路径均正确转向设备/连接，无账号页面；pageErrors=[]，临时库已清理，modelCalls=0。已目视检查390与1440截图。
- 本机工作流审批人从旧 default/account membership 改读唯一 host owner；隔离路由和 interaction WS 共6项通过。interaction WS resolver 命名改 subjectId；Web 仍由实际 accountId 解析，不改变账号语义。
- SqliteLocalOwnerStore.view 改异步读取真实 account links，仅投影远端 accountId/authority/状态，不泄露凭据，不随连接切换重分配 owner。/me 与移动 trusted current 接通；local-owner-store 18项通过，新增连接/断开保持同 owner 且 identity_accounts 为空的检查。此前4文件99项通过，build43成功。
- 文档 handoff Uint8Array 序列化修复后通过（/tmp/keeco-owner-document-handoff5.log）。新 local-owner-handoff 2项通过，覆盖触发器保持、原表备份、重开与外来主体原子拒绝。cloud-exit/sync/delegation HTTP 隔离51项通过；真正账号的 connection-transport 12项通过，未把 owner 冒充远端账号。
- memory 客户端静态管理信息移到 browser-safe public 入口，避免导入服务端 control；loader 原有 process.env 例外随文件拆分原地迁移，未扩大例外数量。boundary 尚剩 external-agents/native-running.ts 的环境读取违规，属于并发相关代码，尚未改动。
- 全量 server suite 因中途多次源码/构建变化已 INT 停止；此前已有大量失败，不能算通过。native-process recovery 两个 compaction 用例仍因 Context window exceeded → bridge_receipt_failed 失败。mobile-chat 尚有 retry/suspend 与旧 ask mode 契约失败；未弱化授权来通过测试。
- tools types10 仍有连接新契约、发布/Office等类型错误；本轮 workflow fixture readonly 赋值已改不可变替换。完整 npm run check 未通过。尚缺 Mac 清理/DMG安装、iPhone最终清理/恢复、iPad/Android真机、完整Web云端回归与其余历史凭据/策略迁移审计。未提交、未发布。

## 2026-10-31 03:17 清理与恢复检查点（仍未整体完成）

- 03:12 已按用户清空授权删除 ~/.keeco-dev 全部旧数据（含备份/附件/凭据/vault/会话/外部代理本地副本）及 ~/Library/Application Support/KeeCo 浏览器资料，删除精确的 Keychain 服务 KeeCo Safe Storage / KeeCo Key；删除后查询返回44（不存在）。仅重建非秘密的本机运行配置，未恢复外部代理设置、业务数据或云凭据。清理报告 /tmp/keeco-owner-mac-reset-report.json。源码与外部工具原目录未动，云端数据库未访问/清理。
- 开发服务被并发工作自动重启；本轮尝试恢复时因5173已有Vite退出，随后确认已有 scripts/dev.ts 从当前工作区运行。03:15 只读库核验 host_owners=1、identity_accounts=0、identity_local_defaults=0、sessions=0、projects=0；8080页面含/@vite/client与/app/main.tsx，API auth-mode=local-host。后续编译会触发短暂重启，不是发布快照。
- Mac旧实验沙盒 ~/Library/Containers/com.keeco.desktop 目录读取停滞，已停止该find；未清空此容器，不能声称全部Mac残留都已删除。
- iPhone仍锁屏；为不把维护程序留给用户，03:15已用真正的0.0.18 build24覆盖恢复 ac.cn.tlaic.keeco，安装成功。启动仍被Locked拒绝（/tmp/keeco-owner-ios-launch24.json）。**现在手机是正式应用，不是维护包。**旧应用沙盒此前已卸载清空，旧Keychain仍未清；用户解锁后需临时维护包精确清理、读报告，再装回更新后的实际App。独立真机验收暂不能继续。
- Web PG账号 auth13项全部通过 /tmp/keeco-owner-web-auth-final.log；先前技能来源预期404是旧fixture，实际默认community来源200，已对返回来源与target作精确断言，不放宽认证检查。注册、登录、密码/锁定、会话契约保持真实账号。
- 旧考拉问答通知现复用companionPolicyReader的已验证alias+session owner解析；拒绝外来旧账号与混合owner/account字段，不改原session_inputs证据。新增3种历史问答策略/重开测试；notification+云端worker临时PG共10项通过 /tmp/keeco-owner-notifications-migration.log，build44通过。
- 共享companion设置内部参数与HTTP hook改为subjectId，Web依旧传真实accountId，本机传ownerId；日程本机错误文案移除账号要求。build45与定向回归运行中。npm run check本轮停在2条fixture unused错误，已修复后待重跑；不能称整体验收通过。

## 2026-10-31 03:38 持续检查点（未完成）

- 03:29 iPhone仍passcodeRequired=true，pending解锁请求未答复；手机仍实际应用build24（非维护包）。prepare10和Debug0.0.18 build26已成功，包含移动suspend修复，尚未安装。旧沙盒已卸载清空，Keychain未清；iPad unavailable。
- DMG已从当前工作区构建，挂载、复制到/tmp/keeco-owner-dmg-install并从安装副本启动。两轮独立数据/OS Keychain/内置SQLite/无Vite资产/保存设置/退出重启保留owner与偏好全部通过，.local/owner-desktop-installed/report.json和.local/owner-desktop-visual/report.json均passed/cleaned/keychainCleaned=true。菜单实际截图.local/owner-desktop-visual/menu.png，无default/头像账号/退出登录，显示设备名及设置/连接/通知/帮助。AX点击设置因路径失效未送达，未声称这条DMG点击路径通过；此前隔离浏览器设置路径已通过。仅开发ad-hoc包，不是公证/发布验收。
- DMG之后又修正local-entry默认deviceName仅hostname，principal读取owner存储权威deviceId/deviceName，避免重新拼OS用户名、忽略已保存名称。尚需重新打最终包。
- native-running agents实际SQL/actor从account_id改owner_id，4项通过；companion设置owner路径12项通过。external-agents的SystemRoot拼写修正，复用已有严格环境变量白名单，boundary7通过，未扩大白名单。
- 发现移动suspend先等pump.pause再abort导致挂起请求死锁，改为先停止admission、并发abort/quiesce和等待收尾；定向suspend/resume同input恢复通过。旧500无限自动重试断言与现行网关不符，改为真实unfinished native request关闭/重开恢复同input，定向通过；非模型行为测试，没有真实模型调用。审批fixture不再用免审批的session内部agent.capabilities，正在以实际memory.read验证保存/CAS/重启/精确审批。
- Web旧registerLocalDefaultAuth仍可被identity.mode开启默认账号writer，现从Web移除，新增runtime-identity只返回managed和持久存储检查；local-entry不再要求mode=local-default。旧值兼容解析但仅警告，不决定主体。原local-default-auth模块删除，相关边界和恢复测试改真实owner。发现canResume对inactive owner未提前拒绝，正在增加active tenant/user过滤并验收。
- build47/49通过（48因plugin-host旧import失败已补）；tools types12曾通过，随后并发新增connector-run-authority.test使check4类型失败。当前types13复核中。minor发布/Office类型fixture修复后5文件24项通过，不代表实验MAS发布渠道通过。
- npm run test:client全套正在运行/tmp/keeco-owner-client-all-final.log；完整check仍未通过。仍缺native-process-recovery旧compaction失败诊断、整仓检查、最终iPhone清理/真机复测与全部跨端验收。Mac实验容器未清，不能声称本机全部数据已清。

## 2026-10-31 04:03 持续检查点（未完成）

- iPhone实际应用已更新安装0.0.18 build27（/tmp/keeco-owner-ios-install27.json），包含owner连接摘要前端保留；仍锁屏，启动26被Locked拒绝，未清Keychain。build27之后还有移动内部owner命名与桌面收藏/记忆修复，最后仍需prepare/build及真机验收。iPad仍不可用。
- 移动完整执行测试16项现通过：挂起/关闭中止、原输入恢复、精确审批的同意/拒绝及重开；审批先按实际agent.capabilities发现memory.read，再请求操作，重开响应在bootstrap前排队以避测试设施竞态。相同批次Web真实隔离PG账号、owner来源边界/会话恢复、远端账号连接、移动记忆共6文件44项通过（/tmp/keeco-owner-final-scope.log）。这些确定性设施只证明协议/持久化，不证明新真实模型调用。
- 全量前端已完成一次：738文件中708通过、30失败；5674项中5553通过、121失败（/tmp/keeco-owner-client-all-final.log）。没有把这轮报为通过。针对实际当前契约修复独立测试：日程页面Router、首页Office hook、设置分类、native /me owner view、Zod UUID验证与实体生成区分；本机相关7文件128项通过（/tmp/keeco-owner-client-related5.log）。补齐已有47个英语键的中文键，无新产品文案。其他失败仍待复核。
- native transport曾丢弃宿主已返回的accountLinks，现按共享schema验证并同时用于bootstrap与/me，新增正确保留/错误拒绝测试。TrustedLocalOwnerView显式带accountLinks；真实连接fixture读取owners.view。移动内部resolveAccount/requireAccount/账号变量已改owner名称，仅decision.account.preferences历史ABI名称保留为明确兼容（它实际读写本机owner，不创建账号）。
- 清查发现SqliteHighlights仍调用projects.accountId，新装收藏被拒。新增highlights v2，原v1不变；偏好列改owner_id，personal scope及source.memoryScope按已验证alias改ownerId，原JSON/偏好单独备份，未知身份阻断同事务，不改highlight ID/历史op。重启最初失败因旧v1被v2阻挡，已沿用版本检查后再迁移的域模式，修复后升级/重开/外来主体原子拒绝通过。
- 收藏用例又暴露本机记忆HTTP仍只解析云账号：registerCoreMemoryRoutes增加可注入主体resolver，本机装配由request.localActor映射既有user scope，底层继续验证owner；Web默认resolver不改。收藏、历史迁移、记忆HTTP与真正PG core-memory共4文件10项通过（/tmp/keeco-owner-memory-highlight-final.log）。
- identity.mode在开发启动脚本也已停用分支，由personal.dataRoot选择宿主；Web固定managed、本机固定local-owner，旧值仅兼容告警。删除生成目录残留local-default-auth四文件，避免旧匿名账号writer进入包。设计文档/index及AGENTS实施状态更新为“实施中、未整体验收”。
- 第二份DMG .local/owner-desktop-dmg-final已完成打包，但早于最新收藏/记忆修复，不能当最终包；第一份已安装验收通过仍是分项证据。须以最终当前代码重打并从DMG复验。
- Mac实验容器Data读取持续挂起；强制rm被自动审批拒绝（不允许rm -f风格），改用非强制精确rm -r获准执行，但同样挂起后TERM停止。目录删除完成状态未确认，不得称所有Mac残留已清；未扩大权限或绕过系统访问控制。
- build56通过；check5停在并发连接audit新增类型及6个owner fixture字段。前者已由并发实现补齐，当前仅两fixture需补accountLinks（已补）。check6运行中/tmp/keeco-owner-check-final6.log。没有整体check通过，没有提交或发布。

## 2026-10-31 04:12 真机与最终安装包检查点（未完成）

- iPhone 从当前工作区重新 prepare（1031 模块原生闭包检查通过）并构建、安装 0.0.18 build28，日志 `/tmp/keeco-owner-ios-{prepare12,build28,install28}.log`。安装的是实际 KeeCo，不是维护程序。04:07 启动仍被 iOS Locked 拒绝；04:12 lockState 仍 passcodeRequired=true。原有解锁请求待答复，证书已信任，不再重复要求信任。旧沙盒已清，旧 Keychain 未清，最终 NativeTests 未复跑。
- 最新 DMG `.local/owner-desktop-dmg-final3/release/KeeCo-0.0.18-beta-mac-arm64.dmg` 已构建，实际只读挂载并复制到 `/tmp/keeco-owner-dmg-final3-install/KeeCo.app`、卸载镜像，再从安装副本运行。`.local/owner-desktop-final3-installed/report.json` passed/cleaned/keychainCleaned=true：真实系统密钥库、内置 Node/SQLite、无 Vite 静态资产、纯 owner /me、设置保存、收藏列表、owner 个人记忆 scope、干净退出和重启保留 owner/偏好均通过。仅 ad-hoc 开发验收包，未公证或公开发布。
- 本轮前端身份定向5文件90项通过（`/tmp/keeco-owner-client-identity-final.log`），覆盖 WorkspaceAccountMenu/AuthContext/native transport/presence/model guide；此前相关7文件128项仍是分项证据。追加5文件109项中96通过、13失败：旧导航/设置期望、会议新请求参数和连接目录测试失败仍在，不声称整仓前端通过。
- check6 lint、边界、类型检查已通过，但服务端 suite 出现多处失败；为定位原因已 INT 停止，未跑完，不能称完整 check 通过。定向复现：历史 Collaboration 创建别名被已生效的退休约束拒绝；旧 Web socket 密码变更测试得到1011 session check failed而非1008；本机标准插件测试旧模型 name 对象被当前标量契约拒绝。最后一项 fixture 已修正为标量，随后暴露旧固定工具响应未完成能力发现（peer.calls为空）；未绕过权限或恢复退休别名。
- 04:08 日常运行态复核：8080 有 Vite 源码入口，公开 auth-mode=local-host，API cwd 为当前工作区；只读 SQLite owners=1/accounts=0/defaults=0/sessions=0/projects=0。未触碰 Web 云端业务库；Mac 实验沙盒清理仍未确认。
- 16文件的 owner/历史域迁移/原生桥接/Web PG账号专项复核已完成，108项全部通过，日志 `/tmp/keeco-owner-final-acceptance-scope.log`。仍须完成 iPhone 解锁后的精确 Keychain 清理、恢复实际 App、最新真机 XCTest；iPad 不可用、Android 无真机；整仓回归失败和 Mac 实验容器清理也未完成。未提交、未发布，不得报告全部完成。
