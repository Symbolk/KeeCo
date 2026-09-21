# P15 — 渠道、消息、通知与 ASR 分批迁移计划（2026-09-18 调研）

来源（全部只读核查，2026-09-18）：

- 旧仓 `backend/internal/modules/messaging/`（约 2.2k 行 Go，不含测试）、`notifications/`（约 0.7k 行）、`asr/`（约 1.9k 行）
- 旧仓迁移 `0252_channel_outbound_messages.sql`、`0253_channel_provider_extension.sql`、`0255_channel_run_completion_routes.sql`、`0027_employee_notifications.sql`、`0296_asr_streaming.sql`
- 旧仓渠道插件 `plugins/builtin/channel/{feishu 2199, wecom 479, wechat 412, telegram 344, dingtalk 253}`（Go 插件进程）
- 旧仓 `internal/platform/harnessintegration/channels.go`（565 行，harness 渠道运行时装配）
- 旧仓身份侧 `identity/service/channel_access.go`（160 行）、`channel_binding.go`（148 行）
- 旧仓路由挂载 `internal/bootstrap/apihttp/router.go`（220/223/237/238/676/677/828-830 行）
- 前端契约 `src/client/shared/api/endpoints.ts`（390/394/492 行）、`asrSettings.ts`、`asrStream.ts`（只读权威）
- 本仓能力盘点：`packages/secrets` Box 已支持 AAD（`encrypt(plaintext, aad)`）、`packages/redis` RateLimiter、`apps/api` 已装 `@fastify/websocket`（协作 WS 在用）；`packages/identity` **无**渠道绑定/解析面

## 1. 调研结论

### 1.1 messaging 模块（平台中立消息骨干）

- **域**（domain 183 行）：Provider 五值（feishu/wecom/dingtalk/wechat/telegram）；InboundMessage（全字段非空、text ≤200000）；OutboundKind 三值（status_notice/final_reply/failure_notice，每 run 每类至多一条，delivery key 保证）；Outbox 状态机 pending→delivering→sent/dead；RunCompletionRoute（pending/checking/completed + fence token 租约，路由在 ack 前持久化，崩溃后他进程可接续投递）；HostClaims（installationId/provider/accountId/tenantId，空 tenantId 保留给平台自有应用）。
- **入站服务**（inbound.go 183 行）：Admit/AdmitChannel——Normalize+Valid → 准入限流（fail-closed，绑定码暴力破解的唯一防线）→ 身份解析（未绑定 ErrIdentityUnbound → webhook 答 200 ignored）→ Host 租户限制 → 稳定派生 commandID/sessionID（sha256 长度前缀拼接）→ StartConversation → **先持久化运行路由再 ack** → 可选状态通知入队 → 每次准入都 Launch（重投递即崩溃恢复路径，运行时侧幂等）。
- **出站 outbox**（outbound.go 285 行 + repository 130 行）：Enqueue 按 delivery key 幂等（ON CONFLICT DO NOTHING）；载荷经 secrets box AAD 密封（AAD 绑定 tenant/collaboration/run/provider/account/conversation/kind/deliveryKey 九元组，密文不可跨行移植）；文本 ≤32KB；Dispatcher 扫描间隔 2s、批量 8、最大 5 次、退避 1min<<shift（cap 32x）、租约 2min、ClaimDue 用 `FOR UPDATE SKIP LOCKED`；投递前校验 payload digest，失败码 taxonomy 有界（非凭据字符集，≤64，否则 delivery_failed）；sender 适配器永不重试（重试归状态机）。
- **运行完成对账**（execution.go 154 行 + run_completion_reconciler.go 167 行）：RunOutcome 状态映射——succeeded/partial→final_reply（空答案用兜底文案）、failed→failure_notice、waiting*→ deferred 通知、paused/interrupted/cancelled 静默、其余 unresolved 留给下一轮对账；reconciler 用 fence token 防止过期 checker 释放/完成被回收的路由。
- **HTTP 面**（handler.go 187 行 + host.go 154 行）：`POST /integrations/feishu/events`（专用）、`POST /integrations/{provider}/events`（未知 provider 在任何解码副作用前 404 channel_not_registered）、`GET` 回显验证（WeCom/WeChat）、`GET /api/center/v1/integrations/feishu/bot-link`；回调体 ≤1MB；错误面 401 channel_event_unauthorized / 503 channel_event_unavailable / 400 invalid_channel_event / 429 透传限流。Host 回调 `POST /{installation}/inbound`：Bearer host token（HMAC，上下文 `tlaic.channel-inbound.v1\x00`，TTL ≤2min）、Idempotency-Key 必须等于 ProviderEventID、message⊕binding 二选一、绑定流（限流+BindChannelIdentity，code 4-16 位）、应答 accepted/duplicate/ignored/denied/rate_limited/unavailable。

### 1.2 渠道插件归属（关键结构事实）

**provider 特定的签名验证/解码/发送不在 messaging 模块内**——它们在 `plugins/builtin/channel/*` Go 插件里，经 harness `ChannelRuntime`（contract/channel 契约 + profile.Derive + invokeHost）装配进 `ChannelRegistry` 的 Decoder/Sender 缝隙。这带来两个约束：

1. 新仓 AGENTS.md 禁止引入 Go 代码/二进制，且"不在 API 进程执行不受信插件"——五渠道插件本体是插件生态迁移（P10 资产/P22 建条目）或 TS 重写的决策项，**不在 P15 平台面范围内**。
2. P15 平台面交付后，未注册 provider 的 webhook 答 404 channel_not_registered（与旧仓"路由注册不扩大准入渠道集"语义一致），feishu 解码器/发送器待插件运行时（P02/P10 派发链）落地后接线——与 P14 批三插件工具面同一前置。

### 1.3 身份侧缺口

旧仓 `ResolveActor`（渠道身份→tenant/user）与 `BindChannelIdentity`（绑定码）在 identity 模块；新仓 `packages/identity` 无此面（grep 无 ChannelAccess/ChannelBinder/绑定码表）。前端 `/api/self/v1/channel-bindings/issue`（发绑定码）也属身份侧。**记为对 P01 的请求**；P15 批三以端口注入，未接线时绑定/入站答有界失败。

### 1.4 notifications 模块（最小、独立、前端在用）

- 域：Notification（tenant+user 拥有，title ≤160 字符、level 四值 info/success/warning/error、body ≤2000 字符、actionLabel ≤40、actionRoute ≤512，ReadAt 可空）。
- 服务：List（默认 20、上限 50，含 unreadCount）、MarkRead（按 id，owner scoped）、Create（内部端口，供其他模块建通知；ID 由持久层分配）。
- HTTP：`GET /api/self/v1/notifications?limit=`、`POST /api/self/v1/notifications/read/update?id=`（前端 notificationsApi 逐字对齐）。
- 迁移 `0027_employee_notifications.sql` 单表。

### 1.5 asr 模块（前端在用，WS 中继）

- 域：Provider 三值（xfyun_rtasr/aliyun_dashscope/openai_compatible），必填/允许字段逐 provider 收窄，apiKey 恒为敏感字段（secrets box 密封、GET 恒脱敏、更新时空值保留旧值）；用户模式 browser/stream（默认 browser）；个人配置齐备时优先于租户配置且不受租户 enabled 门控（用户自密封凭据即显式 opt-in）。
- HTTP：`GET/POST /api/center/v1/settings/asr[/update]`（tenant.manage 权限）、`GET/POST /api/self/v1/asr-preference[/update]`、`GET /api/self/v1/asr-stream`（WS 中继：子协议 `tlaic.asr-stream.v1`、读上限 64KB、空闲 5min、最大连接龄 8h、写等待 15s；上游错误恒脱敏为"语音识别上游错误。"）。
- 迁移 `0296_asr_streaming.sql` 两表（asr_settings PK tenant_id FK tenants ON DELETE CASCADE、asr_user_preferences PK tenant+user）。
- 上游拨号器三个：xfyun RTASR（签名 WS）、aliyun DashScope（paraformer-realtime-v2）、openai_compatible（可配 baseUrl）；帧协议 stop/partial/final/error/ended 须与旧客户端逐帧一致（验收条款）。
- 新仓已装 `@fastify/websocket`（协作 WS 在用），中继可同进程挂载。

### 1.6 P17 依赖澄清

worklist 注"P15 依赖 P17 的持久投递"，但旧仓事实是 messaging **自带** outbox 表与 Dispatcher 轮询循环（P17 验收条款"采用已有 PG outbox，不引入另一个权威队列"指的正是它）。故 P15b 按旧仓形态自带持久投递，不阻塞于 P17；P17 落地后可将 Dispatcher 移入 worker 进程，端口不变。

## 2. 分批计划

- **批一：notifications 全栈**（最小独立面，前端在用）。`packages/notifications/`（域校验+服务+memory/pg 双仓储）+ 迁移 0027（employee_notifications 逐字段对齐）+ `apps/api` self 两路由 + Create 内部端口。契约测试：owner 隔离、limit 钳制、level/title/body/action 校验、未读计数。
- **批二：messaging 域核心 + 持久 outbox**。`packages/channels/`：域五 provider/InboundMessage/OutboundKind/状态机、HostToken 签发/解析（密钥 YAML，TTL ≤2min，上下文 `tlaic.channel-inbound.v1\x00`）、OutboundService（AAD 密封+digest+delivery key 幂等）+ OutboundDispatcher（SKIP LOCKED 租约/退避/死信/失败码 taxonomy）+ RunCompletionRoute 仓储（fence token）+ OutboundRunCompletion 状态映射；迁移 0028（channel_outbound_messages）+ 0029（channel_run_completion_routes，含 0253 provider 扩展合并）；memory+pg 双仓储契约测试（双 dispatcher 不重复投递、重放不重发、回执丢失不盲目重发、死信边界）。
- **批三：渠道 webhook 面 + 入站服务 + Host 回调**。ChannelRegistry 缝隙、`POST /integrations/feishu/events` + `/integrations/{provider}/events` + GET 回显验证 + bot-link（身份桥未接线→503）、InboundService（限流 fail-closed 端口、身份解析端口、会话/运行启动端口注入）、Host `/{installation}/inbound`（token+幂等键+message⊕binding）。未注册 provider 一律 404 channel_not_registered；身份/会话端口 unwired 时有界失败，绝不伪造准入。
- **批四：ASR 设置/偏好 + WS 中继**。`packages/asr/`（域+服务+双仓储+脱敏视图）+ 迁移 0030 + 四条 REST + `asr-stream` WS 中继（子协议/帧协议/超时参数逐项对齐）+ 三个上游拨号器。协议测试覆盖 stop/partial/final/error/ended 与凭据脱敏。
- **批五（独立评估）：渠道插件本体**。feishu/wecom/wechat/telegram/dingtalk 五 Go 插件的迁移策略（TS 重写为受信适配器 vs 插件运行时派发）与 P10/P22 协调后单列，不阻塞批一至批四。

## 3. 验收映射（worklist P15 验收逐条）

- 签名伪造/重放拒绝 → 批三（Host token HMAC+TTL+幂等键=事件 ID）+ 批五（provider 签名验证在插件侧）。
- 平台消息 ID 去重 → 批二（delivery key）+ 批三（稳定派生 commandID/sessionID）。
- 外发成功但回执丢失不盲目重发 → 批二（MarkSent 状态机+租约；delivery key 幂等重入队）。
- 租户/绑定撤销生效 → 批三（身份解析端口，依赖 P01 渠道绑定面）。
- ASR stop/partial/final/error/ended 与旧客户端一致 → 批四协议测试。
