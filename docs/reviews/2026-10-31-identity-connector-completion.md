# 身份与连接器实现核对及补齐

## 用户要求与边界

用户原话：基于superpowers，帮我看看/Users/zhpeng/workspace/projects/code/company/KeeCo/docs/plans/2026-10-30-identity-connector-plugin-design.md 看看目前我们的代码对于这部分的实现完成情况，然后帮我完成好相关部分。

依据：指定设计全文、第 14 节七步及共同验收；当前代码、测试、AGENTS.md 优先于历史进度描述。无设计图。使用 superpowers using-superpowers、executing-plans、test-driven-development、verification-before-completion。

不做范围：不提交、部署、迁移或清理日常数据，不改变日常运行配置，不覆盖并行任务的身份迁移/Office 等改动。验收使用隔离存储；真实外部授权及模型验收单独记录，逻辑测试不得冒充真实验收。

Ruling: 在现有工作区补齐，不另建检出或提交 — 当前有效实现大量尚未提交，用户要求保留并使用最新工作区 — 代价是验证需区分并发变化。

## 验收矩阵（初次代码核对，均不代表整体完成）

| 设计范围              | 当前证据与缺口                                                               | 必需验收                                                               |
| --------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 1 契约/注册表         | principal、authorization、connector-registry 和 registry.ts 已有；待当前回归 | 重复注册、卸载撤回、provider_missing、hostRequirements                 |
| 2 授权/平台事实       | authorization-port、host-facts 存在；运行委托及持久审计装配待核对            | 缺评估器拒绝、委托交集、权威失效 admission                             |
| 3 主体/本机迁移       | 另一个任务正推进，见客户端本机所有者迁移记录；本轮不重写该任务范围           | Web/desktop/worker /me、新装零账号、隔离升级/恢复、菜单与原数据        |
| 4 存储/GitHub/通用 UI | 存储/认证/egress/UI 已有；GitHub 仍 adaptLegacyConnector；认证没有恢复入口   | 租约、重启、刷新 CAS、来源/范围、真实 GitHub 与真实模型连接交互        |
| 5 飞书/腾讯           | 新 provider 仍桥接旧实现；登录/通道共享应用、事件及旧迁移待核对              | 真实授权和日历、旧连接迁移、消除桥                                     |
| 6 设备/远端           | remote-invoke、device-principal 等存在，生产组合及来源缓存待核对             | 设备证明/撤销、远端授权、企业缓存清理、真实共享连接                    |
| 7 沙箱                | sandbox-proxy 与回归存在；生产注册/实际样例待核对                            | macOS 真实子进程、令牌不可见、取消/超时/来源                           |
| 共同/版本             | 声明、Fiber、工具 generation 和操作版本待逐项核对                            | 条目状态、冲突、权威/required 不可停用、卸载保留数据、固定运行操作版本 |
| 最终门禁              | check 已执行，停在范围外边界违规                                             | npm run check、相关隔离 PG、浏览器及真实外部/模型验收                  |

## 当前执行清单

1. 出站网关：拒绝跨来源重定向（含白名单内两来源），保留 Request/HTTP 方法/请求体，合并全部出站义务，审计不泄露查询秘密；先写回归再修复。
2. 认证状态机：检查完成前写凭据、过期/取消竞态、跨进程租约、重启恢复与认证卸载；逐块测试后接入生命周期。
3. 连接撤销/刷新、操作版本和运行主体权威；补齐持久协调及生产接入。
4. 提供方与产品路径迁移，身份/设备并行变更完成后复核集成。
5. 全要求复核、隔离检查与真实验收；缺失条件如实标记，不缩小目标。

## 本轮验证

默认 shell 无 node/npm；使用已安装 Node 24.18.0 的 PATH，不修改项目配置。

### 出站与授权恢复批次（实施中）

- 出站新增 5 项回归先失败，再修复跨来源跳转、Request 方法/体/信号、多个出站义务、URL 查询秘密进入审计问题。17 项出站测试通过，日志 `/tmp/keeco-connector-egress-{red,green}.log`。
- 认证新增 4 项回归先失败：新令牌在账号验证前覆盖旧令牌、验证失败删除旧令牌/泄露错误正文、过期回调继续执行、取消后的在途验证恢复连接。延迟发布凭据，完成网络验证后重新检查 pending，过期读取清理秘密，错误只返回安全提示。3 文件 62 项通过，日志 `/tmp/keeco-connector-auth-{red,green}.log`。
- 新增持久 pending 扫描及宿主恢复定时器；设备码 waiting 不覆盖验证码步骤，轮询可中止；提供显式 cancelMethod 取消 pending（最终未接到普通 Fiber 释放，见下方审查决定）。引擎及 SQLite 缺失入口的回归先失败，再修复；真实 SQLite 关闭/重开后宿主自动完成协议夹具授权的集成测试也先失败再通过。5 文件 89 项通过，包含隔离 schema 的 PG 测试，日志 `/tmp/keeco-connector-recovery-suite.log`。没有调用真实第三方或模型。
- `npm run build:server` 通过；本批 10 个源码/测试文件 ESLint 通过。
- `npm run check` 未通过：ESLint 0 errors / 5 warnings 后，边界检查报 5 项：loader platform-node 和 external-agents/native-running 的 YAML 环境变量边界、memory/client → management → composition/control 浏览器边界、loader 旧 baseline 路径失效。均不在本批改动文件；未添加豁免。日志 `/tmp/keeco-connector-check.log`。后续 typecheck/test/client/build/format 阶段未被该命令执行。
- 独立只读审查完成：确认后 waiting 覆盖验证码、瞬时存储故障被记成终态、取消后的迟到秘密写入、普通关机被误当认证卸载共 4 项；均新增/强化回归，观察失败后修复。补充关闭时等待在途存储工作，避免库关闭后仍轮询。
- Ruling: 取消绑定到明确的卸载管理操作，不在通用 Fiber disposer 中取消 — runtime 正常关机同样释放认证 Fiber，自动取消会破坏重启恢复 — 代价是显式卸载入口尚待下一批接入，当前不能宣称卸载自动取消已完成。cancelMethod 的引擎行为已有测试。
- 超时测试去掉原来错误的 fetch 替身参数后，暴露真实 Node Request 克隆信号在 GC 下断链。独立 `node --expose-gc` 子进程回归先失败（请求意外成功），最终请求直接绑定受信 signal 后通过；当前 3 文件 71 项通过，日志 `/tmp/keeco-connector-gc-green.log`。
- 6 个本批测试文件及依赖的定向 TypeScript 检查通过（`/tmp/keeco-connector-types.json`、`/tmp/keeco-connector-targeted-types.log`）；顺手修正本批 egress 测试原有的 ProviderDefinition 错包导入、数组越界类型及超时替身。全仓 tools 类型检查仍 291 项错误（本批修正前的快照，不能代表最终数），多为进行中的 owner 迁移及旧测试契约，日志 `/tmp/keeco-connector-tools-types.log`。
- 第一次广覆盖回归：18 文件 264 项全部通过（`/tmp/keeco-connector-regression.log`）；审查修复后的最终回归 **18 文件 269/269 通过**，含隔离 PG、真实 SQLite 重开、沙箱真实子进程，日志 `/tmp/keeco-connector-regression-final.log`；均不证明真实第三方账号或模型验收。
- 审查未覆盖的范围仍归原任务所有：真实第三方/模型、跨进程提交栅栏、刷新、撤销重试、提供方迁移、生产 principal 装配；没有据此缩小任务。

### 已确认但尚待补齐的要求

- 封存运行恢复 `runPrincipalOf` 尚未在 API/worker 的生产调用链使用；授权/出站持久审计装配仍缺。
- `disconnectConnection` 的先删令牌及缺重试问题已在第二批修复，见下；认证发布的跨库原子栅栏仍未完成。
- 新调用面尚无封存操作版本核对；第二批已补凭据读取的断开/操作范围检查，仍需与封存账本和动态授权撤回接通。
- 第三批已把新认证引擎的凭据/索引/完成状态发布收口到同库原子事务；刷新 CAS/租约、旧桥接写入路径和完整端到端 crash recovery 仍需继续核对，不以局部事务证明全部链路完成。
- 原实现仍 `adaptLegacyConnector`；真实 GitHub、飞书、腾讯、企业共享及真实模型验收未执行。

目标保持 active；以上为分块进度，不能表述为指定设计整体完成。

## 恢复工作入口

本轮未提交、未部署、未改变运行配置或日常数据。下一轮先读本记录和指定设计，再核对当前工作区（并行 owner 迁移仍可能变化）。优先补刷新协调及明确卸载的生命周期原因；随后按矩阵继续生产运行主体、提供方迁移和真实验收。断开恢复、新认证链的原子发布批次已验证，不必重复实现。不得将此批修复当成全部交付。

## 第二批：可恢复的断开撤销（本批回归通过，整体未完成）

上一目标轮为 progress：完成了实现修改与隔离回归。本轮重读记录并核对源文件，撤销仍先删秘密、无重试；没有仅复述进度。

执行：先补 SQLite/PG 撤销租约与恢复契约测试，再添加不可变版本后的新迁移；断开立即持久禁用，后台按持有者租约重试。提供方确认与秘密清理分开持久记录，避免进程在两步之间退出后丢失恢复依据。补调用中每次凭据读取的状态/权限校验及重授权与 revoke_pending 冲突拒绝，再做真实隔离存储集成。继续使用已读的 superpowers 执行、TDD、调试与验证流程。

- SQLite 追加域迁移 v3，PG 新增 `0343_connection_revocation_recovery.sql`，未修改已应用迁移。撤销租约、重试时点及提供方确认持久保存；同一连接并发断开只执行一次，失败保留加密凭据，提供方缺席保留 pending，重启可继续。
- 提供方确认后单独清理秘密；清理失败重启后只重试清理，不重复调用提供方。认证与撤销扫描分开调度，慢速提供方不拖住授权恢复。常规关闭会中止撤销网络并等待任务收尾。
- 调用侧在每次凭据读前后检查连接状态、归属、范围、操作、版本及插件绑定；相同来源重定向与 401 刷新前后重验凭据权威。重授权在开始时及验证完成时遇到 revoke_pending 明确拒绝，保留原凭据。此处不是认证发布原子性或已经发出的远端请求撤回保证。
- 按 superpowers requesting-code-review 再次只读审查。已复现并修复：旧租约任务迟到删除新授权凭据、共享扫描锁拖住认证恢复、凭据读期间断开后仍发请求。存储增加 `deleteRecordIf` 条件删除，复核撤销租约并以密文 CAS 防止新值被删除；同 payload 重新加密也受保护。PG 回调期间不占有连接池连接，池容量个并发删除同时进入 guard 并借连接的回归先出现连接超时，再修复通过；独立复核确认局部 CAS 不等于认证发布的跨库原子栅栏。
- RED 日志：`/tmp/keeco-revocation-{store,reauth,withdraw,scheduling,stale,egress,read-race,pool}-red.log`；第一版宿主缺陷 `/tmp/keeco-revocation-red.log`。最终广覆盖 **20 文件 291 项全部通过**，`/tmp/keeco-revocation-suite-final.log`，含真实隔离 PG、SQLite/AES-GCM 重开和 HTTP 协议夹具；其中 PG 并发回归已实际执行，未跳过。SQLite 的重复活动连接唯一约束拒绝日志来自预期失败用例，不是未通过项。
- 本批源码/测试定向 ESLint 与 8 个测试文件的 TypeScript 检查通过（`/tmp/keeco-revocation-lint.log`、`/tmp/keeco-revocation-types.log`）；`npm run build:server` 通过。全 tools 类型检查当前 97 项错误，主要为并行 owner 迁移及旧测试契约；无新增 deleteRecordIf 缺失项，不能据此宣称全仓类型通过。
- 重新执行 `npm run check`，仍在 ESLint 0 errors / 5 warnings 后因原有 5 项边界违规停止，具体位置同第一批，日志 `/tmp/keeco-revocation-check.log`；没有豁免或调高基线。后续门禁步骤未由该命令执行。
- PG 最终修复后再次 server build、定向 TypeScript 和变更文件 ESLint 通过，日志 `/tmp/keeco-revocation-{build,types,lint}-final.log`。没有因此重复执行已知被范围外边界阻断的全仓门禁。

剩余范围不变：跨进程认证提交/重授权与撤销的完整栅栏、刷新协调器、操作版本封存、生产 run principal 与持久审计、明确卸载操作、提供方去桥接、设备企业共享及真实第三方/模型验收。没有修改日常配置、提交或部署。

## 第三批：认证发布原子提交（已接引擎，本批回归通过）

上一轮为 progress（撤销恢复与隔离回归实际完成）。本轮核对 SQLite 驱动已提供带 expectRows 的原子批次，PG 支持事务；两个生产组合均把连接索引与 credentials 放在同一数据库。当前 complete 仍分开写凭据、连接、attempt，故需数据库事务收口，不能再增加一次进程内检查冒充原子性。

执行顺序：凭据所有者负责按现有 AAD 加密成待提交记录（不发布）；连接提交端在一个事务内校验 pending/租约/归属/应用与预期连接状态和版本，再一起发布密封凭据、连接索引和 completed。SQLite/PG 共用行为契约，覆盖取消、撤销、过期租约、并发完成、约束失败回滚。随后接入认证引擎、补持久初始连接版本与取消的条件更新，再接刷新协调器。只有原子提交原语通过不代表认证生产链已切换或整体完成。

- 新增 `auth-commit.ts`，由两端 core store 执行相同参数化事务计划。`credentials.prepareRecord` 只在凭据所有者内按原 AES-GCM/AAD 加密；`connection/<id>` 地址沿用，事务同步写连接、密封凭据及完成状态，并删除该尝试秘密。内存凭据库不伪装可持久提交；生产组合仍使用原来的同库 SQLite/PG store。
- 引擎 complete 已取消分步写入，统一调用 commitAuthorization；没有保留旧写法 fallback。重授权开始时的状态/版本持久化于新 `0344_connection_auth_snapshot.sql` / SQLite 域 v4 的 connection_snapshot。已断开后到达的旧回调不能恢复连接；升级前无快照的 pending 重授权明确要求重新发起，不猜测版本、不改历史引用。
- 事务校验尝试 pending、归属、应用、认证方式、租约及预期连接版本；允许的认证方式变化同步更新 auth_method。SQLite 对 JSON 版本及参数按 BIGINT 比较，避免 `1`/`1.0` 文本差异。PG 应用/外部账号读取加共享锁；两端在实际执行时钟下验证有效期，事务末尾再校验，准备时间不能冒充执行时间。
- continue 先 CAS 获取本次持久 owner 才调用认证方法；并发 callback 返回 attempt_busy/409，不重复兑换一次性授权码。完成/失败/步骤更新携带实际 owner；过期工作者不能置失败或误报未持久化步骤。updateAttempt 冻结终态，用户取消只有成功变成 cancelled 才执行 provider cancel，迟到取消不覆盖 completed。
- SQLite/PG 共用提交契约已覆盖重复/并发完成、取消终态、过期租约及陈旧 now、版本冲突、撤销竞争、SQL 唯一约束整体回滚、切换认证方式和事务内秘密清理。个人连接流程测试改为真实加密 SQLite 凭据，补实际重授权、准备后断开竞争与重开解密；协议夹具不代表真实外部账号或模型验收。
- 按 superpowers 只读审查逐项复现再修复：调用方旧时钟放行过期任务、auth_method 漏写、无租约并发 callback、过期 worker 置失败及步骤更新误报。RED 证据 `/tmp/keeco-auth-commit-{red,reauth-red,terminal-red,cancel-red,callback-red,step-red,secret-red,acquire-red}.log`；没有把中间失败结果算成通过。
- 最后一次广覆盖为 **20 文件 298 项通过**（`/tmp/keeco-auth-commit-suite-final.log`），之后把租约获取改为实际 DB 时钟校验尝试到期及新租约期限，**4 个相关文件 79 项通过**（`/tmp/keeco-auth-commit-lease-final.log`）。两次都实际执行了隔离 PG；没有真实第三方或模型调用。最终 build、定向 ESLint/TypeScript 全部通过，日志 `/tmp/keeco-auth-commit-{build,lint,types}-final.log`。
- 本轮 `npm run check` 在 ESLint 阶段遇到范围外并行文件 `tests/meeting-agenda-tencent-cli.test.ts:9` 的未使用 newEntityId 导入，1 error / 5 warnings，未继续到 boundary/typecheck/tests。日志 `/tmp/keeco-auth-commit-check.log`；没有修改该文件或添加豁免。全 tools 类型检查快照仍 45 项错误，主要为其他身份迁移旧夹具及原有 resolve-invoke 部分适配器类型，日志 `/tmp/keeco-auth-commit-tools-types.log`。

下一块：把刷新（401 一次重试）接到真实 provider 及跨进程租约/凭据版本；在所有凭据写入者都迁到统一事务前继续审查旧桥接路径。运行主体封存、授权/出站持久审计、操作版本、明确卸载、设备企业共享、真实外部账号与模型验收仍待完成，目标保持 active。

## 第四批：401 刷新协调（实施中）

上一轮为 progress。当前核验发现 EgressRefreshCoordinator 只有构造注入占位，新 provider 没有刷新契约，ConnectionsHost 未装配新刷新服务。实施：SQLite/PG 持久刷新租约、重试时点与版本 CAS；刷新凭据和索引同事务发布，断开/重新授权/失效租约拒绝迟到写。请求保存实际使用的凭据版本，401 后只刷新/重试一次，多进程已更新时复用新版；同宿主并发合并，失败保留原凭据及有界重试。认证/撤销/刷新自身的网络请求禁止递归触发刷新。然后接 provider 原生刷新及隔离真实 HTTP 协议测试，仍不冒充真实第三方或模型验收。

- SQLite 追加域 v5，PG 新增 `0345_connection_refresh_coordination.sql`；持久 owner/lease/retry_at 及实际 DB 时钟控制刷新。`refresh-commit.ts` 在同一事务内 CAS 校验连接 active、预期版本、持有者及租约，发布 AES-GCM 密封凭据并推进版本；事务末尾再次检验租约。重授权提交清空旧刷新租约，迟到刷新无法覆盖新授权；断开/租约过期亦拒绝覆盖。
- `ConnectionRefreshService` 已由 ConnectionsHost 装配到新 invocation/egress：同宿主请求合并，不同宿主用持久租约协调；旧 401 读取已提交新版，不重复兑换。瞬时失败持久冷却 30 秒，明确失效进入 reauth_required，保留撤销所需旧凭据。关闭会中止 HTTP 并等待工作收尾；单个调用取消不取消其他共享调用，已取消请求不会启动兑换。网络与进程故障不能保证第三方旋转令牌恰好一次，第三方已旋转但响应未持久化时仍可能需要重新授权。
- egress 记录请求实际发送的凭据版本，401 最多刷新/重试一次，重试使用重新验证的当前存储凭据；认证、账号验证、撤销和刷新请求显式禁用递归刷新。新调用面保留可刷新过期连接的选择，但仅在统一授权通过且授权未过期后主动刷新，随后再校验状态/范围/插件/版本，避免正常到期令牌在刷新前被直接过滤。
- 新 provider hooks.refresh 契约已实现；GitHub 原生钩子通过受限 fetch 兑换并保留轮换令牌与有效期，区分 invalid grant 与临时故障，PAT 返回不可刷新。协议核对依据：[GitHub 官方刷新文档](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens)。飞书原生刷新、账号主体核验及旧适配器去桥接仍未完成；未以一个提供方完成替代全部 provider 要求。
- 只读审查确认并修复三项：个人应用秘密须从应用持久 tenantId 读取；到期令牌须可在授权后刷新；刷新等待中应用停用须阻止发布。最后一项在事务内对应用 id/clientId/providerId/active 做共享锁校验，服务端传入实际快照。复核确认三项修复落地且 GitHub 钩子未见新的明确阻断问题；审查者未独立跑测试。
- RED 证据：`/tmp/keeco-refresh-store-red.log`（两端缺协调方法）、`/tmp/keeco-refresh-service-red.log`（缺服务）、`/tmp/keeco-refresh-path-red.log`（到期选择/跨分区秘密）、`/tmp/keeco-refresh-app-red.log`（在途停用仍发布）、`/tmp/keeco-refresh-github-red.log`（丢弃刷新材料/无钩子）、`/tmp/keeco-refresh-cancel-red.log`（已取消请求仍启动存储工作）。随后对应回归通过；过程失败不计为通过。
- 最后一次广覆盖 **22 文件 316 项全部通过**，日志 `/tmp/keeco-refresh-suite.log`；随后补已取消请求早停、主动刷新前授权到期检查及测试 TypeScript lib 兼容，相关 **3 文件 57 项通过**，日志 `/tmp/keeco-refresh-final-targeted.log`。广覆盖实际执行隔离 PG 与真实 SQLite/AES-GCM/HTTP，含跨宿主合并、同宿主共享取消、在途断开、租约过期、应用停用、关机中止、宿主 401 和主动过期刷新；GitHub 钩子测试为协议响应夹具，不是第三方实测，更不是模型验证。
- 最终 server build、定向 TypeScript 与本批 21 个源码/测试文件 ESLint 通过：`/tmp/keeco-refresh-{build,types,lint}-final.log`。全仓 `npm run check` 在 ESLint 的 2 errors/5 warnings 处停止：`tests/delegation-transport-api.test.ts:46` 的 USER、`tests/meeting-agenda-tencent-cli.test.ts:9` 的 newEntityId 未使用（范围外并行文件）。日志 `/tmp/keeco-refresh-check.log`；后续门禁未执行，未加豁免或修改这两个文件。

第四批基础协调、宿主装配与 GitHub 钩子的局部回归完成；目标仍 active，设计整体未完成。下一块继续封存操作版本与生产 run principal/持久审计、明确卸载生命周期；随后完成飞书/腾讯原生接入和旧桥接退役、设备企业共享、真实第三方账号及模型验收。全仓门禁未过，尚无整体交付结论。未提交、部署或更改日常配置/数据；本轮测试均使用独立临时存储。

## 第五批：封存操作版本与原生派发（实施中）

上一轮为 progress：刷新协调实际实现并完成隔离回归。当前核验 `BoundTool.capabilityVersion` 已保存，但 ConnectorToolTarget 仅比较命令与封存 binding，不核对当前操作版本；新 unbound 调用在读账本前仍强制要求旧 ConnectionsService adapter，纯原生定义无法派发。实施：新旧调用面在进入实现前校验受信封存版本；原生清单可被执行目标描述和执行，旧绑定保留明确兼容路径；命令/调用/封存版本一致性继续受账本校验。通过确定性账本与授权测试证明版本和派发逻辑，不宣称模型行为验证。生产 run principal/持久审计及余下整体范围仍继续保留。

- ConnectorToolTarget 现在可以直接描述和执行原生清单，不再在 unbound 派发前强制存在旧 adapter。旧 bound 连接仍走明确兼容路径；这不是旧桥接已退役。命令、持久 call、binding 的 capabilityVersion 必须一致，最终调用携带账本版本与幂等键，新旧实现都在实际执行前检查当前操作版本。
- 同名原生/旧操作的版本、副作用分类或输入 schema 不一致时，执行目标不提供该能力；派发再比较当前 capability 与封存版本、call.sideEffect，避免审批按一套语义、实际执行另一套实现。远端 channel、严格 HTTP schema、API cloud face 和调用入口均传递 operationVersion，远端版本变化错误不再吞成通用失败；该字段仅增加语义约束，不是远端主体证明。
- 原生调用在等待授权后、执行前、秘密读取/HTTP/写边界重新检查 registry 绑定和操作对象/版本；替换数组里的操作对象也拒绝，旧 adapter 在等待凭据及其执行边界同样复查。已开始调用若随后卸载/替换注册，通过对应 registration 的 AbortSignal 中止；提供方/连接器/caller/timeout 信号合并。纯原生钩子不响应 signal 时，等待端也能有界结束，迟到续体不能借 KeeCo 的 fetch/secret/mark 继续执行。
- 写边界之后因取消或失败失去确认时，派发回执为 external-unknown（账本 call 状态 unknown）；边界之前取消为 canceled。取消后的 markEffectStarted 拒绝，不虚报已经阻止对端所有活动。注册生命周期中止没有接到 pending 认证取消；正常宿主关机仍必须保留认证恢复，明确卸载认证方式这一项继续待补。
- superpowers 只读审查先复现再修复：新旧同名 capability 描述/执行不一致、授权等待期间版本变化/卸载仍执行、已开始写入后取消误记 canceled、替换操作对象绕过版本检查。最后针对对象替换的复核确认新旧入口均按 ID 重新查找对象并校验版本。审查者未独立重跑全套测试。
- RED 证据：`/tmp/keeco-operation-version-red.log`（封存后升级仍执行）、`/tmp/keeco-native-target-red.log`（无旧 adapter 不可执行）、`/tmp/keeco-operation-remote-red.log`（远端版本字段丢失/拒绝/吞错）、`/tmp/keeco-operation-races-red.log`（5 项竞态）、`/tmp/keeco-native-unload-red.log`（中止未正确分类）、`/tmp/keeco-operation-replace-red.log`（替换对象仍执行）。原生纯执行及新旧版本比较经真实 InMemoryRunStore/AgentRunService 账本链验证；确定性模型适配器只驱动协议/账本测试，不用于模型行为调试或验收。
- 广覆盖 **23 文件 391 项通过**，日志 `/tmp/keeco-operation-suite.log`，含现有隔离 PG、SQLite、HTTP/沙箱回归；之后补操作对象替换和旧路径等待竞争、修正本批触及的旧测试类型后，**4 文件 108 项通过**，日志 `/tmp/keeco-operation-final-targeted.log`。最终 server build、定向 TypeScript（含 registry/remote/resolve/ledger 测试）和 11 个相关源码/测试文件 ESLint 通过：`/tmp/keeco-operation-build-final.log`、`/tmp/keeco-operation-types-final.log`、`/tmp/keeco-operation-lint.log`。没有真实第三方或模型调用。
- 本轮再次执行 `npm run check`，此前两项 ESLint 错误已被工作区其他变更消除；本次 ESLint 为 0 errors/5 warnings，随后停在 **1 项范围外边界违规**：`packages/plugins/src/builtin/external-agents/native-running.ts` 的 YAML 配置/环境变量边界。日志 `/tmp/keeco-operation-check.log`。未加豁免；typecheck/test/client/build/format 后续阶段未由该命令执行。

第五批的版本比较、原生派发和相关在途生命周期回归已通过，但不是整个运行授权已完成。新 unbound 连接仍逐次解析，解析后连接 ID 的运行级封存还需补齐。API `app.ts` 与 worker `worker.ts` 的 connectionPrincipalOf 目前仍重新解析用户并构造 account，未消费 runPrincipalOf 的封存委托；后续必须统一接入 agent-run 委托权威及持久授权/出站审计。明确认证卸载、飞书/腾讯原生接入及旧桥接退役、设备共享与真实第三方/模型验收仍待完成。目标 active；未提交、部署、更改日常配置或写入日常业务数据。

## 第六批：运行委托恢复与统一授权（实施中）

上一轮为 progress。当前进一步核验：ExecutionBinding.principal 已封存 accountAuthentication（account-session 的 accountId/sessionId；device-resource 的 accountId/deviceId/generation），现有 readResourceIdentity 会实际复核凭据与成员关系；API/worker 却未使用这些事实。采用现有 bindingId 作为该次已接受执行授权的委托引用（沿用权威 ID，不额外创建委托表或第二套权限清单），工具授权范围仍由 binding.tools 与 dispatched call 决定。共享执行面适配器读取完整性有效的当前运行、封存发起人及实时凭据状态，用 runPrincipalOf 恢复 agent-run；统一端口的委托评估器校验动作、能力/版本、调用/代次、资源范围，再与发起人的资源评估取交集。缺少证明的历史输入不猜身份，设备证明按现有 device-principal 的 deviceId:generation 非秘密引用恢复。本机 owner 证明及原生桌面执行装配尚需继续核验，不能用云端 account 代替。

- 第六批当前实现：API 与实际 worker 通过共享 `createConnectorRunAuthorityPlugin` 注入 connections/authorization，按 Cordis effect 注册 delegation 评估器，卸载时撤回执行桥接。不再用产品会话 ID 拼账号登录证明；主体来自 binding.principal.accountAuthentication，实时 readResourceIdentity 复核凭据及成员。缺失证明的旧运行拒绝，account-session/device-resource 分别恢复账号/设备发起人，本机 owner 仍未在本批接入。
- 委托评估校验 binding 完整性、发起人及归属、运行状态/代次/期限、工具/操作版本/副作用、连接引脚、dispatched call 与 in-flight attempt。新增 RunStore.getAttempt，以及三端 isDispatchCurrent 最后一条联合状态查询；SQLite/PG 用实际数据库时钟校验尝试租约和调用期限，防止异步身份查询期间取消、换代或尝试已结束仍凭旧快照放行。
- 统一授权端口现在在委托返回及决定返回前复核资源/委托注册对象，卸载或替换使在途决定 unavailable。连接调用面把封存执行上下文传给授权端口，并在进入实现、凭据读取边界重新核验 agent-run，义务/策略变化拒绝继续旧执行。没有把单次 allow 当成取消后仍有效的执行租约。
- 已取得 RED：缺共享恢复函数 `/tmp/keeco-run-authority-red.log`；首次授权后撤销仍执行 `/tmp/keeco-run-boundary-red.log`；身份检查等待中取消 `/tmp/keeco-run-restore-race-red.log`；读取 attempt 期间取消 `/tmp/keeco-run-decision-race-red.log`；评估器在途卸载/替换 `/tmp/keeco-run-evaluator-unload-red.log`；最终身份复核期间 attempt 已结束 `/tmp/keeco-run-attempt-race-red.log`。之后局部 6 文件130项通过（`/tmp/keeco-run-authority-suite.log`，实际隔离 PG + SQLite）；新增最终联合查询与 Cordis 生命周期测试之后的广覆盖正在运行，尚不把之前结果当最终结果。

- 最后一轮只读复核进一步用真实隔离 SQLite + AuthorizationPort 复现：委托通过后等待发起人资源 evaluator，期间取消运行，旧端口仍 allow。新增整链 RED `/tmp/keeco-run-resource-race-red.log` 后，端口改为初步委托→资源评估→最终实时委托复核，三份事实的义务合并、最早期限与策略版本保留，最后再验证注册代次；审查复核确认该具体窗口闭合，未替代测试结论。
- 第六批广覆盖 **25 文件394项通过**（`/tmp/keeco-run-authority-final-suite.log`），随后修复资源评估等待取消窗口，最终相关 **7 文件157项通过**（`/tmp/keeco-run-authority-final-targeted.log`）。覆盖实际隔离 SQLite 重开、PG 不同连接池、账号/设备封存证明、缺证明拒绝、伪造动作/范围/能力/版本/代次/尝试、撤销/取消/过期/结算竞态、Cordis 卸载和真实内存账本派发；确定性身份回调/模型适配器只用于授权和账本逻辑，不代表外部账号或模型验收。
- 最终 server build `/tmp/keeco-run-authority-verified-build.log`、定向 TypeScript `/tmp/keeco-run-authority-types-verified.log`、相关 ESLint `/tmp/keeco-run-authority-lint.log` 与 `/tmp/keeco-run-authority-lint-final.log` 均通过。期间遇到并行身份迁移 `plugin-host.ts` 引用已移除 local-default-auth 的构建错误，工作区后续变更已消除；未恢复旧账号入口。
- `npm run check` 本轮通过全仓 lint（后端/前端各5条warning、0error）、架构边界/样式门禁、服务端及工具/客户端 typecheck；进入全仓 server tests 后 `tests/agent-runtime-service.test.ts` 有 **4项失败**（内存/PG 各两个）。为定位失败中断后续遍历，命令退出130，**不能算完整check通过**，后续 client tests/build/format未由该命令执行。日志 `/tmp/keeco-run-authority-check.log`。
- 定向复跑4项均重现（`/tmp/keeco-run-check-failures.log`）：unknown effect 的 claim 为 undefined；untrusted capability 的 run 仍 running。实际内存账本诊断 `/tmp/keeco-run-check-failure-analysis.log` 确认两者均是工具 `intended`、approval `pending/on_demand`；旧用例未作审批就断言已派发/结束。该审批规则及这两项测试不在本批变更内，没有降低默认审批或修改范围外用例来取得绿色结果。测试模型仅驱动协议账本逻辑，非模型行为验证。

第六批局部完成的是新 unbound 连接器派发车道的运行主体恢复和委托评估；旧 bound 兼容车道未宣称迁完，worker 的通用 principal 服务及本机 owner 运行授权也仍须按整体设计继续核验。下一批继续持久授权/出站审计、解析后连接 ID 封存与明确认证方式卸载；现有 auditSink 仍同步 void、失败吞掉、生产未持久装配，后续异步持久审计不能重新引入最终授权等待后使用旧运行状态的窗口。飞书/腾讯原生迁移及旧桥接退役、设备企业共享、真实第三方账号和模型验收仍待完成。目标保持 active；未提交、部署、更改日常配置或写入日常业务数据。

## 第七批：持久授权与出站审计（实施中）

上一轮为 progress。当前核验 AuthorizationPortService/EgressService 的 auditSink 仍同步 void 且吞错，API/worker/local 均未提供持久 sink。按既有域权威分工，身份域拥有授权决定日志、连接域拥有出站尝试日志；不复用历史数值ID审计表来规避 UUID v7，也不新增第二套权限权威。新增 append-only 事件与 SQLite 域迁移/PG追加迁移；生产宿主显式要求持久 sink。授权日志等待后须复核当前评估器和运行授权；出站每个真实 HTTP hop/401重试先写 prepared，再校验当前凭据/主体并发送，响应/网络失败另记事件，prepared无终态只证明可能发送。写前审计失败阻止网络，写后审计失败不能当成功；副作用不明继续沿用账本 unknown。字段限受信关联标识、来源、状态及固定原因，不写凭据、请求路径/查询/头/体。真实外部账号/模型验收、原生提供方迁移及全部其他未完成项继续保留。

- 第七批已新增身份域 `authorization_decisions` 与连接域 `connection_egress_audit`：PG 追加 `0346_authorization_egress_audit.sql`，SQLite 各自域 v1，未改既有迁移。日志 append-only，无断开级联删除；API、实际 worker、local-entry 三个组合接入必需的持久 sink。其他原生宿主不能据此视为全部验收。
- 授权端口等待持久写入；缺 writer、写入失败或超时均 unavailable。等待之后重新执行资源/委托评估并验证注册代次、策略、义务和有效期，变化时记录 superseding 拒绝，不能复用旧 allow。记录主体、设备代表的账号/本机所有者、运行发起人和委托/调用/尝试上下文；显式字段投影不保存证明或凭据。
- 出站按逻辑 request 和每次 exchange 生成 UUID v7 关联，逐跳/401 重试写 prepared 与 response/network-error；日志仅来源 origin，不含 URL 路径/查询、头或正文。prepared 写后再读实时授权/凭据；写前审计失败不发送，写后失败即使被连接器吞掉也不能报告成功，自动写边界保留 unknown 语义。response 只证明收到响应头，prepared 没有终态只证明可能已发送，不能据此推断远端成功。
- 只读审查与回归暴露并修复：授权审计等待期间期限收紧/评估器替换；最终授权等待中断开/重授权使用旧凭据；认证 prepared 等待时取消仍发送；成功/失败 hook 返回后迟到 fetch 继续发送；关闭时凭据读取挂起导致无限等待。统一 runWithAuthorizedFetch 在全部 hook 出口关闭并收尾，read/readSnapshot/refresh 等待可被取消打断，迟到结果不能恢复请求。认证交换及账号核验发送前复查 durable attempt、租约与当前注册，cancel hook 同样关闭。
- RED 证据：`/tmp/keeco-audit-{red,settle-red,connection-race-red,auth-cancel-red,hook-failure-red,read-close-red,device-red}.log`。这些过程失败未计为通过。SQLite 重开持久性、实际隔离 PG 多连接池与真实本地 HTTP 401/刷新审计已验证；所有第三方响应仍为协议夹具，不是 GitHub/飞书/腾讯账号实测或模型验收。
- 早期广覆盖 24 文件370项通过（`/tmp/keeco-audit-suite.log`），生命周期修复后7文件101项通过（`/tmp/keeco-audit-close-tests.log`）；最后8文件回归121项通过、1项旧精确参数断言因新增取消信号失败（`/tmp/keeco-audit-verified-tests.log`），改为同时检查 AbortSignal 后该文件22项通过（`/tmp/keeco-audit-egress-verified.log`）。该失败断言已修正并复跑，但不能把最后8文件运行表述为整次全绿。最终源码 build `/tmp/keeco-audit-last-build.log`、定向 TypeScript `/tmp/keeco-audit-verified-types.log`、相关 ESLint `/tmp/keeco-audit-verified-lint.log` 通过；最终额外测试断言只涉及 signal 的期待值。
- 最后只读复核确认凭据挂起和失败出口两个已报告问题闭合，未另外运行测试。全仓 `npm run check` 已启动，日志 `/tmp/keeco-audit-check.log`，当前尚待结果，不记为通过。

下一块仍是显式认证方式卸载与宿主正常退出的区别、解析后 connectionId 封存；然后推进旧 bound 车道/提供方适配桥退役、飞书/腾讯原生认证及登录/通道统一、通用 worker 与本机 owner 运行主体、设备企业共享，以及真实外部账号和模型验收。目标 active，本批不代表设计整体完成；未提交、部署、修改日常配置或写入日常业务测试数据。

- 全仓门禁最终状态：`npm run check` 通过全仓后端/前端 lint（各5 warnings、0 errors）、架构与样式门禁、server/tools/client 类型检查，并进入 server tests。此时发现工作区另一个任务已先启动全仓 check：`lsof` 确认 PID52219 输出为 `/tmp/keeco-owner-check-final6.log`，本任务 PID53196 输出为 `/tmp/keeco-audit-check.log`。为遵守单个 Vitest 进程使用共享集成测试库约定，只向本任务的 Vitest PID54272 发送 SIGINT；工具 session49274 已退出130，未触碰另一任务。发生短暂重叠后的本次全仓 server test 结果不作为证据；client tests/build/format 未执行，不能宣称全仓check通过。下一轮先核验其他检查是否仍在运行，不并发启动测试；已有隔离定向回归结果见上。
- 后续实现入口已只读核对：`ConnectionsHost.authMethod` 当前仅撤回 registry；`ConnectionAuthService.cancelMethod` 存在但没有生产显式卸载调用；`RuntimePluginControls.change` 管理明确启停，普通 Fiber dispose 也用于关机，不能直接等同取消用户授权。下一批应先给明确卸载接入可恢复取消，并保持现有真实 Fiber 关机重启回归，不在本次审计批次顺手更改此生命周期。

## 第八批：认证方式明确停用与恢复（实施中）

上一轮为 progress，已完成审计持久化及竞态修复。本轮核验其他任务 fullcheck PID52219 / Vitest53409 仍运行，暂不并发启动后端测试。当前认证方式仅 mount，没有进入 RuntimePluginControls，因此管理接口无法明确停用；普通 Fiber dispose 还承担关机职责。计划复用现有控制意图/审计与权限入口，新增管理生命周期回调，使明确停用及未完成停用的启动恢复取消 pending，同时普通关机保留 pending。关闭新准入、取消持久尝试和秘密清理须可恢复，不能只增加一次列表扫描；已有连接与其凭据不受影响。真实模型/第三方以及其他未完成项保留。管理名称及操作后果适用已读取的 product-first-frontend，不新建一套插件界面。

- 第八批当前已落地：认证方式按现有 RuntimePluginControls 注册进 API/local 的同一管理入口；disable/enable/init 生命周期回调区别明确停用与普通关机。真实本机所有者+SQLite控制意图/审计、Cordis Loader、加密尝试秘密的回归覆盖停用/重新启用、失败清理后恢复、正常关机、延迟准入、迟到hook、HTTP管理权限。取消钩子增加独立有界超时，不能卡住管理队列。
- 只读审查指出跨API实例旧内存开关仍可授权，已补持久控制快照：PG新增0347、SQLite域v6保存method_control；尝试INSERT与最终发布使用现有runtime_plugin_controls的scope/key/revision做事务栅栏。PG共享锁先于attempt/连接写，停用claim等待已进入的提交完成；已停用则旧准入/旧提交拒绝。省略或换新guard提交旧尝试也拒绝。两host SQLite与真实隔离PG双池持锁等待回归均已执行。
- 已取得RED：`/tmp/keeco-auth-disable-red.log`缺管理注册；`/tmp/keeco-auth-disable-admission-red.log`未排空准入即报告停用；`/tmp/keeco-auth-disable-multihost-red.log`取消钩子不返回（该日志多host部分为SQLite双驱动锁冲突，不能算语义RED），改用同一驱动两个真实宿主后的`/tmp/keeco-auth-disable-multihost-red2.log`实际复现另一宿主继续授权；`/tmp/keeco-auth-control-guard-red.log`真实PG复现省略guard提交成功。修复后10文件151项通过（`/tmp/keeco-auth-control-suite2.log`），后续增加实际Loader+HTTP管理+完整SQLite重开后17项通过（`/tmp/keeco-auth-control-http.log`）；build4及定向类型/ESLint通过。不是整体验收。
- 最新审查仍发现两项未修复：cancelMethod扫描未限定workspace/control scope，可能误取消另一scope；另一实例迟到putSecret仍可在停用清理后重建尝试秘密。继续补：按封存scope限定扫描，历史无scope的pending不猜归属；秘密使用prepareRecord、尝试secretRevision CAS和pending/租约/control同事务发布。下一步拟追加0348/SQLite v7。两项闭合前不宣称停用链整体完成；未提交、部署或操作日常库。

- 第八批当前收尾证据：最新Loader/HTTP/重开测试之后定向TypeScript与ESLint再次通过（`/tmp/keeco-auth-control-types-final.log`、`/tmp/keeco-auth-control-lint-final.log`）。只对API/local新增authMethodRegistration调用块做格式化，未整文件覆盖并行改动。最后进程检查无正在运行的Vitest/npm check；下轮仍须重新检查再启动测试。尚未执行本批最终全仓check或浏览器视觉验收，前述两项P1仍待实施；保持目标active。

## 第九批：停用范围与尝试秘密事务（实施中）

上一轮为progress。本轮重读记录并确认无测试进程后继续两项P1。不同control scope的SQLite双宿主已复现误取消（`/tmp/keeco-auth-scope-secret-red.log`）；同日志首次秘密用例被共享SQLite coordinate锁挡住，超时不算秘密竞争的语义RED。改为在凭据准备/写入口外挂起后，第二份日志`/tmp/keeco-auth-secret-red2.log`明确出现停用后秘密被重建、后置清理失败的残留。

当前实现按封存scopeKey/key限定停用扫描；不受管理的扫描只处理NULL范围，受管理方式拒绝猜测历史NULL尝试的宿主，保留其数据并要求显式取消后重开。自动恢复同样检查scope；正常新版本pending的关机恢复不变。新增不可变迁移之后的0348与SQLite域v7 secret_revision；putSecret由凭据所有者prepareRecord加密，再经连接域事务校验pending、有效期、租约、控制版本及secretRevision，原子写秘密和推进版本；并发字段写入CAS冲突会重读合并，取消/停用不降级为独立写入。构建通过，隔离回归和审查进行中。原任务其他范围仍全部保留，未宣称完成。

- 第九批完成的局部证据：实际SQLite不同scope双宿主保持另一scope pending/秘密/可完成授权；历史NULL scope保留并拒绝猜宿主，仍可由原归属显式取消；同scope跨宿主迟到prepare/写入在停用后不能重建秘密，即使后置cleanup故障；并发putSecret字段通过secretRevision CAS重读合并。PG不同连接池持锁验证控制停用同时拒绝迟到INSERT、授权发布与秘密写入，省略guard或旧revision均拒绝，事务回滚不推进revision。
- 只读审查确认上轮两项P1代码层闭合，并提出密文UPSERT等待跨租约到期问题。本轮实际PG通过pg_stat_activity确认credential_records行锁等待，越过600ms租约再解锁，旧事务仍提交，RED=`/tmp/keeco-auth-secret-lease-red.log`。已追加事务末尾实际DB时钟、pending、租约、revision校验；同一事务回滚密文及版本。再次只读复核确认该具体缺口闭合，审查者未另外运行测试。
- 广覆盖先为10文件156项通过、共享RuntimePluginControls测试7项因旧夹具缺main.host_owners失败（`/tmp/keeco-auth-secret-suite.log`）。本批变更触及共享控制器，故修正相关夹具为真实隔离SqliteLocalOwnerStore/AES-GCM初始化与owner审计断言，不恢复客户端账号、不改变权限门。最终 **11文件163项全部通过**（`/tmp/keeco-auth-secret-final-suite.log`），包括实际隔离PG而非skip；最终server build、定向TypeScript、ESLint通过（`/tmp/keeco-auth-secret-final-{build,types,lint}.log`）。确定性提供方材料仅验证协议/权限/持久化，不代表第三方或模型实测。
- 本轮已启动全仓 `npm run check`，日志 `/tmp/keeco-auth-secret-check.log`，exec session56666，进程PID5829最新核验仍存活、当时在lint。**尚未完成，不算通过，也不要因观察超时另起一份检查**。下一轮先检查此handle/进程及日志；若其他任务启动共享PG Vitest，只能处理本任务进程，不动别人的任务。

第八/九批的停用与秘密事务局部回归已完成，但完整设计仍未交付。下一块是设计§10“运行绑定记录连接ID和操作版本”：当前ConnectorToolTarget对connectionId=null的新路径仍每次invoke内重新resolve，尚未把解析后的连接固定进运行权威。操作版本检查已完成，不必重写；应沿用现有账本/绑定和授权校验，补连接ID固定及重试/恢复/撤销验证。旧bound桥接、提供方原生迁移、worker/本机owner装配、设备共享、浏览器及真实第三方/模型验收仍继续保留。未提交/部署，未对日常数据执行验收或手工迁移命令。

- 第九批全仓check实际结束状态：lint/边界/样式及server/tools/client类型检查通过；server测试连续报告历史collaboration兼容/entry-plan失败。为定向定位，只停止本任务Vitest PID6828，原session56666退出130；后续client tests/build/format未执行。单独复现`mints one Session`（`/tmp/keeco-auth-check-failure.log`）确认PG触发器拒绝“Retired product aliases cannot be created”，堆栈来自tests/helpers/retired-api旧兼容夹具，不是本批连接迁移失败。未放开退役产品写入，也未把其他失败一概归因于此。完整check仍未通过。

## 第十批：运行连接绑定（实施中）

按当前设计§11（此前记录误写§10）的要求，在同一个Run账本内追加不可变的运行连接引用；原始execution binding/closureDigest不改写，操作版本继续由原封存工具提供。拟按runId+connectorId固定首次解析选择，绑定只能由有效call/attempt/generation提交；偏好变更、另一条连接出现、恢复/重试不能替换。绑定不授予权限，调用仍逐次走现有授权与出站检查。remote还需真实accountLinkId，不能沿用connectionId冒充linkId；缺少可验证链路应拒绝。原任务其他未完成项全部保留。本批先验证三种账本及调用闭环，不使用模拟模型验证模型行为。

- 第十批已实现本机 unbound 连接器路径的运行级引用固定：`RunStore.getRunConnection/bindRunConnection` 在内存、SQLite、PG三种账本一致；按runId+connectorId保存首次赢家及原closureDigest，不改写不可变execution binding，操作版本仍取原工具。并发赢家重新进入归属/提供方/范围/状态/统一授权检查；后续call、重试、SQLite重开、rewind不因偏好变化而改连接。委托评估器必须匹配固定资源。get同样核验原digest，固定引用不是权限。
- 追加PG0349连接引用表、0350运行连接协议表；SQLite在原v1之后追加v2/v3，使用已有applyDomainMigrations避免重开回退错误。协议仅随新Run创建事务写入，重复提交不回填。历史无协议且无digest匹配真实pin的在途运行无法证明旧连接，保留账本、拒绝补选并要求重新发起。无猜测迁移、无旧迁移改写。其他原生运行写入口未据此宣称已接入。
- 实际只读审查发现并修复两个P1：PG新锁序run→call→attempt与回执/恢复反序死锁；新入口绕过composition归属。`/tmp/keeco-run-pin-boundary-red.log`真实PG复现40P01和外scope写入成功。已改attempt→dispatched call→loadRunForUpdate，SQLite loadRun后事务再核验composition快照；审查确认闭合。历史协议拒绝边界也经只读复核，审查者未运行测试。
- 远端路径仍缺真实accountLink固定、运行委托传播和发送后的unknown边界；本批对agent-run远端选择明确拒绝，不能通过现有“首个connected链接”或伪造linkId路径继续执行。普通远端调用与企业缓存等其他未完成项保留后续治理，不能把本机固定结果表述为远端完成。
- RED/验证过程：最初14项因缺方法失败(`/tmp/keeco-run-pin-red.log`)；首次实现13通过、SQLite重开1失败，改为追加迁移序列。首轮5文件112项通过；实际target+授权+SQLite重开/偏好/撤销路径16项通过。后续7文件133通过、2失败(`/tmp/keeco-run-pin-verified.log`)：旧SQLite版本断言仍为1及PG到期用例Node定时等待不可靠；版本断言更新为最终v3，PG改用数据库自身等待并断言实际clock已越过期限，再释放锁，独立PG3项通过。测试类型检查中的只读状态与驱动readonly参数夹具已修正。
- 协议标记补齐后 **7文件136项通过** (`/tmp/keeco-run-pin-final-suite.log`)，包括真实隔离PG而非skip；build/types/lint已通过一轮。最后增加pin读取的digest匹配及对应PG用例，正在最终回归(`/tmp/keeco-run-pin-last-suite.log`)；该最终结果尚未记录为通过。无模拟模型调用；确定性连接器只验证账本/权限/协议逻辑，不代表真实第三方或模型验收。

整体目标继续active：下一块先补真实accountLink与远端运行委托/写边界，再推进旧bound桥/原生提供方/通用worker与本机owner/设备共享/前端用户路径及真实账号模型验收。全仓check仍受前述历史退役兼容用例失败阻断，未放开退役写入。未提交、部署或手工操作日常数据进行验收。

- 第十批最终证据：**7文件137项全部通过**（`/tmp/keeco-run-pin-last-suite.log`，包含真实隔离PG、历史无协议duplicate不补、digest不匹配拒绝）。最终server build `/tmp/keeco-run-pin-last-build2.log`、定向TypeScript `/tmp/keeco-run-pin-last-types.log`、相关ESLint `/tmp/keeco-run-pin-last-lint.log`、架构边界 `/tmp/keeco-run-pin-boundaries.log` 均退出0。最后过程中曾有一版内存getter缺空值收窄的编译失败，已修正后完整复跑以上结果；失败未记作通过。没有仍待轮询的本任务检查句柄。
- 下轮入口已核对：`connections/service/src/remote-invoke.ts` 的 `RemoteCloudTarget/targetFor()` 无linkId，目录当前`linkId=connectionId`仅占位；local-entry.ts的`remoteCloudTargetFor`选第一个connected cloud link。须改成目录绑定实际SqliteAccountConnections.id，调用按明确ID重新校验owner/state/设备凭据；本机agent-run还需经过当前委托校验，发送前记录写边界，不能仅因云端独立账号授权而绕过本机run。已有拒绝必须保留到完整路径落实，普通远端/API/UI受影响契约也须逐项检验。当前不宣称远端运行、真实外部账号或模型调用已验收。

## 第十一批：真实远端链路引用（实施中）

上一轮为progress，本轮无存活测试进程。先修正远端基础引用：当前目录/通道没有真实linkId，local-entry取第一条connected链接；相同地址重连可能替代原引用。将目录按当前所有者的可用链路逐项读取，返回本机权威linkId；调用必须带scope/linkId并从实际账号连接与出站登记重新核验，禁止跨来源重定向和替换账号连接。响应须匹配所请求连接并确为有效allow。运行授权/本机owner proof/远端审批与写边界尚未完整接通，保持agent-run拒绝，不以修好普通远端链路宣称设计完整。

- 第十一批当前实现：真实scope/linkId替代首条cloud链接，目录跨链接列引用、显式远端选择保留linkId，HTTP手动拒绝重定向，响应校验connection/provider及完整allow。本机helper重新核验所有者、账号链接、登记来源和租户；现有agent-run拒绝仍保留。初始5项RED=`/tmp/keeco-remote-link-red.log`。
- 实际SQLite重连发现凭据读取先命中旧revoked行而遮蔽新connected；已改为唯一非revoked连接且解密后一个SQL快照复核key/link/期限。真实SQLite+AES-GCM+本地HTTP用例覆盖断开重连、多链接、解密中撤销，未调用第三方/模型。
- 审查3项（身份凭据只绑定origin/tenant、发送前operation对象未复核、最终异步读取后allow过期）已获RED=`/tmp/keeco-remote-link-review-red.log`。追加PG0351/SQLite identity v13三ID凭据证明；共享device-authorization仅在真实consume验证account/tenant/device后写accountLink，普通enrollment覆盖会清空，历史无证明不猜测；支持cloud:instanceId:tenantId。beforeSend同步复核read/write操作及返回时复核，最后targetFor后再次检查期限。7文件92项通过=`/tmp/keeco-remote-link-suite.log`（含真实隔离PG），定向types仍有一个测试fetchImpl类型待修。
- **新审查P1尚未修复，不能收尾**：rotate按targetScope写新key并保留当前行accountLink，迟到A的rotation可在A本地删除、B同scope连接后把A key嫁接到B三ID。需production outbound-enrollment.rotate携带发起时current凭据快照，SQLite/PG事务CAS验证旧key/绑定/代次（仅generation不足），并补隔离竞态RED。现有直接store旋转测试亦需更新正确快照；不能为兼容无快照调用保留不安全写入。审查者未跑测试。继续保持目标active。

- 第十一批迟到rotation P1已实施：`OutboundCredentialRotateInput.expected`为必填的发起时快照，实际HTTP入口在远端请求前读取，提交时传入；SQLite/PG比较旧密钥、代次、来源、时间及完整accountLink三ID，且仅推进一代。PG行锁内核验，SQLite解密后条件UPDATE再比较捕获密文及所有绑定字段，CAS失败回滚审计并返回409。缺快照不保留兼容写入，损坏密文不再允许盲轮换恢复，须重新验证授权。只读复核确认该P1闭合，未发现修复直接引入的新P1；审查者未运行测试。
- RED=`/tmp/keeco-remote-rotation-red.log`真实SQLite复现A删除、B连接后A迟到轮换成功；修复后实际HTTP路由+本地HTTP服务器重现等待中revoke及B重新连接，旧结果409并明确remoteRotated=true/rotationPersisted=false，新B凭据不变。SQLite解密期间另一写入方改记录的CAS失败且无成功审计；真实隔离PG验证快照不匹配拒绝。
- 本轮9文件119项回归先为118通过、1失败（`/tmp/keeco-remote-rotation-final-suite.log`），失败为新增审计断言使用不存在的id列，已改为实际action列；随后该文件10项全部通过（`/tmp/keeco-remote-link-final-targeted.log`），其他8文件109项上一轮通过。此前第一轮46项中1项旧测试恢复材料未覆盖正确，已修正后包含在9文件结果中；失败不计作通过。SQLite/AES-GCM、独立HTTP、隔离PG均实际执行，无第三方或模型实测。
- 当前server build (`/tmp/keeco-remote-link-final-build.log`)、定向TypeScript (`/tmp/keeco-remote-rotation-types2.log`)、15个相关文件ESLint (`/tmp/keeco-remote-link-lint.log`) 均退出0。相关新文件/方法已格式化，未整文件重写并行local-entry。完整`npm run check`正在运行，日志`/tmp/keeco-remote-link-check.log`，session67213；未完成不能报通过，下轮先检查该进程，不并开另一份Vitest。

本批只完成普通远端连接引用与凭据身份绑定基础，agent-run远端拒绝仍保留。下一块核对本机运行委托：当前`createConnectorRunAuthority.restore`只接受accountAuthentication和hostAuthority=account，只有app.ts及execution-plane/worker.ts装配，local-entry尚未接入；本机运行使用现有user列兼容scope，不能把其冒充云端账号或现造loopback证明。须从受信宿主准入到不可变execution binding封存真实owner证明，再装配统一委托及固定链路；同样需远端授权交集、审批与unknown边界后才可解除拒绝。提供方原生化/旧桥接退役、企业共享/设备证明、沙箱生产装配、前端与真实第三方/模型、最终全仓检查全部仍属原目标，未缩小范围、未宣称整体完成。未提交/部署或操作日常数据。

- 第十一批全仓check最新检查点：lint（0 error，现有warning）、架构边界/样式检查及server/tools/client typecheck均已通过，正在执行server Vitest；session67213、npm PID24752仍运行。尚无完整check结论，后续client tests/build/format未执行。最后仅格式化local-entry新增helper块、device-authorization新增accountLink对象、SQLite v13新增函数，无行为变化。下一轮先检查同一进程与日志；不要另起共享PG测试。

- 第十一批全仓check已通过lint/边界/样式及server/tools/client类型检查；server suite出现历史entry-plan/continuation等多项失败后，仅停止本任务已核验的Vitest PID25665，session67213退出130，完整check仍未通过。未放开退役别名或修改这些范围外测试；后续client tests/build/format未执行。

## 第十二批：本机运行所有者证明（实施中）

上一轮为progress。继续完整目标的本机执行链：从受信宿主现有SqliteAuthorityCeilingSource读取真实owner/device/active范围，把非秘密本机证明随输入及不可变binding保存；共享run authority只在device权威恢复local-owner，account权威仍只接受云端证明。旧运行缺证明保持拒绝，不能从trusted-local字符串或user列猜身份。先补实际SQLite owner+ceiling+run/attempt/连接pin回归，然后接入会话与原生宿主准入/目标；远端agent-run拒绝保持到远端授权交集和固定link/审批完整。本批不改历史ID/物理列，不创建账号，不模拟模型验收。

- 第十二批当前落地：contracts `LocalOwnerExecutionProof` 与可选ExecutionPrincipal字段，由真实SQLite owner ceiling签发非秘密owner/device及trusted-host验证事实；不可变binding校验UUID、来源、证明时间以及与云端账号证明互斥。run authority在device权威恢复local-owner，实际宿主回读owners.current（active user/tenant）并匹配owner/device/user/tenant；peerAccess尚需单独授权，本机connector此路径仍拒绝，不冒充本机用户。旧缺证明运行不猜测补齐。
- 共享Session preflight/continuation转交本机证明，实际BoundSessionEntry原先只转交云端证明，已用真实entry→SessionService→preflight/内存admission回归复现并补齐，RED=`/tmp/keeco-local-run-entry-red.log`。会话默认工具新增测试最初断言了prepareSessionExecution的错误参数位置，因此`/tmp/keeco-local-run-session-red.log`不是有效语义RED；已修正为第二参数principal，后续通过仅作路径回归，不伪称该初始失败证明缺陷。
- 桌面宿主已装配同一ConnectorToolTarget和RunAuthority，接入binding resolver的connectionTools、实际dispatch目标及sandbox/graph/session目标集合。真实启动最初失败“Plugin ...connector-run-authority is not in this profile”，已补personalLocalProfile正式条目。raw run由请求上实际keecoPrincipal封存loopback证明，内部delegation工厂读取owners.current；A1验收夹具更新为必需的隔离密钥库，不放宽宿主要求。实际宿主准备连接器binding用例已通过(`/tmp/keeco-local-run-host-inventory.log`，1项，其余4按名字过滤)，没有调用模型。
- 移动trusted-entries已通过同一SqliteAuthorityCeilingSource为本机会话携带证明，build:trusted成功（`/tmp/keeco-local-run-mobile-build.log`，968模块且无Node/pg/动态loader）。重建后mobile-chat-execution实际受信bundle+SQLite测试通过，新增断言运行binding含真实host_owners的owner/device且不含accountAuthentication；该文件使用确定性HTTPS协议夹具，仅证明持久化/协议，不是真实模型调用。移动ConnectorToolTarget/工具装配仍未完成。
- 只读审查进一步发现connector pins无plugin/cordis，shared sessionPluginAdapters原来跳过，实际Agent ToolRuntime无连接器。已用真实HarnessBootstrap/AgentRunBridge/ToolRuntime复现RED=`/tmp/keeco-local-run-bridge-red.log`；共享adapter按connectorId分组注册受治理target定义，保持封存版本/schema、私有Agent作用域和释放撤回。对应回归及core/session/entry/ceiling/resolver **6文件51项通过**(`/tmp/keeco-local-run-shared-suite.log`)；不是仅target数组检查。审查者未跑测试，正在收尾复核。
- 当前仍需收尾：新binding恶意证明用例单独运行、最新定向types/lint/边界、移动类型检查、格式化后的build，以及Host目标到调用/缺连接交互的整链。`execution-binding.test.ts`旧6项工具调度测试在intended未审批状态失败（`/tmp/keeco-local-run-proof-suite.log`），未降低审批。旧A2 delegation用例现因peer_local_unavailable失败（`/tmp/keeco-local-run-host-suite.log`），这是新peer自身份前置未配置，未绕过；其他3文件27项通过包含新移动证明与entry/session用例。目标仍active，完整check未通过。authoring/goal等其他主体工厂、移动连接器、远端运行交集、提供方原生化、真实外部/模型验收等原范围继续保留。

- 第十二批补充验证：7项恶意本机证明边界测试全部通过（`/tmp/keeco-local-run-binding-proof.log`，同文件其余16项按名称过滤）；实际桌面启动后经真实 `AgentRunService.openAuthoringToolSession/createCall/dispatchAll` 到缺连接/凭据缺失两条边界，**2项通过**（`/tmp/keeco-local-run-host-authorization.log`，其余4项过滤）。后一条确实完成本机owner+run统一授权、写入同一run连接pin及持久allow审计，然后拒绝缺失秘密，没有发送网络。它验证的是传统Call/Attempt派发链，不是原生Harness调用链。
- 本机authoring与两处插件compose原来只构造trusted-local，无真实owner证明；现 `localExecutionPrincipal` 从当前owner核对tenant/user后读取同一SqliteAuthorityCeilingSource。共享authoring端口允许异步principal，compose与open均await；RED=`/tmp/keeco-local-run-authoring-red.log`（Promise被当principal导致subject.kind报错），修复后通过。只读审查未发现这两项新增明确P1/P2，未运行测试。
- authoring广覆盖第一轮6文件48项中47通过、1个既有sandbox审批用例失败（`/tmp/keeco-local-run-authoring-suite.log`）：夹具显式返回persistent-grant，却断言调用仍待审批。已将该用例的policy改为不预授予权限(null)，保留“审批前零调用、显式批准后成功”的全部断言，生产审批规则不变。修正后的 **7文件58项全部通过**（`/tmp/keeco-local-run-verified-suite.log`，包含真实本地MCP协议、SQLite、macOS沙箱进程和确定性模型适配器驱动的账本逻辑）；该结果不是实际模型或第三方账号验收。注意首轮命令错写了不存在的authority-ceiling.test.ts过滤项，最终改为实际personal-local-authority-ceiling.test.ts。
- 最新server build `/tmp/keeco-local-run-verified-build.log`、定向TypeScript `/tmp/keeco-local-run-last-types.log`、相关ESLint `/tmp/keeco-local-run-final-lint.log`与`/tmp/keeco-local-run-last-lint.log`、架构边界 `/tmp/keeco-local-run-boundaries.log`均退出0。扩展类型检查最初因临时tsconfig遗漏Fastify resource-actor声明报错，补入真实声明后通过，未篡改源码类型。最终局部格式化只处理local-entry/mobile新增块，保留并行修改。
- 已启动本批全仓check：`/tmp/keeco-local-run-check.log`，exec session30573，npm PID46241 / Vitest PID47249（worker47250）。当前lint/边界/样式及server/tools/client类型检查已通过，server tests正在运行，**不是完整check通过**。下轮先检查此进程和日志，不并发启动Vitest。此前mobile重建与移动SQLite证明回归仍有效，本轮authoring修改不代表移动连接器已装配。

### 第十二批尚未闭合的原生派发缺口（下一步优先）

继续沿生产Harness路径读代码发现P1：`harness/native-tool-bridge.ts`无invokeTool时生成`tool:<callId>` / `tool:<runId>:<callId>`并调用target.execute；`attachDurableToolDispatch`已经把真实意图写入`agent_call_correlations`。ConnectorToolTarget却只查`agent_calls`的dispatched调用，因此必定connector_call_invalid。createConnectorRunAuthority的listCalls/getAttempt/isDispatchCurrent，以及RunStore.bindRunConnection也只验证传统Call/Attempt。此前ToolRuntime schema/隔离/卸载测试和实际host传统authoring-tool测试不能证明原生会话可调用；**第十二批整体仍未完成，禁止据此宣称原生连接器闭环**。只读审查已独立确认，尚未写新的语义RED，当前没有为此绕过检查或伪造传统调用记录。

下一步应复用原生账本：`packages/harness/src/sessions.ts`的CallCorrelationRecord、ToolDispatchIntent及RunLedgerPort，`packages/plugin-platform/src/run-ledger.ts`/`run-ledger-sqlite.ts`的mapping+writer fence+correlation。给派发引用明确legacy/native分支，让资源授权与固定连接共同验证实际run、mapping、in-flight correlation、attempt、原writer fence、绑定及操作/effect/arguments，并继续写同一agent_run_connections、保留协议与首次赢家规则。最关键：由`packages/execution-plane/src/harness/runs.ts:attachDurableToolDispatch`把本次捕获的ownership.writerFence向下传递；当前NativeToolInvoker.dispatch只有callId，不能在调用时读“当前”mapping借用新持有者的fence，也不能把loadCorrelations读取当作原子执行许可。取消/settlement/lease过期/reclaim后的旧调用须拒绝；PG需真实隔离多池锁等待，SQLite与恢复一致。不要另造run或补写虚假agent_calls/attempts。

其后继续设计§7.4交互闭环：当前connection_required仅失败回执，未创建interaction暂停/恢复；`src/client/shared/connections/SessionConnectionRequiredCard.tsx`虽存在，不能当已接入。移动trusted-chat-entries目前仅[model target, PortableSessionTools]，无连接器registry/target/授权组合；须复用共享逻辑且保持移动bundle无Node/pg/动态loader。其余远端运行交集及设备签名/企业缓存、原生提供方与旧适配桥退役、真实账号/模型/浏览器验收仍为原目标，不裁剪。目标active，未提交/部署/更改日常配置或写入日常业务数据。

## 第十三批：原生派发权威基础（实施中）

第十二批全仓check的lint/边界/样式和类型检查通过，server tests未完成；核验PID47249输出确为本任务日志后仅停止该Vitest，session30573退出130。后续client tests/build/format未执行，完整check未通过。

- 已新增明确NativeToolDispatchReference，原生dispatch中由原始hold通过WeakMap传递run/runtimeSession/writerFence/call/attempt及领取后的generation/bindingDigest；不从工具参数或当前mapping补猜，不创建虚假传统Call/Attempt。RunStore新增只读native观察：同一SQL核对run、mapping、correlation、DB时钟租约、运行代次、绑定摘要、主体一致、sealed capability/intent。Memory没有真实原生账本，明确返回null。
- 实际审查发现rewind后旧fence被重新标成当前代次、以及claim本身推进代次导致捕获旧值，已改领取事务返回executionSeal。路由交入expectedExecution，PG锁内验证；SQLite快照CAS、writer claim、generation UPDATE RETURNING、事件和correlation清理统一一个事务，拒绝或异常不残留lease。只读复核确认该具体P2闭合，未新增明确问题；审查者未跑测试。
- 有效RED包括缺readNativeToolDispatch、rewind后旧引用仍成功、实际SQLite+AgentRunBridge领取代次不匹配，以及coord外改代次/真实SQLite触发器拒绝导致旧实现误准入或残留lease。初始fence测试因缺fixture审批未到被测逻辑、双SQLite驱动因owner锁失败，均不是语义RED；新测试错误硬编码初始generation=0已改读真实初值（实际为1），未修改生产初值。
- 最新build7通过；4文件定向 **31通过、33名称过滤跳过**（/tmp/keeco-native-connector-claim-final.log），包括真实隔离PG、真实SQLite与实际AgentRunBridge/ToolRuntime路径，不是模型调用验收。types4日志为空、命令正常结束；mobile build:trusted成功（970模块，无Node/pg/动态loader）。此前native-tool-receipt-replay全文件仍有2项既有plan/control用例失败，不能将此次过滤结果称全文件通过。最终格式/lint/边界待收尾。
- 本批当前仅完成引用、原子观察和领取事务。ConnectorToolTarget、ConnectorRunAuthority及bindRunConnection尚未消费原生correlation，真实连接器原生闭环仍未完成。下一步先补原生连接固定事务及拒绝竞态，再接授权/调用；§7.4暂停恢复、移动连接器装配、远端运行交集、原生提供方迁移及真实外部/模型/浏览器验收等原范围不变。

### 第十三批原生消费者与同表连接固定

- bindRunConnection新增明确native分支，Memory拒绝伪造原生权威；SQLite验证真实run/mapping/correlation后在写事务前后复核intent/binding/input快照、composition和DB时钟；PG按run→mapping→correlation加锁并在INSERT后再次验证实际期限。继续使用原agent_run_connections、run-connection/v1协议和首次赢家，不回填历史缺协议运行。有效RED=/tmp/keeco-native-pin-red.log；修复后4文件55项通过（/tmp/keeco-native-pin-suite.log），含真实PG INSERT等待越过lease后整笔回滚。只读复核未发现新增明确P1/P2。
- ConnectorToolTarget新增原生invokeTool，消费真实ref和correlation中的参数、effect、schema；不会创建传统Call/Attempt。统一调用面传递nativeTool+argumentsDigest；RunAuthority校验封存操作、参数摘要、真实代次与原writer并在异步主体校验后再读。原生调用旧bound adapter仍明确拒绝，不能跳过新授权；远端agent-run拒绝仍保留。传统调用分支保留原检查。
- 首轮target语义RED为缺invokeTool，同时新测试ctx.dispose不存在导致清理错误；已改正确ctx.fiber.dispose，并让afterEach清理每项后汇总错误。该轮遗留6个唯一前缀隔离目录经lsof确认无打开句柄后清理，没有操作日常库。
- 只读审查发现真实Harness会加入additionalProperties:false，手工intent测试未覆盖实际schema摘要。最初真实Harness测试误重领已释放running映射，非schema语义RED；改为新submit真实run后，/tmp/keeco-native-target-harness-red3.log实际复现“操作已更新”。现nativeToolParameters由bridge、shared adapter、target、authority共同使用，真实ToolRuntime→sessionPluginComposition→target→统一授权→SQLite连接pin→持久回执重放通过，重复执行次数不增加。审查确认此P2闭合，未发现新增明确问题，未运行测试。
- 当前6文件89项全部通过（/tmp/keeco-native-target-suite2.log），含SQLite/真实隔离PG、同表pin、原生/传统授权与选择后变更边界。build2及随后final build/type/lint/boundaries通过；移动build:trusted通过（971模块，无Node/pg/动态loader）。这些是协议/持久化/授权逻辑验证，无真实模型或第三方账号验证；实际会话宿主/UI与§7.4交互仍未验收。其他native-tool-receipt-replay全文件的2项历史plan/control失败仍未解决，不能称全仓通过。
- 收尾补查又发现未知副作用信号丢失：ToolRuntime仅为HarnessError保存code，而新target抛普通Error.code；idempotent操作已开始后失败可能被记成普通failed。实际ToolRuntime有效RED=/tmp/keeco-native-target-unknown-red.log（正常路径通过、unknown路径缺EXTERNAL_UNKNOWN）。已按既有native bridge的明确unknown-message契约修复并加入DB dispatch_state/receipt.outcome与拒绝自动重放断言，构建与最终回归尚在进行，未将修复报通过。

完整目标继续active。下一块优先设计§7.4：required创建持久interaction、暂停/恢复及重新派发，连接卡片须接共享会话slot，并保留取消、重启和晚到回调边界；当前connection_required仍仅错误。随后移动connector装配、远端运行交集/设备证明/企业缓存、原生GitHub/飞书/腾讯会议及旧桥接退役、真实第三方/模型与浏览器验收、全仓门禁继续保留。未提交、部署或更改日常配置/数据。当前不重启已知未通过的全仓check来替代缺失功能验收；最终交付前仍须完整check及相关集成验收。

- 第十三批unknown收尾：修复后`native-connector-dispatch.test.ts` **40项全部通过**（/tmp/keeco-native-target-unknown-final.log），实际SQLite记录external-unknown且重复调用不再次进入connector；正常成功回执仍精确重放。最新server build、定向types、ESLint均退出0（/tmp/keeco-native-unknown-{build,types,lint}.log）。只读复核确认此具体边界闭合，未发现新明确问题，未运行测试。最后仅局部格式化runs.ts两处新增块，无行为变化。前述6文件89项是unknown补充前的实际结果，不混写为同一轮90项。
- 当前无本任务运行中的Vitest或fullcheck；后续先核验其他任务进程再测。孤立测试临时目录已清理。第十三批补齐共享原生调用的账本授权/固定/重放基础，**不代表第十二批实际完整宿主、移动连接器或整个设计交付**。§7.4连接交互及后续范围保持待完成。

## 第十四批：连接所需交互（实施中）

上一轮为progress：原生授权/连接pin/回执重放及未知副作用有实际修复和隔离证据。本轮重读台账，确认无运行中Vitest。继续§7.4完整要求：缺连接/多选/补范围经interactions持久化，原生运行等待，用户连接或选择后原工具重新准入，取消/权限失效/重启不误执行；共享会话slot、窄屏/键盘、真实模型和第三方验收仍需后续实际证明。

Ruling: 不把普通session.question直接冒充连接暂停 — 代码中它调用concludeTurn并由回答触发后续Session输入，不能证明同一原生工具在原执行权威下恢复。复用GenuiInteractions的端口装配和共享会话交互承载，执行请求仍归原Run账本；等待应放在原生beginDispatch之前，使重启前未进入连接器的工具仍可安全重新准入，而非被当作未知副作用。先给统一连接调用面补可验证的操作级准备结果（完整提供方/操作版本/范围/候选，范围来自真实主体），再接持久请求与恢复，不解析错误文案当协议，不用成功回执包装等待。若此判断错误，风险是重复执行或错误延续，必须以实际ToolRuntime及数据库故障窗口回归证明。

当前发现：resolve只按provider选择，不验证操作范围；invoke的required只抛文字而丢掉候选；已保存连接被撤销/过期时显式resolve还会变成forbidden，不能用于有针对性的重授权卡片。新的准备面必须区分可连接状态与宿主/提供方不可用、操作停用/越权，不把授权拒绝包装成连接引导。尚未修改前端或新增运行状态。完整目标及原未完成范围不变。

- 第十四批当前已实现两个前置能力，未装配完整交互：contracts `ConnectionRequirement`提供非秘密的提供方/操作/版本/所需范围及类型化候选；`ConnectionInvocationService.prepare`根据Principal实际归属读取准备状态，显式/pinned连接可返回scope/reauth，未知提供方/宿主不支持/外归属/操作停用/旧操作版本仍拒绝。它不读凭据、不刷新令牌、不作授权决定、不进入connector；ready仅是资源选择。远端agent-run仍拒绝，包括多候选状态，不以选择交互绕过远端委托缺口。
- 准备面RED：最初日志/tmp/keeco-connection-prepare-red.log因新增测试误写helper名makeService而失败，不是语义证据；修正serviceOf后的/tmp/keeco-connection-prepare-red2.log实际缺prepare。自查新增边界发现非法有效期被视为ready、同时reauth的停用操作被引导重连；/tmp/keeco-connection-prepare-boundary-red.log两项有效失败，已改非法期限返回reauth、停用操作优先拒绝，不以重连解除资源限制。
- `AgentRunBridge`新增可选`BridgeToolPreparation`，沿现有tools/pre-execute生命周期等待，传递领取时原writer+generation+binding摘要的独立`NativeToolPreparationReference`（不是已准入dispatch引用，没有attempt）。已有correlation继续原有重放/未知结果语义，不为消费回执再次请求连接；等待取消/hold丢失返回cancel，允许后仍走现有审批及beginDispatch。持久请求所有者必须自行在DB原子核验此引用；进程hold不授予持久写权限。**API/local/worker尚未传入此可选服务，不能声称生产缺连接已暂停。**
- 实际SQLite+Harness+ToolRuntime有效RED=/tmp/keeco-connection-wait-gate-red.log（未接等待时body提前执行）；实现后等待期间correlation为空/body为0，放行后执行，取消不执行，准备完成不绕过host deny，成功回执重放不再次进入准备或body。测试中的Promise仅是可取消的准备端口控制，不是模型模拟，不代表持久请求已实现。
- 最新 **2文件85项全部通过**（/tmp/keeco-connection-wait-final-suite.log）；server build、定向TypeScript、ESLint、架构边界均通过（/tmp/keeco-connection-wait-final-{build,types,lint}.log、/tmp/keeco-connection-wait-boundaries.log）；移动build:trusted通过（972模块，无Node/pg/动态loader，/tmp/keeco-connection-wait-mobile.log）。最后只格式化新增测试，无行为变化。未启动新的fullcheck；它仍未通过，最终交付门禁要求不变。

### 下一步明确接线（尚未实现）

1. 在现有Run权威下持久保存connection-required请求，按run+真实tool call去重，封存binding/operation/schema/arguments摘要和非秘密需求；请求ID由后端UUID v7生成。创建和恢复须在SQLite/PG事务内核验原preparation引用（run、mapping、writer、generation、composition、DB时钟），且该call尚未存在已准入correlation，禁止把hold当权限。
2. 通过GenuiInteractions的连接交互端口装配该持久所有者；请求回答只能由可验证的原发起人提交connection引用或取消，需检查当前Session权限、归属/提供方/操作状态、请求版本和运行状态，不能把浏览器返回onConnected当授权。首次答复幂等，晚到/换账号/取消/到期不得续行。
3. BridgeToolPreparation在连接器能力上调用prepare；required写请求并等待，答复后再次prepare，原工具通过常规审批和beginDispatch后，由ConnectorToolTarget按该请求的选择写既有run pin并逐次授权。保持首次赢家、原actor和未知副作用边界；不要改全局偏好来替代本次选择。明确验证host重启、lease接管、pending后失败及事件发布恢复。
4. 将持久状态接共享会话interaction dock/`session.connection-required`插槽，用现有GenericConnectionDialog及候选选择完成，取消/失败保留上下文。已有SessionConnectionRequiredCard仍未接入，不要将其“手动重试”过渡注释当目标。之后才进行隔离宿主/browser窄屏键盘及实际模型/提供方验收。

本轮只推进§7.4准备与等待接口，尚无持久请求表/API/UI接线，也未修改前端。移动连接器、远端运行交集/设备证明/企业缓存、原生提供方/旧桥接退役及全量验收范围全部保留。目标active，未提交部署或写日常数据。

## 第十五批：持久连接请求（实施中）

上一轮为progress。本轮继续第十四批下一步1，先在原RunStore里追加连接等待记录，SQLite/PG共用身份摘要与生命周期契约，内存账本不伪造原生准备权。请求为从属交互事实，不新增运行引擎：run+真实call唯一，实体ID由后端UUID v7生成，封存binding/操作/参数/schema摘要和非秘密需求。创建/恢复同时验证原writer/mapping/generation/composition/DB期限且该call未进入correlation；重启后的新writer可恢复同一请求，旧writer不能借权。第一批测试已启动，尚无通过结论。答复授权/事务、Genui端口、宿主与UI接线仍须后续完成，不将存储原语称作恢复闭环。完整原目标不变。

- 第十五批当前存储实现：追加PG迁移0352、SQLite agent-runtime域v4，同一RunStore拥有connection request；recordConnectionRequest以run+真实call唯一，封存主体、操作/参数/schema/范围摘要和首次引用，后端UUID v7。事务核验原writer、mapping租约、generation、binding、运行状态/期限、composition且没有correlation；SQLite额外CAS已在JS核验的binding/input/budget。重领writer不改变request identity或首次证据；不同参数/范围返回拒绝。内存RunStore明确返回null，不伪造原生权威。
- 新增respondConnectionRequest仅为受信后端存储端口：调用者须先认证actor并检查Session权限（尚无路由/服务调用它）。事务再次验证当前preparation证据及原owner，首次答复CAS，完全相同重试幂等，其他选择/旧revision/到期/取消/换writer拒绝；局部选择只是引用，消费方还须prepare/授权。远端agent-run答复不支持。保存selection不等于授权执行，接口尚未暴露给浏览器。
- Ruling: 选择引用沿用现有连接ID契约，不在答复中另生ID或重写历史ID — 新请求实体由newEntityId生成，既有连接引用还须实际资源查询确认 — 代价是服务装配时必须验证引用存在/归属，不能把格式校验当授权。
- 有效RED=/tmp/keeco-connection-request-red.log（缺record方法3项）、/tmp/keeco-connection-response-red.log（缺respond方法2项）。首轮请求3项通过，后3文件69项通过（/tmp/keeco-connection-request-suite.log），加入答复后3文件72项通过（/tmp/keeco-connection-response-suite.log）；实际隔离PG双池首次赢家/写入等待过租约回滚，SQLite关闭重开/原expiry不延长/事务后writer变化回滚均执行。最后放宽选择引用为既有非空ID契约的源码改动还需重建后最终复跑，不能把此轮当最终结果。没有真实模型/第三方调用。编译、定向类型/格式/lint最终验证进行中。

下一步先收尾本批验证，再实现持久请求读取/原生dispatch读取选择、经验证actor和Session授权的答复服务、GenuiInteractions连接端口、BridgeToolPreparation实际宿主接线与共享会话slot。准备服务必须在连接已可用时仍读取本次已答复选择，不能丢掉选择改用全局偏好；进入correlation后由原生dispatch证据核验答复并写既有run pin。重启、取消、晚到回调及完整宿主/browser/真实模型验收仍待完成。所有原目标后续范围保留，目标active。

- 第十五批最终验证：源码重建后 **4文件114项全部通过**（/tmp/keeco-connection-request-final-suite.log）；server build、定向TypeScript、相关ESLint与架构边界均退出0（/tmp/keeco-connection-request-final-{build,types,lint,boundaries}.log）；移动build:trusted退出0，973模块，无Node/pg/动态loader（/tmp/keeco-connection-request-final-mobile.log）。实际PG用例未跳过。没有真实第三方或模型验证，未启动新的fullcheck；完整check此前未通过，要求继续保留。进程均已结束，未操作日常数据或配置/提交/部署。

## 第十六批：请求读取与原调用选择消费（实施中）

上一块为progress。持久请求/首次答复CAS已有隔离回归，继续补实际消费所需读取：准备阶段按原writer读取本次request；进入correlation后按真实native dispatch证据核验已答复的call/参数/schema/operation/binding，再返回选择供既有run pin使用。读取须区分没有请求与存在但过期/取消/摘要不匹配，不能失败后悄悄选默认连接。实际授权/会话API/UI以及剩余整体范围不变。

- 第十六批当前实现：准备读与原生dispatch读均用同一SQL快照联读request和真实run/mapping/correlation；absence与unavailable明确区分。dispatch仅接受已选、未过期且call/操作/参数/schema/effect/binding摘要匹配的答复；target优先消费该选择，和已存在或并发首次赢家run pin冲突时拒绝，pending/dismissed不退回默认连接。传统调用路径保持原逻辑。
- 读取缺方法有效RED=/tmp/keeco-connection-choice-red.log（8项）；目标消费有效RED=/tmp/keeco-connection-choice-target-red.log（选择被忽略、pending/dismissed/冲突仍执行4项，读回归8项通过）。接入target后2文件64项通过（/tmp/keeco-connection-choice-suite.log，含真实隔离PG双池）。这些尚不是最终结果。
- 补查授权等待窗口：/tmp/keeco-connection-choice-authority-red.log复现target读完选择后request到期仍执行。RunAuthority的原生分支现每次读取选择并匹配resource，最终重验仍保留原native dispatch校验，授权deadline取request/dispatch/run最早期限。下一次局部回归中该项通过，但同时新增的JSON参数键顺序回归有效失败（/tmp/keeco-connection-choice-json-red.log，1pass/1fail）。
- Ruling: 参数证据使用既有binding稳定序列化规则提取的executionValueDigest，target/authority/request消费共用 — PG JSONB会重新排列对象键，不能把键序变化当参数变化；binding摘要字节语义保持原实现不变，无历史数据重写 — 代价是必须继续验证嵌套对象及实际PG。新request尚未生产装配，无已发布旧request协议需要迁移；工具授权上下文为调用时构造。正在重建和最终回归，未报整体通过。

- 第十六批最终证据：稳定参数摘要与授权期限修复后 **7文件157项全部通过**（/tmp/keeco-connection-choice-final-suite.log），含实际PG的嵌套JSONB参数与两池读取；随后追加并发run pin赢家与用户选择冲突用例，仅新增测试，原生整文件 **66项全部通过**（/tmp/keeco-connection-choice-verified-native.log）。不得把两次运行合称同一轮158项。最终server build、定向types、相关ESLint、架构边界均退出0（/tmp/keeco-connection-choice-verified-{build,types,lint,boundaries}.log）；移动受信bundle 973模块、无Node/pg/动态loader（/tmp/keeco-connection-choice-verified-mobile.log）。本批未跑真实模型/第三方，完整check仍未通过；没有提交、部署、改日常配置或操作日常业务数据。最后无Vitest/fullcheck运行中，所有本任务工具会话已结束。

### 下轮接线入口（具体尚缺，不得据本批推断已完成）

- RunStore现有record/respond/readPreparedConnectionRequest/readNativeConnectionChoice；最后者只消费真实已准入native ref，null与absent分开。ConnectorToolTarget和ConnectorRunAuthority已消费选择，重启后的新writer可恢复同一请求但旧writer不能借权。准备阶段read返回request及expired标志，状态投影不等同新增持久状态变更。
- 尚缺BridgeToolPreparation的实际服务实现：仅处理封存的connector能力，先用原ref读request并验证其capability/argumentsDigest/schemaDigest/effect，恢复真实principal；有已答复选择时必须交给prepare再验证，不得因已有连接ready就跳过本次选择；未有request时prepare ready继续，required由record持久化然后可取消等待。循环等待须保持宿主lease、使用已保存expiry，取消/不可恢复错误不能重新制造请求或更换call。持久数据是唯一等待依据，事件只作唤醒。
- 尚缺人类答复服务与API：经过当前身份/Session权限、原owner及连接provider/操作/范围核验后再调用respond。现有respond的actor是受信端口参数，不是已经完成HTTP身份认证；不要把原始RunConnectionRequestRecord（含writer证据）直接发给浏览器。需要给授权服务提供按requestId/run查询的存储观察，API端在服务器读取当前hold/代次，不接受前端提供writerFence；答复只是本次资源选择，不授予工具权限。处理重启期间答复的规则须写入Ruling和测试，不暗用旧firstReference当新执行权限。
- GenuiInteractions现仅questions/permission，须追加连接交互端口而不复制权威；RunOrchestrator.ensureBridge目前仍只传6个参数，新增的第7个BridgeToolPreparation没有生产装配。API/local/worker均须接；移动连接器整体仍缺装配。
- 共享会话slot/卡片、真实宿主和浏览器窄屏/键盘、实际模型与提供方仍未验收；远端agent-run、原生GitHub/飞书/腾讯与旧桥退役及完整原验收矩阵继续待完成。目标active，本批只能报告上述子块进度。

## 第十七批：持久等待服务（实施中）

上一轮为progress，已完成第十五/十六批存储与选择消费验证。本轮先实现BridgeToolPreparation的真实服务，使用RunStore持久请求和ConnectionInvocationService.prepare；不靠错误文案或进程Promise当等待权威。准备期间不创建correlation、不执行工具；取消、原writer失效、期限、操作版本/参数变化拒绝继续。已有已选连接仍需重新prepare，不能换默认连接；同一选择需补授权时保留原请求与期限等待原连接恢复，不允许更换首次选择。当前API/人类答复授权/Genui/UI仍缺，服务接线须在它们可用后才能宣称产品闭环。

- 第十七批当前已新增ConnectorToolPreparation：实际读取RunStore原writer请求，校验封存工具/参数/schema/effect/所需范围并恢复agent-run主体，调用统一prepare。缺连接/多选持久化同一request，纯轮询持久事实；pending即使默认连接已可用也不自动答复。selected仅验证原选择，原连接待reauth时保留首次答复/原expiry继续等；既有run pin冲突拒绝。中止能打断身份读取，迟到读取不能恢复执行。RunOrchestrator已可传第7个preparation参数，API/local/worker尚未实例化接入，不能说生产缺连接已暂停。
- 有效RED=/tmp/keeco-connection-preparation-service-red.log（缺服务4项）；实现后4项通过（green.log）。实际Harness+共享sessionPluginComposition+ToolRuntime现在接真实准备服务，持久化请求前后验证无correlation/零connector执行，受信测试答复后进入既有统一授权/pin/receipt链，正常成功和external-unknown重放都保持；与等待/取消共6项通过（/tmp/keeco-connection-preparation-harness.log）。此处是协议/持久化逻辑验收，不是第三方或模型行为验收。
- 新服务和writer替换后复用同一request/首次引用/expiry、selected原连接重新授权、挂起身份读取取消/服务deadline共4项通过（/tmp/keeco-connection-preparation-recovery.log）。新增run自身deadline测试有效失败（/tmp/keeco-connection-preparation-deadline-red.log：身份读取仍等待），现把wait信号期限进一步收紧至runDeadlineAt，新增ready不创建交互回归；最终重建与测试尚在进行。

下一块仍需人类答复服务、GenuiInteractions连接端口、API与共享UI后再生产装配。建议API服务只接收requestId/runId/期望revision/选择和服务端ExecutionPrincipal；先核验当前Session访问、原owner与主体证明，再从请求的runtimeSessionId经RunLedger读取当前mapping（不向浏览器暴露/接受writerFence），用readPrepared及respond原子guard抵抗检查后换代。答复记录人类意图，不替旧执行进程借新writer权。RunStore需提供受信内部listRequests(runId)用于路由查找/投影；返回UI使用单独非秘密DTO，不直接暴露存储record。此建议尚未实现，须以实际API/隔离数据测试证实。

- 第十七批最终验证：run deadline联动修复及ready回归后 **7文件168项全部通过**（/tmp/keeco-connection-preparation-final-suite.log），包含实际隔离PG、SQLite、真实Harness工具调用及回执重放。server build、定向TypeScript、相关ESLint、架构边界全部退出0（/tmp/keeco-connection-preparation-final-{build,types,lint,boundaries}.log）；移动受信bundle仍973模块且无Node/pg/动态loader（final-mobile.log）。没有使用真实第三方/模型，不把协议工具测试冒充模型验收。完整npm run check仍待最终重跑并通过；本批未再启动已知尚未通过的全仓检查。所有本批工具会话已结束，无本任务运行中测试。
- 服务重建/重新领取writer的测试不是完整OS宿主重启验收；此前实际SQLite关闭重开仅证明存储事实持久。API/local/worker仍未实例化准备服务，原因是人类答复端口/UI尚未接通；不要把可选Orchestrator参数转发当生产装配。已记录完整范围，目标active，未提交、部署、改日常配置或写日常数据。
- 下轮代码入口：`connector-preparation.ts`已实现服务；RunOrchestratorOptions.preparation→AgentRunBridge第7参已接。API的orchestrator在app.ts约1809行、connectorRunAuthority在约4519行（可用惰性closure）；local-entry.ts的authority/target在约2140行、orchestrator约4502行；worker约417行。RunRoutesOptions在runs.ts，GenuiInteractions由genui.interactions或本地实例承载，现有permission决定路由可复用访问控制风格，连接的actor/owner/状态检查仍须单独实现。API peerRunRoutes在app.ts约6445行；本机通过local-entry.ts的mountRunRoutes包装注册，并有peerRunRoutes复用，须保留peer授权边界。不要增加Web到桌面的转发或改现有身份权威。

## 第十八批：人类连接答复与Genui API（实施中）

上一轮为progress。继续原计划的人类答复闭环：服务端认证ExecutionPrincipal、原账号/本机owner及当前Session执行访问，经实际prepare核验指定连接提供方/操作/范围，最终重新检查身份/Session和原请求后用已有事务答复；浏览器不能提供actor/writer/binding。增加纯展示DTO和严格答复schema，Genui只转交既有Run权威，不另建选择账本。当前同一run/call首次选择规则与原工具授权保持，不以答复代替invoke授权。尚未完成API或UI，最终装配及验收要求不变。

- 第十八批当前实现：contracts新增严格connectionInteractionDecision/Response及刻意投影View（不含writer、身份证明、参数/schema证据）；RunStore提供受信内部listConnectionRequests。ConnectorConnectionInteractions比对原账号/本机owner、用户与scope，调用actorActive和实际Session revalidate、恢复原run主体；指定连接经真实prepare核验，资源读取后重新做身份/Session检查与原writer比较，再调用已有respond CAS。首次选择不变；actor/摘要/版本/未知连接/旧writer拒绝。
- GenuiInteractions新增connection端口，只转交该服务；runs.ts新增GET `/api/v1/runs/:runId/connection-requests` 与POST `/api/v1/genui/runs/:runId/connection-requests/:requestId`，principal只取服务器上下文，body严格拒绝actor/writer等字段，缺服务503。沿用bindInteractions:false的已绑定实例约定供既有私有transport复用，生产装配须确保传同一genui实例，尚未验收peer路径。
- 有效RED=/tmp/keeco-connection-human-service-red.log（缺服务7项）、/tmp/keeco-connection-genui-api-red.log（路由404）。服务7项通过（human-service-green.log）；真实Fastify路由+SQLite+Genui+实际连接prepare测试通过（genui-api-green.log），测试身份由隔离fixture服务端注入，不冒充真实浏览器登录证明。Actual Session domain初始化/成员行删除与PgMirroringSessionLedgerQueries两项通过（/tmp/keeco-connection-human-session.log），含prepare等待后撤销权限，答复保持pending；该fixture是执行引用关联后的权限回归，不是完整Session首次接纳流程验收。
- Ruling: 人类新请求可由服务端读取当前mapping答复原持久请求，但资源核验中的在途请求若跨writer变化必须拒绝 — 答复只是当前已验证原owner的资源选择，不能让旧执行续体借新fence — 代价是跨接管的HTTP答复需用户重试；真正执行仍只用原工具捕获引用和既有授权链。新的actorActive撤销/实际writer重领期间答复回归已加入，最终构建/验证进行中。
- 请求读取失败/提供方不可用不再被吞成空列表；API返回可重试503，让UI保留上下文。人类答复和UI尚未生产装配，旧服务行为未被声明为完整§7.4。没有真实模型/第三方或浏览器验收；全部原范围与完整check要求保留。

- 第十八批广覆盖 **7文件166项通过**（/tmp/keeco-connection-human-final-suite.log），文件组合与上批不同，不将数量差异解释为回归。build/types/ESLint/boundaries退出0；移动受信bundle仍973模块无Node/pg/动态loader。追加恢复路径回归后，/tmp/keeco-connection-human-ready-red.log有效复现“新连接已可用但pending请求重新打开候选为空”；现View将实际prepare验证的单一本地ready引用显示为可选候选，仍要求用户答复，不自动选择或改全局偏好。最后重建、原生/PG/Genui复跑与types/lint进行中，尚未用之前广覆盖冒充最后结果。
- 已再次读取product-first-frontend用于下一块共享UI，最新AGENTS按钮角色规则优先于skill旧文字按钮建议。当前未修改前端。已定位：共享`InteractionDock.tsx`承载questions/approvals，SessionPage、SessionAgentDebugConversation及HomeAttentionCard复用；`SessionConnectionRequiredCard.tsx`只有未接线过渡实现，需移除手动重试过渡说明并接真实答复、候选选择与GenericConnectionDialog（已支持connectionId重授权）。`shared/pluginUI/index.tsx`已有真实UISurfaceRegistry/SurfaceProps，必须复用它贡献`session.connection-required`，不能用data属性或独立注册表冒充slot。
- 下一块须注意主会话与子运行：SessionPage仅state.liveRun可能是根运行，不能只轮询根run而遗漏child的连接请求。先查现有Session读侧的活动运行列表；必要时增加经过同一Session/owner授权的会话请求聚合读入口，每个请求仍回到原run答复。现有per-run GET/POST是接口基础，不代表全部会话交互已装配。远端Session沿SessionAccess传输与授权，不新增Web到桌面调度/转发；未支持的peer操作明确拒绝，不能静默走本机API。共享UI、生产挂载、浏览器窄屏键盘和实际模型/第三方验收均仍未完成。

- 第十八批收尾：恢复候选修复后 **3文件95项全部通过**（/tmp/keeco-connection-human-verified-suite.log），含实际PG list读取及真实Fastify路由。最新server build、定向types、相关ESLint均退出0（/tmp/keeco-connection-human-verified-{build,types,lint}.log）；此前本批边界与移动bundle已通过，最后仅View投影和局部格式化/PG断言变化。没有真实模型、第三方或浏览器验收，完整check仍待最终完成；不能把本批API测试称作生产身份/连接卡片验收。未提交、部署、改日常配置或写日常测试实体。目标保持active，下一块按上列共享UI/会话聚合/宿主装配推进。

## 第十九批：共享会话请求聚合（实施中）

第十八批收尾后无本任务运行中测试。先补会话级读取，否则共享SessionPage只读取state.liveRun会漏掉child。RunStore按服务端tenant/workspace/user及session_id查询尚未派发的请求所属run，仅作发现；ConnectorConnectionInteractions逐run复用原owner/凭据/Session成员及delegation检查，投影后再次校验。Genui转交同一服务，HTTP只取服务端主体；每项答复仍到原run/request，不另建会话选择权威。用实际SQLite Session成员/child delegation、PG及HTTP回归验证，之后接共享UI与生产宿主。完整原范围与真实模型/第三方验收仍待完成。

Ruling: 没有可见待处理请求的会话读取返回空列表，不泄露该会话是否存在；凭据失效返回不可访问。聚合发现不是授权，每个返回条目仍须通过原run绑定和Session当前访问检查 — 防止把同一Session中别人的运行或已撤销子委托投影给当前用户 — 成本是每次读取需要逐run重验，后续可在不弱化权限前提下优化。

- 第十九批会话聚合后端已实现：RunStore按Session和服务端主体精确查询未派发请求，SQLite/PG共用同一权限语义；ConnectorConnectionInteractions.listSession逐运行调用实际prepare和Session revalidate，收集后重验避免后续资源等待期间撤权泄露前序条目。Genui及GET `/api/v1/sessions/:sessionId/connection-requests`接入。真实SQLite根+child delegation、原child答复、成员撤销、dispatch后移除、HTTP无秘密投影/失败503、隔离PG多scope拒绝 **2文件93项通过**（/tmp/keeco-connection-session-suite.log），build/types退出0。最初缺方法RED=session-red.log，路由404 RED=session-api-red.log（其余3项当轮通过）。非完整Session准入或模型调用验收；生产宿主尚未装配。
- 前端继续应用product-first-frontend和标准会话骨架；旧未接线SessionConnectionRequiredCard替换为持久请求视图，显式候选、原选择重新授权、完整范围、失败保留选择。3项RED=connection-card-red.log。首次GREEN运行暴露测试使用未安装jest-dom matcher及错误的弹窗按钮名称，已改为实际DOM属性/原有“连接”按钮；这两个测试错误不算产品缺陷。卡片尚未接共享Dock/真实uiSurfaces/Session数据源，正在继续接线和验证，不能当生产功能完成。

- 共享卡片+Dock目前已接真实uiSurfaces：`src/client/app/plugins/connections/index.tsx`贡献`session.connection-required`/`connections.required`，createApplicationUI只在后端快照声明`keeco.connections@0.1.0`有效时挂载（不会因打包就激活）。Dock复用原分页/防重复/错误状态；按原run/request保存草稿，停用Fiber撤回卡片。测试覆盖翻页、原child答复、防重复与卸载。有效RED=connection-dock-red.log（新增连接被原Dock忽略，其余18项通过）。
- UI回归 **4文件31项通过**（/tmp/keeco-connection-ui-verified.log），含真实通用授权表单后的答复失败保留新连接、原连接补充授权、现有GenericConnectionDialog和memory UI。jsdom有既有getComputedStyle伪元素提示；不是浏览器截图验收。弹窗退出动画在jsdom不结束导致一项断言先失败，测试改用真实AntD ConfigProvider关闭动画后通过，生产弹窗逻辑未改。client typecheck退出0（/tmp/keeco-connection-ui-types.log）。当前server build及样式/边界已通过；最后server广回归与ESLint收尾中。

### 下一步接线入口（仍缺）

- **当前SessionPage没有传connections/onDecideConnection，生产仍不可见**。新增client API应放`app/session/sessionApi.ts`的createSessionApi内（return/local destructure一并加入），通过SessionAccess既有transport；远端Session明确禁用此新动作，不能静默调本机API。共享hook按authSubjectId/sessionId隔离缓存和轮询，读取失败保留既有条目并提供重试，失去成员权限或切换主体清空。GET新会话聚合，POST现有原run/request答复，携带View的digest/revision，不加actor/fence。pending才可选，selected+notready仅重新授权原连接，selectedready等实际dispatch后刷新移除；答复成功只采用后端View，不凭auth callback假报工具成功。
- SessionPage约1984行attachedTop条件目前只有questions/approvals，须纳入请求/读取错误；SessionAgentDebugConversation/HomeAttentionCard是同一Dock其他入口，按实际Session身份/访问核对接入，避免另造会话实现。
- **后端尚未发布connections UI projection**。`composition/ui-state.ts`仅投影实际Loader的runtime.ui，`mount.ts liveEntry`读取projection.uiService的`available`布尔并以服务对象identity生成generation。ConnectionsHost当前无available/projection；实现时注意liveEntry也影响healthIssues/sessionRegistration，不能把“未配置某提供方/缺核心存储”误当整个必需插件停用导致宿主启动失败。已有model-routing在`apps/api/src/model-routing.ts`挂载时传modelRoutingProjection；connections实际mount在app.ts约4383/local-entry约1968/execution-plane worker约1090。将真实ConnectionsHost生命周期暴露为UIowner并在挂载声明projection，不允许浏览器硬编码永久启用。
- 实际ConnectorToolPreparation/ConnectorConnectionInteractions仍未在API/local/worker实例化。API早建orchestrator，authority晚建，须检查启动顺序，不引入TDZ或提前泵；本机authority在targetblock内，需保留可用scope并依真实owner校验actorActive，worker复用真实Pg权威。peer transport仍须已有权限矩阵，未支持则明示拒绝，不能借新GET扩权。
- 原完整范围仍含移动连接器装配、远端agent-run授权交集/写边界、原生提供方与旧桥退役、真实第三方/模型/宿主重启/浏览器窄屏键盘及fullcheck，未完成均保留，目标active。当前没有提交、部署、修改日常配置或写日常测试实体。

- 第十九批收尾证据：最终后端 **7文件170项全部通过**（/tmp/keeco-connection-session-final-suite.log，含真实隔离PG、SQLite实际Session成员/child delegation与Fastify）。前端 **4文件31项通过**（/tmp/keeco-connection-ui-verified.log），server build /tmp/keeco-connection-session-final-build.log、定向types /tmp/keeco-connection-session-types.log、client typecheck /tmp/keeco-connection-ui-types.log、相关ESLint /tmp/keeco-connection-session-lint.log、架构边界 /tmp/keeco-connection-session-boundaries.log、样式令牌 /tmp/keeco-connection-session-styles.log 均退出0；样式违规较基线减少11项，未提升或改动基线。所有检查已完成，没有本任务运行中的Vitest/fullcheck。本批未重建移动bundle，也未运行真实模型/第三方或浏览器，不据组件测试宣称产品闭环。完整check仍未通过/待最终收尾；下一轮从上述数据接线/实际宿主挂载继续，原目标保持active。

## 第二十批：实际会话数据与宿主接线（实施中）

上一轮为progress，已完成聚合API和共享slot组件，尚未构成用户可见闭环。本轮接sessionApi的作用域传输、共享轮询hook与SessionPage/调试会话；仅在真实connections UI owner就绪时读，加载失败保留上下文并重试，成员撤销/换用户/换会话不能保留旧条目。答复仍携带原run/request/digest/revision并使用后端View。之后接真实Loader UI projection、API/local/worker准备与人类答复服务；proofActive继续走当前账号/受信本机owner，不从UI生成身份。远端Session暂不增加未获授权的动作，明确拒绝且不回退本机；全部原范围保留。

- 第二十批客户端已接共享sessionApi、SessionAccess、useSessionConnectionRequests及SessionPage/调试会话。真实UI owner才启用轮询，scope/session分离，失败保留可重试状态，401/403/404撤掉旧条目，过期页面答复不污染新会话；remote明确拒绝。4文件54项通过（/tmp/keeco-connection-session-client-suite.log），最新client types退出0（/tmp/keeco-connection-wiring-client-types.log）。尚未浏览器验收。
- ConnectionsHost现在发布真实生命周期available，API/local实际Loader声明connectionsProjection；available只表达owner已挂载，不把单个提供方未配置当宿主核心停用。真实隔离宿主UI声明与认证会话读取通过（host-wiring-green.log）。API/local装配ConnectorConnectionInteractions，主体仍由现有账号证明/本机owner实际校验；local新增共享interactionOwner供普通与peer路由复用，不伪造完整GenuiService、不扩展peer权限。
- API/local已装配ConnectorToolPreparation。worker通过其现有authority回调把真实scope下的preparer交给原生hold，不从根Context借其他worker的服务；AgentRunStartInput新增受信内部toolPreparation并由hold捕获。有效RED=/tmp/keeco-connection-per-run-red.log（两项提前执行），修复后真实原生测试94项通过。最新worker/server构建日志无错误（/tmp/keeco-connection-worker-preparation-build.log），下一轮正式构建退出码仍需捕获。
- 实际宿主新增工具暂停→认证API取消测试通过，等待时无correlation，取消不进入connector（包含于/tmp/keeco-connection-host-worker-suite.log）。此处直接调用真实ToolRuntime，未调用或模拟模型，也未访问第三方；不是完整Session首次准入/OS重启验收。同轮2文件共101通过、1失败：既有pre-bootstrap委托测试因peer_local_unavailable在资源权威检查处抛错；正在核对，不能报整组通过。最新接口和hook仍待定向lint、peer/worker回归、浏览器窄屏键盘及最终check。原整体范围保持active。

- 第二十批浏览器实际验收：新增 scripts/acceptance/session-connection-required.ts，真实personal-local宿主/共享SessionPage/认证聚合API/ToolRuntime，独立SQLite、附件、cookie、临时密钥；1440/390/320px截图、重载仍同一request、键盘取消与卡片移除均通过，报告.local/session-connection-required-batch20-final/report.json为passed/cleaned=true、errors=[]。已人工查看320px截图，操作可见且无横向溢出。没有模型或第三方调用，模型目录仅未调用元数据，实际Session成员关联由受信协议夹具建立，不能称首条输入准入或真实模型验收。
- 浏览器第一轮发现验收断言错误：取消后既有tools/commit会持久化notDispatched失败回执，correlation存在不等于执行。已按代码事实验证exact notDispatched=true及outcome=failed，并补宿主测试断言；没有删除审计记录或放宽生产行为。第二轮清理遇到后台文件释放ENOTEMPTY，已清理该轮独立目录，并用rm有限重试及finally报告保留修正验收脚本；第三轮完整成功，原失败日志保留。
- peer/worker回归最初3文件14通过、1失败（/tmp/keeco-connection-wiring-peer-worker.log）。peer-native旧测试仍从identity_accounts查设备owner，新受信本机身份已不在该表；只把测试owner读取改为runtime.owners.current，未改权限或服务。修复后实际peer与新增本机宿主接线3项通过、6项按名称过滤（/tmp/keeco-connection-wiring-verified-host-peer.log）。CLI/PG worker和cloud peer 14项此前通过；不把这些数量合成同一次全绿运行。
- 既有A2 pre-bootstrap委托测试仍失败：LocalPeerDelegation.selfAuthority在peer.authorityNodeId未就绪时抛peer_local_unavailable，发生于本次连接API之外的资源权威fence；相关生产文件有其他并发改动，未为让旧测试通过而绕过检查或回退。该未通过范围及fullcheck保留。API holder的prefer-const lint已修为显式current槽，启动前返回null，未提前借未挂载权限。最新server build明确退出0（/tmp/keeco-connection-wiring-final-build2.log），tools/client types及最后lint/边界收尾中。

- 第二十批继续真实新增路径后发现产品缺口：同一浏览器从会话卡片“连接并继续”进入GenericConnectionDialog，实际begin返回app_missing（/tmp/keeco-connection-browser-dialog.log，isolated cleaned=true），UI只剩重试而无法选择/登记应用。原通过报告仍只证明暂停/重载/取消，不能宣称新增连接成功。现有ProviderAppSelectionDialog已提供受权目录选择/个人登记，准备复用它补GenericConnectionDialog的类型化app_missing/app_choice_required恢复，已有connectionId重授权不得借恢复换应用。额外发现HTTP旧桥接的secret-input只收token但buildCredential还需audience；该原生提供方迁移缺口继续保留，不能编造OAuth app或假凭据绕过。
- 新增通用弹窗选择真实appId后重试的回归已写，正在先跑RED。全量前端检查740文件已出现工作流画布、PluginCombination、AgentWorkbench的旧mock缺useAgentMcpTools、meetingScope、SessionComposerAdapter等多处失败；为集中处理新发现的真实连接阻断已中断（/tmp/keeco-connection-wiring-client-all.log，退出130），不是完整结果，不将未打印失败的文件当作通过。必须后续定向复跑受影响会话和最终全仓check。移动bundle973模块、架构边界及样式门禁通过，最新tools types退出0（verified-types.log），server build退出0（verified-build.log）；不是整体完成。

- 通用弹窗恢复修复：只对服务端类型化app_missing/app_choice_required且未显式绑定appId/connectionId的新连接，读取当前主体的真实provider/apps目录，复用ProviderAppSelectionDialog表单，选择或登记成功后用真实appId重新begin。目录失败显示重试，不当空目录；既有连接重授权不允许借此改应用。测试RED=app-recovery-red.log；首轮3文件27项通过。
- 浏览器后续有效失败=connection-browser-recovery.log：替换整个Modal导致Escape后焦点丢失。Ruling: 应用选择表单增加contentOnly复用点，通用连接流程始终保留同一个basic Modal — 保持共享容量/键盘焦点与原请求上下文 — 成本是异步恢复必须沿原epoch取消，不能让Modal关闭动画冻结的子树继续处理旧目录/保存。新的unmount保存回归先失败（app-unmount-red.log），表单增加卸载代次作废；目录和onConnect均检查父级epoch，关闭或换绑定后迟到结果不能再次begin。
- 抽取表单第一版把状态放到Modal子树，引起关闭后秘密未清与迟到保存回调两项回归，已恢复状态留在共享选择组件、仅复用表单内容，未削弱既有断言；随后3文件30项通过（/tmp/keeco-connection-app-modal-suite.log）。真实浏览器已观察同一弹窗内登记表单、Escape恢复焦点且请求仍pending（recovery-verified报告passed/cleaned=true）；最终epoch修复后再次完整浏览器和7文件相关UI回归进行中，最后结果待更新。
- HTTP服务的app-less秘密输入、audience字段及旧桥接提供方协议仍需按原生提供方迁移继续补，不以显示登记表单宣称连接成功。真实GitHub/飞书/腾讯及模型、新连接后的实际恢复、OS宿主重启、移动连接器、远端agent-run委托交集/企业缓存与完整check仍未完成。第二十批仍是已授权总任务的一部分，目标active。

### 第二十批收尾与下一步

- 最终相关前端 **7文件84项通过**（/tmp/keeco-connection-wiring-ui-verified-suite.log）：会话/调试会话、SessionAccess、连接请求hook、共享连接卡片、通用授权弹窗、应用选择；目录失败/关闭迟到响应、既有连接不换应用、表单卸载不回调均覆盖。最终client types（client-complete-types.log）、完整tools types（tools-complete-types.log）、新增恢复组件/脚本ESLint（app-recovery-lint.log）、架构边界（complete-boundaries.log）、样式（complete-styles.log）均退出0。样式基线未修改，仍较基线减少11项。
- 后端本批原生94项通过，与宿主同轮共101通过/1项既有pre-bootstrap委托失败；新增宿主与修正owner读取的peer定向3项通过/6项过滤，CLI/PG worker与cloud peer14项在此前同轮通过。没有把过滤用例或此前失败算成通过。server最后构建verified-build.log退出0；mobile受信bundle973模块无Node/pg/动态loader。全量前端中断130与此前完整check未通过仍是未完成门禁，未重复启动已知失败的全仓遍历。
- 最后真实浏览器 **.local/session-connection-required-batch20-visual/report.json** passed/cleaned=true、errors=[]（/tmp/keeco-connection-browser-visual.log）。已等待输入框可交互和动画稳定，断言弹窗全部位于320px视口内，并人工查看最终截图：真实应用登记表单与按钮可见，Escape恢复原“连接并继续”焦点，原请求继续pending；刷新同一request，最后键盘取消生成notDispatched失败回执。此前一张截图只截到入场动画背景，已补稳定截图，未把它当最终视觉证据。全程零模型/第三方调用，真实宿主/协议夹具的边界不变。
- 生产代码本批接通：API/local人类交互服务、准备服务及真实connections UI生命周期；worker在实际路由/恢复回调把本scope的preparer封入hold。Web实际登录态下的原生等待、完整Session首次输入准入、worker真实模型、选连接后原调用成功与OS进程重启仍需独立证据。HomeAttentionCard当前只接原questions/approvals，尚未新增连接待办聚合；主会话和调试会话已接同一Dock，不能称所有入口都已验收。
- 下一块优先原生提供方与完整新增闭环：当前 `connectors/{github,gitee,feishu,http-request}`仍用adaptLegacyConnector，旧桥操作范围为空；HTTP secret-input默认只收token但buildCredential需要audience，且引擎对仅凭秘密的连接也强制ProviderApp。必须按现有安全权威处理真实输入声明/app-less认证边界，不造假OAuth客户端或用假凭据掩盖。共享应用缺失恢复已修，后续无需重复实现。
- 所有原整体范围继续保留：移动连接器装配（当前portable只导出peer相关核心，不含新连接/认证/egress）、远端agent-run委托交集/设备证明/企业缓存及写边界、原生提供方/旧桥退役、真实GitHub/飞书/腾讯和模型验收、OS宿主重启、完整check与最终整体验收。没有提交/部署、修改日常运行配置或写日常测试实体；目标active。本批所有测试与浏览器已结束。

## 第二十一批：无需 OAuth 应用的秘密连接（实施中）

上一轮为progress：实际宿主/会话接线及应用缺失恢复已有隔离证据，但HTTP服务仍无法用真实表单完成令牌+audience输入。当前代码核对：secret-input全局仅收token；HTTP buildCredential需要audience；auth引擎/原子commit强制app/external account，连接和attempt列本身允许null。HTTP旧适配器还有DNS公开地址与TLS地址固定保护；不能为了去桥接用原始fetch替代而丢失该边界。

Ruling: 为明确声明applicationRequired=false且仅使用secret-input的提供方允许app-less认证，默认仍要求真实应用；AttemptHandle.app可为null，OAuth/device-code必须拒绝无应用。没有发行方应用/外部账号权威时保留连接appId/externalAccountId=null，不编造OAuth客户端、外部账号或按凭据合并身份；每次新连接独立UUID v7，显式重授权保留原connectionId。现有nullable存储列可承载，不改已执行迁移；原子提交仍严格匹配attempt主体/方法/原app绑定、租约、期限、撤销和revision，app-less只允许两个外键同时为空。若判断错误，风险是弱化原应用归属或静默合并，必须用实际SQLite/PG竞争测试证明。

先为提供方声明secretInput.fields并收齐服务地址和令牌，完成真实SQL/加密存储/重新授权；再继续原生HTTP调用面，把出站审计、动态来源、DNS地址固定和副作用标记统一接入。后者未实现前不能把认证完成称为旧桥退役。当前新增7项实际SQLite认证用例，正在观察RED；其余完整原目标范围不变。

- 第二十一批已实现显式 applicationRequired=false（仅secret-input）及提供方secretInput.fields；HTTP表单声明服务地址+令牌，服务地址复用既有HTTPS/no-userinfo/no-IP解析归一。AttemptHandle/app钩子允许null，OAuth/设备码明确拒绝空应用；没有显式声明的提供方默认仍要求应用。auth engine不为app-less创建应用/外部账号或自动按令牌合并，新建独立ID，重授权保留原ID；历史HTTP真实app绑定继续沿用，不能改为空或换应用。
- 原子commit的attempt与connection app比较改为空值安全比较（SQLite IS / PG IS NOT DISTINCT FROM），只允许secret-input同时为空的两外键；其余应用/外部账号关系检查、租约/期限/撤销/revision/方式控制保持。现有nullable列足够，无迁移改写。实际双存储契约新增成功/并发首次赢家、空/非空绑定双向不匹配、半空/非secret方法拒绝、取消/过期租约/撤销回滚保密钥。
- RED=/tmp/keeco-app-less-auth-red.log（原7项6fail/1pass）；7项实现后全过；扩展5文件91项通过。新增非法字段声明有效RED=registry-red.log（null字段引起原生TypeError），修正为统一注册错误；扩展重开测试首次因同Context重复注册egress失败，属于夹具错误，改用新Context。最终 **6文件96项通过**（/tmp/keeco-app-less-auth-final-suite.log），含实际PG、加密SQLite关闭重开同attempt继续、历史app重授权及provider改为要求app后拒绝完成。重开测试不是OS宿主重启，全部无模型/第三方调用。
- 设置页按provider manifest显式false直接打开GenericConnectionDialog；其他提供方保留真实应用选择。UI有效RED=app-less-ui-red.log（新路径找不到服务地址，14旧用例过），修复后相关 **3文件42项通过**（ui-suite.log）。测试fixture只改新用例声明，不把旧“允许个人app”夹具误当HTTP当前生产声明。共享表单无新样式；本批类型完整兼容已通过client types。
- 真实隔离浏览器新报告 **.local/session-connection-required-batch21-stable/report.json** passed/cleaned=true/errors=[]，1440/390/320卡片、无需应用直接表单、password类型令牌、Escape恢复焦点/原请求pending、刷新同请求、最后键盘取消notDispatched失败回执。已人工查看320截图，表单和两字段、按钮完整在视口内。第一轮失败于输入控件不稳定/脱离DOM（app-less-browser.log，cleaned=true），当时正在格式化及构建触发共享Vite更新；稳定代码下完整复跑通过，未放宽可交互或布局断言。未提交任何测试令牌到外部，也未证明新连接后的原工具成功。
- server build最终退出0（/tmp/keeco-app-less-final-build.log）；完整tools types首轮2项测试fixture类型错误（loopback channel及Principal展开），修正后最终退出0（tools-final-types.log）。client types、相关ESLint、边界及style门禁均退出0；样式基线未改。设计§4.4/§7.3已补无需应用的契约边界，仍为索引当前依据。更多相邻回归和本批收尾检查进行中，完整check与整体目标仍未完成。

- 相邻回归 **5文件106项通过**（/tmp/keeco-app-less-adjacent-suite.log）；移动受信构建退出0、973模块（mobile.log）。完整npm run check本轮已启动（fullcheck.log），lint/边界/样式/完整types已通过，当前进入全量后端测试，结果待记录；不要把定向通过当fullcheck通过。
- 后续路径审视发现另一个待补的共享缺口：resolve-invoke.ts当前本机多候选label仍只用providerId/provider.title（约285/425行），即便有external account也未区分账号；app-less多条HTTP连接同样无法用服务地址区分。后续需用受权、非秘密的真实连接元数据补共享选择与设置展示，不可用伪外部账号解决，也不能把令牌内容交给UI。尚未实施，保留在完整新增/选择闭环验收中。

### 第二十一批恢复点（全量检查仍运行）

- 本批实现、定向验证及浏览器已收尾，原整体目标继续active。当前只有完整check在运行：exec session **45206**，父进程24209，日志 `/tmp/keeco-app-less-fullcheck.log`。lint和完整typecheck通过，后端Vitest已发现 collaboration-entry-plans（19）、session-question-lifecycle（2）、collaboration-context（23）以及workflow-runtime-execution.pg（1）失败；这只是目前打印数量，不是最终结果。不要与其他Vitest并行；恢复后先poll该session并读取最终报告，未结束前不声称完整check通过/完成。失败原因详细栈尚未打印，不能先归因本批或既有问题。前两collaboration测试源码使用tests/helpers/retired-collaboration，不得为测试恢复已退役的生产Collaboration权威。
- 本批其余进程均已结束：server最后build0、tools/client types0、相关lint0、边界/style0、mobile973模块0、核心6文件96passed、相邻5文件106passed、UI3文件42passed、真实browser stable报告passed/cleaned=true。不要把不同轮次相加为一次运行数量。本批修改fixtures的loopback channel和Principal类型后完整typecheck也通过。
- 下一步继续原生HTTP出站，须保留/完善HTTPS来源、DNS所有地址公网核验、固定解析地址拨号+TLS主机验证、响应体上限和取消。当前EgressService仅静态origins+globalfetch；不能直接切exec.fetch导致SSRF或无可用动态audience，也不能通过允许任意origin绕过。HTTP旧适配器尚在adaptLegacyConnector，尚未退役；本批只有认证声明和受约束的app-less存储/UI完成。真实提供方/模型、新连接后原调用恢复、完整Session首次准入、OS重启、移动装配、远端委托/企业权限缓存、同provider多候选可辨认元数据与完整check仍待完成。
- 读码更正：旧http-request.ts本身未调用markEffectStarted；桥向invoke传该回调但不能据此声称HTTP实际发送边界已打标。下一块应在DNS解析/最终授权后实际发送前打标，失败前不能误记写已发生；需测试确认。尚未做该修改。

## 第二十二批：原生 HTTP 出站（实施中）

上一轮为progress。本轮首先poll确认完整check session45206仍真实运行（已进入全量后端，存在失败，最终结果待收）；不启动第二个Vitest。继续原目标原生提供方迁移。

Ruling（待代码/测试证明）：提供方的受信运行定义可声明从受权凭据推导的精确connectionOrigins及宿主出站transport，清单不暴露钩子或凭据。Egress先检查来源，异步准备DNS/有界请求体，再持久prepared审计和最终凭据/授权重验，重新核验动态来源，最后注入凭据并在同步发送边界标记副作用。transport.prepare不能发网络业务请求；send不得在标记与发送之间加入异步准备。HTTP transport固定解析IP，保留TLS servername/Host、HTTPS/no-userinfo/no-IP、全DNS记录公网验证、响应上限、取消；HTTP重定向保持不跟随。默认静态提供方仍走原策略与fetch，不放开任意来源。

先写动态来源/准备后撤权与audience改变/取消/发送标记的回归，待当前全量Vitest结束后观察RED，再实施。随后迁移HTTP原生操作清单与exec.fetch，不再needsSecret/调用旧adapter；旧记录兼容入口是否可删除以实际引用核验为准，不能仅改名宣布桥接全部退役。完整原目标其余未完成项保留。

- 完整check已主动中断以定位持续失败，session45206明确退出130，Vitest父进程25187已不存在。后端部分遍历不是完整结果，前端/最终构建/格式未到达；全仓门禁仍未通过。日志保留fullcheck.log，新增输出失败还包括unified-session-workflow-entry、automation-execution、workflow-interactions、f-joint-failure-evidence、agent-admission-commit、collaboration-native-approvals、runtime-input-crash-processes、cordis-plugin-catalog、collaboration-historical-visibility、agent-server-admission、account-closure、native-graph-build、v61-v100-persistence-business-admin。已开始首个entry-plan错误定向复现取得具体栈；不把其余失败概括为同一原因或声称已修。
- 本轮新增动态egress和public HTTPS transport两份回归，尚未运行/实现；此前只写tests未改生产行为。当前全仓遍历已停止，后续Vitest保持串行。

- 全仓首个错误定向确认：entry-plan PG尝试写入已退役的collaborations表，错误relation does not exist，栈在tests/helpers/retired-collaboration/pg.ts:459。定向2执行1pass/1fail、33按名称过滤（/tmp/keeco-fullcheck-entry-plan-repro.log）。没有恢复生产旧表；其他全仓失败尚未逐项归因。
- 动态egress/public HTTPS transport有效RED为17fail/2pass（dynamic-egress-red.log），新增受信transport.prepare/send与connectionOrigins，异步准备之后重新读授权/凭据与来源，默认静态路径保留；HTTP可选择manual重定向。真实Node请求适配器先验证URL、全DNS记录、请求体上限，再固定IP/TLS servername/强制证书校验/Host，一次性send同步发起，响应有界并随取消销毁请求。对Node请求边界使用确定性事件流测试，不是实际TLS/第三方验收。3文件41项通过。
- 原生HTTP定义有效RED=5项缺工厂（native-http-red.log），已改原生插件的registry.connector注册为2.0.0操作，http.request范围、http.service资源与读/写数据类；调用只走exec.fetch，不再needsSecret/adaptLegacyConnector。旧service.register仍为历史凭据和旧绑定兼容，其他提供方还未迁移，不能称所有旧桥已删除。随后5文件56项通过（native-http-green.log）。
- 新真实加密SQLite auth→invoke契约6项中5pass/1有效fail（native-http-owner-red.log）：DNS/transport准备期间撤销人类owner策略，旧validateCredentialAuthority仅重验agent-run，仍发送成功。正在把最终授权复核扩展至所有主体，不仅agent-run；保留原policyVersion/obligations/expiry/连接revision校验。未完成回归前不宣称此窗口已修复。

- 扩展所有主体重验后6文件94项通过（native-http-owner-suite.log），随后包括原生派发/旧连接授权/新认证等 **10文件258项通过**（native-http-final-suite.log）。直接无凭据公网HTTPS探测未成功：环境DNS将example.com解析到非公网地址，真实transport在DNS边界拒绝（public-https-wire-smoke.log）；没有改白名单、固定外部IP绕过或宣称TLS/真实提供方通过。Node HTTPS选项核对官方Node24 https/http文档，单元测试只证明选项/调用边界。
- 真实宿主浏览器新轮失败并cleaned=true（.local/session-connection-required-batch22/report.json）：session_plugin_adapter_changed。定位ConnectorToolTarget.describeCapability的既有双lane语义冲突保护：HTTP旧adapter仍注册1.0.0，而原生操作2.0.0/新schema，故返回null。此保护正确，不应改为默默选一套，也不能给旧适配器伪标2.0.0绕过。将撤回HTTP提供方的旧运行注册，使原生条目成为唯一操作权威；既有密文不删除，旧记录的可恢复迁移/引用保留须随后单独实现验收，不能把本轮当全部历史兼容完成。当前已追加实际Cordis+target回归，正在观察RED。

- HTTP双注册冲突已由真实Cordis+ConnectorToolTarget回归复现（composition-red.log，describeCapability为null），撤回HTTP旧adapter运行注册、保留既有冲突保护后 **3文件118项通过**（composition-suite.log）。此后真实浏览器 **.local/session-connection-required-batch22-native/report.json** passed/cleaned=true/errors=[]；已人工查看320px表单，原生2.0.0操作进入同一会话等待/认证表单/取消链。
- 浏览器看到新的http.request权限原始标识，属于影响授权决策的信息，不应删除。补provider声明的可读scopeTitles快照，仅作展示，requestedScopes仍是唯一权限标识。前端显示标签但begin仍传repo的行为RED=/tmp/keeco-http-scope-label-red.log（1fail/3pass）；真实SQLite prepare缺scopeTitles RED=scope-metadata-red.log（1fail/6过滤）。已给严格需求schema加可选scopeTitles、服务端按声明生成、共享卡片显示标题并对旧请求回退原标识；旧请求存储无需迁移，后续验证正在进行。
- 已定位历史迁移后续具体缺口：旧connection密文是含owner/connectorId/grantedOperations/credential的封装，新auth同key保存原始凭据；旧ConnectionsService.listAccounts会对所有connection记录强制parseRecord，碰到新形态时抛错，当前HTTP legacyList catch[]可能隐藏旧行。需要权威新索引分类和可恢复、保留原ID/密文的迁移，不可仅跳过全部异常、删除旧密文或直接改旧ID。尚未实施，原整体完成条件继续包含此项。

### 第二十二批验证结果与恢复入口

- 最新构建之后 **13文件285项全部通过**（/tmp/keeco-native-http-verified-suite.log），含实际隔离PG原生派发/同表连接pin、SQLite认证→原生invoke、授权准备后撤权、动态来源改变、Host/TLS/DNS参数、请求/响应上限及取消；没有跳过PG。前端相关 **3文件30项通过**（native-http-final-ui.log），scopeTitles显示与原scope ID提交相互独立。
- 最终真实浏览器 **.local/session-connection-required-batch22-final/report.json** passed/cleaned=true/errors=[]；新增断言验证显示“访问指定服务”且不显示http.request。已人工查看最终320px截图，字段/按钮/权限信息均可见，Escape焦点及原请求pending、重载同请求、取消notDispatched回执保持。仍是实际ToolRuntime的受信协议夹具，无模型/第三方调用，不能说首次Session模型准入或选连接后的真实业务成功。
- server最终build退出0（native-http-delivery-build.log）；完整tools/client types退出0（native-http-verified-types.log/client-types.log）；相关ESLint、边界、style门禁退出0；mobile受信bundle973模块退出0。样式基线未改，未引入Node到portable。新transport测试fixture早先有this.emit/deny Decision多余字段3项类型错误，已修正并完整types通过；不隐藏首轮失败。最后格式和验收脚本lint正在收尾。完整npm run check仍为中断130/已见多组失败，未重跑整仓，不能报全仓通过。
- 本批最终HTTP provider只注册provider/native connector，不注册旧adapter；原生operation版本2.0.0，旧版本绑定明确拒绝，不弱化ConnectorToolTarget的双定义冲突保护。新public-https-transport.ts由Egress的受信transport调用，native connector没有secret权限。旧http-request.ts仍被repository-hosting等待迁移路径复用；全量旧桥/旧凭据入口尚未退役。
- 下一步优先处理已证实的历史记录形态冲突和可恢复迁移（上段具体说明），以及同provider多个连接可辨识的安全元数据；原生GitHub/飞书/Gitee/腾讯、移动装配、远端agent-run授权交集/企业缓存、HomeAttention待办仍缺。不能把HTTP这一提供方的迁移当完整目标完成。
- 真实模型验收已有可复用入口，未尝试调用就不能称缺少配置：已读取scripts/acceptance/README.md的Harness真实验收章节及connected-coding-model.ts前150行。openConnectedCodingModel(dataRoot, modelId?, {maxOutputTokens})通过已有桌面/企业资源网关、计量和只读日常identity DB工作，禁止host vault写入，不复制供应商密钥；helper已识别owner_id与历史账号schema。后续先继续读该helper/既有harness-real-model.ts及可用宿主状态，按现行owner bootstrap构造隔离Session首次输入/模型产出connector工具的验收，不能复制旧device-model-settings-real.mjs里的localDefault身份假设。此处只定位入口，没有真实模型或提供方验收结果。
- 原目标和所有剩余验收范围继续保留，goal active。没有提交、部署、改日常配置/数据；本批公共HTTPS探测没发送凭据，DNS拒绝后未绕过保护。

## 第二十三批：新旧凭据共存的目录边界（实施中）

第二十二批最终格式检查通过（native-http-format-check.log）；验收脚本lint日志为空，当前没有该检查进程，后续收尾重新捕获明确退出码。本轮按superpowers系统调试/TDD继续，确认旧listAccounts扫描全部connection键并强制旧封装解析，新auth写同键原始凭据；v1 GET又catch为空，因而隐藏全部旧条目。

Ruling：以受信宿主已有coreStore.connectionOf为新记录权威，只有同tenant的索引行才将该键交给新目录；不凭payload形状跳过错误、不读取或重写新凭据。未索引旧记录继续严格解析，读取故障在API返回可重试503，不宣称空目录。先用真实隔离SQLite/加密凭据、真实Cordis宿主和Fastify复现新旧并存/错误可见/租户边界；此块只修目录共存，不冒充历史记录迁移或旧桥退役。原ID、密文与引用不动，完整原目标范围保持。

- 新旧目录有效RED：新增真实SQLite/Cordis/Fastify用例3项2fail/1pass（/tmp/keeco-coexistence-red.log）：新原始凭据触发connector_invalid_input，损坏旧记录却被API返回200空目录。按同tenant的权威core索引分类后，4文件65项通过；补充同tenant其他user隔离和payload伪装旧封装不重复显示后，最终 **6文件79项全部通过**（/tmp/keeco-coexistence-final-suite.log）。真实auth secret-input生成新凭据，不调用模型或提供方；旧密文逻辑内容保持，索引目录不输出token。
- 修改范围：ConnectionsOptions接受既有coreStore只读connectionOf能力，ConnectionsHost现有装配直接传入；旧listAccounts先核验UUID及同tenant索引才跳过新权威记录，未索引错误仍严格拒绝。v1列表读取任一路失败返回固定503 connections_unavailable，不返回部分或空成功结果，不泄露错误原文。没有改存储schema、旧ID、密文和引用；没有把共存修复称为旧记录迁移。
- 最终server build退出0（coexistence-final-build.log）；完整tools类型检查退出0（coexistence-types.log）；相关生产文件/新测试/既有验收脚本ESLint退出0（coexistence-lint.log）；架构边界及相关格式检查退出0（coexistence-boundaries.log/format-check.log）。本批无UI变更，没有重新运行浏览器或全仓check；上一轮全仓中断130及所有已记录失败仍未解决。全部本批检查已结束。
- 真实模型入口已实际只读尝试：openConnectedCodingModel('/Users/zhpeng/.keeco-dev', 'sophnet/qwen3.7-max')在目录阶段返回acceptance_connected_account_ambiguous，报告.local/connection-real-model-catalog/report.json（passed=false、realModelCalls=0、dailyIdentityReadOnly=true、cleaned=true）。后续只读SQLite核对identity_account_connections按state聚合为空，当前config/local.yaml的dataRoot确实指向此目录；此处不是多账号歧义，而是零条连接。未创建连接、复制凭据、修改日常库/配置或调用模拟模型。该既有账号连接模型通道当前不具备验收前提；不由此推断所有可能的模型入口均不可用。
- 下一轮仍需完成历史连接迁移：设计要求原connection/<id>密封记录保留，当前原生引擎直接读取该键原始credential。只补索引会导致旧封装被误当新凭据，直接覆盖又失去可恢复原记录；迁移必须先设计/实现受审计的版本、归属和应用/权限映射及原密文恢复路径。尤其HTTP1→2权限不可静默升级，OAuth历史应用/外部账号不能猜造。未实施这些迁移，原始范围仍保留原生GitHub/飞书/Gitee/腾讯、移动连接器、远端运行授权交集/写边界、企业缓存、多连接可辨识标签、HomeAttention连接待办、真实第三方/模型/OS重启与完整check。goal active，本轮未提交/部署。

## 第二十四批：迁移接管前的旧权威退役边界（实施中）

上一轮为progress，原目标保持。继续读旧服务/凭据SQL锁/新refresh、revoke、auth commit后确认：仅将已索引连接从旧目录隐藏，不阻止旧按ID管理和调用；如果迁移保留旧封装，同ID仍可经旧service执行或改写，绕过新status/scopes。先补这一实际安全前提，不能直接写索引宣布迁移完成。

按原授权设计与superpowers TDD推进：新索引同tenant的ID由新权威拥有，旧read/管理写入/最终调用前均拒绝，使用已有connector_operation_updated恢复状态；不按payload形状判别，不移除历史密文。新增真实SQLite+旧确定性连接器的7操作矩阵与身份查询期间接管回归，零模型/外部调用，先观察RED。后续真正迁移提交还须与凭据修改共用SQLite coordinate / PG advisory lock并原子保留原密文和迁移回执，不能用异步复核冒充跨进程原子迁移。所有剩余原范围保留。

- 旧权威退役有效RED：legacy-authority-red.log中8项新增失败、5项原用例通过；覆盖connect保留ID、disconnect、refresh、updateCredential、grantOperations、authorizeUse、invoke，以及owner查询期间接管。加入read前后、管理修改前后、validate及最终adapter调用前的同tenant索引检查，首轮4文件74项通过。随后刷新期间owner变化虽最终拒绝但已调用旧refresh，新增有效RED=legacy-refresh-race-red.log（refreshCount=1），补实际refresh/updateCredential入口检查。晚到refresh结果不能落回旧密文；8文件129项通过（legacy-authority-verified-suite.log），该轮在后续事务复用修改之前，不能当最终证据。
- 真实PG验证发现本批引入的连接池耗尽：凭据modifyRecord持有事务连接后，core.connectionOf再借池连接；两连接并发connect已复现timeout exceeded when trying to connect（legacy-pool-red.log，1fail，独立schema已清理）。没有放大连接池掩盖。CredentialStore修改回调增加仅受信宿主内部的短生命周期数据库reader，PG复用当前client，SQLite复用数据库owner；core.connectionOf可使用该reader，旧修改路径的前后索引检查与刷新重试校验均传递它，回调结束reader失效。内存存储仍无数据库reader，现有单参数回调兼容。修复后2文件16项通过（legacy-pool-green.log），包含实际PG两连接并发；追加reader结束后拒绝使用的双端验证，最后广覆盖进行中。
- 迁移边界继续明确：此处拒绝的是旧入口开始/重新验证/提交时观察到的新权威接管，不声称能撤回已发送的外部请求；真正迁移仍需与credential writer相同锁键及事务。SQLite锁键为credential:<tenant>:connection/<id>；PG事务锁hashtextextended(current_schema() || ':credential:' || <tenant>:connection/<id>,0)。原密文归档/回执/索引原子发布和可恢复回退尚未实现，不能把本批边界修复当数据迁移完成。

- 第一轮事务复用后9文件104项通过（legacy-pool-final-suite.log，实际PG，含核心授权/刷新/撤销提交及credentials旧契约）；完整types、lint/边界、移动973模块bundle通过。继续核对事务调用点发现原ConnectorAuthorityReader只带identity与credential reader，read/validate新增索引查询仍可能另借连接；新增实际PG事务内revalidate并发RED=legacy-authority-reader-red.log，两项invoke均rejected。已给该reader增加database并在API/worker已有ProjectRepositoryClones装配复用实际db，read/validate传给core.connectionOf；未增加旁路连接池或放大池容量。最后构建/广覆盖/类型与lint进行中，以后续结果为准。

### 第二十四批最终证据与后续入口

- 最后server build退出0（/tmp/keeco-legacy-reader-build.log）；**10文件106项全部通过**（/tmp/keeco-legacy-reader-suite.log），包含实际隔离PG核心存储、两连接并发connect/refresh/事务内revalidate、原生派发、仓库克隆服务，以及SQLite新旧目录、7种旧操作接管拒绝、owner等待窗口、迟到刷新不覆盖、reader生命周期。无PG跳过；仓库服务有既有Fastify弃用警告，不影响通过。全部为权限/存储/协议与受控连接器测试，无真实模型或外部提供方验收。
- 完整tools类型检查退出0（legacy-reader-types.log）；12个相关文件ESLint及架构边界退出0（legacy-reader-lint.log/boundaries.log）；相关格式检查退出0（legacy-reader-format-check.log）。移动bundle在数据库reader加入后通过973模块检查（legacy-pool-mobile.log），最终补的是server侧reader类型和API/worker事务装配，无移动运行能力验收声明。所有本批检查已完成，无存活Vitest或构建句柄。
- 当前生产改动为：旧service读取/修改/派发复核新索引权威；CredentialStore修改回调提供仅回调期有效的宿主数据库reader（PG复用client，SQLite复用owner，内存无数据库），ConnectionCoreStore.connectionOf及ConnectorAuthorityReader使用既有事务；API/worker仓库发布reader补数据库字段。没有修改存储schema或执行历史数据迁移，没有删除/改写日常凭据、ID或引用，没有提交/部署。设计第5节补接管与原子迁移约束，索引仍将该设计列为当前依据，不把设计说明当实施证明。
- 下一步必须继续真实迁移实现：原密封记录保留、准确所有者→scope映射、提供方应用/外部账号映射、明确旧操作权限与版本、迁移回执及可恢复撤回，且使用本批定位的同一凭据锁及数据库事务。不能把reauth_required索引直接指向旧封装后当可用凭据，也不能在授权覆盖前丢弃原始密文。HTTP可先按新权限重新授权，但其他提供方及历史OAuth应用不能据此缩减范围。
- 整体仍未完成，保留所有原剩余项：真实模型/提供方/首条Session准入/OS重启、原生GitHub/飞书/Gitee/腾讯及旧桥移除、移动连接装配、远端agent-run委托交集与写边界、企业缓存、多个连接可辨识元数据、HomeAttention连接待办、整仓check及最终整体验收。当前真实模型既有验收通道没有账号连接记录，未因这一局部前提缺失停止独立代码工作；全仓check仍为之前中断130/已见失败，未宣称全仓绿色。goal保持active。

## 第二十五批：保留原密文的迁移原子提交（实施中）

上一轮为progress。本轮从现有设计第5节落实迁移存储，不自动改日常数据。实现选择：保留原connection/<id>行逐字节密文，在同一事务复制到连接域的迁移回执/归档表并建立原ID索引；初始只允许reauth_required或revoked，不把旧权限当作新scope，不变更原操作范围。重新授权成功以后原键可由既有auth commit写入新原生凭据，但归档保留原密文和AAD地址、原所有者、范围映射、原状态、版本及时间。失败时回滚全部归档/索引；重复执行只能识别同归属的已有回执，不重新解释可能已变化的凭据。成功迁移后的恢复不能抹掉后续撤销/重新授权历史，后续仍需恢复入口及治理约束。

原子存储由原ConnectionCoreStore拥有，新增迁移能力端口，不另建连接权威。SQLite复用同credential coordinate键，PG复用同credential advisory事务锁；准备回调在该锁内通过已有数据库reader读取凭据及权威映射，避免第二个池连接。原始密文快照与最终写入再次比较，SQL失败必须撤回归档。先写共享SQLite/PG契约：保留ID/原密文、无新应用/外部账号、空新scope与受限旧操作、UUID v7回执、幂等、跨user拒绝、准备失败、归档后索引插入失败回滚、拒绝active自动升级。测试已写，RED进行中；实际提供方映射和宿主迁移接线仍在此存储块之后，整体范围不缩减。

- 有效RED：legacy-migration-red.log两端均缺migrateLegacyConnection。新增legacy-migration.ts共享规划与SQL语句、ConnectionMigrationStore能力端口，以及两种现有core store的串行/事务实现；PG追加0353_connection_legacy_migrations.sql，SQLite核心域v8，原已执行迁移不动。回执无连接删除级联，原密封行不改。CredentialStore.readRecord可复用已持有的数据库reader，在锁内解析原记录不借新池连接。准备回调目前是受信迁移所有者接口，不接任何HTTP或普通客户端输入。
- 首轮编译遇到SqliteDriverValue含Uint8Array而reader只收文本/数字类型，改为PG写入语句直接走当前client；随后SQLite通过，PG实际发现updated_at不能接text表达式（legacy-migration-green2.log），统一用PG原生clock_timestamp后双端共享契约通过（legacy-migration-contract.log）。覆盖真正SQL触发器在索引INSERT阶段拒绝、确认归档/索引一起回滚；不是靠抛错前短路冒充原子回滚。
- 扩展双端并发重复迁移只执行一次准备、旧writer排队后由新权威拒绝且原密文不变；SQLite实际auth engine重新授权保持原ID、revision 3→4、原操作仅get、新scope明确申请，原密文归档仍逐字节不变，重复迁移不把新原生凭据解释为旧封装。该认证只使用隔离secret-input数据，没有真实外部认证或模型调用。
- 补充有效RED：PG存储schema与credential search_path不一致（legacy-migration-scope-red.log）；无应用OAuth迁移竟可插索引（legacy-migration-app-red.log）；同tenant他人个人应用竟可绑定（legacy-migration-owner-red.log）。修复为迁移事务先校验current_schema、仅secret-input允许空app、个人app必须匹配明确owner种类/ID，仍校验provider/tenant/status及外部账号应用关系。已撤销记录仍为revoked，不恢复旧令牌。
- 最新server build退出0（legacy-migration-delivery-build.log）；**9文件108项通过**（legacy-migration-delivery-suite.log，实际PG无skip）。最后增加同owner已有应用可迁移的正例，双端契约正在最后复跑；完整tools types和相关ESLint/架构边界退出0（legacy-migration-final-types.log/final-lint.log/final-boundaries.log）；移动973模块bundle退出0（legacy-migration-mobile.log）。最终格式与契约结果待下一条收尾。
- 尚未实现的下一层必须保留：提供方原记录解析、当前身份权威证明/映射及宿主迁移入口，成功迁移后的受控恢复与后续撤销/引用检查。当前原子存储只接受已存在且验证关系的应用/外部账号；飞书旧应用密钥迁成个人app仍需同事务创建方案，不能猜造外部账号，也不能先建孤立app后声称全部迁移原子。归档保留了旧accountLabel，但原生目录/候选标签仍未读取该信息，接用户入口前需补可辨识元数据。没有对日常连接调用迁移方法，只有隔离测试执行；不能把存储契约通过当历史数据或所有提供方已迁完。整体goal仍active，原剩余项及fullcheck未通过继续保留。

### 第二十五批收尾

- 最后正反应用归属、缺应用OAuth、已撤销保留、并发/排队writer及重新授权验证的双端契约 **2文件2项通过**（/tmp/keeco-legacy-migration-last-contract.log），每个用例运行共享完整契约；这是9文件108项回归后的新增断言复验，不累加数量。最终相关格式检查退出0（legacy-migration-format-check.log）。本批全部检查已结束，未留下运行中的测试/构建。
- 最后调用点核对：apps/packages只有core两个实现和能力端口声明，没有生产调用migrateLegacyConnection。下一轮须从真实身份/旧封装读取与映射服务继续，测试使用的受信prepare回调不能当生产迁移实现。原密文留在原键并另有归档；原子SQL和应用/数据库作用域防错已验证，不等于成功迁移后自动回退已实现。设计第5节已补回执表和重新授权保留归档的规则；原设计仍为当前依据，未新增另一份计划权威。未提交/部署、未对日常连接执行数据迁移；整体目标与全部剩余验收保持active。

## 第二十六批：迁移生产接线与无应用重授权管理边界（实施中）

上一轮为progress。继续核对实际API发现阻断：ConnectionAuthService.begin已允许显式applicationRequired=false的secret-input重授权，ConnectionManagementGate.authorizeBegin却仍无条件拒绝row.providerAppId=null；此前实际认证引擎测试不证明真实HTTP重授权可用。先补真实宿主/管理门/路由回归，给管理门接实时provider registry，仅对明确声明无需应用、方法匹配且row.providerId匹配的连接放行到原有统一授权判定，不省略归属/策略检查，不允许显式appId改变空绑定。没有应用的OAuth或要求应用的提供方继续拒绝。之后再推进旧记录/当前主体证明及提供方映射服务；整体迁移与全部原范围保持。

- 真实SQLite+ConnectionsHost+Fastify路由有效RED：`/tmp/keeco-appless-management-red.log` 两项失败（正常重授权403、策略拒绝未进入授权端口），16项旧用例通过。门层当前提供方生命周期/持久行归属RED为`appless-gate-red.log`，1fail/31pass。管理门新增可选实时registry，宿主传入实际registry；仅明确applicationRequired=false且提供方支持secret-input、持久连接authMethod为secret-input允许空app继续统一授权。提供方不匹配、显式更换应用、缺registry/缺provider/默认要求app/要求app/无应用OAuth仍拒绝，不改原应用归属校验。
- 修复后实际POST attempts→continue保持原connectionId、null app/external account、凭据revision 1→2及仅get的旧操作范围；策略拒绝时凭据和revision不变。门层验证按持久行的另一user判定拒绝、提供方卸载后不继续授权。初轮2文件50项通过（appless-management-green.log），均为存储/授权/协议测试，没有外部提供方或模型调用。
- 扩展相邻回归首轮7文件120pass/1fail（appless-management-suite.log）：旧`connections-app-owner-migration.test.ts`把最新schema版本写死为5，而此前迁移已为8。没有调整生产迁移或降低版本；测试改为真正关闭/重开隔离数据库后核验版本不变、原应用/连接完整保留，并继续验证只认识v1的旧运行时被拒绝。最终 **7文件121项通过**（/tmp/keeco-appless-management-final-suite.log），含实际隔离PG迁移，无skip。
- server build退出0（appless-management-build.log）；架构边界退出0（appless-management-boundaries.log）；移动受信bundle973模块通过（appless-management-mobile.log），无Node/pg/动态加载泄漏。最终5文件ESLint、格式检查退出0（appless-management-final-lint.log/format.log）；完整tools类型检查最终结果待下一条记录。未改前端，无本批浏览器验收；HTTP测试使用Fastify注入实际路由，不能说真实外部认证已通过。
- 本批只完成了迁移前提中的无应用重新授权管理阻断。生产`migrateLegacyConnection`入口/提供方映射仍未实施，不能把HTTP新记录重新授权当历史记录已经迁移。下一块需复用`connectors.ts`的旧封装解析/显式legacyOwner映射，当前人类Principal与权威resolveOwnerId/resolveAccountId核对，并让身份查询复用迁移事务reader；现有API/worker的resolveAccountId闭包使用pool、本机resolveOwnerId闭包使用database，不能直接在持有PG事务锁时调用第二次池查询。还须明确HTTP get/post版本映射、组织可见记录不得静默转个人、OAuth应用与外部账号映射、撤回治理及可辨识label。原整体所有剩余项保留，goal仍active。全仓check仍未通过（上一轮中断130及已列失败），本批未重跑完整check；未提交、部署或迁移日常数据。
- 收尾：完整tools类型检查退出0（/tmp/keeco-appless-management-final-types.log）。本批所有构建/测试/检查句柄已关闭；没有存活的本批Vitest。下一轮从生产迁移接线继续，不重复本批已通过的管理门修复。

## 第二十七批：显式历史连接迁移生产入口（实施中）

上一轮为progress。本批落实生产迁移服务及显式POST管理入口，使用当前人类Principal而非请求体owner；迁移前统一授权，凭据同锁准备期复核身份和原密封记录归属。HTTP原生2.0仅映射原get/post子集，初始空scope/reauth_required（旧revoked保持revoked），原ID/密文/引用不改；不通过GET或启动自动改日常数据。当前组织记录和OAuth应用映射不能套HTTP，明确拒绝并保持原数据，后续继续完整范围。身份读取须复用迁移reader，避免PG池耗尽；旧记录解析沿用已有兼容入口，不另建旧记录权威。生产路由只接ID，无密文/owner/prepare回调输入。先补实际HTTP+SQLite回归及拒绝矩阵，再实现并补实际PG的事务读取验证。

- 有效路由RED为`/tmp/keeco-migration-route-red.log`，9fail/18pass（新入口404）。新增`LegacyConnectionMigrationService`、ConnectionsHost生产装配与`POST /api/v1/connections/:id/migrate`，仅接受ID/无请求体。沿用旧封装解析，只在真实当前身份等于原owner或受信legacyOwner映射时建立索引；HTTP原生2.0提供方/连接器必须在场，旧操作只能get/post。新索引空scope、reauth_required，原revoked保持；不把旧credential直接当原生凭据执行，不重写ID。HTTP响应仅ID/状态，不返回scope、归档或秘密。首轮正例失败是fixture错误地用“增加授权”收窄权限，改为旧connect原生operations=['get']；生产没有放宽权限断言。
- 新增实际PG身份读取RED为`migration-identity-red.log`（缺readResourceUserAccount）。从现有readResourceIdentity原样提取user→account SQL为只读事务接口，保留active account/user、linked成员、有效tenant及SSO边界；readResourceIdentity也调用同一函数。API/worker连接resolveAccountId及桌面resolveOwnerId在收到reader时使用该reader，不另借池连接。实际双连接PG中创建了真实账号，持有两个client查询身份、两条连接同时进入迁移回调，迁移均完成；账号停用后重复迁移拒绝。
- 首轮PG又复现旧connect身份查询借池死锁（`migration-service-green.log`，timeout exceeded when trying to connect，栈subjectId→凭据修改回调）。没有放大池或串行化测试掩盖：旧connect/disconnect/refresh/updateCredential/grantOperations及invoke刷新校验把已有凭据reader传到身份解析；已有外部ConnectorAuthorityReader继续沿用其显式身份读取。PG并发旧connect及迁移随后通过；没有外部提供方/模型调用。
- 回执归属有效RED：`migration-receipt-owner-red.log`，同内部scope但更换owner时错误返回旧回执。LegacyConnectionScope新增受信可选owner，生产服务总是传当前owner；核心存储在首次计划及重复回执同时核对owner种类/ID。已有低层受信prepare契约兼容，但不能用低层函数替代生产身份验证。错误状态RED=`migration-status-red.log`（2fail/30pass），补源记录不存在404、已迁移归属冲突409，不把永久冲突伪报稍后重试。SQL/依赖未知故障仍固定503且不泄密。
- SQLite真实路由额外覆盖：锁内身份失效拒绝、未知旧账号映射拒绝、显式映射后旧revoked保持、请求体owner/权限注入400、错owner/组织/提供方/操作/ID/策略/身份/卸载八类拒绝不写索引/归档，归档逐字节保留、迁移后reauth同ID revision1→2/仅get、之后重复迁移不重新解释新原生凭据。
- 新`connections-legacy-migration-api.pg.test.ts`通过真实buildApp Web装配、真实注册/登录Cookie、实际隔离PG/加密凭据验证同一闭环：未登录401、另一账号不能接管、本人迁移→reauth_required→重新授权active2/仅get、原密封记录保留到授权提交、归档持续存在。`/tmp/keeco-migration-web-api.log` 1文件1pass。是实际服务端HTTP注入与存储验证，不是浏览器或外部认证/模型验收。
- 相邻`account-resource-authority.pg.test.ts`先因transaction_timeout=0拒绝启动，使用现有boundedTestDatabase修正隔离配置；再遇到modelhub_unauthorized403（测试未带管理凭据及audience选择）、旧name对象400，以及无显式企业模型grant时available为空。夹具改用真实管理会话、management audience、当前标量name和真实user grant；增加无grant时不可用断言，未弱化生产鉴权。最终单文件通过（migration-identity-adjacent-grants.log）。这些只测试模型目录授权，零模型调用。此前13文件中195pass/1fail为此夹具，最终14文件完整定向回归正在运行，不能把此前轮次相加。
- 最终server build已退出0（migration-service-delivery-build.log）；边界检查通过（migration-service-boundaries.log，既有platform-node YAML基线提示保留）；移动973模块bundle通过（migration-service-mobile.log）。全量tools类型、16文件lint/format此前均0，新增Web API测试后的最终types/lint/format待收尾。无本批UI改动/浏览器验收；设计§6追加显式迁移路由和owner回执核验，索引当前依据未变。没有执行日常迁移、改配置、提交或部署；所有样例均隔离目录/schema清理。
- 原目标仍active：本批只接通HTTP个人历史记录映射与生产管理入口。组织共享及OAuth各提供方迁移/应用创建、成功迁移受控恢复、可辨识label与客户端入口、原生GitHub/Gitee/飞书/腾讯/桥退役、真实模型/提供方/首条Session准入与重启、移动运行装配、远端委托与企业缓存、HomeAttention待办及全仓check继续保留。全仓check仍未通过，不能将定向回归当整体完成。

### 第二十七批收尾

- 最终 **14文件197项全部通过**（/tmp/keeco-migration-service-delivery-suite.log），包含实际隔离PG、完整Web buildApp装配、账号资源与成员撤销边界、SQLite路由、核心存储/授权/原生与旧入口。无PG skip；两份Web装配测试有既有Fastify maxParamLength弃用警告。新增Web API夹具后的完整tools类型检查退出0（migration-service-delivery-types.log）；新增两文件ESLint及格式退出0（migration-service-additional-lint.log/additional-format.log），其余16文件检查结果见上。没有本批未结束的构建/测试句柄。
- 下一轮从客户端入口之前的可辨识元数据继续：当前归档已保存原accountLabel，但原生list/candidate没有读取它，同提供方多条连接仍可能难以区分；新HTTP连接的真实非秘密audience也应有明确展示来源，不能通过提前读取密钥或伪外部账号解决。用户触发迁移的UI应使用本批显式POST并接共享重新授权流程，保留等待/失败/返回上下文，需读取product-first-frontend并做隔离浏览器验收。未做本批之外的前端改动，未缩减原目标。其他提供方原生化、完整历史迁移/恢复和全部整体验收继续推进。

## 第二十八批：连接标签与客户端迁移路径（实施中）

上一轮为progress。本批已读product-first-frontend及标准骨架。当前实际页面用connectionId/status判定新行，但旧ConnectionView也有这两个字段，可能访问缺失enabledOperations；旧HTTP运行入口已退役，页面“仍按原方式工作”的保证失实。先补持久非秘密displayLabel：认证提交与凭据/索引原子发布，HTTP仅规范化audience origin，OAuth账号使用认证阶段取得的label，迁移沿用accountLabel；准备/候选阶段不读秘密。新增SQLite/PG迁移，旧有应用账号/迁移回执的已知非秘密标签可回填，不解密猜标签。随后修正实际旧行分类、接显式迁移→共享重新授权、状态/失败与键盘焦点恢复；隔离浏览器验收前不得宣称用户路径已完成。所有原整体剩余项保持。

- 标签有效RED：真实SQLite目录/prepare缺label为`/tmp/keeco-connection-label-red.log`（2fail/31pass），SQLite/PG原子提交缺label为`connection-label-commit-red.log`（2fail/17pass）。新增可选displayLabel索引/视图、SQLite v9与PG0354，认证提交同步写入，HTTP从最终规范化credential的audience提取origin，外部账号用认证label；控制字符/空/超长label在发布前拒绝。prepare/list只读索引，新增测试将credential.readRecord设为拒绝仍能产生候选标签。初轮3文件52项通过（connection-label-green.log）。
- 实际旧行前端RED：`connection-migration-ui-red.log` 3fail/14pass（旧行误分类、标签不显示、失实状态）。共享connectionRows按连接schema（strip附加目录元数据）分类，Profile按实际accountLabel/connectorId显示旧行；仅当前支持的个人HTTP提供显式迁移→同ID共享重新授权。网络失败原位可重试，组织/已撤销记录不提供个人迁移，重新授权只请求已启用操作所需范围并保留既有grant；此前设置固定requestedScopes=[]的阻断已修复，范围可读标题由共享弹窗展示，会话也传原需求scopeTitles。4项旧测试此前断言空scope，按其真实fixture的repo范围修正，最终4文件42项通过（connection-label-final-ui.log），无模型调用。
- SQLite v1升级验证已知外部账号label回填；新PG0353→0354分阶段验证归档label优先、匹配外部账号、错provider及无依据保留缺失、身份和凭据元数据/内容不变、重复启动稳定。首次PG夹具误用appId而非providerAppId导致NOT NULL失败，修正夹具后连同双端授权提交为4文件25项通过（connection-label-migration-green.log）。未改历史迁移、未执行日常数据迁移。
- 实际浏览器首轮失败在resize后的动画中间态截图（390px弹窗尚在过渡）；关闭截图动画并等待真实可见几何后重新验收，未改共享弹窗尺寸。`.local/connection-migration-ui-batch28-retry/report.json` passed/cleaned=true/errors=[]：一次真实网络中断后原位重试、原ID/旧密文保持、迁移后Escape焦点恢复、刷新仍需授权、实际secret-input提交后revision2/仅get/http.request/地址origin标签、原归档仍在、再次刷新保持。已查看320px表单/完成截图；外部服务/模型调用均0，不证明令牌被第三方接受。按钮按列表行轻操作/危险确认角色调整后最终浏览器复验正在进行。
- 本批相关CSS用当前颜色/字号/字重/间距/圆角token替换旧硬编码，style门禁通过且报告较基线减少36项，未更新全局基线；没有页面级ant覆盖。client完整types最终0（connection-label-client-types-final.log），tools完整types此前0（connection-label-tools-types.log），前端/脚本测试lint0；后端lint首轮no-control-regex，改为同语义charCodeAt检查，最后构建0（connection-label-delivery-build.log）。最终广回归、后端lint、tools新增测试复验及双浏览器正在收尾。
- 新入口`scripts/acceptance/connection-migration-ui.ts`与验收README同步，使用独立SQLite/附件/cookie/临时密钥并清理。设计§5补非秘密标签原子发布/只读目录规则；仍同一当前依据。原整体范围全部保留：其他提供方原生化/旧桥退役、组织/OAuth完整迁移及受控恢复、同audience多凭据重名区分（本批只提供真实地址/账号名称，不伪称全场景唯一）、真实模型与提供方/首条Session/OS重启/在线Web及移动运行装配、远端授权交集/企业缓存、HomeAttention待办及fullcheck。未提交、部署、修改日常配置；goal active。

### 第二十八批收尾

- 最终 **14文件183项全部通过**（`/tmp/keeco-connection-label-verified-suite.log`），实际隔离PG未跳过。前一轮182pass/1fail为旧resolve测试断言provider ID `github`，现无label时按真实提供方标题回退`GitHub`；仅调整该期望，不降低多连接选择/授权断言。新增真实认证账号label与三类非法label拒绝、双端重授权label更新/取消不变覆盖已包括。
- 最终共享前端 **4文件42项通过**（connection-label-final-ui.log）。`.local/connection-migration-ui-batch28-final/report.json` 与 `.local/session-connection-required-batch28/report.json` 均 passed/cleaned=true/errors=[]；已查看最终320px迁移表单和连接成功页面，字段、权限、动作完整。会话原请求等待、重载及取消notDispatched回执仍通过；这是受信工具协议夹具，不是实际模型驱动的首次输入/原操作成功。
- 最后server build0（connection-label-delivery-build.log）、完整tools types0（connection-label-delivery-types.log）、client types0（client-types-final.log）、相关最终lint0（final-lint.log）、格式检查0（format-check.log）、边界0（boundaries.log）、移动受信bundle973模块0（mobile.log）。style基线未改、检查通过。本批所有构建/测试/浏览器句柄已结束。
- 再核对当前代码确认下一批缺口：`connectors/github/provider.ts`、`gitee/provider.ts`、`feishu/provider.ts`仍用adaptLegacyConnector，腾讯入口仍转旧插件；首页`HomeAttentionCard`/homeDashboardData只含question/approval/failure/schedule，session-attention路由在items为空时直接跳过，会话连接请求另由runs.ts的session aggregate提供。需复用现有运行所有者/会话可见性与shared SessionConnectionRequiredCard，不能用首页客户端扫全历史或另建请求权威。尚未开始此层修改；这些是代码核对事实，不是新的已完成项。
- 全仓`npm run check`仍未通过，原记录的中断130和未解决失败保持，本批未重跑全仓；真实模型/第三方及其余原目标验收保持未完成。未提交、发布、改日常配置或主动迁移日常连接。goal active，下一轮先重读本记录继续。

## 第二十九批：首页连接待办与统一请求权威（实施中）

上一轮为progress，原目标不变。本批继续superpowers TDD及已加载product-first-frontend。代码证实HomeAttentionCard/homeDashboardData无连接类型；session-attention在items为空时跳过，虽存储会筛选running根任务但没有读取原连接请求。拟给该已授权聚合接现有ConnectorConnectionInteractions.listSession，使用与运行路由相同的ExecutionPrincipal和当前actor复核，首页使用共享SessionConnectionRequiredCard及原respond端点；保持原run/call/requestDigest/revision，不创建另一份待办或授权账本。候选过滤不得下载全历史或依赖客户端遍历全部会话，调用准备仍不读秘密。验收包括仅连接请求、权限/撤销/历史边界、失败重试、同原调用取消/继续、隔离SQLite/PG及窄屏浏览器；不把无模型交互夹具称真实模型/第三方调用通过。无本次设计图。原其他提供方、迁移恢复、移动/远端和fullcheck范围继续保留。

- 有效RED：首页数据转换忽略connections（home-connection-data-red.log，1fail/5pass），卡片无connection类型（card-red.log，1fail/6pass），真实SQLite的仅连接会话被丢弃（route-red.log，1fail/5pass）。首个路由夹具误用DispatchClaim.runId，修正为run.id后才得到上述有效RED。session-attention现在以现有ConnectorConnectionInteractions.listSession读取连接请求，空items不再丢弃有效连接；pending/selected且未过期才返回，故障计入failed，结束/撤销/无权限不冒充可操作项。没有新增请求账本或写接口。
- 本机装配沿用既有RunRoutes principalOf；Web按已有服务端resourceActors与可见会话成员生成httpExecutionPrincipal，保留原accountAuthentication，由请求权威的actorActive/readResourceIdentity再次验证实际资源user。实际run答复路由原有resolveRequestResourceActor会按agent_runs目标解析同一账号成员，不需要用户切换身份。SQLite测试覆盖客户端显式sessionIds不能增加resourceActors、服务端关联主体与原proof保留、读取期间成员撤销丢弃；此类测试证明路由契约，不能宣称线上Web/跨设备已验收。
- 原生子任务筛选有效RED=home-connection-child-red.log，只有running child时会话缺席。attentionSessionsSql候选包含会话内所有running运行，依然分页且受membership/tenant/workspace过滤；是否可读/可答由原ConnectorConnectionInteractions复核，不以候选行授予权限。SQLite与PG真实存储筛选2文件7项通过（child-green.log），child仅为筛选夹具；真实根/子请求权限与答复由后续native-dispatch回归覆盖。
- 前端HomeTodo携带原ConnectionInteractionView，HomeAttentionCard复用SessionConnectionRequiredCard及既有respondConnectionRequest端点；原run/request/digest/revision完整提交，读取/提交失败不作成功反馈，保留选择可重试，来源链接回原会话，不伪造消息item定位。没有新增CSS或重复授权表单。
- 相邻HomeOverview测试在周末复现恢复跨周homeDay但周导航仍以今天计算的上下文错误。默认周起点改用已恢复日期；测试的“今天”后再次选择两天后日期也需在周末先翻至可见下一周，保留所有原交互断言。前一轮25pass/1fail、后一轮29pass/1fail均记录在ui-green.log/ui-final.log；最终 **5文件30项通过**（home-connection-delivery-ui.log），含原首页问答/审批/日期与共享会话卡片，无模型调用。
- 最终后端 **7文件132项通过**（home-connection-backend-suite.log），实际隔离PG未skip，含session attention双端、原生connector派发/根子请求、运行授权、受信peer会话权限；不把这些定向结果当全仓通过。
- 真实隔离宿主浏览器`.local/home-connection-required-batch29-final/report.json` passed/cleaned=true/errors=[]：首页聚合发现原请求，1440/390/320px卡片与操作可见，共享secret-form权限可读、Escape焦点恢复且原调用pending、刷新同ID、来源进入原Session再返回、一次答复网络中断保持pending可重试、最终键盘取消持久dismissed并只有notDispatched失败回执。已查看1440px首页、320px首页/授权表单截图。首次浏览器也通过但出现两条恢复扫描暂不可用日志；最终轮未出现，未将首轮日志删除或据此声称恢复扫描全量通过。入口`scripts/acceptance/session-connection-required.ts --home`及README已更新。
- server构建0（home-connection-final-build.log）；client types0（final-client-types.log）；tools首轮新增Fastify onRequest夹具参数隐式any，显式FastifyRequest后完整types0（delivery-types.log）；14个相关文件lint0（lint.log）、架构与style检查0（boundaries/style.log）、移动973模块bundle0（mobile.log）。样式基线未改。最终格式收尾待下一条。
- 本批只完成首页本机路径及共享API/存储接线。真实第三方/模型、连接后原操作真实成功、首次Session准入、OS重启、线上Web/跨设备/移动仍未验收；其他提供方原生化和旧桥退役、完整组织/OAuth迁移及受控恢复、远端agent-run交集/企业缓存、同audience重名管理及全仓check仍保持原范围。未提交/发布/改日常配置或向共享库写测试实体，goal active。

### 第二十九批收尾

- 最后相关格式检查退出0（`/tmp/keeco-home-connection-format-check.log`）；全部本批构建、测试、类型、lint和浏览器句柄已结束。没有全仓check通过结论，原全仓中断130/失败清单仍待解决；所有原范围保持，goal active。
- 下一块继续提供方原生化：GitHub/Gitee的repository-hosting仍经adaptLegacyConnector，飞书calendar与腾讯旧插件也未退役。应从真实操作列表、scope/effect/resource声明、AuthorizedFetch出站与凭据不可见边界开始，不以换一个包装名称当原生化；既有应用/外部账号/连接ID/密文的可恢复迁移与旧绑定版本拒绝需同时规划，不能为了去桥先删除历史入口和数据。继续前重读本记录与当前源文件，保存其他智能体并发改动。

## 第三十批：仓库提供方原生化前的身份核验（实施中）

继续用户原话要求“基于superpowers，帮我看看…2026-10-30-identity-connector-plugin-design.md…目前我们的代码对于这部分的实现完成情况，然后帮我完成好相关部分”。无本批设计图。重读代码发现仓库旧适配器已包含推送、合入、拉取请求、持久克隆及恢复，不能按早期三种只读操作直接替换或删除。后续原生化必须保留这些能力的受信宿主授权边界，明确操作版本、范围和外部写结果，HTTP操作走AuthorizedFetch；不能换包装名称当桥已退役。

本批先修复已确认的认证缺口：GitHub/Gitee accountInfo在缺少有效数字ID时退回login，导致可变登录名成为外部身份权威。验收：正常正整数ID保持稳定subject，登录名变化不换主体；缺失、零、负数、精度丢失、类型错误及非对象响应均拒绝，不回显提供方秘密；实际认证提交失败不得创建连接/覆盖旧凭据。使用隔离协议/存储测试，不使用模拟模型、不声称真实外部认证验收。历史已持久化subject不自动改写；完整提供方迁移、旧桥退役、恢复及全部原剩余项继续保留。无日常数据迁移、配置修改、提交或部署。

- 顺着认证提交发现另一实际缺口：显式reauth可将不同externalAccountId写入原连接，继承原操作范围。新增提供方真实hooks+Egress+SQLite认证测试，以及SQLite/PG共用原子提交契约；有效RED为`/tmp/keeco-repository-identity-red.log`，3文件22fail/29pass，包含两端实际提交账号替换成功。第一轮身份坏响应失败会提前结束串行的第二个账号替换断言，原子提交契约已独立证明替换缺口；后续需独立复验上层替换拒绝。
- GitHub/Gitee只接受正的安全整数ID，不再退回login；认证流程要求已有非空externalAccountId与本次核验一致，原子UPDATE增加同样绑定条件，避免只依赖预读。原本无外部账号的受控迁移允许首次建立已验证绑定，不改变app绑定和revision CAS。已有错误subject保留、不静默纠正。server build已退出0（repository-identity-build.log），相邻认证/刷新/迁移测试和完整tools类型检查进行中。
- 官方资料核对：GitHub用户REST示例提供独立数字id和login（https://docs.github.com/en/rest/users/users?apiVersion=2026-03-10）；Gitee官方swagger_doc.json本轮工具无法读取，未拿第三方摘要当已验证协议。实现对Gitee沿用当前代码已有数字ID契约，仅去除不安全回退，不声称新协议或真实远端已验收。

- 首轮9文件144pass/1fail（repository-identity-suite.log）暴露早期HTTP应用绑定连接的令牌伪主体兼容问题：替换token会另建external account。没有放宽GitHub/Gitee身份检查；仅对明确applicationRequired=false、无accountInfo且secret-input的历史连接保留原externalAccountId，不按新token改旧引用。补实际SQLite断言续期保持应用/外部引用、外部账号行不增加。HTTP显式app新连接仍存在旧伪主体路径，后续须受控收敛，不能声称该历史机制已经全部退役。
- 修复后最终 **13文件170项全部通过**（`/tmp/keeco-repository-identity-final-suite.log`），包含实际隔离PG、SQLite、真实Web装配迁移、原生auth engine+provider hooks+受限egress、同ID改名续期、无ID拒绝、新账号替换拒绝、两端原子回滚、刷新及撤销。PG未跳过；既有Fastify弃用警告仍在。外部HTTP仅协议夹具、无模型调用，不作真实第三方验收结论。
- server最后build0（build2.log）；完整tools类型0（final-types.log）；7文件ESLint0（lint.log）；架构边界0（boundaries.log）；移动受信bundle973模块0（mobile.log）；最终相关格式0（format-check.log），以上文件前缀均`/tmp/keeco-repository-identity-`。整仓`npm run check`已重跑（fullcheck.log），lint及边界/style已通过，当前在完整类型检查，最终结果待补。未改样式基线或清除并发改动。
- 下一步原生仓库调用需要实际host能力契约：当前GitHub/Gitee桥没有authorityOf，而create-pull、clone及push等要求包含owner、connectionId、lifetime、事务reader复用的revalidate。普通HTTP读操作可复用协议解析并改走AuthorizedFetch，但不能塞虚假凭据调用旧adapter，也不能去掉这些写/本机操作的授权。实际App/local-entry仍挂载旧仓库host ports；旧桥退役及完整迁移仍未实施。本批只完成认证身份绑定修复，所有原剩余项与goal active保持。

### 第三十批整仓检查进度（尚在运行）

- `npm run check` 的整仓lint（仅既有warnings）、架构/style及完整server/tools/client类型已通过，当前在全量后端Vitest。日志`/tmp/keeco-repository-identity-fullcheck.log`；本任务exec会话92256仍运行，续轮先收取结果，不能同时另启Vitest或把未完成检查写成通过。此处状态是进度快照，后续须补实际退出和完整失败列表。
- 当前已报告：`session-question-lifecycle.test.ts` 2fail（memory/PG stop-and-continue旧epoch问题），`collaboration-context.test.ts` 23fail，`workflow-runtime-execution.pg.test.ts` 1fail，`unified-session-workflow-entry.pg.test.ts` 1fail。未逐项定位，不武断归因为本次或并发改动；不能恢复已退役Collaboration业务权威来让旧夹具通过。前端全量测试、最终全仓build/format尚未到达。
- 本批其他构建/定向测试/检查均已结束。不要重新跑已通过的13文件170项，除非代码变化或新失败要求；先完成当前fullcheck收尾，再推进原生提供方、完整可恢复迁移及原全部剩余范围。没有向日常共享库写测试实体，没有提交或部署。

## 第三十一批：仓库原生协议入口（实施中）

沿用原用户完整要求与设计第12–14节，无本批设计图。原生仓库条目使用github-repository/gitee-repository，与当前明确兼容的github/gitee旧桥区分，避免同一capability ID同时拥有旧1.0与新范围语义。最终仍须迁移所有操作并退役旧桥，不能把并存当最终成果。当前先接仓库列表、详情、分支的AuthorizedFetch协议：不读secret、不接受任意URL、固定提供方来源、严格输入和响应解析、显式repo/projects范围、取消/错误/分页及旧版本拒绝。协议解析应与既有仓库实现复用，不复制另一套仓库业务。

完整验收还包含原生实际调用服务的缺scope/撤销/卸载拒绝与出站审计；旧克隆/推送/合并/恢复能力暂保留，后续受信宿主授权含事务reader复用和持久任务生命周期，不能简单使用会在invoke返回后被abort的ConnectorExec.signal来维持后台克隆。不会以删操作、虚假凭据、跳过复核或改变历史ID/绑定来去桥。先写新增测试；现有fullcheck会话92256仍在运行，避免并行Vitest，生产实现等有效RED后进行。

- 已新增`tests/repository-native-connector.test.ts`：真实Cordis/ConnectionsHost挂载提供方后查找原生仓库条目，固定目标/输出脱敏/分页/分支/非法输入/取消前后/302及认证限流故障/坏响应；仅远端HTTP响应是协议夹具，无模型。当前只写测试并格式化，还未执行RED，原生生产代码未修改。下一步需先运行此文件确认因缺入口失败，再抽取旧repository-hosting的共享只读协议并接入不读secret的原生仓库条目，最后验证真实InvocationService范围/审计/撤销及注册生命周期。不能把未跑测试当已交付能力。
- 本轮对fullcheck会话92256多次实际poll均返回仍运行，属于verified wait，没有因观察等待而重启测试。最新日志快照已见29文件106项失败，尚非最终数量：session-question-lifecycle(2)、collaboration-context(23)、workflow-runtime-execution.pg(1)、unified-session-workflow-entry.pg(1)、automation-execution.pg(1)、workflow-interactions.pg(1)、f-joint-failure-evidence(2)、agent-admission-commit(1)、collaboration-native-approvals(8)、runtime-input-crash-processes.pg(2)、cordis-plugin-catalog.pg(1)、collaboration-historical-visibility.pg(7)、agent-server-admission(1)、account-closure.pg(8)、native-graph-build(2)、v61-v100-persistence-business-admin(1)、api-collaboration-legacy.pg(6)、knowledge(1)、plugin-runtime-trial.pg(2)、local-agent-plugin-mixed(1)、device-resource-usage-isolated.pg(6)、unified-session-collaboration.pg(5)、cordis-native-completion.pg(5)、published-worker-cli.pg(1)、personal-enrollment.pg(5)、personal-skill-authoring.pg(3)、production-execution-wiring(4)、api-admin-settings(1)、repository-clone-worker.pg(4)，对应`tests/<名称>.test.ts`。失败详细堆栈待Vitest最终报告，不先归因；仓库clone-worker失败尤其需在原生宿主接线前核对。
- 新增原生测试文件是在该fullcheck开始后写入，不将当前全量运行当作覆盖它。继续先收取会话92256与`/tmp/keeco-repository-identity-fullcheck.log`的实际完成状态；未结束前不另启Vitest，不重复全仓命令。未改日常数据/配置，无提交/发布，整体goal active。

### 第三十一批实现与验证进度

- 为避免在全量PG检查期间并行数据库测试，改用独立Node断言先核验真实Cordis+ConnectionsHost+内存凭据入口：`repository-native-entry-red.log`为GitHub/Gitee两个实际缺入口断言失败，未触DB/网络。随后抽出`repository-protocol.ts`，旧repository-hosting与原生`repository-native.ts`共享原有输入/分页/仓库/分支解析；原生github-repository/gitee-repository 2.0声明repo/projects范围、personal-read数据类和独立仓库资源类型，不读secret。提供方以子Fiber挂载各自repository条目，旧adapter/bridge及全部宿主操作保持，最终桥退役仍未完成。入口与无凭据协议Node GREEN=`repository-native-entry-green.log`，包括provider卸载后条目撤回。
- 新原生实现首轮将出站权威拒绝包装成网络故障，独立Node有效RED=`repository-native-authority-red.log`；保留ConnectionInvokeError/EgressError后GREEN=`repository-native-authority-green.log`。对应断言已写入待跑Vitest。另以无网络Node断言证明提供方缺安全transport（transport-red.log）；两家提供方复用现有createPublicHttpsTransport并禁止自动重定向，保留旧HTTP公网DNS、固定IP/TLS、2MiB上限/取消边界，拒绝IP字面量及超限请求GREEN=`transport-green.log`。这些日志前缀均`/tmp/keeco-repository-native-`，没有真实第三方或模型调用。
- 新增`repository-native-connection.test.ts`，使用实际隔离SQLite/加密凭据/AuthService/InvocationService/Egress，控制远端transport和授权决定，验证token只在网关注入、scope/策略/撤销/卸载/版本拒绝及重定向/审计；尚待运行。原有fullcheck已经开始后又修改了源码/重建dist，整个长运行不能作新改动的一致快照验收；其失败仍逐项保留，不据时序归因。本批完整后端定向测试已排队：exec会话78121核验原Vitest进程87016启动签名，等它终止后才启动12文件回归到`repository-native-suite.log`；不要再另起重复测试。fullcheck本身仍用会话92256收尾。
- 前端按product-first-frontend核验设置路径，发现兼容/原生同ID操作重复开关。真实组件RED=`repository-native-ui-red.log`为1fail/19pass（预期1个开关实际2个）；共享connectionOperationChoices按持久operation ID归并，ProfileConnectionsPage直接用ID保存，scope仍取全部声明的并集，不删授权范围。当前文件已被并发工作重命名为ProfileConnectionsPage，基于现文件修改、未恢复旧布局。客户端独立jsdom测试不访问PG，3文件35项通过（ui-green.log），含失败保留/重试保存和共享连接对话框。
- `connection-migration-ui.ts --repositories`已扩展并通过实际隔离宿主浏览器：`.local/repository-native-batch31/report.json` passed/cleaned=true/errors=[]，新旧清单同ID只一个开关，键盘触发一次真实网络失败仍保留原权限，重试实际API/SQLite落地，刷新恢复；原HTTP迁移/归档/重授权回归亦通过。1440/390/320截图已保存，并已查看1440和320截图，开关及内容在视口内。报告只代表受信隔离连接夹具的管理路径，零模型/提供方调用；README已记入口。报告admission文案随后补明包含原生夹具，未改验收逻辑。
- 三轮server build均0，最新`repository-native-build3.log`含安全transport；早期tools types0（types.log），相关13文件ESLint0（lint.log，早于transport接入）。最新tools/client types和boundary/style/mobile正在收尾：会话14946/78904/79361，对应final-types/client-types/boundaries/style/mobile.log。其他本批Node、浏览器、UI测试、构建句柄均已结束。
- 针对fullcheck数分钟无输出已做实际诊断：当时工作进程99072的唯一PG连接idle/ClientRead无锁等待，查询定位`native-process-recovery.pg.test.ts`的killAndExpire；该函数有10秒上限，该文件有88用例，实际随后完成315656ms、66fail，非无界死锁，因此未杀掉或重启测试。后续失败列表仍增长，最终结果和堆栈待收取；不能把观察等待当任务停止。全部原剩余项保持，包括仓库其他操作/旧桥退役、完整迁移恢复、真实提供方/模型、移动/远端/企业缓存与全仓门禁。

- 收取最终检查：tools/client types均0，boundary/style/mobile均通过（移动973模块），补充provider transport相关ESLint及12文件format均0（final-lint/format.log）。独立SQLite实际AuthService→InvocationService→Egress冒烟为`repository-native-authority-smoke.log`退出0，两家提供方均验证令牌仅出站注入、脱敏输出/审计、实际资源授权请求非空、缺scope/拒绝/prepare期间撤销/卸载/旧版本阻断；不访问PG或真实提供方/模型，临时目录已清理。Vitest仍排队，不将此冒烟称12文件回归通过。
- 继续同批只读原生范围：合并请求列表、详情和文件差异已有纯协议`repository-reviews.ts`，拟在同一原生入口复用，保留文件读取前后head/base核验、差异不完整状态和提供方分页限制，不复制解析或使用秘密。先补测试与独立无数据库RED，再接线；此前浏览器证据只对应原3项阶段，增加的同ID清单亦须核验。写操作、克隆、迁移恢复及原全部范围不变。
- 六项只读接线已实施：`repository-native-review-red.log`两家真实factory调用pull-request均因未支持而拒绝；复用repositoryReviewOperations/invokeRepositoryReview后`review-green.log`通过列表、详情、真实差异解析、读取前后版本核验以及变化时拒绝。新增Vitest还覆盖实际网关三次读取审计、第二次prepare期间撤销后不发送文件请求；仍在12文件队列内，尚未取得Vitest结果。
- 公网transport不自动添加fetch的默认User-Agent，GitHub accountInfo原实现因此缺请求头。官方要求见[GitHub REST排障](https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api)；真实hook配受控403传输复现（user-agent-red.log退出1），补KeeCo User-Agent及既有2022-11-28版本头后同断言通过（user-agent-green.log）。SQLite认证fixture同步按缺头403建模，未宣称远端认证通过。
- 最新server build0（final-build.log），review tools types0、相关lint/format0（review-types/delivery-lint/delivery-format.log）。`.local/repository-native-batch31-final/report.json` passed/cleaned=true/errors=[]，六项只读操作各一个开关、键盘失败/重试/持久化和原HTTP迁移流程再次通过；已查看最终320px截图。设计§4.5同步精确范围，未更改当前依据索引。全量后端与定向队列会话仍分别92256/78121，原Vitest PID87016仍在推进，未结束前不再启动根Vitest。所有原剩余项保持，整体未完成。

### 第三十一批新增测试已验证，广回归仍排队

- 重新核验两份新增测试及共享setup后，确认只访问各自mkdtemp SQLite/内存，不调用PG，也不写日常数据。因此缩小之前“全部根Vitest都等待”的操作限制：仅这两份独立测试单独运行，未修改fileParallelism，也未并发任何共享PG用例。`repository-native-isolated-suite.log` **2文件62项全部通过**（2.31s），包含完整六项只读协议、真实认证/InvocationService/Egress、每次读取授权/审计、缺scope、撤销、卸载、版本和固定来源边界；过程已结束。含PG的12文件队列仍等原全量进程终止，不另起重复PG测试。
- fullcheck仍在推进，当前失败快照已写`.local/repository-native-batch31-final/fullcheck-progress.json`，该快照complete=false，逐文件列名/失败数（写入时94文件327项，非最终报告）；最终堆栈/结果待会话92256。全量运行期间源码和dist有变动，不能作为这批代码的一致快照通过证明。最终前端全量/build/format尚未执行到，不把局部检查替代整个check。
- 下一轮先收会话92256与78121；其他本批构建、类型、lint、Node冒烟、浏览器和新增独立Vitest都已结束。原scope保留。下一原生化候选已只读核对：飞书仅list-calendars/read-events两项，现provider及manifest仍adaptLegacyConnector且没有refresh hook，旧adapter未声明requiredScopes；新版buildCredential仍携带旧clientSecret形态。必须复用日历协议、显式操作范围和网关凭据，连同旧OAuth/应用迁移处理，不能只改入口名或把旧秘密复制当退桥；目前尚未改飞书实现。宿主写/clone授权生命周期与事务reader、组织/OAuth迁移恢复、真实账号/模型、移动/远端/企业缓存及全仓检查全部未完成，goal active。

## 第三十二批：飞书日历原生调用与认证收敛（实施中）

上一轮为progress：六项仓库原生协议、62项新增后端测试和隔离浏览器已产生证据。本轮原用户全文目标不变，无设计图。已实际poll全量/队列会话92256/78121，均仍运行；不可据观察超时重启。当前飞书provider/manifest将无requiredScopes的旧日历adapter桥入原生注册表，并暴露secret；先把两项日历读取改为原生2.0声明、固定来源AuthorizedFetch及明确calendar读取scope，共享旧分页/日程解析，保留取消/卸载/凭据及授权复核。旧1.0封存调用应拒绝版本变化，旧密文/传统服务留待显式迁移，不删除数据或复活旧权威。后续必须继续处理provider应用秘密归属、真实refresh/OAuth协议和登录/消息通道引用，不能将本批日历读取当完整飞书迁移。

验收：先以真实Cordis注册和不允许secret的协议测试得到RED；再验证正常日历/事件、缺权限、循环分页/超限/坏响应、未跟随URL、取消、来源/错误脱敏以及实际SQLite InvocationService网关注入/审计/撤销。测试仅远端HTTP受控，无模拟模型；真实飞书/模型验收保持待办。只运行确认无共享PG依赖的新测试，不与现有PG任务竞争；全部原剩余范围和fullcheck保留。

- 原生日历已接入：`calendar-protocol.ts`提取原分页/日程解析，由旧adapter和新`calendar.ts`共享；原生feishu-calendar 2.0两项读取明确granular scope、personal-read、固定来源GET、不读secret，保留取消、错误分类与页数/数量/重复游标边界。provider与manifest不再adaptLegacyConnector，子Fiber挂载原生条目，安全公网transport/manual redirect；旧服务与密文保留，不能称完整历史迁移完成。manifest不再接受无效api参数，local-entry仍把旧api注入旧服务。
- 有效RED：native-red.log 13fail/10pass（原桥读取secret/缺来源transport）；native-auth-red.log 4fail/3pass（secret-input的token字段不能认证）；修复后native-auth-green1.log仍2fail/5pass（错误业务码与跨tenant重授权被接受）；external-binding-red.log真实SQLite跨provider/tenant upsert错误成功。上述文件前缀均`/tmp/keeco-feishu-`。
- provider accountInfo现在要求code=0及完整open_id/tenant_key，凭据支持token字段且仅保存用户token/refresh与已核验身份，不复制应用clientId/clientSecret。两端external upsert原子保持provider/tenant（包含null）不变，仅同一主体允许更新label；冲突由认证引擎结束attempt并保留原连接。共用实际存储contract已接SQLite/PG；PG尚在等全量队列，不能称PG已通过。
- 对真实SQLite晚到日历响应撤销的有效RED=`native-late-revocation-red.log`（1fail/7skip）；只读结果发布前再核验授权/索引/当前实现，不增加秘密读取、不改写操作回执边界。`native-delivery-isolated.log`最终14文件291项通过，包含原生日历/仓库/HTTP、旧飞书日历/授权、核心SQLite、认证/刷新/registry/resolve；全为独立SQLite或内存及受控HTTP协议，无PG、真实提供方或模型。
- 构建native-build4.log退出0；完整tools类型native-final-types.log退出0，相关ESLint native-final-lint.log退出0，native-format.log通过；boundary/style均通过，未更新样式基线。上述最终类型/lint早于manifest无参清理及审查修复，后续需补。
- `superpowers:requesting-code-review`授权的独立只读审查发现1项Important：最后授权复核在abortable之外，挂起时取消/卸载/超时不能返回。已按receiving-code-review复核并以三种触发实际RED确认（final-read-cancel-red.log，3fail/42skip），改为abortable(validateCredentialAuthority(), signal)。review-build.log退出0；四文件定向回归正在运行，收尾后补结果。审查未发现其他本批新增缺陷，不代表全部原目标完成。
- fullcheck仍为会话92256（原Vitest PID87016），12文件PG队列78121未开始；最近仍有新文件输出，未因观察等待重启。前一轮types44315/lint83281已收退出0。新core PG contract需等队列结束再跑，禁止争用。全量运行源文件/dist已变，不能当一致快照验收。
- 下一块依据飞书官方文档核验OAuth v3与旋转refresh：已读[授权码](https://open.feishu.cn/document/common-capabilities/sso/api/obtain-oauth-code)、[v3用户令牌](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/authentication-management/access-token/get-user-access-token-v3)、[v3刷新](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/authentication-management/access-token/refresh-user-access-token-v3)的官方Markdown正文。授权origin为accounts.feishu.cn，token为/oauth/v3/token，form标准、PKCE、实际scope与有效期、refresh单次旋转均有明确契约。当前provider仍是旧端点且没有refresh hook，尚未修改此块；不绕过desktop/mobile机密客户端限制。
- 所有原剩余项保持：GitHub/Gitee宿主写/clone与旧桥、飞书完整OAuth/device/login/channel及旧应用迁移、腾讯/CLI、组织/OAuth受控恢复、真实模型/提供方/首次Session/OS重启/线上Web/移动、远端交集/企业缓存及全仓门禁。未提交发布、改日常配置或迁移日常数据，goal active。

### 第三十二批 OAuth v3 与刷新进展

- 审查取消修复GREEN=`/tmp/keeco-feishu-review-green.log`，4文件76项通过。有效RED三用例分别在最终授权挂起时取消、卸载、超时，修复后及时结束；没有把长期等待认作成功。
- v3端点有效RED=`oauth-endpoint-red.log`，旧端点导致实际AuthService受控出站失败；改官方accounts授权/token来源后正常PKCE测试通过，但`oauth-metadata-red.log`仍9fail/10pass，证实空scope扩权、缺失/非法有效期与错误业务码被发布。新增`connectors/feishu/oauth.ts`严格解析实际scope/有效期、刷新旋转及失败分类，provider接refresh hook且保持机密客户端宿主限制；共享authResultOf区分空scope与省略scope。首轮30项全部通过（oauth-green.log），包含实际SQLite过期→刷新→日历调用、失效grant标记reauth、暂时故障不覆盖、范围缩小、旧refresh不继承、撤销后不发布。refresh hook的部分测试是实现后补充，未将其虚记为先RED。
- 额外别名RED=`oauth-alias-red.log`（1fail/8pass/22skip），随后补元数据检测；复审进一步发现纯token响应仍可绕过，以及accessToken优先注入会导致核验A/保存B错位。真实SQLite三例RED=`oauth-identity-alias-red.log`（3fail/31skip）。最终改在受信OAuth方法共用authResultOf入口、身份查询之前要求标准access_token，拒绝error和冲突accessToken/token；secret-input不经过OAuth完成函数。提供方不再依靠若干可选字段猜OAuth，OAuth来源已由方法入口保证。
- 身份别名修复后server build0（oauth-identity-build.log），Feishu实际链路+auth engine **2文件91项通过**（oauth-identity-green.log）。先前14文件317项通过（oauth-final-isolated.log）早于最后共享入口修改，不能当最终共享改动验收；新增`connections-oauth-token-protocol.test.ts`对OAuth/设备码共同契约正在检查，随后做必要定向回归。
- 本块完整tools types0（oauth-types.log）、相关lint0（oauth-lint.log）早于最终别名/协议测试，待最终收尾。设计§9补准确实施边界，索引当前依据未变。独立审查正在核验两个OAuth finding的修复。前述日志均以`/tmp/keeco-feishu-`为前缀。
- fullcheck92256/PID87016持续有子进程与日志进展（约70分钟），PG队列78121仍等待；新core PG仍未执行。无真实飞书/模型调用、无日常连接迁移。一次性refresh成功但网络响应丢失的跨系统不确定结果未证明恢复完整，后续真实提供方/受控恢复验收必须保留该边界。全部原剩余项和goal active保持。

### 第三十二批定向收尾（整体仍未完成）

- 最终 **15文件328项全部通过**，`/tmp/keeco-feishu-delivery-isolated.log`（19.16s），覆盖最后OAuth别名修复、两种共享OAuth协议、原生日历/旧日历/仓库/HTTP、真实隔离SQLite认证/刷新/核心身份与取消/撤销。新增共享协议单独8项亦通过（oauth-protocol-green.log）。独立复审确认两个OAuth finding均已消除，并以真实Egress/方法入口内存复核；没有PG或真实模型/第三方通过结论。
- 最终完整tools类型退出0（delivery-types.log）；相关ESLint退出0（delivery-lint.log）；全本批代码/测试及local-entry格式检查0（delivery-format.log）；boundary/style均通过（delivery-boundaries/style.log，graph4693/browser1669、基线减少39，未更新基线）。最后server构建0为oauth-identity-build.log。所有本批定向检查句柄均已收取结束；只有原全量92256及PG队列78121仍在运行。
- 全量最新中间快照`.local/feishu-native-batch32/fullcheck-progress.json`，complete=false，当前219文件688项已报告失败（非最终数量、非归因）。原Vitest PID87016最近仍输出新的session-title-local等文件，约72分钟；不得根据观察等待重启。核心PG新增provider/tenant不变contract还在等12文件队列完成，续轮先检查这些句柄及日志，不另启竞争PG。
- 下一块只读调查：旧`connections/feishu/web-auth.ts`通过PersonalAgent动态注册取得client_secret，再走Basic认证的device_authorization与v3 device grant；[飞书官方CLI当前源码](https://github.com/larksuite/cli/blob/main/internal/auth/device_flow.go)与[应用注册源码](https://github.com/larksuite/cli/blob/main/internal/auth/app_registration.go)确认仍需应用秘密。网页搜索缓存仍显示旧v2，但当前raw源码实际为accounts v3；采用当前源码与已读官方v3文档，不照抄缓存。设计§5明确confidential仅PG，engine也拒绝desktop/mobile机密应用，官方v3文档指出开放平台注册的应用均confidential、public未开放注册。因此不能把旧动态注册移到桌面原生路径并绕过此边界，或假称KeeCo已有可用公开飞书客户端。下一轮可继续Web/worker受信应用的设备码和统一应用迁移/登录通道接线，桌面公开客户端/远端连接的真实配置仍待解决；此调查未新增Go代码、外部注册或任何真实用户授权。
- 尚未完成项不缩减：仓库全部宿主/写操作与旧桥；飞书device/events/login/channel、腾讯、CLI与移动运行装配；完整组织/OAuth迁移、应用秘密归属及受控恢复；真实模型/提供方、原任务恢复、首次Session/OS重启/线上Web；远端授权交集/设备证明/企业缓存与HTTP同audience多连接区分；全仓门禁。保持goal active，未提交/发布/修改日常配置或数据。

## 第三十三批：共享设备码协议与飞书受信应用接线（实施中）

上一轮为progress，原用户全文目标保持，无设计图。已实际poll全量92256与PG队列78121均仍运行，PID87016约73分钟且有新文件输出，不重启也不并行PG。本批先补共享device-code协议的真实缺口：机密客户端申请设备码时缺认证、轮询未带应用秘密；slow_down仅返回waiting导致间隔不增加；验证URL和生命周期未严格校验。依据前批官方CLI当前源码，飞书申请端点使用Basic，v3轮询使用表单client_secret。只接现有ProviderApp/AuthAttempt/租约/出站网关，不另建授权系统、不自动增加offline_access、不绕过desktop/mobile机密应用限制。

验收先写协议RED，再验实际隔离存储的Web宿主授权开始/轮询/完成/取消/恢复及秘密不入UI/连接。官方支持与真实账号结果分别记载，受控HTTP不冒充真实飞书验收。动态应用注册/旧应用迁移/登录消息/桌面公开客户端或远端连接仍须继续，不能把Web设备码当全部飞书完成；所有原剩余范围保留。

- 共享协议有效RED=`/tmp/keeco-device-code-red.log`，14fail/1pass。新增受信runtime字段deviceAuthorizationClientAuth（basic/body）、tokenPost头部支持；公开客户端不读应用秘密，机密应用申请时按提供方配置Basic/body，轮询从provider-app引用读取client_secret并使用表单。飞书配置Basic及官方accounts设备端点，认证顺序device-code/oauth-pkce/secret-input；不自动扩充offline_access。
- 设备码完整验证URL仅允许声明的HTTPS来源，无用户名密码；code/用户码非空、实际有效期与轮询间隔严格验证，完整verification URI可直接打开。AttemptHandle读取持久lastStep，不复制第二份轮询状态；slow_down返回原show-code加5秒，由原engine持久化；到期不再发送设备码。缺标准token的成功响应和含error的challenge有效RED=`strict-red.log`（3fail/55pass），现严格拒绝。
- 首轮GREEN遇到dist同文件末尾重复的解析错误（green.log、feishu-red.log无测试执行，不能当功能RED）。当时仅scripts/dev.ts的tsc watch与刚结束手动build重叠；源文件完整、build退出0，随后watch重新生成产物且node --check通过。未停用日常watch或重启fullcheck，只重新执行受影响定向测试。stage-suite.log得到3文件通过、1文件失败（115pass/1fail），唯一有效失败是飞书未声明设备码入口；接线后feishu-green.log 2pass/34skip，真实SQLite完成设备授权并调用日历，desktop confidential仍拒绝。
- 正常关闭的真实SQLite恢复RED=`recovery-red.log`：pending尝试残留旧poller租约，要等崩溃期限。轮询循环退出时按owner清租约后，slow_down 1→6秒状态、清洁重启与后续完成已通过。随后503错误实际变failed的RED=`outage-red.log`；tokenPost对429/5xx设置retryable，engine保留pending并允许恢复，不回显提供方error_description。临时故障恢复、秘密仍只在应用/尝试/连接各自边界。
- 个人先行缺口RED=`personal-red.log`：飞书清单禁止personal应用，普通账号不能登记自己的应用。新增personal类型，保留所有者从服务端principal派生与机密宿主限制；实际SQLite saveAppFor→device授权成功，另一账号使用该appId返回app_missing。该测试不需要企业成员关系。共4文件124项通过（complete-suite.log），其中38→39项新增个人入口；本批无真实飞书/模型请求。
- 独立review发现Important：authAbortable只结束等待，原始poll仍未结束时立即清租约存在重入。新增实际引擎未结束poll取消RED=`inflight-red.log`（1fail/57skip），修复以pollSettled记录原始Promise finally；仅已结束才提前释放，否则保留原lease deadline，不以等待取消冒充工作结束。最后构建inflight-build.log退出0。16文件最终隔离回归会话11791、完整tools类型58337、lint/format80244正在运行；独立复审待收。
- 类型首轮发现测试fixture的basic被推断为string（types.log），现用as const精确类型，未放宽生产类型；此前相关8文件lint0（lint.log）。本批日志均前缀`/tmp/keeco-device-code-`。原core PG及12文件队列仍未执行；全量92256/PID87016约85分钟持续换子进程，78121等待，不能把这些未结束结果当通过。
- 按product-first-frontend重读规则并只读核验共享GenericConnectionDialog：已支持show-code、验证页、轮询/取消及作用域展示。尚未完成本批实际Web/PG浏览器闭环；当前SQLite Web hostFacts仅证明身份/授权/存储协议，不冒充在线Web部署或桌面授权能力。没有前端样式/文案修改，后续仍需真实隔离Web浏览器与真实飞书验证。所有原剩余项保留，goal active。

### 第三十三批定向收尾

- 最终 **16文件354项通过**（`/tmp/keeco-device-code-delivery-isolated.log`，30.27s），包含在途取消保留lease与正常退出释放lease两条不同边界。独立复审用原未结束poll复现确认closeReturned=true/rawMethodFinished=false/leasePreserved=true，finding已消除；不作跨系统一次性材料丢失恢复或真实飞书的扩大结论。
- 最终完整tools类型0（final-types.log）；新增及相关ESLint0（lint.log/final-lint.log）、格式0（final-format.log），server最后build0（inflight-build.log）。边界通过（boundaries.log，graph4695/browser1669）；共享GenericConnectionDialog既有11项测试通过（ui.log），包含验证码/打开验证页/轮询完成、取消和迟到返回。jsdom既有伪元素getComputedStyle警告，不把此单元结果替代真实浏览器验收。
- 所有本批测试/构建/类型/lint句柄均已收取；原fullcheck92256/PID87016约87分钟仍有子进程/新日志，PG队列78121仍等待，两者保持原句柄，未重启。新外部身份核心PG contract仍须在原队列后执行。整仓已有失败且运行中源文件/dist变化，不能作新代码一致快照通过证据。
- 下一轮先重读记录，收全量及队列。后续需要实际Web/PG设备码与个人应用浏览器验收、迁移飞书历史应用秘密和连接（可恢复/身份引用不变）、登录/消息通道共用ProviderApp、动态应用注册与事件，以及原其他提供方/宿主操作/移动/远端/真实模型全范围。桌面飞书公开客户端条件仍未具备，不绕过机密客户端限制。未提交/发布/改日常配置或数据；goal active。

## 第三十四批：飞书旧连接的原子应用与身份迁移（实施中）

上一轮为progress；用户原话要求及完整设计目标保持，无设计图。已poll92256/78121均仍运行，PID87016约88分钟有新日志，禁止并行PG。本批代码核验：LegacyConnectionMigrationService仅HTTP，旧飞书密文包含clientId/clientSecret/accessToken/refreshToken/subject/tenant；现迁移计划只可引用既有app/external行，不能原子创建并归档。不能直接复用HTTP映射、丢弃外部账号或把迁移视为重新授权。

拟实现受信提供方的旧凭据规范化规则，由连接服务证明当前owner并以同一迁移提交创建/复用其personal ProviderApp、匹配ExternalAccount及原ID连接索引，原密文完整归档且保持，状态仍reauth_required/原revoked、范围空、原操作集合不扩大。既有应用只在owner/provider/clientId/clientType/状态/秘密匹配时复用，不覆盖或自动认领；已有外部身份的provider/tenant不变。新应用秘密由credentials加密，应用/外部账号/归档/索引任一失败全部回滚，使用持有的reader避免PG池再入。仅受信Web/worker的account应用路径允许此机密迁移，desktop/mobile/未知宿主拒绝，不传到云端、不改日常数据。

验收先写实际隔离SQLite RED：同ID/同密文/引用/幂等、同一自有app复用、相冲突秘密拒绝、注入索引失败全回滚、他人/组织/桌面拒绝；随后增加双存储contract与共享重新授权边界。真实Web/PG/浏览器、组织映射、受控恢复、动态注册、登录/消息和原全部剩余项继续保留，不将部分迁移当全部完成。

### 第三十四批后端进展

- 初次RED夹具漏Decision.expiresAt，属于无效失败（migration-red.log）；补null后有效RED为migration-red2.log，3项均因无提供方迁移规则失败。现新增受信legacyPersonalApplication钩子，飞书仅解析旧oauth/feishu-calendar严格凭据和app schema。服务复核owner与宿主事实，原子创建/复用personal confidential应用、密封秘密及外部账号，保留旧ID/完整密文/操作集合，初始grants为空和reauth_required/原revoked。未改schema或已执行迁移。
- 事务复用LegacyMigrationReader及表名解析；应用秘密由CredentialStore.prepareRecord加密，新行与回执/索引一起提交。复用应用检查owner/provider/clientId/类型/状态/secretRef及实际secret，捕获CredentialStore真正解密的那一行密文并在提交时CAS，PG用FOR SHARE保护；个人跨分区复用保留最初秘密分区。外部主体及tenant保持不变。
- 初版37项通过（migration-green.log，构建当时发现两处类型错误，修复后build2退出0）；扩展47项通过（migration-boundaries.log），包括其他所有者、组织、非OAuth、未知操作、desktop/mobile/未知宿主、revoked、退休应用、tenant冲突及秘密旋转。后续共享SQLite/PG契约覆盖真实服务和AuthService：失败注入全回滚、错误外部身份重授权拒绝、原身份重授权更新同ID/revision且保留归档；PG测试使用真实AccountIdentityService与2连接池，尚未执行。
- requesting-code-review独立审查发现Important：新应用导入只检查connection.authorize，绕过connection.app.manage。有效RED migration-auth-red.log两项错误成功；复用现有authorizeAppSave，事务前完成授权，事务内applicationAuthorized缺失则拒绝（新建/复用导入均要求管理权）。新增deny/端口故障/step_up/approval_required/unavailable零写入断言；migration-contract-green.log **3文件53项通过**。复审确认权限缺口消除，无新Important；不是PG/真实提供方验收。
- 强制两项迁移同时准备同一个新app的race有效RED=migration-race.log：1fail/20pass，SQLite唯一键冲突返回sqlite_query_failed。INSERT改为原子SELECT WHERE NOT EXISTS+expectRows，PG仍将23505映射为安全conflict，事务回滚后显式重试复用赢家；最终回归正在运行，不能先宣称已通过。新增跨凭据分区复用用例。共享contract还补了持有事务reader时另一连接旋转应用秘密的CAS拒绝，PG仍待执行。
- 当前收尾会话83889（10文件独立SQLite/内存回归，migration-delivery.log）、43450（完整tools类型，migration-final-types.log）、27146（boundary，migration-boundaries-check.log）；相关ESLint退出0（migration-final-lint.log），最后server build4退出0。早期tools类型因并发新增feishu-native-calendar测试的ExecutionBinding断言失败，后续types2已0，未由本批修改该并发文件。日志前缀均/tmp/keeco-feishu-。
- 原fullcheck92256/PID87016仍推进至约100分钟，PG队列78121仍未开始，不重启；本批feishu-legacy-migration.pg.test.ts和前批core external-account PG contract未在该队列内，须在队列后补跑。页面canMigrate仍仅HTTP；本批未改前端，飞书完整UI/PG/受控恢复/组织映射/登录消息等和全部原剩余范围保持，goal active。

### 第三十四批最终验证及长检查收取

- migration-delivery.log **10文件242项通过**（20.95s），包括并发创建冲突/回滚/显式重试、秘密旋转、跨凭据分区复用、权限拒绝、两种重授权身份；final-types/final-lint/final-format均0，boundary graph4696/browser1669通过。所有本批句柄83889/43450/27146/78722/73067/31716/3163等已收取，race早期失败保留，后续GREEN覆盖。
- 长fullcheck92256现已结束，退出1：**1447文件，270失败/1155通过/22跳过；12558项，857失败/11573通过/128跳过；4个未处理错误；6151.12秒**。原PID87016已退出，未重启。最终摘要和失败文件名保存`.local/identity-connector-fullcheck/report.json`（complete=true），完整日志仍/tmp/keeco-repository-identity-fullcheck.log。开始后源码/dist持续变化，非一致快照；不能将全部失败归因本批或统称历史基线。check在后端Vitest失败，后续前端/build/format未执行。
- 4个unhandled为MonthlyQuotaReconciler在app初始化前调用onError三次（account-closure.pg、api-plugin-market-full、api-plugin-market-app）及dispatch-model-client中的ProviderHttpError500一次。上述不是本批真实模型验收。全量中core外部账号绑定与只读最终取消出现失败；这些新测试/修复发生在全量启动后，当前SQLite相关定向已通过，PG以下补跑通过，不能据旧运行栈推断当前仍失败。
- 原PG队列78121在fullcheck结束后执行，已退出1：**12文件10通过/2失败，263项245通过/18失败，26.58s**（repository-native-suite.log）。新增原生仓库、registry/native-dispatch（含PG）等通过；失败仅repository-clones.test.ts两项和repository-pull-create.test.ts十六项。已读取堆栈和代码：clones的invokeJob仍查询identity_accounts/identity_users得到空row；pull-create夹具仍resolveAccountId+account表，而当前SQLite RepositorySubmissions要求ownerId/owner_id。完整全量的repository-push等也命中同类owner不匹配；worker PG另在modelhub请求校验400处失败。尚未改这些文件，不回退本机所有者边界以迎合旧夹具。
- 确认没有其他Vitest后，补跑migration-pg.log **5文件6项通过**（21.88s，session95754已收0）：feishu-legacy-migration.pg、connections-core-store.pg、legacy-migration.pg、legacy-migration-service.pg、legacy-migration-api.pg。真实隔离PG/migrations/AccountIdentityService/双连接池验证了新飞书服务原子回滚、复用、原身份重授权及持有reader时另一连接旋转秘密拒绝；core contract覆盖前批provider/tenant immutable upsert。零真实飞书或模型请求，schema结束清理。设计§6同步PG已验证范围。
- 下一轮先重读本记录；现**无遗留运行测试/队列**。继续完整目标：飞书迁移页面真实Web/PG浏览器、受控恢复及组织映射、动态注册/登录消息/事件；仓库旧桥写/clone和身份夹具回归；腾讯/CLI、真实模型/提供方/首次会话/OS恢复、移动/远端/企业缓存及全量门禁。当前共享页面迁移按钮仍仅HTTP，不将后端规则当用户完整闭环。没有提交发布/日常数据迁移，整体goal active。

## 第三十五批：共享迁移入口与实际 Web 路径（实施中）

上一轮为progress。原用户全文目标和所有未完成范围保持，无设计图。已重读第三十四批完成记录；长检查及队列已终止，无旧运行待等待。按product-first-frontend检查路径：共享ProfileConnectionsPage只允许HTTP旧连接迁移，飞书后台虽支持但页面不能开始；目录未给出逐连接器迁移可用性，页面不应凭提供方名字猜测宿主能力。拟由受信提供方声明旧映射适用连接器，后端目录结合原生版本/宿主条件发布可用性；页面消费能力、沿用同ID重授权和scope子集，失败保留原记录并提供准确原因。

验收：先后端目录及共享组件RED，再接入；运行实际Web/隔离PG、独立附件/cookie下的浏览器，检查失败重试、迁移同ID/归档及设备码或授权等待、关闭返回、窄屏键盘。远端HTTP受控只证明协议和UI，不称真实飞书/模型调用通过；不改变日常宿主或伪装桌面为Web。组织/受控恢复、仓库写桥、其他提供方及完整原scope不裁剪。

### 第三十五批实现与验收结果

- 受信provider hooks声明legacyPersonalApplicationConnectors，Feishu只列feishu-calendar；实际迁移也核对声明。providerCatalog各connector新增legacyMigrationAvailable，按原生2.0/宿主/personal confidential或HTTP appless规则计算。前端只消费明确true，缺席/false不猜可迁移。有效RED=catalog-red.log 4fail、ui-red2.log 1fail/20pass；初次ui-red.log路径相对工作区错误未跑测试，不计RED。首次green的toHaveTextContent不受当前Chai支持已改textContent断言，不改业务断言。
- ProfileConnectionsPage沿原共享对话框完成同ID重授权，保持旧操作对应scope，失败保留原行及错误。migrateLegacyConnection用apiResponse只把200当成功；实际202审批error envelope转ApiError，页面准确显示。有效RED=approval-red.log 1fail/8pass，随后通过。401/403/409/202不冒充成功，5xx/网络保持可重试通用提示。
- 独立审查发现Important：仅请求日历读取scope会丢失离线刷新能力；浏览器夹具还缺code:0却返回了未请求offline_access的refresh token。保留生产严格解析，先补frontend请求/显示及catalog有效RED（offline-red.log、offline-catalog-red.log），再给ProviderManifest增加authorizationScopes；Feishu声明offline_access，设置/迁移的connectionScopes合并并在共享授权弹窗显示“离线访问（刷新令牌）”。日历操作requiredScopes不变，不预写授权；实际scope仍取provider响应。会话卡片尚直接用requirement scopes，后续须接入这一声明，不能把此块当所有入口完成。独立复审确认当前设置/迁移finding消除。
- 新增scripts/acceptance/feishu-migration-web.ts，用真实buildApp/Web profile/AccountIdentityService、独立PG schema/附件/cookie、真实管理策略及共享浏览器；仅Feishu transport是受控协议，无模型/真实提供方。首轮因夹具缺code:0未完成（.local/feishu-migration-web-batch35/report.json passed=false/cleaned=true），没有放松生产解析。修正scope/响应后batch35-final报告通过，截图实查发现设备行被标成“旧版”混入服务列表。
- 针对此实际产品缺陷增加浏览器断言有效RED（feishu-web-device-red.log，report错误Service connections must not include device authority rows），Web和local-entry组合根的legacyList改用既有listServices，保持subjectId及服务归属校验，不再触设备list/proof；设备接口与数据不变。最终独立复审无新Important。此项只完成列表职责分离，不宣称ManagedConnectorProvider或所有旧设备桥已退役。
- 最终实际Web报告`.local/feishu-migration-web-batch35-delivery/report.json` **passed=true/cleaned=true/errors=[]**：服务库存无device；独立/api/v1/account/devices仍200且非空；键盘网络失败/重试、原ID/app/subject/密文归档/空grants、设备码scope明确显示、取消/刷新/重开、原身份授权后revision4和原操作子集、offline范围及refreshToken加密保存、一app一连接；1440/390/320截图已保存。已查看最终320连接截图，以及前一成功轮320设备码与1440页面截图。真实providerCalls/modelCalls均0，不作真实飞书同意/模型调用证明。
- 本机独立SQLite HTTP浏览器回归`.local/connection-migration-batch35-desktop/report.json` **passed=true/cleaned=true/errors=[]**，同ID迁移/归档、失败重试、取消焦点恢复、重新授权实际保存及刷新恢复通过；已查看320表单截图。两端并非伪装同一宿主，Web使用真实PG与账号，本机使用独立本机所有者/SQLite。README已加入新入口，设计§6/§9同步已证实与待办边界。
- 定向结果：前端 **3文件44项通过**（feishu-web-ui-final.log）；后端已确认无共享PG依赖的 **4文件86项通过**（feishu-web-backend-final.log，16.87s）。server build/device-build0；完整tools最终delivery-types0，client-types2为0；相关final-lint与宿主host-lint0、final-format0（包含app/local-entry）；boundary graph4697/browser1669通过，style39 removed基线未更新。所有日志前缀/tmp/keeco-；本批自己的exec句柄均已收取，无待运行浏览器/测试。
- 本轮发现另有并发工作启动根Vitest PID94283（cwd同本工作区，最后核验仍存活约5分钟，命令npm run build:test && vitest run），不是本goal发起且无本goal句柄；没有停止或重启它，也不能把结果归为本批。自有浏览器只访问随机独立schema，后端定向只用独立SQLite/内存；后续PG任务须先核验并发状态，不能盲目另起共享PG套件。此前已收的全量857fail记录保持，不以本批定向替代全量门禁。
- 下一轮继续原完整目标：优先会话连接入口复用认证辅助scope但不扩大工具操作授权，及完整受控恢复/组织映射；仓库写/clone桥及身份回归、Feishu动态注册/登录消息/事件、腾讯CLI、真实模型/提供方/首次会话/OS恢复、移动/远端/企业缓存与全量门禁仍待。未提交/发布、未改日常配置或迁移日常数据，goal active。

## 第三十六批：会话连接的认证范围与工具权限分离（实施中）

上一轮为progress，本轮已重读记录；原完整目标保持，无设计图。并发Vitest PID94283本轮ps已不存在，不因旧记录推断仍运行。当前会话卡片直接传requirement.requestedScopes，该字段同时参与运行请求指纹和工具准入，不能直接追加offline_access以便测试通过。拟新增独立的认证辅助范围展示字段，由当前受信provider提供；会话连接/重授权时与操作范围合并并明确显示，工具选择指纹与操作授权仍只依据原requestedScopes。旧持久请求的展示通过当前提供方元数据补齐，不重写原请求身份或既有选择。验收先RED证明卡片请求/展示、真实准备服务不改变操作scope、请求持久化/恢复及准备就绪判断不把刷新范围当执行权限；随后共享界面与隔离运行链路。不得模拟模型或把协议/存储测试称真实模型续行，其他完整剩余项不裁剪。
