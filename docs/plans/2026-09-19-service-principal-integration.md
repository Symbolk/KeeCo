# P01c：服务主体、凭据与协议认证接线任务包

2026-09-19。状态：**方案与写入窗口待领取，不是已实现能力**。顺序交给 P01b 原 Claude 会话；先收口 P01b 的权限、作用域、事务及独立审查缺陷，再领取 identity 增量。E01/A2A/ACP 的在途 writer 保留各自目录，未经交接不得跨目录修改。

目标是让真实数据库服务账号与受限凭据，通过 A2A/ACP 进入已有发布、Run、模型/工具授权链，能撤销、恢复并保持原服务账号页面合同。账号 CRUD 或 authz 接口存在不足以完成此目标。P01 企业认证/组织/多租户、P09 自有网关 API Key 全合同、P25 全协议互操作仍保留原范围。

## 1. 已核实的边界与来源

项目根：`/Users/zhpeng/workspace/projects/code/company/KeeCo`；原项目根：`/Users/zhpeng/workspace/projects/code/company/TongminLAIC-AI-Platform`。以下旧文件只读，绝不访问真实数据库/密钥或回调旧 Go 服务。

| 现状                                                                                                       | 后续必须做的事                                                                     |
| ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `packages/identity` 有用户/会话和在途 P01b 权限目录，无服务账号生产 authority                              | 在同一 identity 领域补账号与范围事实，不建立默认 system/admin 用户                 |
| `packages/model-gateway/src/access` 已有 GatewayKeyService、GatewayAccess 和 PG `gateway_api_keys`（0010） | **复用此凭据权威**，不要在 identity 另建第二份 API Key 表/验签服务                 |
| 当前 key 无 serviceAccountId；scopes 是 JSON object，rotate原行替换hash                                    | 增加受控账号绑定、旧数组DTO映射、交易审计与旧 overlap 轮换；不能声明现实现已兼容   |
| 当前 hash所谓 `v2:` 为 SHA-256/base64url；旧 v2 是 HMAC，旧v1为SHA-256                                     | 迁移必须带真实scheme/version/key-id，不根据同名v2错误复用算法                      |
| E01 `ServiceSubjectAuthority.serviceBySubject(id)` 只返回 status；app `services:null`                      | 改为带 tenant/workspace/主体与凭据授权引用的权威查询，再接真实服务。缺依赖继续拒绝 |
| PrincipalSource仅http-session/ws-session/trusted-local                                                     | 不能把API key标成session，也不能把任意ACP连接标成trusted-local                     |
| A2A/ACP有authenticate/authorize/executionPrincipalOf端口，但无生产身份实现                                 | 分别做薄适配，复用身份与各业务授权，不再新建统一协议runtime                        |

原账号源：`backend/internal/modules/identity/{domain/identity.go,service/service_accounts.go,repository/postgres/service_account.go}`。**实际原页面路由却接 gateway 的管理用例**：`backend/internal/bootstrap/apihttp/router.go:373–378`、`backend/internal/modules/gateway/{transport/http/apikey_handler.go,service/governance_keys.go,repository/postgres/governance.go}`。这六条原路由 gate 是 `api.manage`，不是 identity 旧服务中未种子的 `service_account.manage/read`；不能仅搜到同名 service 就迁错行为。

原凭据来源：gateway `service/authentication.go`、`service/apikey.go`、`service/governance_keys.go`、对应 tests 与 repository；迁移 `0034`、`0037`、`0038`、`0075`、`0195` 以及后续 hash/rotation 迁移。进一步读取相关原 tests 作为验收依据，不以本卡代替完整来源。

## 2. 权威分工与数据落点

### 2.1 Identity 持有服务主体

候选新增 `identity_service_accounts`（最终编号由root分配），保存原 ID、tenant、name/description、ownerUserId、active/disabled/deleted、scopes/endpointScope/modelScope/workspaceScope/ipAllowlist、revision与时间字段。以 tenant+id 的复合关联保证owner及账号属于同租户，复用现有 identity_tenants，保留其memory字段。逻辑删除唯一索引与旧0195一致，未知owner/tenant导入隔离对账，不能生成新admin补齐。

owner是责任归属，**不是运行主体**。认证该账号时使用 `{kind:'service',id:account.id}`，绝不使用ownerUserId冒充用户。管理账号的认证用户仍是user；两类主体同字符串ID不相等。凭据verify结果不能给账号赋予角色、平台权限或任意发布访问。

workspace范围必须由当前租户/workspace authority证明存在及可访问。旧workspaceScope数组是边界限制，不能自己创建workspace事实；旧空范围不能自动解释为“允许所有协议/发布”。具体旧模型网关的空值语义保留在其合同适配中，新协议授权必须有显式用途/目标许可。

### 2.2 复用 gateway_api_keys 持有凭据

forward-only扩展现表：service_account_id（nullable，旧个人key不改主体）、准确的hash scheme/version与必要key-id、旧purpose/appKind、轮换前后ID关系/重叠截止、账户及凭据scope版本。与identity账号用同tenant FK；删除账号不能把service key悄悄退化成个人key。旧ciphertext若必须为既有自有key合同保留，使用 `packages/secrets` 并限定恢复路径；服务账号管理list/governance只返回preview，不返回明文/密文。

HTTP create/rotate只在成功响应返回新token；日志、错误、审计、execution binding、protocol task/session、agent card、YAML均不含token或ciphertext。凭据引用是DB key-id或批准的secret-ref，不是可由模型指定的字符串快捷权限。

认证新请求必须同时核验key active/expiry/overlap、绑定账号active、tenant/member/workspace有效、IP/endpoint/use限制；未知scheme、缺pepper/keyring、失效ref、依赖失败全部拒绝。hash验证复用已审核crypto原语；legacy SHA验证后CAS升级，不能覆盖并发撤销或把当前KeeCo SHA-v2误当legacy HMAC-v2。

### 2.3 权限与发布保持各自唯一权威

有效操作取交集：当前服务账号范围 ∩ 当前key范围 ∩ 当前租户/workspace准入 ∩ 对应业务发布/安装/模型/工具grant。P01只提供主体/成员/凭据事实，P12决定批准发布，P10决定安装/operations，模型域决定模型grant。授权模型中的 `subjectKind` 必须能表达service；如果某现有grant仅支持user/team/tenant，不可把serviceId硬塞userId，需该领域forward迁移或在对应能力上拒绝直到接通。

管理人可更新scope不代表可越过自己可授予资源；更新/签发key以实时 `api.manage` 和同tenant owner检查准入，requested scopes仅可缩小当前账号grant。旧 `subsetOrInherited`（省略时继承、非空必须子集）在管理合同层保留；新协议端点必须额外明确进入协议的许可，不能用旧没有endpoints字段=全开的GatewayAccess逻辑自动开放A2A。

## 3. 原接口与字段保持

只读前端 `src/client/shared/api/endpoints.ts:783`、`types.ts:1818` 起的ServiceAccountView/APIKeyGovernanceView/UpsertServiceAccountRequest/TenantAPIKeyCreatedResponse。保持既有页面不改。

| HTTP路径（均/api/v1前缀）                       | 原合同                                                                            |
| ----------------------------------------------- | --------------------------------------------------------------------------------- |
| GET /service-accounts/governance                | overview/serviceAccounts/keys/risks/generatedAt，真实账号/key统计，不伪造成功数据 |
| POST /service-accounts                          | 原Upsert字段，201 ServiceAccountView，默认owner为认证管理人，不能信body tenant    |
| POST /service-accounts/update?id=               | 原Upsert字段，200 ServiceAccountView，跨租户owner/ID拒绝                          |
| POST /service-accounts/api-keys?id=accountId    | CreateTenantAPIKeyRequest，201 `{key,token}`，账号限定子集                        |
| POST /service-accounts/api-keys/rotate?id=keyId | `{overlapHours?,reason?}`；从同tenant key定位account，返回`{key,token}`           |
| POST /service-accounts/api-keys/delete?id=keyId | 原revoke响应TenantAPIKeyView，持久审计                                            |

原rotate默认24小时、上限720小时；必须先读完整handler测试明确边界，支持旧token到重叠期限、之后失效，新token即时有效。并发rotate/revoke使用DB锁/CAS与同事务审计，不能延续“single-writer因此无CAS”的当前注释。

同名identity旧ServiceAccountService可作为验证/数据来源，但生产路由以实际gateway管理合同为准。当前P01b的矩阵缺service_account.*不通过新默认grant补平。

## 4. 可信provenance与认证端口

P01输出SDK无关的领域事实；核心包不导入apps/协议SDK。建议窄端口（最终命名由实现者统一）：

- `ServiceAccountAuthority.read({tenantId,subjectId,workspaceId})`：返回同租户服务事实、当前状态/revision/有效范围与owner状态，未知返回null；不能仅按subjectId全局查status。
- `MachineCredentialAuthority.authenticate({bearer,remoteAddress,endpoint})`：消费现有GatewayKeyService真实验证，输出subject kind/id、tenant、credentialId、scope事实与authentication方式；密钥只活在边界调用内存。
- `revalidateMachineAuthorization({tenantId,workspaceId,subject,credentialId,requiredOperation,resource})`：读当前事实及约束，返回allow或明确拒绝/不可用；不能接受body中的roles/admin。
- Identity权限/账号插件、gateway key插件各拥有自己的服务及in-flight调用，直接使用官方Cordis Service/effect；借用pool不由消费者关闭。root唯一创建Context。

E01先扩展精确 PrincipalSource：保留旧三个读格式，新增至少 `http-api-key` 与 `acp-host-grant`（名称可在一次契约评审统一），并持久记录非秘密认证引用。source仅审计来源，不改变 `(tenant,workspace,subjectKind,subjectId)` 的幂等身份；不同凭据重试同主体也不能借此扩大已接受binding。源码所有source guard、schema、JSON持久读取、回执/日志投影一起升级，不使用类型断言绕过旧union。

`delegatedBy:null` 表示当前主体本人，不因有owner或启动进程就伪造委托。真实委托必须由授权宿主建立、记录委托人及限权，不能由clientInfo/_meta传入。

### A2A

HTTP bearer/session在有可信远端地址与host事实的API边界验证；当前A2A.authenticate只收headers，需增窄host context支持真实IP策略，不能信任任意X-Forwarded-For。user session映射http-session，machine key映射http-api-key；现有固定http-session转换器必须去除。query/body/contextId/taskId只能定位资源，不能指定tenant/workspace/主体。

每次 read-card/send/read/list/cancel/outbound-send/remote-read/remote-cancel均做当前授权，幂等回放前也检查。发布卡片投影只来自获准installation/release；收到合法bearer≠可调用所有Agent。task读/取消比较完整subject kind+id+tenant+workspace，不仅owner字符串。

### ACP

initialize/clientInfo/cwd/_meta不提供认证。stdio连接使用bootstrap启动授权已确认的subject+credential引用或用户session/显式host授权；不可单凭“本地process”推断trusted-local。host传递的metadata需由受信宿主拥有的不可由协议stream覆写的connection context/不透明admission handle解析，绑定具体连接与过期时间；unknown或复用到其他连接的handle拒绝。

每次session new/load/resume/prompt/cancel/close、outbound connect/session/prompt/cancel重新核验主体与持久session归属。缺生产认证端口时保持拒绝，不把测试fixture resolver当部署配置。worker/调度器必须绑定显式授权服务账号，无全局bootstrap超级主体。

### 出站凭据

A2A现 `A2APeerCredentialResolver.resolveHeaders(ref)` 只有ref；实际实现需先以批准peer的tenant/workspace/connectionId校验归属再解密，最好窄化签名包含这些事实，不能只全局按ref读secret。peer card缓存的credentialRef不能成为authority；baseURL/origin变化重新审批，redirect不携密钥。ACP出站也复用批准连接与隔离宿主，stdout/协议日志不得输出secret。

## 5. 撤销、运行恢复与凭据轮换

- key撤销/到期立即阻止后续请求与协议会话操作；账号/tenant/workspace/grant撤销也在下一次操作及E01派发前拒绝，DB不可用不缓存allow。
- 认证与持久Run分离：注销用户session不能自动取消已持久Run。服务账号停用/执行grant撤销则影响后续派发；已发送远端副作用仍按已有unknown/取消回执处理，不能当成回滚。
- 对机器凭据提交的Run，在binding保留非秘密key/授权引用和接受时scope上限；派发交集当前范围，不得因后来扩权扩大旧Run。显式撤销该授权引用拒绝尚未开始的新调用，但保留历史记录和未决副作用事实。
- 正常key轮换不改变主体、发布/模型语义digest。旧key在overlap内有效；overlap后拒绝旧token。长Run如何从旧凭据引用衔接replacement必须显式验证同subject/scope不扩张的轮换关系，或者明确拒绝待派发，不能自动换任意新key。首实现可采用后者并记录可恢复拒绝；完整迁移仍需补原长Run轮换连续性验证，不把拒绝当完成最终体验。
- 所有管理变更与安全审计同事务；审计actor分别user/service，不强行填user FK。认证失败审计脱敏且bounded；持久授权不能依赖Monitor事件。

## 6. 顺序任务包与单writer窗口

| 顺序 | 领取者/独占文件                                                                                                                                                    | 交付与退出条件                                                                                                     |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| C1   | P01b原会话，先确认P01b终态；`packages/identity/src/service-accounts/**`、必要identity exports/plugin、`tests/identity-service-accounts*.test.ts`、P01c报告/候选SQL | account CRUD/当前状态/owner与tenant/workspace范围、官方Cordis生命周期、真实角色authority与审计；先发表SDK无关ports |
| C2   | 同会话申请P09窄窗口后：`packages/model-gateway/src/access/**`、`tests/gateway-service-accounts*.test.ts`，不碰E01 dispatch或M01 catalog                            | 扩展既有keys存储/验证/transaction/轮换，无第二key库；旧hash迁移与兼容scheme测试；C1/C2可顺序同实现者完成           |
| C3   | E01原会话，收到C1/C2冻结接口后：runtime execution binding/authority/相关持久schema与专项tests                                                                      | serviceBySubject换scope-aware端口，新provenance和subjectKind端到端、服务停用/收窄派发拒绝；不改identity            |
| C4   | A2A/ACP各自writer领取本协议authz/transport边界与tests                                                                                                              | 消费真实认证facts、当前操作授权和归属；不自己造账号、用户或secrets库                                               |
| C5   | P01c原会话新增薄`apps/api/src/service-accounts.ts`、`protocol-authentication.ts`（公共文件不碰）；root接bootstrap/app与metadata/迁移编号                           | 原六HTTP合同与两协议真实生产装配，DB/页面/重启/撤销行为集成验收                                                    |

C1可以先实现领域端口，但不以端口完成停止：必须按C2—C5继续交付真实正反链。若文件已有writer占用，仅准备新文件与报告，向root申请精确交接，不覆盖在途改动。不得同时跑共享PG或全仓check。

候选SQL放 `docs/verification/P01c-schema.sql`：扩展identity_tenants引用、新增账号、扩展现gateway_api_keys、scope/revision/复合tenant FK、hashscheme与轮换关系、必要审计事实。不抢占编号，不改历史0010/已应用SQL。对旧service_accounts/gateway_api_keys写显式dry-run映射及隔离原因；不可后台自动导入真实secret。E01 binding格式升级另由E01候选SQL协同，旧Run读取必须保留。

## 7. 行为验收（缺一项不宣称生产接通）

1. 真identity权限+PG账号+同一gateway key service：create→key issue→A2A authenticated submit→真实发布closure→Run→受控模型/工具调用→read/cancel；至少user与service各一链，记录主体kind且owner不同于service。
2. 原六路径DTO/状态/查询/body按readonly前端snapshot和旧HTTPtests核对；管理者失权、跨tenant owner、停用owner、未知scope、越界scope、审计失败回滚，真实计数与预览字段。
3. 同字符串user/service、不同tenant/workspace、不同agent、不同peer/task/session不互相回放/读/取消；合法幂等重试不重复副作用，撤权后缓存回执也拒绝。
4. key过期/revoke/rotationoverlap前后、账户停用、owner/tenant/member变化、workspace撤销、发布/插件操作grant收窄、认证authority不可用；下一操作及下一dispatch行为逐一证明，worker重启也复验。
5. legacySHA/HMAC与当前SHA-v2不可混淆，CAS升级不复活撤销key，缺真实配置fail closed；known fixture secret不得出现在日志/error/card/binding/DB非密文字段，输出检查脱敏。
6. ACP伪造metadata/clientInfo、跨连接handle、任意本地进程均不能认证；host已授权session可恢复并再验证；出站peer credential tenant/ref替换和redirect不会泄露secret。
7. 有in-flight认证/写事务时Cordisdispose等待收敛，保留引用调用拒绝，失败初始化不关借用pool；持久Run不会因资源释放被删除/伪造取消成功。
8. PG只写测试，由root在显式测试YAML+唯一schema下串行执行；memory/loopback可由coder自跑。最终root执行npm run check及对应integration；原页面/协议互操作单独记证据，不以fixture模型代表真实供应商验收。

## 8. 交付记录

提交 `docs/verification/P01c.md`，分列领域/凭据/运行时/协议/HTTP/PG/原页面状态和实际命令退出码；列原矩阵、密钥scheme、DTO及迁移来源，附当前权限消费端口。根清单继续保留所有P01/P09/P25未完成目标。本卡仅形成可执行交接方案，没有授予生产身份、默认角色、真实数据导入或部署权限。
