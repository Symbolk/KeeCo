# 旧系统资产清单（asset inventory）

盘点日期：2026-09-17。来源：对 `TongminLAIC-AI-Platform` 的只读代码核查（以下引用均为该仓库内路径）。本清单是 S0 交付物，记录每类资产的去向与验收方法；列入清单不代表已迁移。

> **2026-09-19 M01a 更新（第二轮审查后重建）**：机器可读账本已建（`tool/table/writer/file-source-coverage.json`，共 1323 条〔tool 168 / table 1090 / writer 52 / file-source 13〕，扫描/校验工具见 `scripts/migrate-data/`），本节更新口径以账本为准。**修正一**：`tlaic-agent-dataize` 与 `tlaic-package-conformance` 是一次性 plan/apply 与检查 CLI，不是第 1 节所说的"worker 型进程"（第 1 节保留原文以供对照，处置见 `retirement-register.md` 1.1）。**修正二**：`tlaic-gateway` 构造了 `APIKeyRotationSweeper`（gateway `module.go:102`），但 `RevokeDue` 在 backend 无任何调用点——休眠代码，不计入活跃写入方。**口径**：全仓 128 个名为 `main.go` 的文件 = 120 个 `package main` 入口目录（账本 tool 条目：48 非隐藏 + 72 隐藏〔54 `.local` + 18 `.codex-docs-release`〕）+ 8 个 `package builtinproduct` 编译进单体的内置产品（`plugins/builtin` 下 memory/agent/channel×5/orchestrator 各一，随 `tool:backend/cmd/tlaic-api` 处置）；`go.mod` 48 个（24 非隐藏）。**表账本按迁移集分离建模**（第二轮审查修正，不再把全仓所有 migrations 目录混入同一生命周期）：仅 `backend/migrations` 是生产序列，按重命名折叠后 418 个规范名（371 live / 35 dropped / 12 temp，53 个含条件或动态 DDL 需人工复核）；`.codex-docs-release`（282 条）与 `.local/conversation-contract-validation`（390 条）各自的序列独立折叠为带集合前缀的条目（如 `table:.codex-docs-release/backend/migrations::<name>`），永不并入生产生命周期、也不隐藏，来源路径/摘要逐条对应真实文件。表账本是**迁移候选与历史账**（含已删、TEMP 与影子副本表），**不是实际数据库存活表快照**，与手工统计的 357 张存活表口径不同属正常。`.local` 下另有 `diagnose-main.go`/`seed-main.go` 等以 `main.go` 结尾的草稿（非入口文件），不入账。

总况：Go 模块 `tlaic/backend`（Go 1.26），约 3,871 个 Go 文件（2,105 非测试），23 个 `cmd` 二进制，416 个 SQL 迁移（357 张唯一表），约 31 个 internal/modules 限界上下文。前端为独立 React SPA（`frontend/`），制品已由本工程原样导入托管。

## 1. 长驻服务（4 个）

| 服务              | 位置                                    | 用途                                                                                                                                                                                                                 | 去向                                                            |
| ----------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| tlaic-api         | `backend/cmd/tlaic-api/main.go`         | 单体 API：全部 center/tenant/self/runtime/gateway-facade 路由、WS、约 18 个进程内后台任务；装配于 `internal/bootstrap/apiprocess/bundle.go`（约 1900 行）；默认监听 `0.0.0.0:28080`（`backend/config.example.yaml`） | 按域拆入 KeeCo Node Gateway 与后续 worker；不做整体代理         |
| tlaic-gateway     | `backend/cmd/tlaic-gateway/main.go`     | 模型网关进程（OpenAI/Anthropic/Gemini 兼容面 + 计量）；容器 8081；SIGTERM 无限排空                                                                                                                                   | S2 迁入 Node 模型网关                                           |
| tlaic-plugin-host | `backend/cmd/tlaic-plugin-host/main.go` | 插件数据面 HTTP 执行权威，回环 127.0.0.1:19090，路由白名单 + Ed25519 证明密钥                                                                                                                                        | S1—S2 以 Node 隔离执行宿主重设计（不受信插件不进 Gateway 进程） |
| tlaic-build-plane | `backend/cmd/tlaic-build-plane/main.go` | 隔离 OCI 构建面（buildctl/railpack/trivy/oras/cosign），127.0.0.1:18094                                                                                                                                              | 评估是否保留为独立外部服务（允许非 Node 工具）                  |

另有两类 worker 型进程：`tlaic-agent-dataize`（TL-Claw/ArtifactTrace 数据化）、`tlaic-package-conformance`（沙箱包一致性）。

## 2. Go 工具 / SDK（17 个 CLI）

`tlaic-plugin`（validate/init/scaffold/runtime_build）、`plugin-pack`、`check-plugin`、`gateway-conformance-audit`、`canonicalize-draft-specs`、`generate-cordis-plugin-spec`、`seed-ucp-dap`、`tlaic-admission-attestation-repair`、`tlaic-agent-seed`、`tlaic-community-skills`、`tlaic-skills-seed`、`tlaic-secrets-rotate`、`tlaic-draft-plugin-vocabulary-repair`、`tlaic-runtime-init`、`authz-demo`、两个 conformance CLI。去向：维护类工具按需以 Node/TS 重写（seeds、validate、rotate 优先）；一次性修复类不迁移。仓库根的 `backend/*.test`、`backend/tlaic-api`（113MB）为提交的构建产物，不属于源资产。

关键第三方依赖（`backend/go.mod`）：chi v5（路由）、pgx/v5（无 ORM，手写 SQL 仓储）、go-redis v9（限流/OTP/配额，非协作传输）、cloudwego/eino + ark（LLM 编排）、MCP go-sdk v1.7、moby/moby + OCI 系（沙箱）、OTel/Prometheus/zap、larksuite SDK、coder/websocket、cuelang + jsonschema、shopspring/decimal（计费）。自有 replace 模块：`plugins/builtin/*`（orchestrator SDK、5 个渠道、13 种编排模式、code-workspace、keeco-office、summary-memory）。

## 3. 数据表（357 张，按域）

| 域             | 代表表（迁移编号）                                                                                                                                                                     | 去向                                   |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| 租户/组织      | tenants、tenant_settings/quotas/roles、teams、org_sync_runs（0001–0037）                                                                                                               | S2 身份租户域重建，映射见 data-mapping |
| 身份认证       | users、roles/permissions、user_login_events、user_external_identities、service_accounts、platform_enterprise_oauth/login_hosts/branding                                                | S2；密码 PBKDF2-SHA256 600k 需兼容校验 |
| 模型中心       | model_providers（凭据 AES-GCM 密文）、model_catalog/price/specs/grants/provider_routes、monthly_quotas                                                                                 | S2                                     |
| 网关计量       | gateway_api_keys/oauth_clients/client_certificates/request_traces/trace_llm_payloads、model_usage_events、agent_usage、usage_delivery_failures、provider_bills、billing_exchange_rates | S2；计量为权威账本不得用诊断事件替代   |
| 会话/协作      | 30+ `runtime_*`、collaborations、collaboration_threads/messages/events/collaborators/resources、`matter_*`（0362–0388）                                                                | S1 起原生重建；旧数据分类迁移/只读     |
| Agent 生命周期 | 45+ `agent_lifecycle_*`（drafts/revisions/admissions/releases/deployments/outbox/idempotency/workflows）                                                                               | S1—S2 按新生命周期重建                 |
| 插件/技能      | plugin_projects/revisions、plugin_market__、plugin_enterprise__、plugin_runtime_*（0408–0413）、skill_projects/drafts/revisions/assets                                                 | S1 导入流水线 + S2 平台                |
| 知识/记忆      | knowledge_documents、embedded_knowledge_datasets/documents/chunks（bytea）、matter_memories                                                                                            | S3                                     |
| 沙箱           | 90+ `sandbox_*`、`tl_claw_*`                                                                                                                                                           | S3，多数可退役                         |
| 遗留实例       | agent_instances、instance_routes、scheduling_queue、compute_nodes、legacy_runtime_retirement_evidence                                                                                  | 分类退役（OpenClaw/TL-Claw 时代）      |
| 文档           | document/office_proposals+revisions+receipts（bytea ≤20MB）                                                                                                                            | S3 Document 域                         |
| 其他           | audit_logs、automation_tasks/runs、asr__、observability__、channel_outbound_messages、business_case_*、recruitment                                                                     | 按域销账                               |

文件存储（无对象存储）：`/var/lib/tlaic/runtime`（沙箱）、`/var/lib/tlaic/plugin-code`、`/var/lib/tlaic/code-workspace`、`plugins.artifacts.root`（Ed25519 签名 bundle）、镜像内置 `/opt/tlaic/plugin-packages`。去向：S3 制品存储适配（元数据与字节分离）。

## 4. 后台任务（写入方清单，切换前必须停用）

tlaic-api 进程内（`bundle.go:869-1722`）：插件安装执行器、知识生命周期恢复、插件生命周期恢复投影（1s）、托管插件恢复（10s）、agent 输出增量唤醒、消息外发 dispatcher（渠道回执 outbox）、协作 run/input/planning-memory reconciler、实验晋升结算、自动化 dispatcher（去重 (task, occurrence)）、插件市场投影 worker、运行时执行恢复驱动、遥测池仪表（15s）。tlaic-gateway：API key 轮换清扫、trace 心跳。usage 投递失败重试。另有 pg_notify 唤醒（`runtime_orchestration_events`、`runtime_agent_output_deltas`）。

> **2026-09-19 M01a 更新**：上述清单已逐条机器化到 `writer-coverage.json`（52 条：bundle 显式注册 16〔其中 6 处条件注册〕、`time.NewTicker` 循环 30、`AsyncLLMPayloadCapture` 1、harness control_store 1、pg_notify 唤醒 4）。停用证明方法按 writer.form 分层，见 `cutover-runbook.md` 第 1 节。gateway 的 trace 心跳为逐请求心跳（`pipeline.go:992`），API key 轮换清扫处于休眠（见顶部修正二）。

## 5. 部署依赖

Compose：api（8080，挂 docker.sock，stop_grace 11m）、gateway（8081）、frontend（nginx）、edge（Caddy 80/443）、一次性 code-workspace；网络 tlaic + tlaic-sandbox（172.29.0.0/24）。数据库栈：postgres:17 + redis（自定义 entrypoint）。外部依赖：PostgreSQL 17、Redis、Docker daemon、可选 BuildKit/RAGFlow/OpenViking(1933)、模型供应商（Volcengine Ark/Anthropic/Gemini/OpenAI 兼容/sophnet）、SerpAPI、讯飞/DashScope ASR、5 个 IM 渠道、Alertmanager。配置：单一 YAML（`security.encryption_key/session_key/gateway_key/admission_key`）；`backend/.env` 与根 `.env` 含真实端点/凭据，迁移时按敏感数据处理。可观测栈：prometheus/alertmanager/grafana/loki/tempo/otel-collector。

## 6. 验收方法

- 每个域迁移时对照本清单 + `data-mapping.md` 的实体映射做数量与抽样对账。
- 后台写入方在 `cutover-runbook.md`（S4）建立停用清单，逐项销账。
- CLI 工具重写后以同等输入样本比对输出。

> **2026-09-19 M01a 更新**：以上三项均以机器账本为对账底册——`validate-ledger` 保证账本与旧仓源码逐字节可复现，账本漂移即校验失败；退役销账登记于 `retirement-register.md`。
