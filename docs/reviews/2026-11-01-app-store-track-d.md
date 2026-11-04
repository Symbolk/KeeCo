# D 外部应用与系统来源

执行依据：`../plans/2026-11-01-app-store-parallel-completion.md`。范围D01–D08。此文件仅D会话写入。

当前：已启动独立 goal（无预算）；已读 AGENTS/CLAUDE、并行总纲及 Superpowers planning/execution/TDD/debugging/verification。按原工作区执行，不创建 worktree、不提交、不发布。

**当前交接摘要（2026-11-02 01:24 CST；旧检查点以下文日志为历史证据）**：goal工具已返回blocked，同一共享接线条件连续三轮复核且无D可独立推进动作，D01–D08未整体完成。容器双库/轮换、OS桥接、飞书领域协议与正式app授权/范围/恢复/审计已分块验证；Telegram鉴别/精确引用63GREEN，WeCom/Wechat105GREEN。生产安装/容器/领域/送达/OS消费及OrgSync最终来源证明仍待B/C，真实平台/设备资源未验。恢复任一可信接线后可继续；完整未完成矩阵和已完成证据保留，详见末节。

- **最新D07 Telegram鉴别与引用完整性GREEN**：01:13:42五文件63/63（`.local/app-store-d-telegram-final.log`），含真实临时PG HTTP根。独立webhook secret＋B精确header映射、缺配置503/缺错重复错平台头401/轮换、原sender保持已验；13项实际RED后拒绝分数/超安全整数ID及message缺update_id，不制造/改写旧引用。签名正确但非法身份400，合法52位/负群ID/绑定保持。类型/lint/格式/diff0、独立审查通过，无真实平台调用。旧bot-token accountId迁移与安装/来源/OS根仍未接。
- **D07 WeCom/Wechat安全修复GREEN**：00:52:07六文件105/105（`.local/app-store-d-wechat-auth-final.log`），含两个真实隔离PG HTTP根。32字节单层padding、错误帧/Unicode签名、Wechat明文三项signature/密文msg_signature及AppID/缺密文拒绝/原样challenge已验；sender误要求callback token回退已实际RED后修复。strict noEmit/六文件lint/格式/diff0，独立审查收口。无真实平台调用。
- **最新D02方法范围与共享修复已GREEN**：00:30:46 plugins构建0、4文件138/138（`.local/app-store-d-method-scope-green.log`），包含app-auth54/provider12/refresh24/native48。Feishu authorizationScopesByMethod.client-credentials=['tenant:tenant:readonly']覆盖全局base，原user offline_access不变；原方法投影→显式请求→confirm→真实SQLite密文/实际scope保存通过，不混offline。先前4项RED已由B共享修复并在本批全过（恢复无机密host零secret/network、accountInfo/refresh及取消竞态required审计保留）。strict noEmit/lint/format/diff0。A已报requiredScopes实际UI消费512项及恢复44项通过，不再列UI缺口；真实OS密钥库/飞书未验。容器/领域/OS生产接线等完整范围仍未完成。
- **最新组织来源修复**：读取目录前同token核验tenant_key==绑定corp_id，企业独立凭据及Host fallback都校验；缺权限/缺tenant/不匹配零目录。identity构建0，协议31GREEN＋真实PG preview8GREEN（分批），类型/lint/格式0。旧preview/apply验证代次仍待C/B，不能称整个同步链已闭环；精确接口/持久表/回执要求见末节。
- **最新D03修复**：已知应用的消息事件缺header.app_id时原会借配置接纳，3实际RED后修复，明文/加密均严格匹配；原API签名正确但缺app身份返回401。23:18:01回调/API/渠道sender/网关4文件66/66，日志`.local/app-store-d-callback-appid-final.log`。无真实平台事件。
- **最新D05修复**：密钥provision/destroy最终提交遗漏guard，SQLite两项实际RED后修复；23:13:53内存/SQLite/轮换/真实单连接PG合批4文件22/22通过，无skip，日志`.local/app-store-d-key-lifecycle-final.log`。withCommit action新增provision/destroy，outer undefined覆盖SQLite最终key落盘、inner actualreader供PG锁/复验；B接线必读末节。
- **最新接线审查**：已查明正式app授权缺confirm步骤/UI推进、原AttemptHandle.signal与完成上下文；只补waiting会卡住。渠道原outbox缺安装/原调用绑定且provider单实例，平台空tenant路由proof未接会拒绝旧代发。精确源码与B/A/C一次有界接线清单见23:06–23:07末节。本轮无新增运行验收，未开放未完成能力。
- **最新恢复验证**：plugins构建0，23:00:52 app-token29/app-facts30/approval29/native48合批136/136通过（15.43秒，`.local/app-store-d-app-current-final.log`）。令牌原取消signal快照、审批六项审查问题及facts结构化私密错误脱敏均先RED后修复并合跑GREEN。给A/B/C真实HTTP shape与尚缺安装/OS契约见末节。
- **先前验证**：本轮plugins构建退出0，21:45:20网关/原OAuth/8领域读取/4类写回合并8文件194/194通过（17.31秒，`.local/app-store-d-writers-final.log`），无失败或跳过。此前渠道/凭据/迁移11文件174为另一分块，不相加冒称最终一致快照。所有本轮新文件类型/lint/prettier通过，无真实模型/飞书/OS调用、提交/推送/发布。
- **B新增D02接线请求**：官方正式client_credentials已可返回实际app scopes；D新app-token28GREEN，方法未注册。请给accountInfo hook原attempt authMethod/app.clientId/result.grantedScopes上下文，buildCredential补authMethod，并保留原身份冲突/提交/续期CAS；详细接口与官方来源见21:56末节。app-facts三项事实读取与审批四操作已经实现并独立审查、合跑通过；仍未注册/接原身份链，不能只传identity=app当证明。
- **B优先请求**：0376已在真实临时全量迁移执行；容器及ExternalAppChannelCredentials(双库20项)已具精确接口，显式安装+owner+providerApp+externalAccount/generation及secrets分区仍需实际根。rotate/provision使用外层SQLite最终credential guard、内层PG reader。B已补credentialSourceAllowed三处公共消费，D已接oauth-pkce/device-code白名单；旧active、最终来源改变和其他PAT回归已GREEN，保留原身份/密文等待正式重授权。
- **C/B OS请求**：已有SystemCalendarPort/createSystemCalendarSource及契约systemCalendarId，领域410/发现分支仍待实际host/安装/日程权限接线。未提供host保持不可用；不要把OS加入外部邀请文本provider列表。
- **当前独立块**：D07安装凭据双库、sender及原EgressService具体adapter已实现并在174项合跑通过；仍未注册生产。既有空tenant平台来源必须接可信精确routing proof，不能通配。D04任务/表格/文档普通文本块/Base既有字段/文件移动与状态查询均经第二轮审查并在194项合跑GREEN，不缩减其余领域范围。**原网关401写重放已由B修复且D实际复验GREEN**（仅effect=none可刷新重放），见末节；审计失败与取消竞争已修，reader/calendar合并31 GREEN。多安装registry/outbox/入站tenant仍须B；OS仍须B/C实际消费。

21:46源码指纹SHA256前缀（不是全仓一致检查）：external-app-data.ts f2813b1e408c82c4；external-app-data-storage.ts f9e0d500e1b3b0c0；channels-feishu.ts f5a7f7cd49336881；external-app-channel-credentials.ts 63f48ddcc28cc9c5；feishu-channel-delivery-authority.ts b357c93479b5f5ea；provider.ts a5d5697295f60589；domain-readers.ts 6718aa508fe81562；domain-writers.ts 120dd1497858c2d5；calendar-writes.ts c2d8fa2d0b6806da；file-writes.ts 0f90bd5cade29fe5；base-writes.ts 9e4226792d20e07b；document-writes.ts 3f4ab2406bc4d99a。

用户原话要求：“按照 docs/plans/2026-10-31-app-store-system-design.md，结合 superpowers 和 Impeccable，把所有未完成部分整理后分给四个会话执行，可以用 goal，尽快完成。”D 负责 D01–D08；本轨不改商店 UI（无设计图输入），不改公共契约、商店存储、组合根和不可变描述，不进行真实外部发送/修改或 OS 数据修改。

## 可独立验收块与写入所有权

- [ ] D01/D05：新增 `apps/api/src/external-app-data.ts` 及对应 root tests；按安装绑定独立 AES-256-GCM 密钥，复用凭据权威保存密钥引用，AAD 绑定安装/归属/外部身份/资源/私有分区；撤销后拒绝读取与写入、清理失败可重试、不再生成旧密钥。先写跨安装读取、篡改、并发撤销、清理失败的失败回归，再实现。实际持久接线/备份销毁边界交 B。
- [ ] D02：复核 `connections/service/src/auth` 的持久尝试、scope、取消/重启/迟到提交围栏，优先修复真实缺口；不更改 Web 登录授予业务权限。
- [ ] D03/D04：飞书子任务独占 `connectors/feishu/domain-*.ts`、provider/index 及 `tests/feishu-domains.test.ts`；逐一查官方 API，补文档、文件、数据、任务、会议内容、白板、原生审批只读协议。消息/通知/通讯录复用原路径，写回和安装领域接线仍须逐项补齐，不能用只读协议代替完整闭环。
- [ ] D06：OS 子任务独占 `apps/desktop/src/system-calendar.ts`、`tests/system-calendar.test.ts` 及独立 OS 来源适配模块；先修撤权后旧分页缓存可读，再给领域/商店消费端口。
- [ ] D07：补各外部系统八列去向（现有旧盘点只是证据）；不删除无法证明归属的旧凭据/来源。
- [ ] D08：隔离协议、加密、失败边界验证；真实平台/多账号/真机验证需具体账号资源授权，当前未提供，绝不将确定性测试当真实验收。

## 给 B/C 的前置交接（尚未集成）

短期构建锁请求：D 容器和两项子任务的失败回归均已写，当前等待 C02 持有的 build lock；请本块命令结束即释放（不要跨编辑周期持锁）。D 将各自用短命令取锁，不删除他人锁。OS helper 已用独立临时输出编译成功并清理，未访问真实日历。

给当前持锁 C01：若可顺带 `npx vitest run tests/external-app-data.test.ts` 并记录缺模块RED（2秒），D即可开始容器实现；D其余子任务已完成OS回归，飞书协议等锁。D不要求重建，也不让你改任何D文件。

1. 已确认真实 macOS `SystemCalendarPort`、EventKit helper 与 private host transport 存在，但领域服务返回 410“系统日历接入已移除”，发现契约排除 system-calendar。D 修桥接后提供具体来源 adapter；C/B 需恢复受当前安装、领域授权、设备和 OS 授权约束的发现/读取，不能仅注册 os-app host 就称可用。
2. D 正在补独立容器服务；需 B 决定并接入已验证的 external installation binding（installationId、owner、providerAppId、externalAccountId、tenantId），每次访问 revalidate 当前安装/权限。仅有 ProviderApp 或 connectionId 不能猜测商店安装归属；无映射的历史数据保持原路径且不自动合并。
3. 飞书多领域返回只读外部资源，C 需明确各现有领域 source 端口；D 不写本地内容权威，不默认开启来源。

完成证据：暂无新增运行验收；当前代码核实飞书原生 calendar 仅 list-calendars/read-events，已有 OAuth v3 与 refresh 实际 scope 解析，尚非按安装全领域闭环。

未完成：D01–D08 均保留；真实飞书账号/平台权限/资源范围与真机 OS 授权未验。测试与清理：尚未运行，本轮不触碰日常库。

## D06 首个宿主适配块完成，领域/商店接线待 B/C

源码：`apps/desktop/src/system-calendar.ts` 修复撤权后旧游标还能读取缓存；每页返回前重查 OS 授权，拒绝或检查失败清缓存。新增 `packages/plugins/src/builtin/system-apps/calendar-source.ts` 提供 `createSystemCalendarSource({host: SystemCalendarPort, revalidate(scope): Promise<void>})`，返回 status/list/read/requestAccess。scope 是 action，read 另有 calendarId/from/to；每次宿主调用前后、最终结果返回前均重验授权和OS状态；分页超量/重复/不完整拒绝，不隐式弹授权。

B 精确接线：从已有受信 `SystemCalendarPort` 装配此 source，revalidate 绑定当前安装、本机所有者、实际设备、日程权限和资源范围；每个主体调用创建正确闭包，不共享他人授权。requestAccess 只接受明确用户动作。该新文件由 D 唯一写入，B可直接import。C 精确接线：恢复 `meeting-agenda/service.ts` 当前410的 systemCalendarId 来源发现/读取，路由当前测试404应跟真实契约同步；新来源不得伪装成飞书连接。移动宿主/Win/Linux不因macOS实现变可用。

C 进一步核对：`contracts/meeting-agenda.ts` 已有 `AgendaCalendarReference={provider:'system-calendar',calendarId}`、`AgendaSource.systemCalendarId` 和 `AgendaDiscovery.providers` 的完整AgendaProvider；可在 `discovery.ts` 增加可选OS source分支、在service `connectCalendars` 的现410分支接真实source、syncCalendar/syncCalendars/snapshotSources复用systemCalendarId。**不要把system-calendar加入用于外部邀请解析的supportedAgendaProviders**，不要伪造providerCalendar.connectionId。`local-entry.ts` BuildLocal options已持有 `systemCalendar?:SystemCalendarPort`（约761行），B可在真实宿主存在且os-app准备/当前权限满足时传给C领域options；未提供保持不可用。D已写授权封装，C/B需沿当前职责完成消费与宿主安装门。

## D03/D04 飞书读取协议块（待生产接入）

`connectors/feishu/domain-readers.ts` 导出 `createFeishuDomainReaders({identity:'user'|'app',dataClasses:readonly('personal-read'|'enterprise-read')[]})`；身份和数据类别只能来自受信安装/资源绑定，不从请求体提供。输入缺失/类别空或未知拒绝，用户token也可能读企业数据，不能按identity推断personal。原EgressService消费操作数据类别；调用使用exec.fetch，不直接拿令牌。单次调用全部分页合计10MiB，分页50页/10000条上限，超限或重复cursor失败，不静默返回部分内容。

8项：feishu-documents/read-document→文档（docx:document:readonly）；feishu-files/list-files→文件（space:document:retrieve）；feishu-data/read-sheet-range→数据（sheets:spreadsheet:readonly）；feishu-data/read-base-records→数据（base:record:retrieve，POST只读search）；feishu-todos/read-task→待办（task:task:read）；feishu-meetings/read-transcript→会议（minutes:minutes.transcript:export）；feishu-whiteboards/read-nodes→白板（board:whiteboard:node:read）；feishu-approvals/read-instance→外部特有原生审批（approval:approval:readonly，仅app身份）。Provider仅声明scope，不会自动授权或注册读取器。

**尚未开放的原因/接线要求**：现有调用授权 resource.id 还是connectionId，不足以核验document/folder/table等选定资源。B/C必须将每次实际安装、领域操作、完整资源ID/范围、来源分类与最终撤销围栏接好后注册；factory参数不验证token种类。不能单凭scope开放或把原生审批放用户OAuth。内容仍外部权威，写回/容器引用/原账本需接线；不是本地实体导入。原消息卡片/通知/组织路径仍按八列清单保留，尚非安装化。

官方来源2026-11-01核查：`https://open.feishu.cn/document/server-docs/docs/docs/docx-v1/document/raw_content.md`、`.../server-docs/docs/drive-v1/folder/list.md`、`.../server-docs/docs/sheets-v3/data-operation/reading-a-single-range.md`、`.../docs/bitable-v1/app-table-record/search.md`、`.../task-v2/task/get.md`、`.../minutes-v1/minute-transcript/get.md`、`.../docs/board-v1/whiteboard-node/list.md`、`.../server-docs/approval-v4/instance/get.md`（省略前缀均为https://open.feishu.cn/document）。子任务20:14:29 18/18、严格noEmit/eslint退出0；父会话20:15:18与原OAuth/日历/引擎等8文件合跑156/156退出0。均隔离协议，未真实平台调用。

D02已有原引擎的取消、过期、重启、迟到提交、scope与身份围栏本轮已重跑相关套件通过；平台生效版本/管理员审核/按安装身份范围尚未接，不能用这些旧链路验证替代D02全部完成。

## D02 网页挑战有效期缺陷修复

`connections/feishu/web-auth.ts` 原 `expire_in || expires_in || 600` 会把明确0/缺失生命周期变成新10分钟授权；负interval也回退默认。已按真实平台有效期校验正整数、拒绝缺失与两个别名冲突，只在interval缺失时默认5秒。依据 [RFC 8628 §3.2](https://www.rfc-editor.org/rfc/rfc8628.html#section-3.2)，期限必需、interval缺失默认5秒。保留已有注册响应expire_in别名，不改OAuth scope或身份边界。

20:18:28 新 `tests/feishu-web-challenge.test.ts` 8 failed/2 passed实际RED，修复后10/10 GREEN；20:20:22 `tsc -b packages/plugins`退出0后，原网页授权7项+新挑战10项合跑17/17退出0。定向eslint通过，未调用真实平台；真实平台缺失字段会准确失败，不能伪造等待期限。

## D03 日程写回协议块（未注册）

新增 `connectors/feishu/calendar-writes.ts`，`createFeishuCalendarWriter({identity:'user'|'app',dataClasses:readonly('personal-write'|'enterprise-write')[]})` → ConnectorDefinition；fixed external-write分类，用户/应用身份与来源仍从受信绑定来。update-event输入 `{calendarId,eventId,changes}`（summary/location/成对startTime,endTime）；delete-event输入 `{calendarId,eventId}`。最小scope分别calendar:calendar.event:update/delete；两个操作均external-unknown，无自动重试或幂等保证。PATCH正文和DELETE查询分别显式need_notification=false，仅抑制API Bot通知，普通日历变更仍对参会人可见。

父会话已阅读生产和10项测试无阻断发现。测试包含原EgressService最终授权→副作用标记→网络发送顺序；20:21:25 10/10退出0，严格noEmit/eslint/prettier通过。官方 [PATCH](https://open.feishu.cn/document/server-docs/calendar-v4/calendar-event/patch.md)、[DELETE](https://open.feishu.cn/document/server-docs/calendar-v4/calendar-event/delete.md)。缺最终安装/calendar/event范围与领域写授权前不注册；需保留writer/owner、primary/shared、组织者/机器人平台前提。未知结果沿原账本核查，不自动重放。未实现create、富文本描述、重复规则、参与人和会议设置变更，未真实修改任何飞书日程。

## D08 下一真实隔离验收门（未执行）

先由B/C完成生产接线及隔离宿主入口，再使用明确授权的两个测试飞书账号/应用、限定测试日历和文档/文件夹/表格/任务/妙记/画板/审批实例；真实写回仅对明确指定可修改的测试事件，不对任意个人日程执行。分别验证账户/安装不串用、来源范围拒绝、用户与应用身份区分、令牌过期/取消/重启恢复、撤销后旧任务拒绝、修改原处且新建默认本地。密钥及数据只进入独立SQLite/测试schema/附件，Cookie独立；不复制日常凭据。

OS需指定可用于测试的macOS日历与用户主动OS授权；先status不得弹框，无授权保持拒绝。iOS/Android真机和Win/Linux支持状态分别验证，不能用macOS helper编译替代。当前未获得具体真实测试账号/资源与写入授权，因此上述真实调用均未执行。D仍有独立实现（密钥轮换、迁移映射/回执、安装化渠道/来源等）及B/C接线要推进，不将goal标complete或因缺凭据提前blocked。

验证：子任务先跑两个旧分页撤权回归，RED失败；新模块缺失RED失败。格式化后 `vitest run tests/system-calendar.test.ts tests/os-calendar-source.test.ts` 10/10通过，退出0；两个生产文件定向 tsc noEmit、四文件eslint退出0。父会话已独立阅读diff和测试，无阻断发现。Swift helper在独立临时输出编译成功并清理；没有执行helper、读取日历、弹OS授权。官方依据 Apple TN3153（https://developer.apple.com/documentation/technotes/tn3153-adopting-api-changes-for-eventkit-in-ios-macos-and-watchos）。仅证明桥接/协议与OS授权围栏，真实商店→领域→OS数据尚未验，D06不整体标完成。

## D01/D05 容器服务首块及 B 接口（20:07 CST）

新增 `apps/api/src/external-app-data.ts`，`new ExternalAppData(credentials: CredentialStore, storage: ExternalAppDataStorage, authorize: ExternalAppDataAuthorize)`。binding 精确为 `{ installationId, tenantId, owner:{kind:'local-owner'|'account'|'enterprise',id}, providerAppId, externalAccountId }`。authorize(binding, action, {partition,resourceKey?}) 每次校验当前主体/安装生命周期/归属及领域资源范围；action=provision/read/write/destroy/clear-private。B必须先从权威查出绑定，不把用户输入直接当绑定；destroy/clear-private为管理授权，不能要求已被撤销的数据读取权限。空partition为共享缓存，UUID partition为个人私有缓存，访问范围由authorize控制。

API：provision(binding)、write(binding,partition,key,Uint8Array)、read(...):Uint8Array|null、destroy(binding)、clearPrivatePartition(binding,ownerId)。密钥地址 `credentialKey('external-app-data-key', installationId)`，不能暴露为普通配置secretRef。不同安装独立随机数据密钥，AAD绑定全归属/外部身份/分区/资源；持久keyless墓碑先于清理，清理失败可重试且不能再provision。个人退出只能clearPrivatePartition，不销毁企业共享密钥。尚不支持轮换/历史迁移回执/备份密钥物理销毁，禁止宣称完整D01/D05完成。

**接线接口更新（独立审查后，替换上面的三参数构造）**：构造必须第四参数 `withCommit: ExternalAppDataCommitGuard`，即 `<T>(binding, action:'write'|'clear-private', scope, reader:CredentialMutationReader|undefined, task:()=>Promise<T>)=>Promise<T>`；授权函数新增第四个reader。PG必须通过reader在原凭据事务内读取/锁定当前权威，不二次借Pool连接；SQLite用原 `db.withCommitGuard` 和 `expectRows:1` 的安装/授权谓词，在实际worker提交时生效。不能只传check再事后抛错。存储read/write/clear也接受reader，并复用同事务。

新增 `apps/api/src/external-app-data-storage.ts`：`SqliteExternalAppDataStorage.open(db)`仅迁移独立external-app-data namespace v1；`new PgExternalAppDataStorage(pool)`不自动建表，B请用该文件 `EXTERNAL_APP_DATA_TABLE_SQL` 分配新前向迁移。表只含 installation_id、partition_id、resource_hash、sealed_data；资源名/路径做摘要索引，正文独立加密。**B未接任何组合根之前不可展示为已可用**。没有新商店安装表或权限表；容器binding仍从既有权威显式读取。

RED：20:05:46 tests/external-app-data.test.ts 因模块缺失退出1。GREEN：20:07:06 容器5项+飞书协议15项，2 files/20 passed退出0；容器定向tsc noEmit/eslint退出0。测试为独立内存数据和凭据端口、真实AES-GCM；尚非宿主安装或真实平台验收。现在补实际SQLite密文存储与重启验证；该独立容器模块由D写，共享app-store存储/编号/组合根仍B唯一写入。

20:13:34 最终定向块：`vitest run tests/external-app-data.test.ts tests/external-app-data.sqlite.test.ts tests/external-app-data.pg.test.ts tests/feishu-domains.test.ts` 4 files/26 passed，退出0，PG未跳过（本地测试数据库配置存在，测试只创建并删除 `external_data_<随机后缀>` schema，maxConnections=1）。容器6项、SQLite2项、PG1项、飞书17项；SQLite临时目录和PG临时schema均finally清理。最终提交guard的实际RED在20:11:34：未消费guard时写入成功而非拒绝；修复后GREEN。SQLite新增撤权测试第一次失败来自测试谓词遗漏expectRows（已按原driver契约补1），不是被测产品失败，不伪造RED。五个容器生产/测试文件格式化、定向eslint、生产文件strict noEmit退出0。独立审查已发现并修复reader/commit两问题，正在二次审查；生产装配、迁移、真实外部数据、密钥轮换仍未完成。

## D07 现有外部能力八列去向（代码盘点，尚非迁移完成）

| 现有入口                                                 | 持久记录                                                                         | 配置/凭据                                                                | 权限边界                                          | 消费方                              | 目标                                        | 旧写退出                                           | 验收                                               |
| -------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------- | ----------------------------------- | ------------------------------------------- | -------------------------------------------------- | -------------------------------------------------- |
| 飞书 calendar 原生/历史适配                              | connections、connection_external_accounts、会议日程来源缓存                      | provider-app/connection 凭据记录；旧日历密封记录                         | 用户身份、实际 scope、操作声明/资源范围           | meeting-agenda、受控工具调用        | 飞书安装→日程来源；缓存进入对应安装容器     | 尚无已证明安装映射，不自动合并或停旧写             | 原测试待本轮重跑；真实双账号未验                   |
| 飞书/钉钉组织 `org-sync-source.ts`                       | enterprise_auth_settings、企业目录身份/成员记录                                  | 企业密封client secret；飞书特定条件继承平台Host凭据                      | 企业管理员与绑定corp_id，不能造个人账号           | OrgSyncService                      | 外部安装→成员与通讯录来源；保留企业成员权威 | 不得按同名提供方迁移；须应用/企业/归属证据         | 原 org-sync-source tests待重跑；无真实企业目录授权 |
| 飞书/企业微信/钉钉/微信/Telegram `channels-*.ts`         | channels 原消息/出站/去重记录                                                    | `channels/credential-grant.ts` provider/default 地址，环境与密封来源组合 | 原通道身份、目的地和发信授权；当前非多安装地址    | ChannelAdapter、通知/会话入口与送达 | 每个实际外部安装→消息与通知；保留消息回执   | default 地址不能直接归并到任意商店安装；需显式映射 | 未发真实消息；各渠道协议套件待跑                   |
| `feishu-oauth.ts`、`oauth-auth.ts`、`enterprise-auth.ts` | platform_login_hosts/platform_oauth_settings、oauth_login_attempts、身份外部绑定 | 原身份密封秘密                                                           | 服务端身份验证、浏览器state、账号归属；无业务授权 | 统一Web登录                         | 身份层继续保留；仅证据完整时引用外部安装    | 不能随商店迁移删除或自动授予scope                  | 本轨不改登录权威                                   |
| 腾讯会议 CLI/CalDAV                                      | connection凭据与来源配置                                                         | calendar-cli-auth/caldav-auth/vault-driver                               | 已授权日历、既有出站/凭据围栏                     | meeting-agenda                      | 外部安装→日程；会议内容单独适配             | 不因声明meeting:write宣称可创建会议                | 现有读取代码不等于真实CLI版本/平台验收             |
| CalDAV `meeting-agenda/caldav-*`                         | 原来源/同步缓存                                                                  | 独立日历凭据                                                             | URL/日历范围、原请求授权                          | 日程合并视图                        | 相应安装→日程来源/写回                      | 保持独立来源ID，不按名称归并                       | 写回和容器迁移待实现                               |
| GitHub/Gitee repository-native/protocol/reviews/pushing  | connections/provider apps、项目绑定/原执行回执                                   | 凭据保管、正式非交互Git凭据路径                                          | 仓库范围、操作权限、写入最终围栏                  | 项目与代码、受控工具                | 外部安装→项目与代码来源；Git权限不搬商店    | 原代码推送/评审能力必须保留，不从宽scope默认开放   | 需对应集成重跑；未真实推送                         |
| HTTP 服务 connectors/http-request                        | 原connection/credential记录、出站审计                                            | 目标origin、秘密引用                                                     | 受控HTTP操作、目的地/数据类别                     | 受控工具与领域映射                  | 按操作映射内置领域，剩余为外部特有          | 不得把任意HTTP变成默认系统权限                     | SSRF/出站链路保持，真实目标未验                    |
| 远程 MCP `mcp-admin.ts` / protocol-mcp                   | mcp_installed_bindings与原版本/绑定                                              | 密封headers、remote URL                                                  | 原工具声明/授权/出站边界                          | MCP工具运行适配                     | 远程→外部应用；按实际工具映射领域           | B迁移商店安装，D保留凭据和消费者去向；未关闭旧写   | 尚未证明迁移回执/恢复                              |
| 本地 stdio MCP                                           | 同上但transport=stdio                                                            | 独立密封进程environment、命令参数                                        | 本机受信进程/工具权限                             | 原MCP工具执行                       | 留原工具权威，不能统一当远程外部应用        | 不得删除stdio管理或迁成Cordis插件                  | 本轮未作进程验收                                   |
| Cordis真实插件声明/Fibers                                | 原profile/loader/运行控制                                                        | 既有插件配置                                                             | 原插件管理权                                      | Cordis宿主                          | 仍为运行实现；不能以MCP/工具offer代替       | 与外部应用目录/安装不同权威                        | 不作跨轨改动                                       |

## D01/D05 轮换实现中（本轮继续）

已读B最新记录，接受B分配的 `migrations/0376_external_app_data.sql`，不改编号或历史DDL。D新增轮换回归20:30:20五项RED（缺rotate/replace方法），源码已补但GREEN仍待当前C短锁，暂不宣称通过。

接口新增 `data.rotate(binding, legacyResources?) -> {complete:true,reencrypted:number}`。每页16条，安装凭据锁覆盖扫描和替换；先持久双钥，再按复合键分页认证所有存续行，全部迁移/认证完成才去旧钥；失败保留双钥，重试从头扫描并复用同目标钥。当前v2 envelope的AAD含完整binding、partition、资源SHA256、完整key SHA256；旧v1读取兼容，轮换需明确原资源名清单 `{partition,resourceKey}[]`，缺映射失败且保留数据。Sqlite/PG适配新增scan/密文CAS replace，无DDL变化。

**B接线接口增补**：authorize和withCommit action新增`rotate`（管理权限，不能借普通read/write）。rotate的withCommit先以reader=undefined包住完整credentials.modifyRecord以覆盖SQLite最终密钥落盘，再在回调内以实际reader包住扫描/密文写入。SQLite外层必须沿db.withCommitGuard保持到credential transaction；PG外层不另借/锁连接，内部通过reader锁当前安装/管理权限并保持至原事务提交。不能统一强制reader必填而拒绝外层，也不能漏掉真正reader处的PG围栏。此前其他action调用方式不变。真实安装/归属绑定仍未集成，轮换也不表示备份密钥物理擦除。

D02独立审查发现Feishu secret-input会把请求scope当实际grantedScopes，且只user_info不能证明token所属providerApp；正最小关闭飞书新secret-input与旧pending宽松token完成，保留既有密封凭据读取/refresh。旧native测试改走正式OAuth协议，3项新增实际RED已见；修复与GREEN由D子任务推进。历史active手工token尚需明确重授权迁移，不能把关闭新写当历史已修复。

## D01/D05 轮换GREEN与独立审查修复（20:36 CST）

4文件18项全部通过（容器8、轮换SQLite7、旧SQLite2、真实PG1），`.local/app-store-d-rotation-green.log`，20:36:37/2.03秒/退出0；临时schema和SQLite目录均清理。覆盖多页轮换、部分SQLite行已提交后失败/重启恢复、旧v1缺映射保留双钥、损坏/换资源密文不丢旧钥、并发内容更新不覆盖、最终凭据提交前撤权不移除旧钥、PG单连接回滚/恢复。读取仍返回Uint8Array（首轮因误改为Buffer产生6项回归，已恢复后全绿）。定向strict noEmit、lint、格式均退出0。

独立审查发现孤立UTF16 surrogate经UTF8替换导致资源hash别名；20:36:20一项实际RED（写入错误接受），现于scope与hash入口拒绝无效Unicode，合法资源hash不变，emoji读取通过。轮换持整个安装凭据锁，会阻塞该安装同期开读写；不承诺零等待。没有其他已发现阻断，真实组合根/安装化身份绑定/备份物理删除仍未完成。

## D02 OAuth新入口完成、旧active来源围栏待B共享接口（20:40 CST）

Feishu provider已去掉secret-input并删除手工token/accessToken宽松分支，旧pending不能借buildCredential完成；已持久OAuth/refresh/legacy迁移路径不改。native fixture和迁移后重授权helper改为正式PKCE、实际token.scope入账。3项新增先RED；native43+SQLite legacy25=68/68退出0，新增旧pending失败仍保留原OAuth行/密文回归。随后补`calendar:calendar.event:update/delete`两项目录声明，两项精确OAuth增量请求→实际scope收窄入账先RED后GREEN；native45+writer10=55/55（20:39:39/15.62秒）。writer仍未注册、scope未加入authorizationScopes，默认只读不扩大。三文件定向类型/lint/格式通过，待父会话统一build。

**B共享接线请求（安全缺口未关闭，需优先）**：历史active `providerId=feishu && authMethod=secret-input`仍带未经证明的grantedScopes。只关闭新写不等于历史安全。`ProviderDefinitionHooks` (`connections/service/src/registry.ts:59–123`)没有接受authMethod的调用准入hook；injectCredential只见payload，不能可靠区分来源且覆盖不到prepare。请B新增受信运行时policy hook（建议`credentialSourceAllowed({authMethod}):boolean`，不是前端manifest参数），在`resolve-invoke.ts` prepare约443、初始invoke约613及最终`validateCredentialAuthority`约700每次读取当前行时消费。Feishu只允许`oauth-pkce`/`device-code`，不凭provider.authMethods通用封禁其他平台PAT。拒绝返回重新授权、保留原账号/密文；若另做状态CAS迁移，必须以当前credentialRevision避免覆盖并发新OAuth。D可接provider hook及对应Feishu回归，公共registry/resolver由B顺序改。**没有上述围栏前不宣称旧手工token已处理**。

D02其余事实：现有OAuth/device严格使用实际scope，刷新不增加scope；增量由调用方明确请求，尚无平台已发布版本/管理员审核事实；当前只有用户token核验，没有app token身份认证；现有providerAppId绑定尚无安装ID，resource授权仍不能代替实际calendar/doc范围。

## D03 真实事件协议缺陷修复（20:40 CST）

`apps/api/src/channels-feishu.ts`原Node AES-CBC默认已去PKCS7，又手工去一层；原测试辅助函数也重复填充掩盖错误。现由Node final验证/去填充一次，测试独立sender显式手工填充并setAutoPadding(false)，覆盖16个块偏移与中文challenge。18项实际RED，修复24/24 GREEN（20:40:08/452ms，`.local/app-store-d-callback-{red,green}.log`）；命令还包含不存在的send文件pattern，实际只跑decode这1文件，不冒称发送回归。secureEqual改用UTF8字节长度再constant-time比较，错误Unicode token准确unauthorized而非RangeError。无调用的生产测试加密helper已移除，不留确定性IV路径。strict noEmit/lint通过，独立审查进行中。未真实接收/发送飞书事件。

依据官方[回调解密示例](https://open.feishu.cn/document/event-subscription-guide/callback-subscription/receive-and-handle-callbacks.md)及[Node24自动去填充](https://nodejs.org/docs/latest-v24.x/api/crypto.html#deciphersetautopaddingautopadding)，不是自定义密码协议。签名、时间窗、verification token和app-id边界保留。

20:42检查点：`tsc -b packages/plugins`退出0后，16文件234/234通过（`.local/app-store-d-resume-final.log`，20:41:37/28.46秒）；含实际临时schema的api-channels-feishu，完整迁移执行，未跳过PG。回调完整25项、组织来源原回归、前述容器18与OAuth/OS等均在本批。已补签名有效但PKCS7零填充必须拒绝，独立审查无阻断；所有本轮文件定向lint/prettier/diff-check退出0。Fastify既有maxParamLength弃用提示不影响退出0。命令中误写的legacy migration pattern没有匹配，未计入234；现排队真实文件 `tests/feishu-legacy-migration.test.ts` 与 `.pg.test.ts`（26项，PG使用临时schema和独立密钥），当前B-pg-current-2043持锁，D没有删除/持有锁；尚无该补批新结果。

20:46迁移补批完成：真实文件tests/feishu-legacy-migration.test.ts及.pg.test.ts共26/26通过，20:45:15/4.82秒/退出0，.local/app-store-d-migration-final.log。PG未跳过，全量编号迁移在独立feishu_migration schema执行（包括0376），finally drop/end完成；SQLite临时目录已清理。与前一批234项合计260项分块验证，不表述全仓一致快照。当前锁已由他轨持有，本人没有遗留锁。

## D07 下一块只读结论（20:46，未写实现）

现有ChannelCredentialsReader.resolve(provider)可通过受信闭包绑定安装，新增reader能按明确binding精确readRecord并做隔离测试；但旧Grant reader是readSole(feishu/default)，新安装不得进入旧默认或legacy fallback。**单独reader不构成多安装可用**：ChannelRegistry当前Map<provider,adapter>拒绝重复；OutboundDelivery只有tenant/provider/accountId，无installation/providerApp/externalAccount；Feishu sender取得view后未比较delivery tenant/account，取token并fetch；resolve仅在send入口一次，原HTTP发送无最终授权hook。必须先由B接共同安装选择/投递归属/每次出站前最终校验契约，D才能完成安装化adapter及真实写回。下一块可先新增受信绑定reader和恢复映射，不能因此开放多安装发送或声称撤权生效；子任务精确接口说明待下一次读轨记录时接续。未发送任何消息或引入新权限/安装权威。

## D07/D03 本轮实施块（20:52 CST）

重读最新B/C/D并保留原D01–D08；上一轮为代码/验证实质进展，本轮继续实际消费前置。新增文件所有权D：`apps/api/src/external-app-channel-credentials.ts`及对应root tests（子任务独占写）；渠道配置仍用CredentialStore按明确安装读取，不注册默认入口、不另建安装或权限权威。身份/secret引用仍须来自B原权威。

Root独占`channels-feishu.ts`和新增`tests/feishu-channel-authority.test.ts`：已实现delivery的provider/tenantId/accountId与当前view逐项匹配；每次token及业务HTTP请求前重读凭据，拒绝撤销/secret轮换；await前复制完整delivery，authority收到独立副本，不能改变实际发送目标/正文。新增`createInstalledFeishuChannelAdapter({credentials,withDelivery,...})`，withDelivery必填，否则抛feishu_delivery_authority_required；原legacy factory继续原单提供方路径。

**B精确请求端口**：`FeishuDeliveryAuthority=<T>(delivery:Readonly<OutboundDelivery & {messageId?:string}>,task:(request:typeof channelRequestJson)=>Promise<T>)=>Promise<T>`。新的installed factory不可使用ambient fetch后备；withDelivery须将可信安装/发起人/选定目标或messageId/领域权限与原出站账本绑定，传入原受控出站网关request，并在每一次token/send实际派发时重校验，负责settle/close。messageId存在即更新卡片。仅本模块重读凭据不能替代目标资源/授权最终围栏。新factory未注册；ChannelRegistry多安装选择、outbox绑定和入站tenant限制仍待共享契约/根，不因新增factory宣称多安装可用。

9项实际RED（20:50:25），实现后3文件51/51 GREEN（20:51:44，1.06秒，`.local/app-store-d-channel-authority-{red,green}.log`），含原channel-messaging、回调25；strict noEmit/lint/prettier通过。部分已发送后撤销仍保留unknown，禁止整段自动重放；无真实飞书发送。独立审查进行中，按安装reader的最终验证待子任务回报。

## D07 已有平台渠道兼容边界与下一网关消费（20:59–21:00）

独立审查确认旧inbound支持空tenant平台凭据→已绑定actor租户→outbox回包。保留该能力去向，不能把空tenant当通配符。新增`FeishuPlatformCredentialBinding={credentialTenantId:'',deliveryTenantId,provider:'feishu',appId}`作为withDelivery task的可选第二参数，只能由可信平台路由在验证该actor和应用送达权限后传入；匹配实际空凭据分区、精确目标tenant/app后才允许。发送体无法自证；非空跨tenant不能用此证据绕过。未经该接线的旧平台回包会明确拒绝，B必须为现有平台入口提供真实绑定或完成迁移，不能丢掉该入口。20:55:14实际RED1，修复后3文件53/53（20:57:30）；后补空delivery tenant防绕过实际RED1（21:00:25）已修，待下一批GREEN。

D新按安装reader已19/19 SQLite通过，正在补实际单连接PG回滚；scope/authority代次不是新的权限权威。D另开始实际`FeishuDeliveryAuthority`网关适配（独占新`feishu-channel-delivery-authority.ts`和tests）：复用B受信prepare返回的两个原EgressService AuthorizedFetch，不生成虚假connection/ledger id；认证/业务路径、选定目标及messageId精确校验，响应限额、settle/close与审计失败保持。这样B只需提供原安装/身份/运行授权绑定，不需要重写渠道协议。未注册、未真实发送，不能将新端口当已集成。

## D07 安装化渠道凭据接口与双库证据（21:01）

新增 `ExternalAppChannelCredentials({binding,credentials,authorize,withProvisionAuthority})`：binding固定 `{owner,tenantId,installationId,provider:'feishu',providerAppId,externalAccountId,appId}`；`.provision(configuration,expectedRevision:null|number)`返回配置CAS revision；`.resolve('feishu')`满足现有ChannelCredentialsReader。配置只写`credentialKey('channel-feishu',installationId)`，不含appSecret；秘密精确读取原`credentialKey('provider-app',providerAppId)`，分区来自authorize返回的`appCredentialTenantId`，不猜当前tenant。不readSole、不fallback，不复制原应用秘密。

`authorize(binding,'provision'|'read',reader?) -> {generation,appCredentialTenantId}`须绑定当前actor并读取真实安装/owner/providerApp/externalAccount关联、生命周期、权限、appId；generation来自原权威变化（不能用固定值/配置CAS替代）。构造固定并冻结binding，读前/后/读回秘密及最后异步点后均重校验。`withProvisionAuthority(binding,reader|undefined,task)`外层覆盖SQLite最终credential写入、内层通过同PG reader锁/校验到原事务提交，不二次借Pool。配置CAS不是权限。

19/19实际SQLite通过（20:53:45/1.18秒）＋真实PG1/1（21:00:01/949ms，非skip），新文件 `external-app-channel-credentials.ts` 与 `.test.ts`/`.pg.test.ts`。覆盖两安装/双独立SQLite重启、绑定所有字段拒绝、跨安装重封payload拒绝、缺配置不回默认、读中撤销/代次改变/秘密轮换、提交晚撤销。PG maxConnections=1、pool.totalCount=1，FOR SHARE权威检查复用reader；真实rollback保留原sealed_payload和旧配置后合法CAS恢复。独立审查无已发现阻断；类型/lint/prettier均0，临时库/schema/pool和本人锁清理。仍未接生产/发送。

出站网关adapter接口进一步收紧：受信prepare返回真实两个EgressBindInput（认证/业务）及可选平台精确binding；wrapper自己调用原EgressService.bind，并显式refresh:false、provider.redirectPolicy:'manual'，防止不可见默认刷新/重定向重放。所有tenant/connection/call/decision由既有权威提供，不生成假ID。认证effect none/activity authentication；新D协议名send-message/update-card仅供精确验证，不表示商店发布或权限开放；业务effect external-unknown，目标路径/正文精确匹配，来源dataClasses及原obligations不猜。此实现进行中，最终GREEN待回报。

21:04已重新核验B真实源码（不只文档）：registry.ts新增credentialSourceAllowed；resolve-invoke.ts约443/622/709分别在prepare、初始invoke及最终当前行检查消费。D已接手provider白名单与旧active/等待中来源改变/其他PAT回归，未改B公共文件，结果待子任务。此前“公共hook尚未实现”已被本节取代；生产安装/多安装路由依然未接。

## D02/D07 最终分块与B精确接线（21:27）

历史active手工token已由Feishu hook仅允许oauth-pkce/device-code，prepare、invoke及最终current-row均由B原引擎消费。新增回归实际RED后native48＋SQLite历史25=73/73（21:07:50），其他平台PAT不受影响；原行与密文保留，同ID正式OAuth可恢复。此次174项再次覆盖native48与SQLite/PG历史迁移26。

原网关具体adapter `apps/api/src/feishu-channel-delivery-authority.ts` 已完成：createFeishuChannelDeliveryAuthority({egress,prepare})返回FeishuDeliveryAuthority。prepare返回真实两个EgressBindInput（authentication/delivery）及可选FeishuPlatformCredentialBinding；不能生成替代connection/run/call/decision。wrapper自己bind并强制refresh:false、manual redirect与固定飞书origin。业务需要external-write+message-send、external-unknown及原markEffectStarted；精确目标/选定内容/卡片messageId/本次token，禁止重复或并发分片、吞错误或不完整完成；请求/响应各1MiB边界，settle/close审计失败保持。24项专用回归与sender12、callback25先61项通过；根174合跑再次覆盖。

B生产接线需提供原安装/owner/providerApp/externalAccount、发起人、实际领域资源权限与原出站账本/credential.read最终围栏；协议operation名send-message/update-card不是新权限或已发布条目。createInstalledFeishuChannelAdapter要求withDelivery并从该authority取request。原空tenant平台凭据只能经精确{credentialTenantId:'',deliveryTenantId,provider:'feishu',appId}可信证明；空投递tenant始终拒绝。现根没有该证明，平台代发须接原bound actor/app授权或显式迁移，不能声称生产兼容已验。

本批11文件174/174（21:18:27/32.45秒），日志 `.local/app-store-d-channels-final.log`，原API临时schema执行完整迁移，临时库/附件/cookie隔离。既有Fastify maxParamLength弃用提示保留。无真实消息、真实平台凭据、模型或OS调用；不替代D08。

**B新增网关写重放请求**：D04审查发现 `connections/service/src/egress.ts`约390–407：任意operation遇401且有refreshCoordinator便刷新再attempt，没有effect限制。仅writer不主动重试不足以保证链路不重放。请B在原网关为无安全幂等证明的写操作禁止401自动重放（最小只允许effect=none刷新重放），增加external-unknown只发送一次回归，保留只读刷新。D新渠道adapter已显式refresh:false；未注册领域writer也要求此最终网关边界，不自行改B公共文件。源代码再次核对后以实际行号为准。

21:27 B可直接运行的实际失败回归已落：`tests/feishu-domain-writers.test.ts` 的 `never replays %s after HTTP 401 even with a real gateway refresh coordinator`（task/sheet两项）。真实EgressService+coordinator下发送2次而预期1，13过2失败，21:25:49退出1，`.local/app-store-d-domain-writers-401-red.log`。这不是mock模型，测试仅验证网关重放协议；仍无平台调用。B可修原egress后重跑，D不删/skip这些失败。先前writer13+calendar10+native48的71 GREEN被新增失败限定，不是当前writer全通过。

## D04 官方写回范围与剩余实现（21:27）

官方文档逐项读取后的实现边界（子任务提供原始文档核对，非实际平台验收）：

| 领域          | 官方可验证操作与最小权限                                                                                                                               | 当前处理                                                                                                                         |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| 文档          | PATCH docx/v1/documents/:document_id/blocks/:block_id，docx:document:write_only；update_text_elements                                                  | 仍待实现。需实际普通文本块证据，不能盲目丢富文本；client_token/document_revision_id不自行当严格CAS                               |
| 文件          | POST drive/v1/files/:file_token/move，space:document:move；Wiki update_title仅doc/docx/shortcut                                                        | 仍待实现。源与目标双范围，文件夹返回task_id不等于完成；没有已验证通用文件metadata PATCH                                          |
| 数据/表格     | PUT sheets/v2/spreadsheets/:token/values，sheets:spreadsheet                                                                                           | 首块已实现精确矩形string/finite number（不接受boolean/null/公式）；受信authorizeSheetRange核验实际grid与授权，最终网关接线未完成 |
| 数据/多维表格 | PUT bitable/v1/apps/:app/tables/:table/records/:record，base:record:update                                                                             | 仍待实现。先限定已核验字段类型，禁止隐式新select选项；同步来源表不可写；同表写入须串行                                           |
| 待办          | PATCH task/v2/tasks/:task_guid，task:task:writeonly                                                                                                    | 首块仅summary/description/start/due，严格生成update_fields；未实现完成/成员/提醒/清单等操作                                      |
| 会议内容      | 已验证目录提供minutes读取/下载/导出，未找到公开逐字稿/标题写API                                                                                        | 保留读取；不能因scope带edit就伪造写接口，关联docx写回不等于修改妙记                                                              |
| 白板          | GET nodes，POST nodes为新节点创建，board:whiteboard:node:create                                                                                        | 未确认已有节点更新接口，不能将POST冒充upsert；本轮不默认新建外部资源                                                             |
| 原生审批      | POST approval/v4/tasks/approve/reject（approval:task）；instances/cancel（approval:instance）；带comment_id的comments编辑（approval:instance.comment） | 仍待实现。应用身份、真实审批人/实例/task/分支form；READ授权绝不授予决策，即使平台兼容旧readonly scope                            |

任务/表格writer factory `createFeishuDomainWriter({identity,dataClasses,authorizeSheetRange})` 在 `domain-writers.ts`，保持未注册。身份user/app与personal/enterprise-write由受信安装/来源决定，固定external-write、external-unknown。授权回调返回完全相同spreadsheetToken/sheetId/range和实际rowCount/columnCount；缺失/伪造/越界零出站。该证据是预检，飞书PUT无已证明条件写接口，不能保证外部同时缩表时原子不扩表。新建仍默认本地，不能借此开放外部append。

正式文档：

- https://open.feishu.cn/document/server-docs/docs/docs/docx-v1/document-block/patch.md
- https://open.feishu.cn/document/server-docs/docs/drive-v1/file/move.md
- https://open.feishu.cn/document/server-docs/docs/wiki-v2/space-node/update_title.md
- https://open.feishu.cn/document/server-docs/docs/sheets-v3/data-operation/write-data-to-a-single-range.md
- https://open.feishu.cn/document/ukTMukTMukTM/ugjN1UjL4YTN14CO2UTN
- https://open.feishu.cn/document/server-docs/docs/bitable-v1/app-table-record/update.md
- https://open.feishu.cn/document/task-v2/task/patch.md
- https://open.feishu.cn/llms-docs/zh-CN/llms-minutes.txt
- https://open.feishu.cn/llms-docs/zh-CN/llms-video-conferencing.txt
- https://open.feishu.cn/document/docs/board-v1/overview.md
- https://open.feishu.cn/document/ukTMukTMukTM/uUDN04SN0QjL1QDN/board-v1/whiteboard-node/create.md
- https://open.feishu.cn/document/server-docs/approval-v4/task/approve.md
- https://open.feishu.cn/document/server-docs/approval-v4/task/reject.md
- https://open.feishu.cn/document/server-docs/approval-v4/instance/cancel.md
- https://open.feishu.cn/document/server-docs/approval-v4/instance-comment/create.md

独立审查另外发现新writer与calendar-writes catch先检查取消，可能覆盖同时发生的egress_audit_failed；正按真实gateway审计失败竞争回归修复，未报GREEN前保留此未完成项。新writer由feishu_domains写，calendar由os_source写，不冲突。

21:28 审计失败竞争修复完成：新writer 21:26:19实际RED（audit错误变AbortError），修后同文件14过/2失败，剩余只有上述401重放；calendar PATCH/DELETE两项21:26:42实际RED，修后12/12；reader21:27:44实际RED，修后plugins构建0＋reader19/calendar12合并31/31（21:28:08/1.85秒），`.local/app-store-d-readers-audit-{red,build,green}.log`。三处只优先保留egress_audit_failed，其余取消语义不改。真实网关auditRequired，response audit同时abort+throw，invoke/settle保留审计失败且不泄漏底层内容。reader定向eslint/prettier通过，calendar和writer严格noEmit/lint/prettier通过。未访问真实平台。

下一可独立D04块已只读细化（尚未实现，不缩减其余领域）：docx普通文本块整块替换须受信读取并确认block_type=2、全text_run且无富文本/评论/链接，选定document/block/revision不由前端证明；PATCH update_text_elements，docx:document:write_only，平台revision允许历史窗口，不视为CAS。Base记录既有字段写回须实际field_id→当前field_name/type及字段级权限，初期仅文本/数字/复选框，不创建select选项、不改结构；PUT record fields，base:record:update。字段元数据需要独立base:field:read，不从write自动推导；官方table list没有已核验is_synced字段，不伪造同步源类型，保留平台拒绝。两者均external-unknown、原网关最终范围/撤权，尚未注册。B 401围栏修复和实际安装资源接线优先。

21:29最终静态验证：channels-feishu、external-app-channel-credentials、feishu-channel-delivery-authority及4对应测试定向eslint/prettier通过；reader生产+test同通过；三个核心新文件+reader的strict noEmit通过（`.local/app-store-d-final-types.log`为空、退出0）。没有全仓check，当前仍保留新writer两个真实401失败；D自己没有遗留运行进程/构建锁，其他轨锁不触碰。生产空tenant平台代发依赖B显式routing proof仍未接，不可把174项当生产无回归结论。

## D04 下一实现块开始（21:31）

本轮继续保留全部D01–D08。当前源码仍有401后写请求重放，未把记录当B已修。飞书子任务独占新document-writes.ts及对应测试；另一子任务独占新base-writes.ts及对应测试；root独占provider scope追加和新file-writes.ts及对应测试。均不注册、不改C领域/共享B根，不执行真实平台修改。文档纯text块与Base既有字段验证依据见上节，文件移动另需源文件管理权、源父目录编辑、目标目录编辑以及平台串行/速率要求，文件夹任务ID只能记pending。

## D04 文件移动/状态适配及共享网关复验（21:38）

已核对B当前egress.ts：仅effect=none允许401自动刷新重放，external-unknown/idempotent均只发一次；B构建0+四文件46GREEN（21:31:24），D新文件移动实际网关用例及原task/sheet两个失败也已转GREEN，未skip。原“401待修复”已由本节取代。

root新 `connectors/feishu/file-writes.ts`，`createFeishuFileWriter({identity,dataClasses,withAuthorizedMove})`，operation move-file，scope space:document:move，external-unknown。输入fileToken/fileType/sourceFolderToken/targetFolderToken，要求明确两目录、不猜root、不新建/复制/删除。受信host必须在实际外部身份的串行/速率租约内核验实际文件类型/当前源目录、文件管理权＋源目录编辑＋目标目录编辑，保持到请求/响应结束；原网关最终安装/资源/撤销围栏仍必需。callback不能跳过/重复/吞失败或脱离任务，已发但未确认维持unknown。

同模块 `createFeishuFileMoveReader({identity,dataClasses,authorizeTask})`，operation read-move-task，独立scope drive:drive.metadata:readonly（不得由move写scope隐式取得）。host从原执行回执和当前安装/账号/来源权限解析taskId→精确原移动选择，拒绝任意前端task或另一账号回执。folder返回task_id仅outcome=pending；GET task_check返回process/success/fail精确投影pending/moved/failed。无轮询后台/新任务账本，不能因API接受就显示移动完成。

官方依据本轮实际读取：

- https://open.feishu.cn/document/server-docs/docs/drive-v1/file/move.md （类型、源和目标权限、不支持并发，目录异步）
- https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/drive-v1/file/task_check.md （状态和独立metadata读scope）

21:32:30缺模块实际RED→17GREEN；进一步实际21:35:36首请求进行中第二callback被误报denied的1RED，21:36:52追加host授权挂起取消write/read的2RED（共3失败/21通过）。已修：停止等待host但观察其迟到promise；取消后关闭callback、迟到结果零出站；已开始请求后错误不伪称未发生。21:37:45 files24＋domain-writers16共40/40退出0，`.local/app-store-d-files-final.log`。包含原gateway准备后撤销零send/零effect、401单次零refresh、required audit与abort竞争保留、1MiB响应预算/挂起流取消及异步回执三态。strict noEmit/eslint/prettier通过。无真实飞书发送。

文件移动API无已证明的源父目录条件/CAS；host预检与最终KeeCo授权不能对抗外部系统同时移动文件后再请求的原子性竞态。真实外部源/目标权限与并发限制仍须限定资源验收，不承诺本平台无法提供的跨系统原子围栏。元数据读取若使用额外平台scope须独立获得，不由写scope推断。

provider由root新增docx:document:write_only、base:record:update/base:field:read、space:document:move、drive:drive.metadata:readonly目录声明，未加入默认authorizationScopes。文档首16GREEN、Base首22GREEN均未注册；仍继续修Base host挂起取消与进行中重复callback，文档默认false样式真实可用性核对。不能将首批GREEN记作本轮最终验收。

21:42补充本轮Base实证：`base-writes.ts`/`feishu-base-writes.test.ts` 独立适配，完整字段目录用field_id映射actual field_name/type，只写原选定记录和字段，type1/2/7分别校验string/finite number/boolean，原PUT fields增量语义；不返回其他记录字段。withAuthorizedFields必须在真实同表串行范围内读取完整当前目录并授权，持有到请求/响应完成；catalog读取的base:field:read仍须额外授权，不能从base:record:update推断。响应2MiB、请求1MiB，取消关闭callback和已开始pending；无原子防外部字段改名/类型变更承诺，无虚构is_synced标记。21:39:28新增四项实际RED（host挂起late resolve/reject、audit+abort host挂起、inflight重复write），21:39:58修后base26/calendar12=38/38。root随后要求去除未经官方证明的字段名前后空白限制：应精确使用真实字段名，不trim、不为了测试方便拒绝合法字段。此补充仍在TDD，不把上批当最终结果。

## D04 文档默认样式与Base原名收敛（21:46）

文档适配 `document-writes.ts`：createFeishuDocumentWriter({identity,dataClasses,authorizeTextBlock})，replace-text-block输入documentId/blockId/text；host回完整实际block和documentRevisionId，校验原块type2、选定ID、纯text_run，禁止先剥富文本/评论再当证据。请求client_token只取原exec.authority.idempotencyKey，输入/文本/该键在异步前快照；没有键拒绝，不新造另一执行ID。100000 UTF16 code units用text.length明确校验（Zod字符限制不等价，已实际RED修复）。回执同block/type/text/token且revision不倒退；revision不是CAS，外部并发编辑仍可能被整块替换。只替换文本，不新增块/改标题/样式。

root独立审查要求移除仅empty{}可用的隐藏前提：官方局部bold/italic/strikethrough/underline/inline_code默认false，段落align默认1/folded默认false，均接受完整证据/回执明确默认值。21:40:05局部3RED/17pass，21:43:48段落3RED/21pass，已实施严格默认schema；true/颜色/link/未知字段仍拒绝。NoIndent未被官方明确标默认，本轮不猜。非默认富文本等扩展尚未实现，未称全量文档编辑。24项最终合批等待本人命令真实结果，不预先记GREEN。

Base原字段名：21:43:46含首尾空白原名实际1RED/26pass→移除trim相等限制且不改原名，21:44:02共27GREEN。独立审查/严格tsc/lint/格式已通过，生产文件已冻结。重名或ID冲突仍拒绝，不以显示名新建本地权威。

接线提醒：当前这些工厂的identity参数不是实际token种类或平台发布scope证明；B必须由原providerApp/外部主体和实际凭据事实装配，app-only审批不得拿用户OAuth冒充。B当前记录指出Feishu confidentialAllowedOnHost仍对local/mobile拒绝；不绕过该限制以伪造桌面可用。D自身所有者与远端账号边界保留；实际安装/来源/容器/声明/提交/撤销仍需B/C，不能将未注册协议列为商店已可用。D08真实平台尚未执行。

## 本轮最终分块验证（21:46）

plugins构建退出0（`.local/app-store-d-writers-final-build.log`），随后8文件194/194退出0、无失败/跳过（21:45:20/17.31秒，`.local/app-store-d-writers-final.log`）：connections-egress、feishu-native-connection、feishu-domains、feishu-calendar-writes、feishu-domain-writers、feishu-file-writes、feishu-base-writes、feishu-document-writes。包含D新增文档24、Base27、files24及此前401失败转绿；全部原scope默认、OAuth来源围栏保留。三个新模块/测试及provider定向eslint/prettier通过；严格noEmit通过。root独立复查Base字段映射与原名、document证据/真实ledger idempotencyKey来源（connector-target.ts实际run.id:callId）、files生命周期与回执；子任务交叉审查已修提出问题，无未处理已知阻断。自有进程已终止、锁按owner token释放，不删除他轨锁。

未完成范围仍是全部D01–D08的剩余要求：实际安装/providerApp/externalAccount绑定与根、容器实际领域消费/销毁/迁移回执、多安装渠道与平台空tenant路由证明、user/app及平台生效scope事实、全部领域来源/写回消费（审批等仍待实现，妙记/白板写API按官方事实不伪造）、原有其他外部应用迁入与旧写退出、OS真实来源接线、真实双账号/平台/OS真机验收。194项只证明当前协议/网关逻辑，不是完整应用商店闭环、真实模型/平台调用或全仓check。goal active，下一轮继续，不缩减为本轮三个适配器完成。

## D02/D04 新一轮开始（21:50）

上一轮为实现/194项实证的实质进展，本轮保持D01–D08完整范围。D子任务独占新approval-writes.ts及对应test，按官方approve/reject/cancel/既有comment编辑做app-only协议，真实reviewer/submitter/分支form/通知行为由可信当前证据，不能从readonly授决策；成功仅acknowledged，不伪称整实例结束。root独占新app-token.ts及对应test：官方2026-10更新现有client_credentials正式接口可提供响应scope实事实，不再猜旧internal token权限。另一子任务只读核对app身份/tenant和平台版本事实及B公共完成钩子缺口，不写共享文件。

## D02 应用身份正式OAuth新事实及B最小接线请求（21:56）

本轮独立读取官方2026-10更新文档：自建应用正式 `POST https://accounts.feishu.cn/oauth/v3/token`，grant_type=client_credentials。响应code0/access_token/token_type=Bearer/expires_in/scope?，**响应scope缺失=空集合**，而请求scope缺失/空=默认全部已开通app权限。因此禁止复用auth/common.ts的缺scope回填requestedScopes，也不能把旧internal token状态或JWT未验声明当身份/权限事实。官方 https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/authentication-management/access-token/tenant_access_token 。

root新增未注册 `connectors/feishu/app-token.ts` 的 `exchangeFeishuAppToken({fetch:AuthorizedFetch,app:{clientId,clientSecret},requestedScopes,signal,now?}) -> {credential:{token},grantedScopes,expiresAt}`。必须显式非空scope，去重请求，只取响应scope且拒绝多于请求；JWT长度支持至64KiB/总响应256KiB，不解JWT取身份。expiry严格正整数≤7200秒，以请求开始时间保守计算、响应完成已过期拒绝。原AuthMethodError固定失败分类，不保留error_description/秘密；保留原EgressError/audit、取消、bounded stream。原AuthEngine.makeHandle源码已refresh:false/activity authentication/原attempt最终围栏，D helper消费该fetch，不自建网络。

21:54:25缺模块实际RED，21:55:47 app-token28/28通过、strict noEmit/eslint/格式通过；含实际EgressService准备后撤销零send、required audit+abort、长JWT、空scope、超授scope、expiry和流取消。没有凭据保存、provider方法注册或真实飞书调用，不能称应用身份已接通。

**B请接共享完成钩子而非另建身份**：

1. 正式AuthMethod/client manifest支持client-credentials；复用已有AttemptHandle.fetch/getSecret(client_secret)/原尝试与提交围栏，不恢复secret-input。当前provider.methods仍仅用户OAuth/device，D不会在公共完成链未接前放开credentialSourceAllowed。
2. `auth/engine.ts:1237–1261`现在accountInfo(fetch)必走用户user_info。请为受信provider hook传上下文 `{authMethod, app:{clientId}, grantedScopes}`（按实际类型设计即可）并在buildCredential info携authMethod，允许D按正式grant分辨用户/app分支；上下文来自原attempt/result，不从前端。不将秘密给UI。
3. D将通过原authenticated fetch查tenant/query（额外tenant:tenant:readonly必须显式申请）；server返回tenant_key与已验证client_id形成 `{kind:'app',clientId,tenantKey}`，随原credential revision保存并由最终调用消费。现engine旧连接externalAccountId不一致已经拒绝，必须保留，不能用户→app静默复用身份。
4. 续期复用原refresh lease/CAS，重新client_credentials后验证同app与tenant，不能扩大原grantedScopes；app/tenant/当前平台授权/线上版本/具体资源范围是分别的事实，不能彼此替代。

另子任务正在独立实现分开的app-facts.ts：tenant/query需要tenant:tenant:readonly；application/v6/scopes平台当前授予观察无额外scope，但不扩大token.grantedScopes；applications/me和同online_version的app_versions读取需要明确self_manage，未发布/审核中不能当线上版本。官方接口详见后续交付。以上额外scope仅加provider目录，未加入默认authorizationScopes，也不自动请求self_manage。

## 恢复与本轮实证（22:59）

A协调请求恢复后已重读D记录、核对当前源码/实际ps。原D没有仍活跃的构建或测试进程；日常watch及C/A进程属于其他轨，未停止/重启。保留D01–D08完整goal，不因先前模型服务失败缩范围。

令牌取消缺口已实际复现：22:00:31原signal取消后替换options.signal、晚成功响应仍产出credential（1失败/28通过）。入口固定signal，所有后续响应读取/异常/取消检查使用同一个信号。恢复后plugins构建0，4文件132/132（22:56:48/15.71秒，`.local/app-store-d-app-approval-final.log`），app-token29＋app-facts26＋approval29＋native48；无跳过/失败。对应3模块/3测试strict noEmit/eslint/格式通过。facts错误脱敏独立审查后追加修复尚在进行，不把该132称最后一致快照。

审批四操作 `approval-writes.ts` 支持approve-task/reject-task/cancel-instance/edit-comment；仅app身份、enterprise-write/external-write、external-unknown。task host证据绑定精确定义/实例/任务/action、实际actor==reviewer及当前PENDING；条件分支必须明确none或完整required IDs和控件，初期只input/textarea/finite number，签名/未知控件拒绝而非省略form。cancel只真实提交人路径、验证当前规则和状态；管理员代理未实现，不能把管理员ID填提交人。已有comment必须同ID、实际commentator==actor、未删且纯文本无附件/at；固定comment_id编辑、disable_bot来自真实审批类型/通知授权，不从caller提供、不新建评论。成功仅acknowledged，不能声称实例完成。

审批独立审查6项实际RED（22:05:14，`.local/app-store-d-approval-authority-audit-red.log`）→29GREEN（22:06:53），恢复后132合批再次覆盖：授权读当前turn审计失败优先于同轮abort、挂起host有界取消且迟到零写；exec.fetch/signal入口快照；原gateway credential.read结构化错误保留白名单分类但固定脱敏文案。宿主必须close/settle其原读取cap并完成审计；有界取消不承诺把任意未来审计失败改写成已返回结果。另一子任务只读复核无新阻断。

## 给A/B/C的当前真实HTTP接线交接（22:59；源码核对，非新增生产验收）

**现阶段没有按AppStore installationId的飞书外部授权/来源/送达/OS授权HTTP闭环。不能将下列旧路由包装成已实现的新安装界面。** D新增的app-token/app-facts/approval及领域writer是受控服务函数，未注册/未暴露HTTP；其生产装配由B负责，领域消费由C负责。A可据实际availability显示不可用，但不要发明保存成功或假来源列表。

| 现存HTTP                                       | 请求/返回shape                                                                                                                                          | 当前权威/边界                                                                                                                                            |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET /api/v1/connections/providers              | →{providers:providerCatalog()}                                                                                                                          | 服务端principal必需，缺host503；provider目录不是安装可用性                                                                                               |
| GET /api/v1/connections/apps                   | →{apps:[{appId,providerId,appType,clientType,tenantId,clientId,redirectUris,status}]}                                                                   | 当前主体+management gate；不含clientSecret，appId是原providerApp而非商店安装                                                                             |
| POST /api/v1/connections/apps                  | {providerId,appType:personal/enterprise/product,clientType:public/confidential,clientId,clientSecret?,redirectUris?}→{app:同上无secret}                 | strict输入；owner由principal，企业需管理员真实gate。Feishu当前confidential在desktop/mobile拒绝403 app_confidential_unsupported；不能绕过                 |
| POST /api/v1/connections/attempts              | {providerId,requestedScopes?,authMethod?,appId?,connectionId?,returnTo?:{kind:settings/session/plugin-detail,refId?}}→AuthAttemptView                   | 原管理门先核持久app/connection/owner；原attempt/revision/credential最终围栏；不是安装绑定。Feishu现方法仍user OAuth/device，不包含app client-credentials |
| GET /api/v1/connections/attempts/:id           | →{attemptId,providerId,appId,authMethod,requestedScopes,connectionId,status,step,failureCode,expiresAt,returnTo}                                        | 按原尝试归属/management gate读；step为open-url/show-code/secret-form/run-cli/waiting真实持久状态，不能从请求scope推实际grant                             |
| POST /api/v1/connections/attempts/:id/continue | {kind:confirm}或{kind:secrets,values}或{kind:callback,query}或{kind:cli-completed}→未完成AuthAttemptView；完成{completed:true,connection}               | 管理门+引擎核对步骤；UI遵守服务端step，不把旧secret-form恢复为飞书手工token                                                                              |
| DELETE /api/v1/connections/attempts/:id        | →{canceled:true}                                                                                                                                        | 同owner/management cancel；原引擎围栏处理迟到完成。HTTP取消不等同撤销所有平台权限                                                                        |
| GET /api/v1/connections                        | →{connections:[原当前可见索引+legacy列表]}                                                                                                              | 当前principal，未证明归属旧行不能认领到installation                                                                                                      |
| POST /api/v1/meeting-agenda                    | {action:discover-calendars}→AgendaDiscovery；{action:connect-calendars,calendars:[{provider:feishu/tencent-meeting,connectionId,calendarId}]}→{sources} | 相同origin+真实account/invocation和原日程权限，strict输入；不是新的外部授权入口，不允许system-calendar此route输入                                        |

源码：apps/api/src/connections-v1.ts、apps/api/src/meeting-agenda.ts与packages/contracts/src/connector-registry.ts。错误统一{error:{code,message}}；401主体缺失/403拒绝/409待重授权或冲突/503未装配或离线，保留实际management 202审批状态。路由存在不证明本机Web/在线Web/平台已验。

OS现状再次源码核对：contracts有AgendaCalendarReference.system-calendar/systemCalendarId，但meeting-agenda/service.ts仍明确410，HTTP connect-calendars枚举只feishu/tencent-meeting。D createSystemCalendarSource与宿主分页撤权修复尚未被B/C实际消费。因此**当前没有可交付A的OS授权/发现/选择/取消真实HTTP契约**。B/C需接真实host/status/requestAccess（明确用户动作）、当前安装+owner+设备+日程资源权限和来源发现/同步，再给A前向契约；D不会用空列表/假成功代替。

B新增app identity公共hook请求仍见21:56节，恢复时registry仍accountInfo(fetch)旧签名；app方法未注册是有证据的实际缺口。D可继续帮助协议/适配，但不越过B共用文件所有权。

## D02 应用事实读取模块接口（23:00）

`app-facts.ts`三函数统一入参`{fetch:AuthorizedFetch,clientId,grantedScopes,signal}`，clientId/token scopes须由B已证明同凭据身份传入；首await前快照，函数自己管理body，调用方仍负责原fetch close/settle。

- readFeishuTenant：额外scope tenant:tenant:readonly才请求GET /open-apis/tenant/v2/tenant/query；返回{clientId,tenantKey,name,displayId}，clientId是受信输入绑定，不能当该端点回传值。
- readFeishuGrantedScopes：GET /open-apis/application/v6/scopes无需另加平台scope；返回{clientId,tokenGrantedScopes,scopeStatuses:[{scopeName,grantStatus:1|2}]}，两个集合分别保留，平台当前授权观察不得并入token grant，也不是KeeCo领域/资源授权。
- readFeishuPublishedApplication：显式application:application:self_manage，GET /open-apis/application/v6/applications/me?lang=zh_cn，再只读实际online_version_id对应的me/app_versions/:id?lang=zh_cn；返回{clientId,status,sceneType,publishedVersion:null|{versionId,version,status:1,publishTime,scopes:[{scope,tokenTypes}]}}。应用/版本ID必须匹配，不读unaudit代替线上；status原样保留，不推enabled。两次读取并非原子快照或未来执行许可。
  单函数2MiB共享预算、流取消/错误/audit边界，未真实平台调用或注册。官方来源：
- https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/tenant-v2/tenant/query
- https://open.feishu.cn/document/application-v6/scope/list
- https://open.feishu.cn/document/server-docs/application-v6/application/get
- https://open.feishu.cn/document/server-docs/application-v6/application/get-2

恢复后追加真实gateway credential.read结构化错误脱敏回归：22:59:05 3实际RED/27pass（`.local/app-store-d-app-facts-errors-red.log`），原ConnectionInvokeError/EgressError文本包含私密内容；任意Connector错误已经被归一（该项通过，不伪造为RED）。正仅在facts模块保留固定安全分类/文案，需最后GREEN。不得把首26或合批132宣称包含此修复。

## 恢复后最终验证与继续项（23:01）

23:00:52 plugins构建退出0后4文件136/136通过（15.43秒，`.local/app-store-d-app-current-final.log`，build日志`.local/app-store-d-app-current-build.log`），无失败/跳过。包含修复后app-token29、app-facts30、approval29与原用户OAuth/native48，不相加冒充其他分块或全仓check。三个模块/三个测试/provider最终eslint及prettier通过，定向strict noEmit通过；自己命令已终止并仅按owner清理自身锁。未真实平台/模型/OS调用，未提交/推送/发布。

最终源码SHA256前缀：app-token.ts 0a1e9c694d6e30fd；app-facts.ts e7df0eb093283baa；approval-writes.ts de9b3501d7a30c35；provider.ts 9ed6513f03171192。

facts脱敏22:59:05实际3RED/27pass→22:59:43共30GREEN，已纳入最终136。错误只保留安全分类/固定文案/合法HTTP状态；审计失败优先于取消，任意上游私密文本不输出。独立复核当前审批race/snapshot/错误边界无新增阻断。

全目标仍未完成：B公共app身份AuthMethod/accountInfo/buildCredential/续期接线尚未落、安装/容器及领域消费/撤销清理/迁移回执仍需真实根，A外部/OS按安装HTTP契约仍缺，C OS410尚在；真实双账号平台与设备验收未执行。B期间已推进HTTP外部应用秘密引用及实际bridge协议，保留其成果和边界，不把HTTP切片当飞书全领域完成。下一步优先原app身份与OS纵向接线，继续D01–D08，goal保持active。

## 纵向接线阻塞审查（23:06，实际源码确认；本轮尚无新运行验收）

本轮优先接线而非再新增协议。重读B/C最新记录并核对registry、engine、GenericConnectionDialog、app.ts当前实际消费，得到会改变实施顺序的两项硬阻塞：

**B/A认证确认步骤必须一起接**：AuthStepInput虽支持confirm，AuthStep并无confirm；GenericConnectionDialog仅渲染open-url/show-code/secret-form/run-cli/waiting，waiting不提交confirm；engine仅对show-code＋method.poll启轮询。因此“client-credentials.begin返回waiting，等continue(confirm)”会永久等待，不能把仅注册后端方法称为闭环。最小有界实施为共享contracts增加正式client-credentials及confirm步骤，共享Dialog提交原continue(confirm)，method.begin返回真实确认所选app/明确scope步骤，continue使用原getSecret(client_secret)＋app-token helper，不改变begin返回结构、不伪造secret-form或show-code。

B共享hook最小集合：AttemptHandle.signal暴露handleFor已有组合signal；accountInfo(fetch,{authMethod,app:{clientId}|null,grantedScopes,signal})；buildCredential info补authMethod/grantedScopes/expiresAt。engine以原attempt/result/app事实填上下文，继续原lease/commitAuthorization/revision/subject冲突；不接受body身份。D then正式method在confirm后exchangeFeishuAppToken，直接return completed规范事实，禁止authResultOf缺scope回填。app accountInfo用原带token fetch＋context调用readFeishuTenant，真实tenant_key＋已证明clientId；缺tenant:tenant:readonly实际grant则拒绝，不自动扩大。用户OAuth仍user_info，app buildCredential不再parseFeishuOAuthToken，不复制clientSecret。续期需原refresh上下文方法/signal和同app/tenant校验，不能走用户refresh_token路径。

当前confidentialAllowedOnHost只允许Web/worker，Feishu只声明confidential，桌面begin前会403。要实现桌面个人体验，须B按现有OS keychain受信秘密权威装配后前向调整host policy；D不会删除限制或用secret-input绕开。不能把完成Web授权当桌面已可用，不能因需要应用事实强迫所有授权申请高范围self_manage；发布版本观察仍按需单独scope。

**安装化渠道目前零生产调用点**：apps/api/src/app.ts createProductionChannelAdapter仍createFeishuChannelAdapter({credentials})；生产credentials仍GrantChannelCredentialsReader readSole/default；dispatcher按provider取单sender。D三模块ExternalAppChannelCredentials/createInstalledFeishuChannelAdapter/createFeishuChannelDeliveryAuthority均未消费。原OutboundDelivery只有tenant/provider/accountId/destination/content，丢原runId/callId/attempt/installation，不能为EgressBindInput造ID或另建出站账本。B已有HTTP credential references/installation admitted revision/BoundTool.storeBinding/validateResourceAuthority可复用契约；其HTTP专用host/adapter硬编码http-request/local-owner/desktop/secret-input，不能直接当Feishu authority。

**平台空tenant兼容仍是明确的未完成项**：D strict sender要求可信platformBinding；原平台readSole空tenant凭据＋bound actor有tenant的投递路径在现生产root未传该证明会拒绝，不能声称渠道生产无回归。B需从原bound actor/app权限与原回执构造精确platform mapping，且最终每send重验；不要把空tenant当通配，不给任意frontend构造proof。缺共享root接线时不默认启用安装化sender，必须如实保留这一兼容验收风险。

以上仅当前源码/契约审查证据，不冒称新测试GREEN。完整D01–D08保留；待B一次有界公共接线后D可立即接provider分支/正式AuthMethod及原引擎隔离集成，A接confirm与安装入口，C接OS发现/同步。D07详细原回执/dispatcher变更点继续补。

D07精确补充（23:07）：outbound.ts sender.send入口原OutboundMessage.id/runId/deliveryKey/attemptCount虽存在却未向sender传；actor.userId入enqueue后没有成为OutboundMessage字段。原表更没有callId/attemptId/leaseGeneration/installation/revision/owner/secretRef，completion route的userId也不能据相同runId猜唯一工具调用/安装。B需把授权形成的真实绑定沿原outbox持久化并传递，按新的前向迁移保留旧消息/回执，而不是D填随机/派生callId。ChannelRegistry为provider singleton，需明确安装选择而非重复注册多个feishu adapter。

B可复用点：AppStoreHttpHost.binding/assertBinding的admitted revision/原plan/secretRef/host incarnation→原BoundTool.storeBinding；local-entry ConnectorToolTarget.validateInstalledBinding→connector-target validateResourceAuthority，原command完整run/call/attempt/generation/idempotency；CredentialReferenceService支持connection/provider-app scope和owner/record authority/audience校验。但LocalAppStoreCredentialAuthority硬编码HTTP connection/secret-input，不能直接授权Feishu provider-app。请B实现飞书原域authorizeIssue/authorizeReference，复用既有reference metadata＋CredentialStore，不新建秘密表；ExternalAppChannelCredentials由受信绑定读取，不自行消费任意secretRef，不以配置CAS revision冒充权威generation。

本轮分类：只读审查产生新的具体阻塞证据并改变下一步实施顺序（confirm交互、原signal/context、outbox绑定），属于进展；没有新测试或平台验收，沿用136项仅对应上一轮代码。未持锁/重启后台/修改公共所有权文件；保留并行B/C成果。下一步须一次接通上述共享事实，再由D提供方消费并从原Auth/Run/Outbox链路逐块隔离验收，不能以新增未注册helper替代。

D07进一步真实约束：run-completion通知不一定存在工具call，不能用outboxId/runId摘要充callId。原ledger须正式受理发送动作/绑定真实原动作，markEffectStarted与outbox陈旧租约/撤销/取消均到最终dispatch围栏。可保留provider单router，按已落盘可信installation pin分派实例；不必为多安装复制registry权威。旧resolveChannelActor按provider/corp/openId查而没有app作用域，不足以单独证明多安装身份；signed ingress claims虽有installationId，admitChannel当前丢此pin，也需B保留来源绑定。

平台凭据分区额外事实：ExternalAppChannelCredentials.authority.appCredentialTenantId与binding.tenantId均要求非空，CredentialReferenceInput.tenantId也min1。若旧平台秘密实际位于空tenant，新安装reader/reference不能表达该分区。B需保留独立受信legacy platform mapping桥，或前向扩精确platform scope契约并可恢复迁移；不能把空tenant改成投递tenant复制密钥或伪造拥有。D的FeishuPlatformCredentialBinding仅表示已验映射，不授予权限；既有空tenant生产代发风险仍未验收。未改历史数据/ID/凭据。

## D01/D05 密钥生命周期提交围栏修复（23:11）

本轮重读当前源码后发现独立于B接线的实际缺陷：provision/destroy只在credential mutation回调中authorize，未把withCommit覆盖到最终密钥落盘；授权检查结束后、SQLite credential提交前撤销，仍可创建新钥或不可逆移除旧钥。23:09:08新增真实SQLite两项RED（2fail/2pass，`.local/app-store-d-key-lifecycle-red.log`）准确复现promise错误resolve。

已在D自有external-app-data.ts新增private mutateKey：outer withCommit(reader=undefined)包含完整modifyRecord，inner以真实reader进入withCommit并在mutate前后authorize；provision/destroy都复用此路径。action union新增provision/destroy，仍用原管理权威，不新表或授权。destroy只有墓碑实际提交成功后才storage.clear；late revoke失败保留原sealed key与密文，授权恢复后重试。原先清理失败后墓碑保留、不可再provision、轮换双钥恢复、私有partition清理边界保持。

23:09:56 内存8/SQLite4/轮换7共3文件19GREEN（`.local/app-store-d-key-lifecycle-green.log`），类型/lint/格式通过。临时库finally清理，本人锁释放。真实PG3项正在单独补验；其新例在实现后首次运行，只记录首次GREEN，不伪造PG RED。独立审查进行中，未声称生产安装/管理接口已接。

**B消费接口更新须注意**：ExternalAppDataCommitGuard action从write/clear-private/rotate扩为provision/destroy/write/clear-private/rotate。provision/destroy同rotate采用outer undefined＋inner actual reader；SQLite outer必须覆盖真实key commit，PG outer不借连接、inner必须同reader查锁当前管理/owner/installation权威直到原事务结束。不能只接受非空reader从而拒绝outer，也不能以outer空reader省略inner的PG约束。不要把授权失效时失败的destroy记录为已销毁；备份物理保留边界不变。

## A05当前可接接口答复（23:11）

已收到A凭据UI/依赖/usage推进状态。D所属飞书、OS来源/送达/授权没有新的可消费HTTP接口；准确旧路由/fields已在22:59 HTTP表逐项列出，其主体、资源与取消边界原样有效。B已实现的credential-options/credential-references仅本机HTTP服务切片，A可按B契约消费；不能据此把飞书或OS配置标为可保存/可运行。新的飞书app-token/app-facts/approval仍是未注册函数；OS service实际410、HTTP provider枚举仍无system-calendar。

下一步共享接线有明确最小集合（23:06–23:07审查），尤其confirm步骤/UI、原signal/context、outbox真实安装/调用绑定。D已准备好提供方实现，待B公共契约落下再接；用户账号/模型0不阻止本轮密钥围栏修复，但真实飞书/OS/模型验收仍未发生，不拿非模型隔离测试替代。A若只见本段，不需要另造connector或权限权威。

23:13独立审查无新增阻断：SQLite credential写在mutation回调结束之后，新增outer确实覆盖最终worker写；PG inner同reader锁保持到commit/rollback，不另借pool。密钥操作scope.partition=''表示整个安装的密钥管理权（包括所有私有分区），不能套普通共享分区写授权。原清理失败后keyless墓碑可重试clear、不能provision、rotate双钥/私有清理语义保持。

PG23:12:33共3/3通过、非skip（`.local/app-store-d-key-lifecycle-pg-green.log`），新增两项为首次GREEN，未伪称PG RED。真实临时schema、maxConnections1，原reader FOR UPDATE及同事务policy撤销触发回滚，密钥sealed_payload/所有密文保持；policy也rollback，恢复可重试。临时schema finally drop/pool.end，独立类型/lint/格式通过。root正在4文件最终22项合并复验，以实际输出为准。

23:14最终结果：4文件22/22 passed，23:13:53/1.68秒，`.local/app-store-d-key-lifecycle-final.log`，包含真实PG3项无skip。生产external-app-data.ts与两变更测试严格noEmit、eslint、prettier通过，diff-check0；独立审查通过，临时SQLite/PG均清理，本人短锁已释放，未触日常库/附件/cookie。源码SHA256前缀 62c6f42d675afa02。未跑全仓check，未真实飞书/OS/模型调用；实际生产安装/密钥权威接线、上述app身份确认与原outbox/平台路由兼容风险仍未解决，全部D01–D08继续，goal active。

## D03 事件来源App ID缺失不再被配置补足（23:18）

继续检查真实生产消息入口，发现channels-feishu.ts匹配条件原为`configuredApp && eventApp && mismatch`，header.app_id缺失/null/空时跳过验证，normalize再fallback配置App ID。因此签名/token有效但没有事件应用身份的消息会被当作已知应用接纳。官方当前消息事件文档明确header.app_id为应用ID，不能将配置当平台事件来源证据： https://open.feishu.cn/document/server-docs/im-v1/message/events/receive.md （本轮实际读取md）。

23:16:17新增undefined/null/empty/whitespace四用例，3实际RED/26pass（whitespace原已拒绝，不虚构RED），日志`.local/app-store-d-callback-appid-red.log`。每用例验证明文和真实AES-CBC格式的签名加密封装；配置已知app时现在必须精确匹配header.app_id，缺失不再降级。挑战验证仍在事件schema前按原URL验证格式处理，不要求挑战伪造app字段。不会把header tenant和跨租户sender tenant强制相等（两者有不同语义），未按不确定推断破坏合法来源。

23:17:15回调/真实PG API/渠道sender/原出站网关4文件66GREEN（8.90秒，`.local/app-store-d-callback-appid-green.log`），随后在原API临时schema集成另补签名/token均有效但missing app的HTTP 401断言，最终同四文件复验进行中。API helper直接导入当前src/app.ts，并非用旧dist虚验；不需为这行独立协议修复重建共享dist。生产/test静态strict noEmit/lint/prettier均通过，最终结果以日志为准。没有真实平台事件/账号/模型调用。

完整D01–D08仍保留；共享Auth确认/context/安装化outbox/OS来源接口依旧缺。此修复只关闭实际入口的来源校验漏洞，不代表多安装入站身份/资源授权已接通。

23:19最终回调块：4文件66/66，23:18:01/8.38秒，`.local/app-store-d-callback-appid-final.log`。其中真实API临时PG schema无skip，原challenge/正常事件/错误签名与token边界保持；新增missing app签名加密事件HTTP401。测试finally清理原临时schema/附件/cookie，自有锁释放。原Fastify maxParamLength弃用提示未改变。生产channels-feishu.ts SHA256前缀 eb695ab8fba43468；定向strict noEmit/lint/prettier通过。无全仓check/真实飞书/OS/模型调用，完整goal未完成。

A已读D23:11答复，确认不会造飞书/OS接口或泛化HTTP凭据切片；待B正式confirm/Auth context落下可接原GenericConnectionDialog。D当前仍无新增安装化HTTP，不把协调确认当真实业务验收。

组织同步只读新事实（尚未修复）：org-sync-source.ts直接把settings.corp_id写成snapshot.externalOrgId，选中应用token后读部门/用户，没有实际tenant_key比对；平台Host fallback与企业独立凭据都存在此缺口。既有兼容fixture仅token/目录成功，不证明真实应用所属企业。子任务正在核对原route管理门和tenant/query额外scope要求，下一块需绑定实际飞书租户后再读目录，不能在未知租户时复制/归属到本企业；不冒称目前已修或真实平台验证。

## D03 组织来源绑定修复开始与C/B apply前置（23:21）

本轮继续D01–D08，飞书子任务独占org-sync-source.ts和org-sync-source.test.ts做最小修复：同一个实际token在读任何目录前调用tenant/v2/tenant/query，精确tenant_key==settings.corp_id；企业独立凭据和完整缺省时Host fallback同样校验，保留原部分凭据拒绝规则。token拒绝/查询无权限/缺少或错tenant均零目录，不自动改corp_id，不用伪造scope接app-facts。缺tenant:tenant:readonly要固定可恢复错误。保持既有direct fetch适配事实，未入安装/出站权威链不能冒称统一管控完成。

**C/B必须补旧预览与最终apply围栏**：`packages/identity/src/org-sync.ts:164–220` apply先返回原成功幂等operations receipt，否则按digest取1小时内snapshot；只验provider/strategy/target/loginHostname，不查应用当前真实tenant。新loader仅修新的preview，不会让已存未验证preview自动失效，也不能避免preview后配置/app/授权变化。`snapshot.externalOrgId`过去直接来自配置，不能把它当证明。当前源配置/令牌实际tenant/凭据代次须由受信根在apply前和原提交事务内核查，并与持久预览绑定；失败要求重新preview，保留已成功幂等receipt，不重放已完成写入。不得删org_sync_operations或迁移已有账号/成员归属来“修复”。

最小前向过渡可使未携带新服务端来源证明的旧pending预览不可apply（保留原完成回执）；具体新增schema/迁移编号由B、领域apply由C唯一写入，D不在跨文件热区擅改。仅清理旧preview不是长期围栏：future preview和apply间仍要配置/身份代次绑定及最终校验。证明来自server实际API/原凭据authority，不接受用户body的boolean或tenant字符串，不新增另一套权限表。缺scope/旧corp_id用了display_id/name时须显式恢复/迁移，不静默覆盖。

23:24 loader修复已首次GREEN：identity构建0，org-sync-source.test.ts 31/31（23:23:47，`.local/app-store-d-org-tenant-green.log`）。此前23:21:46实际RED为21fail/10pass，包含新租户边界与匹配兼容用例，日志`.local/app-store-d-org-tenant-red.log`。企业独立与Host继承均使用同token先查真实tenant、缺字段/缺成功码/拒绝/无scope/网络错误固定脱敏org_tenant_unverified，错租户org_tenant_mismatch；均零目录请求。保留原部分凭据拒绝/精确Host选择，不改corp_id。定向strict noEmit/eslint/prettier/diff0，自有锁释放。root已独立读当前生产分支与测试，未发现本块新阻断。

本块额外平台前提现为实际行为：飞书应用须开通/发布tenant:tenant:readonly，否则当前loader明确失败并提示修复；不会自动授scope/回默认或把display_id/name当tenant_key。本机/云端凭据不复制，原旧token+directfetch适配仍待迁入现有授权/出站/计量链，不能把该修复称为统一外部应用已完成。

os_source独占新增org-sync-source.pg.test.ts做真实PG预览存储拒绝/保留/匹配写入集成（平台响应确定性，仅协议非模型；不真调用飞书）；实施后首次运行，不伪造PG RED。原OrgSyncService.apply旧预览/验证代次共享接线请求仍为未完成，31项不覆盖它。

## 组织来源块收口（23:26；整体goal仍active）

真实PG集成已完成：23:24:43 8/8首次GREEN无skip，`.local/app-store-d-org-source-pg-green.log`，enterprise/platform-host各覆盖错tenant、scope拒绝、缺tenant和匹配。真实SecretsBox加解密、maxConnections1临时schema、真实OrgSyncService.preview；拒绝时只有token＋tenant两HTTP协议请求，零目录，原pending快照存储字节/created_at完全不变且无新增；匹配时实际写入绑定企业preview。最小兼容测试表结构，不是全量迁移或成员导入验收；平台响应为确定性协议测试，不是真实平台/模型。finally drop schema/pool.end并恢复fetch，锁释放。root独立读生产与PG用例，未发现本块新增阻断。

定向strict noEmit/eslint/prettier/diff-check通过。root额外两文件合批尝试未获得锁（session24641退出75，第二即时尝试由track-c-metadata-batch-red-67566持有），没有运行合批，不报新合批结果；已有31与8各自通过且生产同一稳定源码，不为等待重复扩大测试。source SHA256前缀 ad836717e046f3f2。

用户可见变化是来源无法核验时明确失败和修复所需权限，不读取/导入其他飞书企业目录。旧已存预览、preview后配置变化与最终apply围栏仍未修，已向C/B的文件交接明确要求新服务端验证版本/原代次及保留原完成幂等回执。原directfetch/旧token/安装化授权链未迁入，不据本块宣称D03/D07全完成；所有D01–D08与真实平台/OS/双账号验收仍保留。

## D01–D08当前完成审计与阻塞计数1（23:28）

上一轮组织loader修复是实质进展。本轮按总纲逐项审计当前消费路径，未发现共享接线新增；不把设计/记录/协议GREEN冒称完整成果，也不继续用未注册helper替代生产闭环。当前没有需要等待的本轨live构建/测试句柄，不能将读锁或其他轨意向写成verified wait。

| 要求                                        | 当前权威证据                                                                                                                         | 结论/必要外部变化                                                                                                  |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| D01按安装容器/身份/迁移回执                 | ExternalAppData/双库存储存在；apps/api/src/app.ts/local-entry及composition没有构造消费                                               | 缺B真实installation/owner/providerApp/externalAccount映射、密钥/来源消费与前向迁移回执；独立容器测试不证明生产可用 |
| D02实际app身份/生效scope/版本/取消恢复      | app-token/app-facts实现并定向GREEN；registry accountInfo仍单fetch，contracts无client-credentials/confirm，provider仍用户OAuth/device | 缺B正式方法/原signal/context/续期、A共享confirm；desktop confidential宿主权威未接；不能只注册waiting方法           |
| D03既有日程/消息/组织按领域来源送达与双账号 | 原日程/消息/组织可见；D安装化三个adapter无生产引用；组织loader新tenant校验已验，OrgSyncService.apply仍旧1小时preview                 | 缺B安装/原outbox执行绑定/平台空tenant证明；C/B旧preview证明版本与apply最终围栏，之后真实多账号验收                 |
| D04全部命名领域实际消费/写回                | 8读取及日程/任务/表格/文档/Base/文件/审批写协议实现，未注册/接领域源；妙记文本/旧白板节点写无已验证公开API                           | 缺B安装/身份/资源权威与C领域source/writeback端口；平台确无已验证能力须准确不可用，不能编造写入                     |
| D05撤销/卸载/个人退出清理                   | 容器密钥生命周期实际22项GREEN、双钥轮换可恢复，安装root未消费                                                                        | 缺B实际管理/安装生命周期调用和备份/清理回执验收，不能把逻辑keyless当所有备份销毁                                   |
| D06首个真实OS来源                           | desktop SystemCalendarPort及createSystemCalendarSource已修并验；meeting-agenda/service.ts依然410                                     | 缺B受信host/device/OS权限装配、C发现/同步/读取及A实际交互；无真机/平台验收                                         |
| D07每个外部系统迁入/旧写退出                | 本记录八列去向已列，B HTTP切片有实际消费；飞书等旧writer/registry/default仍活跃                                                      | 缺B统一安装/秘密引用映射与原consumer迁移；D不可单方面关闭尚未替代的旧写/改热区存储                                 |
| D08真实平台/多账号/OS                       | 所有本轮仅隔离协议/双库，无授权测试账号/资源/真实宿主安装链证据                                                                      | 先接上述闭环，再取得明确测试平台资源/设备进行原授权计量链路实际验收；不向任意真实资源自动写入                      |

本轮审计后：尚未达到complete。D自有适配与已发现缺陷块均已实施/记录；剩余面向目标的下一步均要跨B/C/A权威或真实外部资源，现有文件边界禁止D并发改B共享热点及C领域权威。当前不继续扩展未注册协议以稀释阻塞。按goal规则，这是同一共享接线/运行资源阻塞的首次“无可推进动作”审计（前几轮有实际修复，不计连续阻塞），保持active；若连续三轮重新核验仍无变化/无安全独立动作，再按工具规则置blocked，而非无限发送相同active状态。

## 同一阻塞复核计数2（23:29）

上一轮仅完成状态审计，无实现推进/运行任务，按goal规则计无进展，不把追加记录计为业务实现。当前重新读取B/C顶部和实际源码：registry.accountInfo仍单fetch；AuthStepInput有confirm但AuthStep仍无confirm/client-credentials；meeting-agenda service仍410；OrgSyncService没有新预览来源验证版本；两个组合根/composition仍无ExternalAppData/ExternalAppChannelCredentials/InstalledFeishuAdapter/DeliveryAuthority/SystemCalendarSource消费。app.ts仍legacy Feishu factory，outbound.ts sender输入仍旧结构。B外部技能读取新进展不提供上述D所需接口，C数据准备进展也不等于OS/来源接线；未重复测试、未动他轨源码。

仍为同一共享权威接线和真实资源缺失条件，当前无本轨确认live句柄，不能称verified wait；没有可安全独立推进原目标的下一步。保持active等待第三次真实复核，未达到complete，也未提前blocked；第三次仍无变化时应按工具要求blocked，保留全量未完成矩阵和已有成果。

## 同一阻塞复核计数3／goal blocked（23:30）

第三个连续goal轮次再次读取具体生产源码而非只看计划：accountInfo仍单fetch；AuthStep仍无confirm；sender仍未携原调用/安装绑定，app根仍legacy Feishu factory；OrgSync apply仍按旧一小时快照读取，无来源验证版本/最终证明；OS来源仍410；两个根/composition未消费D安装化容器/渠道/OS adapter。C本轮model-input批量元数据新接口与B外部技能新进展存在，但均未提供D上述必要共享接线。

没有本轨live进程可等待，也没有在已划定D写入范围内可独立推进完整目标的下一安全动作。不能越过B共享热点/C领域权威所有权并发改根，也不能凭请求/配置伪造已授权平台身份、安装pin、原账本或真实资源。故同一阻塞已连续三轮，本次按goal规则置blocked；完整目标未完成，绝不置complete。

恢复条件：B/A正式AuthMethod+confirm+原signal/context与续期；B真实installation/providerApp/externalAccount/secretRef/容器消费及原outbox执行/路由绑定；C/B旧组织preview来源版本/apply提交围栏；B/C受信OS host/status/领域来源装配。上述接线出现后D可继续已准备provider/adapter消费与隔离验证，再使用明确授权的双账号测试资源和实际OS设备完成D08。现有代码/分块证据/所有未完成矩阵保留，无提交/推送/发布。

## 用户恢复后D02正式认证接线继续（23:52）

用户将goal恢复active，本轮按新阻塞审计周期处理；已出现可消费外部变化，故不沿用先前blocked结论。B23:42已构建的AUTH_METHOD_IDS.client-credentials与AuthStep.confirm严格shape真实落下，A共享Dialog所有权已移交；当前源码又出现AttemptHandle.signal、accountInfo(fetch,ProviderAccountInfoContext)与refresh原signal/authMethod上下文，虽B最终该批GREEN尚待记录，D可继续提供方实现但不提前开放。

子任务独占新app-auth.ts及feishu-app-auth.test.ts：正式AuthMethod.begin返回confirm，不读秘密/出网；continue严格confirm，读取原getSecret(client_secret)，用原signal/fetch/请求scope调exchangeFeishuAppToken，不走会回填scope的authResultOf，不新造身份/秘密/令牌存储。显式tenant:tenant:readonly必须在请求及实际grant里，不能自动加。KeeCo appType只是归属，不伪证飞书CustomApp；平台正式端点的适用性/拒绝保留。仍未注册/advertise，最终结果稍后记录。

root独占provider.ts与新feishu-app-provider.test.ts：app accountInfo分支只在原context方法=client-credentials，检查实际grant/有效期/登记clientId后用同token读取真实tenant；subject编码为`app:${clientId}`，这是提供方内部外部主体键，不是KeeCo实体ID。buildCredential应用分支保留{identity:{kind:'app',clientId,tenantKey}}，不复制app secret；原user open_id不改，保留应用主体保留前缀拒绝规则。3项实际RED（23:47:40，原app调用错走user_info/缺scope仍请求/规范app token无法存储）后，plugins构建0＋provider9/native48=57/57（23:50:39，`.local/app-store-d-app-provider-green.log`14.55秒），strict noEmit/lint/格式通过。新helper hook测试通过Reflect.apply传受信拟定context，只证明provider分支，不冒称原engine成功应用身份已发布。

**B还需补buildCredential真实上下文**：当前registry buildCredential info与engine:1331仍只传subject/label/tenantKey/app；D app分支必须authMethod/grantedScopes/expiresAt才接受，否则保持拒绝。请按原attempt/result传这些原事实（不是从credential/body提取），不要依赖accountInfo返回未声明的额外字段偷偷透传。accountInfo已新增的原signal/context可消费，但其最终测试证据由B记录。

**B新增身份类型转换围栏（开放前必需）**：实际external account唯一键是(provider_app_id,subject)，tenantKey为不可变冲突条件，不是唯一键第三列。仅加app:主体前缀不足：engine.complete旧connection.externalAccountId=null时允许替换，auth-commit也允许NULL→新引用，且原enabledOperations沿用。请B提供provider纯分类hook（建议credentialIdentityKind({authMethod}):user|app|null），在begin和complete对显式重授权/自动复用候选按真实旧、新authMethod拒绝user↔app；用户oauth-pkce/device-code间保持可续期。不能静默换原connectionId、重用旧权限或改旧subject。D Feishu将正式client-credentials分类app，两种原用户方式分类user，其余null；公共hook没落前D不advertise/allow-source app方法。

应用自动续期亦需保留同identity.kind/clientId/subject/tenant、实际grants仅缩减，以原refresh lease/CAS提交。新refresh signal/authMethod事实能消费后D补真实app重新取token→同tenant核验；不能把app凭据走原user refresh_token分支、伪造refreshToken或独立保存。当前正式授权方法、提供方分支、原共享身份围栏应一起原引擎隔离验收，不能仅以方法单测称生产可运行。

## D02 方法与应用续期分块验证（2026-11-02 00:01 CST）

共享context/identity hook在B中途源码引入一次buildCredential同步返回→authAbortable要求Promise的编译错误，D捕获退出2且未运行tests（`.local/app-store-d-app-auth-method-build.log`）；B已将回调async修复，D不越界改B文件。随后plugins构建0，6文件180/180（2026-11-01 23:58:33/16.45秒，`.local/app-store-d-app-auth-full.log`）：app-auth38/app-token29/app-provider11/app-refresh24/native48/app-facts30，无失败/skip。此前app-auth恢复后的confirm JSON键序实际1RED（23:51:27，37pass/1fail），已改按明确title/description字段比较，不能用PG jsonb键序影响真实恢复。

app-refresh.ts由os_source新增，ProviderDefinitionHooks.refresh原输入直接消费，root provider仅按权威authMethod=client-credentials分派；user方法遇app identity凭据返回unavailable，不误入user refresh_token分支。入口固定原signal/fetch/app/grants/identity，subject严格app:clientId、tenant==identity.tenantKey、原app client一致；重新正式取token只接受实际缩减scope，必须保留tenant读取grant；受信私有wrapper仅固定GET tenant/query加新Bearer，底层仍原refresh fetch（原credential.read=null、逐次validate）和signal，无cap暴露。实际新tenant必须等原tenant，核验后token已到期也不提交。helper不保存凭据/不建lease；原共享owner负责CAS、审计settle和持久化。

app-refresh初始缺模块RED→23GREEN，再发现核验期间过期实际1RED（23:56:01）→24GREEN（23:56:17），已纳入180最终批。含真实Egress prepare后撤权零send、tenant审计+取消优先、输入快照、原信号取消、错tenant/扩scope/丢必要grant拒绝，无真实平台调用。

root已接provider.credentialIdentityKind：client-credentials=app；oauth-pkce/device-code=user；历史secret-input仅作原native user_info路径的user恢复分类（不意味着历史scope可信），credentialSourceAllowed仍拒绝manual、不advertise。unknown=null。原native48同ID正式OAuth恢复和错subject/tenant不改旧记录均回归通过；不会仅凭此分类自动填外部绑定或改实体ID。

**当前仍未advertise/source-allow app方法，也未注册生产Cordis**。正在补真实原SQLite引擎成功路径（生产provider完整hooks而非mock identity）、user↔app含旧externalAccountId=null拒绝及原密文/operation保持。先按当前未开放定义实际RED，root再声明可用；B shared身份围栏/完成context最后结果以其真实GREEN为准，A共享confirm已实际完成但不是平台授权验收。

B可在原authMethodRegistration注册`createFeishuAppAuthMethod()`（D module connectors/feishu/app-auth.ts）；D index稍后随验证导出，不新建另一注册权威。需原controls管理 key keeco.auth.client-credentials/停用取消/现有Fiber生命周期，中文title建议“应用身份授权”。只能在实际可用web/worker confidential边界；桌面原policy仍拒绝，不能据Web协议测试宣称personal-local已通。完整安装/来源/OS和D01–D08范围保留。

## 原引擎应用身份链已GREEN，可接正式根注册（2026-11-02 00:05 CST）

B共享纯身份kind/完整buildCredential context已实证105GREEN（其23:57:30日志）。D生产定义未advertise时，新增原SQLite成功/应用重授权/应用续期用例在begin实际auth_method_unavailable RED（00:01:51，`.local/app-store-d-feishu-app-auth-production-red.log`；早批还含unit fixture去advertise噪声，独立区分，不把所有失败都称纯产品RED）。root随后将生产provider.authMethods末尾新增client-credentials且credentialSourceAllowed允许该正式来源，旧user默认顺序保持、manual仍拒绝。D index正式导出createFeishuAppAuthMethod，供B原registration消费，不在provider plugin里另注册一套流程。

00:03:17原引擎45/45通过（`.local/app-store-d-feishu-app-auth-production-green.log`，1.45秒、plugins构建0）：使用生产provider完整accountInfo/buildCredential/refresh hooks，隔离transport但没有替换身份hooks；confirm→原provider-app secret读取→client_credentials→同token tenant查询→规范密文identity/grantedScopes/expiry/externalAccount持久。user↔app含旧externalAccountId=null共4项拒绝，旧row/enabledOperations/密文不变；错tenant重授权/shared refresh均不改原identity引用/密文。原取消/方法停用/确认重启键序和迟到响应边界保留。生产API根尚未注册，故不是当前用户HTTP可用或真实平台验收。

**B现在可接**：从`@keeco/plugins/builtin/connectors/feishu`导入`createFeishuAppAuthMethod`，在Web/worker原`authMethodRegistration('@keeco/connections/auth-client-credentials', createFeishuAppAuthMethod(), runtimePluginControls)`路径挂载，原controls key keeco.auth.client-credentials与停用取消继续生效；management title建议“应用身份授权”。没有注册时provider目录虽声明但该方法available=false，不以manifest存在冒充可授权。桌面confidential受信钥匙边界仍需B独立接入，不直接删host拒绝。

**A新增实际调用入口缺口**：当前GenericConnectionDialog虽支持confirm渲染/提交，但begin调用只传providerId/requestedScopes/appId，未显式authMethod。原POST /api/v1/connections/attempts已经支持严格可选authMethod，shared connectionAttempt.ts也传递该字段；要用户明确选择“应用身份”而不仍默认device-code，Dialog需接可选authMethod并传原begin，将其纳入epoch/绑定改变取消和草稿连续性。入口应消费providerCatalog.authMethods真实available，不把appType个人/企业推定平台身份，也不能自动把用户OAuth切app。应用方式请求范围必须明确包含tenant:tenant:readonly及用户选定的实际领域scope；不隐式申请self_manage、offline_access或全部scope。不另造接口/账号/授权权威。两共享UI文件仍A独占，D不并写。

root最终6文件187项合批进行中，以真实输出补记录；不把45和180简单相加成最终验收。全D01–D08、安装容器/领域消费/旧预览提交/OS和真实平台范围仍未完成。

## 本轮最终接线验证（2026-11-02 00:07 CST）

00:06:36 plugins构建退出0后6文件187/187（17.19秒，`.local/app-store-d-app-identity-final.log`、build `.local/app-store-d-app-identity-final-build.log`）：app-auth45/app-token29/app-provider11/app-refresh24/native48/app-facts30。包括正式生产provider声明后原引擎成功身份持久化及全部旧OAuth/manual恢复回归，无失败/skip。不相加冒充其他D分块或全仓check。八相关生产/测试文件eslint/prettier、七文件strict noEmit退出0（`.local/app-store-d-app-identity-types.log`）。原native直接buildCredential测试已补B必需authMethod/grants/expiry/signal，保留手工token拒绝断言。自有命令全部结束/锁仅按owner释放、临时SQLite根清理，无提交/推送/发布。

最终源码SHA256前缀：provider.ts 768c0b2be5e7995e；app-auth.ts c968e7a7394bb1aa；app-refresh.ts 0ea540ab87daecec；index.ts b32e9c912e35bc2f。

第一次final锁等待退出75未执行tests，第二次真实handle72027执行上述187GREEN；不以丢失owner文件冒称已运行。B随后生产apps/api/src/app.ts已新增import与authMethodRegistration(createFeishuAppAuthMethod(),controls)源码，属于实际消费进展，但D未运行该最新Web/API根或平台HTTP验收，不以看到源码作可用结论。原app/local宿主差异和OS410未变，应用商店installation/providerApp/externalAccount/容器/来源/送达绑定仍须后续纵向接线，完整D01–D08和真实平台/设备范围保留，goal active。

## D02受信桌面凭据能力消费（2026-11-02 00:16 CST）

B00:10:25实际交付HostFacts.confidentialAppStorage及confidentialAppsSupported(host)，由受信根确认当前SecretsAccess和credentialStore，不能由OS名称/keystore枚举推断。D app-auth.available已改用该共享helper；desktop必须显式true，mobile即使带flag仍拒绝，原web/worker继续。注册方法注释同步为原Cordis装配，不再声称未注册。原scope、clientType/登记状态、token端点、确认与secret读取不变。

新增桌面positive实际RED：00:14:34单项false而应true，`.local/app-store-d-host-cap-red.log`；先前session21091取锁退出75未跑，不计证据。修复后plugins构建0，00:15:20三文件84/84（app-auth49＋provider11＋refresh24，2.13秒），`.local/app-store-d-host-cap-green.log`，build `.local/app-store-d-host-cap-build.log`。包含原SQLite引擎实际desktop确认、仅token＋同token tenant两个请求、app身份及scope保存；transport为隔离协议，credential store为独立临时SQLite/SecretsBox，不能称真实macOS密钥库或平台验证。未声明/false/mobile拒绝均通过。两个变更文件strict noEmit0（`.local/app-store-d-host-cap-types.log`）、eslint/prettier/diff0，临时SQLite清理，自有锁按owner释放，无自有live命令。

**B可继续本机根装配**：D已满足其helper交接，可沿原authMethodRegistration及原Cordis Profile挂载createFeishuAppAuthMethod；不要因desktop flag可用而略过逐次SecretsAccess读取、锁定/轮换、原应用当前状态和最终提交检查。A已新增Dialog.authMethod绑定/透传（其474项证据归A），B具体app方法投影与A真正选择入口仍待消费；不得自动把user重授权换成app或补默认scope。D所有安装、来源/送达、OrgSync旧pending/apply代次、OS领域和D08真实平台未验矩阵保持，不按本块缩减。

### 共享恢复与审计围栏新审查（00:19，待RED，B共享文件唯一归属）

独立只读审查发现：engine.continue重新appForRecord后未requireAppUsable/method.available，validateAttemptRequest也不查host；旧pending从可用host迁到confidentialAppStorage=false可能继续读client_secret/令牌。另completeWithin的accountInfo catch将required egress_audit_failed改成account_info_failed（取消竞态改attempt_not_pending），refresh.run catch将其变null，runWithAuthorizedFetch在work先失败时finally吞settle审计错误。D helper已保留audit优先，不能据此声称外层保留。

D已在独占tests/feishu-app-auth.test.ts新增3项原SQLite生产provider回归（重启host能力丢失、accountInfo租户响应required audit、shared refresh租户响应required audit），正在等短锁取得实际RED，不编辑B engine/refresh/egress。B请沿原共享权威修恢复/逐次出站/提交时host与方法可用性，以及required审计优先（不等任意无限迟到任务）。当前仅源码审查不能声称实测失败，最终结果稍后追加；新增回归不删不弱化。容器/来源/OS及真实资源完整未验范围不变。

00:18:50实际RED已取得：1文件3失败/49通过，`.local/app-store-d-host-audit-red.log`，1.71秒。host恢复用例原continue最终普通账号解析拒绝，但此前已两次读取provider-app秘密，违反零读取断言；accountInfo收到account_info_failed而非egress_audit_failed；shared refresh实际resolve null而非reject audit。均是原SQLite/生产provider/真实Egress错误语义，没有调用真实平台。**B请优先修上述3共享路径；D测试保持失败作为交接，不声称84旧GREEN代表当前52项已过。** D只读subagent进一步指出auditSink与取消同时发生时runWithAuthorizedFetch.finally的settle吞错还可能让取消掩盖required audit，该竞态尚未新增实跑回归，B修时需覆盖。当前命令已退出，自有锁已按owner释放，独立临时SQLite清理；未改共享生产文件。

00:20:20取消竞态实际RED也已取得：新增第53项单跑1fail/52未选（非全文件重跑），`.local/app-store-d-audit-cancel-red.log`，1.24秒。原Egress tenant响应required auditSink先await原auth.cancel再抛审计错误，实际continue给attempt_not_pending而非egress_audit_failed。不使用定时延迟或伪造取消响应。**tests/feishu-app-auth.test.ts当前稳定53项，B可整文件作为四项修复验收；D不再编辑此文件直到B完成共享修复。** 三项新增时strict noEmit0，最后竞态新增后eslint/prettier0，最终类型检查待跑；所有D命令结束/锁释放/临时SQLite清理。其余D完整目标和平台/安装未验边界保持active，不把源码交接当修复完成。

00:22最终补记：最后竞态新增后的两变更文件strict noEmit退出0，`.local/app-store-d-audit-cancel-types.log`；diff-check0。当前仍为4项行为RED待B修复，非类型/构建错误；无D live任务或持有锁。

## 当前共享接线等待复核（2026-11-02 00:25 CST）

上一goal轮为progress：消费可信desktop能力、实际84项GREEN，随后4项新增真实行为RED改变下一步为B共享修复。本轮先重读本记录及实际B/C根源码：B本机root已正式mount createFeishuAppAuthMethod；Auth engine只有begin调用requireAppUsable，accountInfo/refresh仍没有required audit保留修复；两根仍未消费ExternalAppData/InstalledFeishuChannelAdapter/SystemCalendarSource，OS领域与OrgSync pending/apply证明仍待C/B。没有改B/C热区、没有重复4项已知失败或旧GREEN测试。

本轮分类verified wait：原wait_threads对B thread 01a196f9-01d1-7f71-a789-7d84dcb0f20d（host local）即时snapshot确认turn 01a197da-9959-7093-aec0-d4cf60804013为inProgress，cursor 4378f62e-ae76-406b-a7e9-ed7b2b150083:38；随后同cursor单次30秒wait超时仍确认同turn inProgress，非terminal。B正做本机HTTP登记/方法发现/确认/取消/密钥锁定拒绝，不把观察超时当停止或重新启动其任务。D53项文件保持稳定给B修复验收；无自有live命令/锁/预览，goal active，完整D01–D08与真实平台/设备边界不变。

## D02实际入口按方法范围契约交接（00:28，B/A共享接线）

A报告且D核实：当前Profile connectionScopes只取provider.authorizationScopes和operation.requiredScopes；Feishu全局authorizationScopes为offline_access，而client-credentials正式方法必须请求tenant:tenant:readonly且实际grant包含它。provider.scopes只列可声明范围，不自动请求，因此应用身份真实入口缺必要tenant范围，不能完成。已有方法投影只含available/reason，不携按方法范围；该发现改变下一步，不能靠A硬编码Feishu或给所有OAuth默认加tenant修。

**D提供方明确规则供B公共契约实现、A消费**：用户oauth-pkce/device-code保持既有base authorizationScopes=['offline_access']；client-credentials的base替换为['tenant:tenant:readonly']，不是追加offline_access。各自再合并本次明确选择的操作所需范围，必须在开始前向用户呈现请求且由原begin持久化。方法投影可返回按当前app/provider/method解析的authorizationScopes（或等价可信字段），使A替换通用base，而非把两种身份的base全部并集；保存/重授权以原身份和实际grantedScopes为事实，不自动扩展旧连接。D拥有Feishu provider声明，B若新增按方法map/hook请给准确类型/字段，D即补声明及原入口回归；A只消费正式投影，不造授权事实。

tenant:tenant:readonly是app同token读取tenant_key的必要身份核验范围，并不授予目录/日程/审批等业务范围；不能用它替代各领域scope/资源授权，不把公司display_id或clientId推成tenant。app-auth仍拒绝缺tenant请求和平台未实际授予tenant的结果，不自动补grant。user分支继续同token user_info证明用户/tenant，不要求额外tenant scope。正式应用scope按平台实际token响应保存，不fallback到requestedScopes。真实平台未验、4项共享RED及其他D01–D08未完成项均保留。

00:28补记：本轮前半为verified wait（B同turn仍inProgress），A实际入口缺scope消息随后使下一步发生变化，已查ProviderManifest/方法投影/connectionRows源码并给出上面提供方精确base替换规则，属于新证据进展；尚无按方法公共字段可由D补声明，不先写类型外魔法属性。B同turn最新cursor 4378f62e-ae76-406b-a7e9-ed7b2b150083:42，实际commentary确认将修D的恢复/审计缺口，且密钥库锁定先在本机身份校验拒绝，将给可恢复503并验解锁后原会话。D53项回归保持稳定，无重复执行、无私自接管共享文件；goal active，完整范围不变。

## D02方法范围声明实施（00:30，等待B公共类型构建）

B00:28已正式指定ProviderManifest.authorizationScopesByMethod为完整覆盖原base的字段；按其明确交接，D在Feishu provider声明`{'client-credentials':['tenant:tenant:readonly']}`，原authorizationScopes offline_access保持。D新增元数据用例00:29:01单项实际RED（1fail/11未选，`.local/app-store-d-method-scope-red.log`），证明旧provider漏声明；随后补声明，未作类型断言或类型外兼容绕行。B公共字段/严格schema/requiredScopes投影正在落下，当前尚不能构建GREEN，待其完成后D跑production provider/原auth/refresh合批。B无需并改D provider；A按requiredScopes覆盖base消费。当前仅声明就位，不把它称完整入口请求/平台grant已生效。

B共享恢复/审计块已实际156项GREEN（`.local/app-store-b-auth-recovery-green.log`，00:27:43，含D原53项）；D已读日志并核对appForRecord/final wrapper/refresh catches源码，先前4RED不再是当前未修项。该证据属于B原根批次，不重复跑53项冒充新发现。新scope声明后当前源码还需对应构建回归，整体D01–D08及OS/容器/来源/真实平台边界均未完成。

## D02方法范围生产声明与原引擎验证完成本块（00:32 CST）

B正式公共类型/schema/目录透传/实际app方法requiredScopes投影已落（其四文件102GREEN证据归B）；D生产provider新增按方法map且无cast。D新增真实原SQLite生产provider集成：appAuthMethodsFor按真实registered app返回client-credentials.requiredScopes=['tenant:tenant:readonly']及oauth-pkce.requiredScopes=['offline_access']；将所选app必需范围与本次approval:task显式传原begin，原view持久请求完全一致且无出网；用户confirm后只经正式token＋同token tenant核验，原connection保存实际grant，不混user offline_access。审批scope只证明本次认证请求/实际token范围，不等于授权或注册审批执行。

本批最终：plugins构建退出0（`.local/app-store-d-method-scope-build.log`）；00:30:46四文件138/138、16.05秒、零skip（`.local/app-store-d-method-scope-green.log`），app-auth54/provider12/refresh24/native48；包含本轮新scope元数据RED→GREEN、新原引擎投影集成、B已修的4项恢复/审计RED，以及全部旧用户OAuth/manual拒绝回归。三变更文件strict noEmit0（`.local/app-store-d-method-scope-types.log`）、eslint/prettier/diff0。session17179退出0，自有锁按owner释放，隔离SQLite及附件清理，无D live任务；无真实平台/模型/OS调用、无提交推送发布，不称全仓check。

A可消费正式requiredScopes：所选method.requiredScopes完整替换全局manifest.authorizationScopes作为认证base，随后与本次选择的操作scope合并并显示/提交；不自动把必需认证scope当领域授权，也不改原连接身份。B已实际Web与local根挂载本方法；安装/providerApp/externalAccount/容器及领域来源与送达绑定、OrgSync旧pending/apply证明、OS发现/读取仍未接完，真实双账号与设备验证继续未验。D01–D08完整目标保持active，本块不是整体完成。

## D07其他外部渠道实际协议核对（00:36，实施中）

用户原D07要求保留每项现有外部能力及凭据/权限/消费者去向。继续逐项核对WeCom/WeChat发现同类阻断：NodeCBC默认自动去16字节PKCS7后又手工去一次，而测试encrypt helper手工16字节填充后又让Node自动填充，两个错误相消。平台规定的32字节块填充（1..32）会被双重处理或拒绝。两者signature verifier又按JS字符数比较再timingSafeEqual UTF8 Buffer，非ASCII输入可能抛非业务RangeError。正在补独立Node标准CBC向量、所有pad1..32和Unicode拒绝回归，先RED再修；不调用真实平台、不改安装绑定权威。

已应用security-auditor Skill，审查范围为上述原回调验证/解密。官方文档路径90968及公众号加解密页在当前web工具不可打开；已读取腾讯企业微信团队维护示例原文件https://github.com/sbzhu/weworkapi_python/blob/master/callback/WXBizMsgCrypt.py（PKCS7Encoder.block_size=32及单次decode），其README明确团队作者及示例非完整平台保证；不以第三方镜像或回环自证代替独立向量，也不称真实平台已验。原4轨所有权保持，B/C共享接线未变；本块只修D拥有的两个渠道文件及新增协议测试。

00:35:02真实RED为70失败/6通过，`.local/app-store-d-wechat-crypto-red.log`：两个平台各pad1..32全部拒绝、UTF8消息拒绝、非ASCII伪造签名抛RangeError、helper加密不能由独立协议decoder正确消费。随后两原decrypt关闭Node自动padding、按协议手工校验/去一次1..32，helper按32字节块单次填充，verifier按UTF8字节长比对。00:35:48原decode及两实际PG API根合批5文件91/91（`.local/app-store-d-wechat-crypto-green.log`，14.98秒、无skip）；原签名/receiveID/URL challenge与业务有界接纳保持。此处实际PG根仍为隔离回调HTTP，不是真实平台。

进一步补独立非32块ciphertext回归，00:36:46两实际RED（`.local/app-store-d-wechat-block-red.log`，2fail/76未选），证实原始cipher长度只检查16对齐会接收非协议帧；已将原长度校验收紧为32对齐，合法platform32块不变。最后全批与类型/lint待验证；不是声称91旧GREEN覆盖该最后修改。另发现WeChat历史plaintext分支明确无签名检查且测试将其固定，原代码仅appId可接纳，该项需要继续按真实平台明文回调签名契约修复，不因历史fidelity描述豁免来源真实性；暂未改其行为/测试。

本块最终00:37:11五文件93/93、17.91秒、零skip（`.local/app-store-d-wechat-crypto-final.log`），含两真实临时PG API根及全部原URL challenge/identity_unbound/binding bounded行为。生产模块以src导入，非旧dist；三变更文件strict noEmit0（`.local/app-store-d-wechat-crypto-types.log`）、eslint/prettier/diff0。session60364退出0、自有锁按owner释放、PG临时schema/独立附件cookie清理。协议pad1..32、Unicode消息、独立解密器、错误pad/非32块拒绝与Unicode签名均通过。未真实平台发送或调用模型/OS；完整D01–D08继续active。WeChat无签名plaintext和加密回调取signature而非msg_signature是下一块实际协议核对项，尚未纳入该93GREEN范围。

00:40已取得可直接读取的官方原始样例：`https://mp.weixin.qq.com/mpres/htmledition/res/wx_sample.zip`（原样返回echostr、token/timestamp/nonce三项签名），以及`https://wximg.gtimg.com/shake_tv/mpwiki/cryptoDemo.zip`（消息密文签名及32字节填充）。仅下载/tmp公开协议样例并用unzip读取，未执行第三方代码/安装依赖；之前wiki/downloads/SampleCode.zip为404，不冒称读取成功。下一块按这些一手协议修WeChat明文来源真实性/密文签名字段，保留原消息/回执/身份权威；不是恢复无鉴别历史行为。A00:39已报告正式requiredScopes UI消费512项及恢复范围44项通过，故飞书tenant请求UI缺口不再列当前阻断（证据归A，真实平台仍未验）。

## D07微信回调来源核验修复（00:44，验证中）

00:41:18独立新authentication回归10实际RED/1pass，`.local/app-store-d-wechat-auth-red.log`：明文缺签名/伪造签名/缺ts或nonce/空token及binding仍被接纳；标准密文msg_signature被拒、明文URL challenge被拒、加密标记可降级至明文。官方样例zip只读证据已确认：access sample三项signature＋原样echo；cryptoDemo/php/wxBizMsgCrypt.php明确msgSignature对应URL msg_signature。SHA256为eaddccb2d2daabe9ea37cd0b54ebc0ea45724c26ac26984e16662afa39571b8c（crypto）/5f84d15901ec892411d0dd0d5fbeaa0b9a8fda6c52d294322f9fc0ea0eecff6d（access）。

D原Wechat decoder现在必须配置appId＋非空token、非空timestamp/nonce；明文验证signature三项，密文验证msg_signature四项再解密校验AppID；存在aes/msg_signature标记却缺密文拒绝，不回落明文。URL初始challenge按三项签名验证后原样echo；原已验证加密challenge仅接受明确msg_signature（或aes标记且msg_signature），不借signature混用。同步原fixture为真实签名字段，保留原message IDs/conversation/binding/unbound与失败边界；API根新增unsigned binding401及signed plaintext identity_unbound，不声称真实平台调用或执行已接。正在等最终6文件协议/真实PG根验收、类型/lint，尚未称修复通过。

本块00:48:07六文件104/104、13.15秒、零skip（`.local/app-store-d-wechat-auth-green.log`）；含两个真实临时PG API根，unsigned plaintext binding401、signed plaintext identity_unbound、标准msg_signature加密文本/绑定边界、原样URL challenge均通过。首次handle77903取锁退出75未运行，第二handle35622实际执行并退出0，锁仅按owner释放、测试临时schema/独立附件cookie已清理。新test的Record<string,string>窄注释导致一次strict TS2345，已改用原decode参数类型支持optional query字段；这是fixture类型修复，无运行逻辑变化。五相关文件strict noEmit0（`.local/app-store-d-wechat-auth-types.log`），六文件eslint/format待最终进程收口；未调用实际平台/OS/模型，完整D01–D08 active。独立只读审查正在进行，不为等待重复已过回归。

00:52独立审查发现本轮兼容回退，已如实修复：shared resolve被sender复用，加callback token检查误拒绝只有appId/appSecret的合法出站。新原adapter＋独立loopback HTTP两请求回归00:51:26实际RED（`.local/app-store-d-wechat-sender-red.log`，1fail/11未选），零上游请求即被callback credentials拒绝。现保留原resolve只校验AppID，新增仅decoder/verify调用的callbackCredentials要求token；sender继续原appSecret/token→custom-send路径，不因未开回调而不可发送。相同无回调token配置的decode/verify仍须拒绝，不能为修发送回归放松来源鉴别。最终新六文件105项与类型/lint待跑；旧104不代表此修复后最终快照。

### D07本轮最终证据（00:54 CST）

00:52:07六文件105/105、14.30秒、零skip，`.local/app-store-d-wechat-auth-final.log`；包括独立协议78项、来源认证12项及原WeCom/Wechat decode/API根。五相关文件strict noEmit0（`.local/app-store-d-wechat-final-types.log`）；六文件eslint/prettier/diff0。最后仅test原adapter的可选sender/decoder类型收口：显式检查sender，并经原ChannelRegistry.verifier取真实验证面，无生产语义修改；00:53:53该authentication文件12/12（`.local/app-store-d-wechat-registry-fixture.log`，482ms），不与105相加冒充新总数。独立审查已确认sender回退解决，其余协议改动与本地官方样例一致，无新发现；审查本身只读未冒称另跑。

生产SHA256前缀WeCom1764ddf6be7566db，Wechat6401cf3111f93016。D自有测试/type/lint命令全部结束，锁按owner释放，临时PG/附件/cookie与loopback server全部清理；/tmp两个官方只读zip作为后续审查资料保留，未执行。没有真实平台发送/模型/OS调用或日常数据写入，未提交/推送/发布，无全仓check声明。

本轮是D07实际行为与安全进展，不是仅等待共享接口。当前已知Wechat历史无签名接纳及签名字段错误已修，不继续列作未修项；原消息ID/会话/绑定/出站回执权威保留，旧数据未改。完整D01–D08仍需B安装/容器/凭据映射与原出站账本、C领域来源/写回/OrgSync apply证明、B/C OS真实装配及真实账号设备验收，goal active。

## D07 Telegram webhook来源核验（00:57，准备RED与B路由接线）

继续用户要求的其余外部来源盘点，确认Telegram原公开/integrations/telegram/events适配器忽略所有headers且只需bot token即decode任意JSON；原API测试明确固定unsigned接纳。这是原来源真实性缺口，不因legacy fidelity注释可保留。D声明独占apps/api/src/channels-telegram.ts、新tests/channels-telegram-authentication.test.ts及原tests/api-channels-telegram.test.ts；原normalizer/消息归属ID及历史回执不直接改写。

官方主来源https://core.telegram.org/bots/api#setwebhook已读取：setWebhook.secret_token应通过X-Telegram-Bot-Api-Secret-Token每次发送，字符集A-Z/a-z/0-9/_/-，长度1..256。D将复用已有ChannelCredentialsView.verificationToken作为独立webhook secret，按字节长＋timingSafeEqual核验，配置缺失503、来源secret缺失/错误401，拒绝后不解析/bind/接纳；sender仍仅需要原bot token。不开自动setWebhook、不产生新secret或复制bot token默认值。

**B准确共享接线请求**：apps/api/src/channels.ts目前只把dingtalk.sign或x-lark-signature放入原ChannelEventHeaders.signature；请给provider==='telegram'时从唯一的x-telegram-bot-api-secret-token取值，沿原signature槽透传即可，无需新增公共字段或把secret放query/body/path。D适配器将消费headers.signature；只改provider本身不能使实际HTTP验收可用。原原始header重复值应拒绝，不能first-of-many猜secret。D先加协议/实际PG根失败断言取RED，B不并写D三个文件。

bot-token作为既有accountId引用的历史问题仍需可恢复迁移：不能只在normalizer截取/散列/改成另一个值导致原channel identity、session和outbox断链。本块不声称该历史问题已完成；实际bot身份应来自可信注册/平台证明并保留原引用映射，待B原身份/安装迁移接线。D07完整八列去向与D01–D08所有其他未验范围保持。

00:59:14两文件实际RED25fail/5pass（`.local/app-store-d-telegram-auth-red.log`，9.48秒、真实临时PG无skip）：配置缺失/错误、header缺失/错误/轮换等均被原adapter接纳；原HTTP bot-token-only实际200而应503。D子任务已获RED后实施provider，root原API fixture已加入配置缺失、精确header、错平台header/重复header、轮换和原bounded行为断言，未编辑B/C组合根或公共contract。

01:00实际通用route源码已出现B透传：provider telegram→x-telegram-bot-api-secret-token，dingtalk→sign，其余→x-lark-signature；Telegram原rawHeaders重复字段401。D未修改该共用文件，也不再把头映射列作缺源码；待D adapter实现后在同一真实PG HTTP批次证明完整路由。若B后续还有该共享文件调整以其记录为准，不以仅看到源码宣称运行可用。

中断恢复后先核实原RED handle36415已终止，无D遗留live命令，不重启未完成进程。子任务已按实际RED实施独立secret校验、当前secret逐次读取、保留sender/normalizer，模块及测试类型/lint初步0；B共享route头映射已交付。root独立复核发现JS `$`可能在最终换行前匹配，已让子任务只加末尾LF/CRLF两项并冻结，正在统一原adapter/原decode/send/真实PG API4文件取得该边界实际结果。D不以先前配置多数通过宣称完整secret格式有效。

### Telegram鉴别当前最终证据（01:07）

01:05:25四文件47/47、10.32秒、零skip（`.local/app-store-d-telegram-boundary-red.log`）：名称原计划RED，实际内容是GREEN，不能据文件名造失败；31项adapter鉴别（含LF/CRLF）＋原decode/send＋真实PG API根共同通过。JS未带m的当前正则已经拒绝LF/CRLF，候选问题未复现，未作无必要实现更改；原Node24独立检查也得{lf:false,crlf:false}，不称这两项曾RED。先前25RED/5pass仍是原缺鉴别的真实失败依据。

原HTTP实际证明独立配置缺失503、无头/错误/错平台/重复header401、正确值沿原identity_unbound和binding bounded、轮换新值200旧值401、无URL-verifier404；原adapter loopback HTTP证明sender不依赖callback secret。每次读取当前credential，不从query/body/bot token回退，错误不回显secret。两变更模块/adapter测试strict noEmit0（`.local/app-store-d-telegram-auth-types.log`），三个D变更文件eslint/format/diff0；生产Telegram SHA256前缀f3d26b37400e7873。handle62781退出0、自有锁按owner释放、PG/schema/附件/cookie与loopback全部清理，无D live任务。

此块修复真实来源鉴别，未配置独立secret的旧webhook现在准确不可用；需要在原配置与平台setWebhook填同一独立secret，未自动修改实际平台或取bot token替代。本轮未调用真实Telegram/模型/OS；旧accountId含bot token的历史映射及安装/容器/领域/OS/真实多账号所有剩余范围仍保持，不能以47项称全goal完成。

### Telegram原外部引用精度后续（实施中）

root复读normalizer发现int64实际仅Number.isFinite，会接纳分数和超过安全整数的user/chat/update ID；JSON大整数先取整后可与另一个外部身份碰撞。真实message缺update_id又会制造0作为事件引用。官方原API User.id/Chat.id明确为整数且最多52有效位（https://core.telegram.org/bots/api#user /#chat），因此可保留合法52位和负群ID并拒绝无法精确表达的输入，无需改KeeCo实体ID/历史主键或替外部平台生成ID。

root已接回channels-telegram.ts下一块唯一编辑，新tests/channels-telegram-identity.test.ts写明12个分数/超精度字段拒绝、缺update_id不制造0、52位/负群ID原引用保持及空unsupported update兼容；正在取得实际RED。此块只修新输入协议完整性，旧bot-token accountId迁移仍是独立未完成项；不通过截取/散列/改主键“修复”历史引用，不调用实际平台。

01:12本块前三次取锁handle59360/37124/48934均退出75，未运行identity测试，未造RED或改实现；仅新测试strict noEmit0（`.local/app-store-d-telegram-id-test-types.log`）。B真实14文件final进程49969/49993曾确认live，165.32秒67项GREEN后已终止，随后其tools noEmit进程53182/53206确认live；不依据锁文件认定测试仍活跃/停止，也不删除他轨锁。第四次命令实际即时完成，无新live handle；01:12:46取得13实际RED/3pass（`.local/app-store-d-telegram-id-red.log`），503ms，包含全部12分数/超精度字段及缺eventID问题。原47GREEN为另一块，不混同该次失败。

RED后已将原int64读取收紧为Number.isSafeInteger，message存在时缺update_id明确channel_invalid，不再制造0；无message的ignored空update保持原行为。待当前源码原鉴别/decode/send/API/identity合批证明有效引用保持，未改历史数据、外部ID编码或KeeCo实体ID。

### Telegram当前最终验证（01:15）

01:13:42五文件63/63、9.39秒、零skip（`.local/app-store-d-telegram-final.log`）：鉴别31＋外部identity16＋原decode/send＋真实PG HTTP根，包含签名正确的分数from.id及缺update_id均400。合法52位user/chat、负群聊binding和原event/account/session定位保持；unsupported空update仍忽略，不生成业务事件。原secret轮换、重复/错平台header拒绝、sender无callback secret仍可发送及有界binding/unbound均一起通过，不把47旧GREEN或其他批次相加当全仓check。

三相关文件strict noEmit0（`.local/app-store-d-telegram-final-types.log`），四D变更文件eslint/prettier/diff0。独立只读审查确认无新回退/引用误改，未编辑或冒称另跑；root仍以实际63项为运行证据。handle13070退出0，自有锁按owner释放，所有临时schema/附件cookie与loopback server清理，无D live命令，无真实平台/模型/OS调用、提交推送发布。

当前生产根仍未消费D ExternalAppData/InstalledFeishuChannelAdapter/SystemCalendarSource，OS领域仍410、OrgSync旧pending/apply来源代次未接。Telegram已完成这两项实际安全修复；bot-token旧accountId及其历史引用须B安装/身份迁移，不直接改ID/删数据。所有D01–D08未完成矩阵保留，goal active，本轮为协议/真实HTTP新进展，不是仅状态重述。

最终Telegram生产源码SHA256前缀5a60137a73642a1c（此前f3d26b为只有鉴别的历史块）；shared channels.ts由B所有且其header透传已在本批真实HTTP验，D未改该文件/组合根或公共契约。

## D07逐外部系统八列去向当前核对（2026-11-02 01:19）

本节细化前面的合并行，作为当前逐系统清单；只读核对现有源码，不把尚未接线的目标写成能力。连接权威真实表为connection_provider_apps / connection_external_accounts / connections / connection_auth_attempts；消息原出站表为channel_outbound_messages，完成通知原路由为channel_run_completion_routes；领域日历原表为meeting_agenda_sources / meeting_agenda_events。实体ID/外部引用不在本表改写。

| 现有入口/能力                                                        | 持久记录                                                                     | 配置/凭据                                                                                                            | 权限边界                                                                       | 当前消费方                                                      | 商店与领域去向                                                                | 旧写退出条件                                                                                                                                | 当前验收/未验                                                                 |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 飞书connectors/feishu及channels-feishu、org-sync-source              | 上述连接/日历/消息表；企业目录与org_sync快照/回执                            | 原provider-app/connection密文；渠道feishu/default及历史channel_credentials；企业独立密封设置/特定平台Host凭据        | 实际user/app身份、scope、同token tenant、调用/资源/发信权限及当前绑定          | 日程、会话/通知、组织通讯录；新8域reader/限定writer尚未注册消费 | 飞书安装→相应内置域来源/送达；Web登录仍属身份层；原生审批外部特有             | 真实installation＋owner＋providerApp＋externalAccount映射、容器引用、原outbox调用pin和可恢复回执后逐旧写退出；平台空tenant精确路由proof仍待 | 正式app认证138块/消息回调66块/领域协议等各自GREEN；不是完整安装或真实平台闭环 |
| 企业微信channels-wecom                                               | 原channel消息/outbound/completion与身份绑定                                  | wecom/default密文优先、历史channel_credentials回退；appId为CorpID、appSecret、agentId、verificationToken、encryptKey | 回调签名/CorpID trailer；发送appSecret＋agentId；原目的地/运行授权             | 原ChannelAdapter与消息/通知                                     | 对应外部安装→消息及通知送达，保持CorpID/原身份引用                            | 默认单实例须显式映射到安装，不能readSole猜多安装或把历史行任意归主                                                                          | 32字节填充/签名及隔离PG API在105块通过；真实企业/安装化送达未验               |
| 钉钉channels-dingtalk及org-sync-source                               | 原channel出站/身份、企业目录与org_sync快照/回执                              | dingtalk/default/历史行的appId/appSecret/botOpenId(robotCode)；企业密封目录凭据                                      | HMAC时间窗、精确robotCode、来源corp/staff与会话目标；目录企业管理员            | 消息/通知；OrgSyncService                                       | 对应安装→消息/通知、成员与通讯录来源                                          | 保留已签名staff/corp引用与原发信回执；目录来源必须带实际安装/企业证据后关旧写                                                               | 本轮只读核对已有签名与消费路径，未新增或冒称钉钉实际平台验收                  |
| 微信公众号channels-wechat                                            | 原channel出站/身份/完成路由                                                  | wechat/default/历史行；callback需appId＋verificationToken，密文另需encryptKey；sender仅appId＋appSecret              | 明文三项signature；密文msg_signature＋AppID trailer；当前渠道/目的地授权       | 消息/通知与既有binding入口                                      | 对应安装→消息来源/通知送达                                                    | 保留原message/user/conversation与outbox；来源映射后迁原凭据，不合并同名公众号                                                               | 105块通过（含PG HTTP）；unsigned binding401、sender兼容已验；无真实平台       |
| Telegram channels-telegram                                           | 原channel身份/出站/completion；旧accountId仍bot token引用                    | telegram/default/历史行appId仍旧bot token；verificationToken为独立webhook secret                                     | 唯一指定header、当前secret/轮换；外部整数ID精度；原绑定/发信授权               | 消息/通知与原binding；无URL verifier                            | 对应安装→消息来源/通知送达，实际bot身份须可信平台/注册证明                    | 不得直接截取/散列token改旧accountId；完整引用清单/映射/恢复回执后迁移，secret不再作新身份权威                                               | 五文件63块通过（PG HTTP＋loopback）；真实setWebhook/安装化/历史身份迁移未验   |
| 腾讯会议CLI tencent-meeting-connection、connections/tencent-meeting  | 原连接/日程来源、CLI profile及原回执                                         | calendar-cli-auth按provider.key/owner分区；tencent-cli-profile按profileId密文；正式非交互CLI                         | 受信CLI版本/执行与日历范围；原会话/调用权限；不可由scope声明推断真实会议能力   | 原腾讯会议连接服务、meeting-agenda                              | 对应外部安装→日程来源，会议内容须单独真实适配                                 | 保留profile/connection/source IDs；完整CLI能力/审批恢复取消和版本适配、绑定迁移后关旧写                                                     | 当前仅源码/凭据去向已核对；不称CLI或平台已实测                                |
| CalDAV caldav-auth/caldav-connector/caldav-api                       | meeting_agenda_sources/events与原connection                                  | credentialKey(meeting-agenda-<provider>,ownerId)，原独立日历凭据                                                     | 原URL/origin、具体日历范围和身份/资源授权                                      | 日程合并视图/同步                                               | 对应外部安装→日程来源与写回，原始权威留服务端                                 | 不按同名日历归并；保留来源/外部事件引用，容器/写回/回执实装后迁旧写                                                                         | 未新增真实CalDAV服务器或写回验收                                              |
| GitHub connectors/github、repository-native/protocol/reviews/pushing | connection_provider_apps/external_accounts/connections、项目绑定、原执行回执 | 正式device-code/oauth-pkce或原受控secret-input；provider-app/connection原密文                                        | 原账号/仓库/操作与实际token scope；最终Git动作/调用围栏                        | 项目与代码、仓库读/评审/推送工具                                | 对应外部安装→项目与代码来源/后端，复用系统领域权限                            | 保留原repo/project/connection与执行回执，不以宽scope默认开放或删除旧管理路径                                                                | 现有代码存在；本轮未实际GitHub推送或平台授权                                  |
| Gitee connectors/gitee及repository消费                               | 同一连接/项目/执行权威，外部provider仍gitee                                  | 原oauth-pkce/受控secret-input及密文；正式origin gitee.com/api.gitee.com                                              | 真实账号/仓库/操作授权与最终提交                                               | 项目与代码原消费方                                              | 对应外部安装→项目与代码来源/后端                                              | 保持与GitHub独立应用/账号/仓库绑定，不按用户名或仓库名归并                                                                                  | 本轮仅核对现有提供方；未实际Gitee授权/推送                                    |
| HTTP服务 connectors/http-request、app-store-http-execution           | 原connections、安装pin与原使用/出站账本                                      | applicationRequired=false的audience＋token密文/秘密引用；逐连接origin                                                | 原调用/安装/当前connection revision、目的地/dataClasses/写入围栏；目录不是权限 | 原受控HTTP工具、已接的商店HTTP切片                              | 按实际操作归内置域，未覆盖部分为外部特有                                      | 复用B已接的真实安装/secretRef/原调用账本，其他来源不能据HTTP切片自动变可用                                                                  | B已验HTTP切片；D未重复并冒称全外部闭环或任意目标可访问                        |
| 远程MCP mcp-admin、protocol-mcp/installed                            | mcp_installed_bindings、mcp_intents、input_decisions与原版本/批准记录        | SecretsBox密封headers；AAD绑定scope/installation/component/origin/revision；目录URL/声明headers不是批准              | 原工具声明、实际remote transport/endpoint、操作批准、当前撤销/目的地与原调用   | 现有MCP工具适配                                                 | 远程部分→外部应用，逐真实工具映射内置域或特有权限                             | B须把旧安装/批准/秘密/消费者逐一迁到商店并保留恢复回执，D不直接关闭未知归属writer                                                           | 真实安装迁移/旧写退出及远端平台未验                                           |
| 本地stdio MCP与真实Cordis插件                                        | stdio保留原MCP绑定/执行记录；Cordis仍原Profile/Loader/Fiber                  | stdio环境密文与明确executableId/isolationProfile；Cordis原插件配置                                                   | 受信进程/原工具权限；真实插件管理权独立                                        | 原stdio工具运行与Cordis宿主                                     | stdio保留工具权威；Cordis保留运行实现，不伪装远程外部应用或混成商店包即已运行 | 迁远程MCP不得丢stdio管理，插件不由tool offer/MCP记录替代                                                                                    | 仅本轮边界核对，未启动新的stdio进程或宣称全MCP已受控                          |

本节完成逐系统盘点与目标去向细化，不等于各系统已迁移/停写。已知D可独立实现的鉴别/协议缺口已修；当前剩余下一步集中于B安装/秘密引用/容器/原调用装配、C实际领域来源/写回/OS消费和真实资源。B/C受保护文件归属不变，不能由D在记录中虚构installation pin/权限代次/原账本调用，不能用新的未消费协议替代上述纵向交付。

本轮分类progress：完成原D07明确要求的逐外部系统八列去向细化，实际查原表/密文分区/入口/消费者后分开列出12项（包含应保留的stdio/Cordis边界），修正了旧合并行无法逐系统验收的问题。未新增生产代码或重复已有GREEN，不把文档表当迁移或执行完成。重新核实两个生产根无上述D容器/安装化渠道/OS消费，OS service仍410；B当前在受保护短消费作用域，C当前在blocked输入处理证据，不据其他轨仍工作宣称停工或越权改其文件。D01–D08完整goal active；实际平台/设备资源尚未提供，当前也还没有可供该真实验收的完整纵向安装/来源链。

## 共享纵向接线无进展复核1（2026-11-02 01:22）

上一轮为D07逐系统清单真实进展；本轮复读B/C记录与实际源码，两根/composition仍不消费ExternalAppData/InstalledFeishuChannelAdapter/SystemCalendarSource，OS领域仍410，OrgSync apply无来源验证版本/代次。packages/app-store与app-store*.ts没有可给Feishu直接消费的providerApp/externalAccount权威绑定（HTTP切片的既有connection fence不能代替另一提供方的安装绑定）。D自有协议/宿主桥接/加密服务已就绪，不能凭请求体/目录状态伪造可信绑定，也不能越过B/C保护文件自行另建权威。

当前阻塞条件仍是同一组共享安装/领域/执行接线及真实资源，恢复任一可消费接口即可继续：

| 实际缺口               | 最小恢复输入与交付权威                                                                                                                                                                   |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D01/D05容器生产消费    | B真实installation＋owner＋providerAppId＋externalAccountId及tenant/secretRef映射、生命周期/当前权限代次、SQLite最终guard/PG同事务reader；D现有container已可消费，不先给无绑定实例生成key |
| D03/D04领域来源与写回  | C选定对象/范围的来源端口与回写权威＋B真实安装/原scope/授权调用；D factories不能只凭scope开放，外部仍原处权威                                                                             |
| D03/D07送达与旧写退出  | B原outbox/入站保留真实installation/actor/原动作及lease/revision pin，平台空tenant精确proof；保留原历史回执，不编造callId或新执行账本                                                     |
| D06 OS来源             | B真实host/owner/device/os-app与当前OS授权装配；C消费D SystemCalendarSource恢复发现/读取/同步并保留systemCalendarId，不造外部connectionId                                                 |
| OrgSync旧pending/apply | C/B原preview及最终apply可信来源验证版本、实际app/tenant/generation与撤销围栏；旧未证明pending需重预览，完成幂等回执保留                                                                  |
| D08真实验收            | 上述可操作纵向链就绪后，用户明确授权的独立平台测试账号/资源与实际设备；当前不能向任意真实资源发送/修改或用模拟模型替代                                                                   |

wait_threads实际确认B turn 01a19819-aea2-7302-be9a-b40e5cc1f470与C turn 01a19815-042e-73d1-b47b-a9f6793a9c9b仍inProgress，非terminal；B短消费作用域50项新证据与C恢复消息顺序修复都存在，但未提供上表当前D所需接线。不能因轮询其他相关回合仍活动而无限把本轨无进展包装成verified wait；D当前无自己的live进程/工具任务可等待。本轮仅如实复核/交接，不算生产实现进展；同一阻塞新周期第1次，goal active，不提前blocked或complete。无重跑旧GREEN、无改源码/日常数据/他轨文件、无新增平台或模型调用。

## 同一共享接线阻塞复核2（01:23）

上一轮分类no progress。本轮不仅搜索两根，也搜索apps/api/src及composition全部引用路径并排除D自有定义文件，仍无容器/安装化Feishu渠道/OS来源实际消费者；避免因导入别名或间接工厂遗漏新接线。重读OrgSync.apply仍先复用原已完成回执，再取一小时snapshot，只验provider/strategy/target/loginHostname，无实际来源版本或当前app/generation证明；OS领域仍明确410。

B已交付数据短作用域50项、C正在原恢复顺序/blocked输入修复，均没有解除前节同一组D必要共享绑定/领域/执行接口。保留这些真实进展，不谎称其他轨停工，也不把它们当本轨依赖已经可消费；D没有live命令/任务或可在当前所有权内安全继续完整目标的独立动作，不新增旁路/未接协议或重复旧测试。故本轮仍no progress，同一阻塞第2次，goal保持active；若下一轮重新核实仍相同且无安全独立动作，按规则置blocked，完整未完成矩阵保留。未改源码、他轨文件、日常数据或实际平台。

## 同一共享接线阻塞复核3／D goal blocked（01:24）

第三个连续goal轮次再次核对实际apps/api/src全部引用、两根与composition：D自有定义之外仍无ExternalAppData/InstalledFeishuChannelAdapter/SystemCalendarSource生产消费者；OS service仍410。OrgSync apply仍仅验证一小时旧snapshot的provider/strategy/target/loginHostname，无实际来源版本/app/generation及最终撤销证明。B/C最新工作与用户资源没有交付前节可消费恢复输入；其他轨继续推进，不等于D可在其保护文件中另起安装/领域/执行权威。

当前D没有live命令或正在交付上述具体接线的自有任务，也没有在D已划定范围内可安全独立推进完整目标的动作。逐系统盘点、已知独立鉴别/协议修复均已完成并记录；再加未消费协议、重复GREEN或只改状态不能替代纵向接线。故同一条件连续三轮满足blocked门槛，本次调用goal工具置blocked，绝不complete。全部D01–D08目标/代码/分块证据及未验范围保留；真实平台/OS/model验收仍未完成，没有实际资源写入、提交推送发布。

任一实际恢复入口足够继续：B可信安装＋providerApp/externalAccount＋当前secret/权限代次与容器/原outbox绑定；C选定资源的领域来源/回写与旧OrgSync preview/apply证明；B/C受信OS host/owner/device/授权与领域消费。接线和隔离纵向验收准备就绪后，再以明确授权的真实测试账号/资源/设备完成D08。无需把全套条件同时满足才重启D；恢复后先读本记录并按当前源码接下一块。
