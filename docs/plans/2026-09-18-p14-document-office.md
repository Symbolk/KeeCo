# P14 — Document/Office 分批迁移计划（2026-09-18 调研）

**2026-09-19 基线纠正：** 下文关于“Python/Node 独立产品”的历史判断未覆盖真实 Go runtime 生产入口，不能作为全部 16 工具的迁移依据。当前按 [Office 生产基线复核](2026-09-19-office-baseline-review.md) 执行：先收编纯 PPTX TS 计算内核，再移植 Go 工具编排和其他格式引擎；不保留 Go/Python 运行依赖，不复制独立 HTTP/MemoryOfficeStore 权威。

来源（全部只读核查，2026-09-18）：

- 旧仓 `backend/internal/modules/document/`（约 2.5k 行 Go，不含测试）
- 旧仓迁移 `0344_document_authority.sql`、`0402_document_revision_format.sql`、`0403_document_revision_source_name.sql`、`0404_document_partial_proposals.sql`
- 旧仓 `plugins/builtin/tool/keeco-office/`（README、manifest.json；内核为 Python/Node 独立产品）
- 旧仓 `internal/bootstrap/apihttp/plugin_tools.go`（插件工具调用 handler，140 行）
- 前端契约 `src/client/shared/api/office.ts`（579 行，只读权威）
- 本仓 `docs/migration/api-inventory.md` 第 26 行、`docs/migration/data-mapping.md` 第 28 行、`docs/migration/collaboration-baseline.md` 第 7 节

## 1. 调研结论

### 1.1 平台权威面（document 模块）

- **领域**（`domain/types.go` 453 行）：`Document`（版本化字节，bytea ≤20MB，digest=裸 hex sha256 无 `sha256:` 前缀、format 七值 pptx/docx/xlsx/pdf/markdown/text/code、code 必须有 sourceName 扩展名）、`Proposal`（pending/committed/partially_committed/rejected）、`Receipt`（每次提交强制）、`CommitRequest`（ExpectedVersion CAS，Revision.Version=Expected+1，提案 ≤100，回执必填）、`Grant`（Host 密封的人类审阅边界，按 format 严格收窄字段组合）、`InvocationScope`（调用级授权，undo/confirm 才可带 Read*，proposalId 仅 confirm/reject）、`HostClaims`（grants ≤16、去重、idempotencyKey 与 argumentsDigest 成对）。
- **存储**（`repository/postgres/store.go` 331 行 + `revision_metadata.go`）：`Store` 接口 = CheckReady / Transact（旧 in-process 调用遗留）/ ReadDocument / ReadProposal / ListProposals / ReadReceipt / CommitBatch（原子：CAS 版本 + 提案写 + 回执落库，幂等键重放须逐字节同输入否则 ErrIdempotency）。
- **迁移**：三表 `document_revisions`（PK tenant+owner+document+version）/ `document_proposals`（PK +proposal_id，FK 到基版本）/ `document_receipts`（PK +request_key）。0344 曾从 0298 office_* 旧表全量拷贝（105 修订/3 提案/194 回执）——本平台为新建库，不搬旧数据，但结构逐字段对齐以备生态兼容。
- **Host 回调 API**（`transport/http/host.go` 573 行 + `host_preview.go` + `invocation.go`）：9 条路由——GET/POST `/attachments`、`POST /invocations/verify`、`POST /artifacts`、GET `/documents/{id}`、GET `/documents/{id}/proposals`、GET `/documents/{id}/receipts/{key}`、POST `/documents/{id}/commit`、POST `/documents/{id}/preview`。一律 `Authorization: Bearer <host token>`，claims 校验失败 401，越权答 404（不泄露存在性）。
- **Host 令牌**（`integration/hosttoken/` 约 500 行）：HMAC 签名、TTL ≤2 分钟、grants/invocation scope 随令牌密封；`NewWithDocuments` 变体把文档归属校验绑进解析。
- **人类入口**（`transport/http/handler.go` 71 行）：通用 Invoke(operation, input, Idempotency-Key)，错误码 office_unavailable/office_not_found/office_version_conflict/office_idempotency_conflict/office_invalid_request + InvocationError 422。**当前前端不走此口**（见 1.2），按旧仓注释它属于 M2.2 前遗留。

### 1.2 前端真实调用面

- `invokeOffice` 走 `POST /api/self/v1/plugins/deployment:keeco.office.office/tools/{tool}`，16 个工具名（capabilities/create/open/inspect/render/transact/compose/startgeneration/updateoutline/generatepage/propose/confirm/reject/undo/export/listproposals），带 `Idempotency-Key`；`render` 预览走 agent-attachments 下载并前端 SHA-256 校验（P13 已交付该下载口）。
- 旧仓该路由在 `bootstrap/apihttp/plugin_tools.go`：handler 只做会话身份、路径/输入校验、错误面（401 unauthorized / 404 plugin_tool_not_found / 400 invalid_request / 503 plugin_tool_unavailable / 透传 PluginToolFailure 4xx-5xx），真实执行经 `PluginToolInvoker` 端口进插件运行时。**我方 P10 已交付安装生命周期与 Cordis 受信装配，但逐工具调用派发面尚未迁移**——这是 P14 的前置缺口（旧仓归属 bootstrap，横跨 P02/P10）。

### 1.3 keeco-office 内核

独立产品（Python 运行时 + Node kernel + 自带 UI），README 明确"平台默认以静态 builtin 方式装配"。16 工具契约（inspect 游标/contentSlice/propose→confirm/逐页生成/updateoutline 等）体量远超单批次。内核策略（Node 重写 vs 包装现有 kernel 进程）需要与 P07/P10 协调后单列子批次，不阻塞平台权威面迁移。

### 1.4 协作联动

collaboration-baseline 第 7 节：回执从成功工具活动输出提取（SHA-256）、DocumentReceiptDigest 游标、document_verification_missing 规划错误——属 P05 消费侧，本平台面落地后由 P05 侧核对接线。

## 2. 分批计划

- **批一：权威域核心 + 存储**。`packages/document/`：domain（Document/Proposal/Receipt/CommitRequest/Grant/InvocationScope/HostClaims 校验与 XLSX range 解析，逐分支对齐旧仓 Valid()）、迁移 0026（三表，platform 风格 FK RESTRICT）、memory+pg 双仓储（CommitBatch 原子 CAS + 幂等回执：同键同摘要回放、同键异输入 409）。契约测试覆盖版本冲突不覆盖他人修改、重复提交不重复改文档。
- **批二：Host 令牌 + 回调 9 路由**。hosttoken HMAC 签发/解析（密钥来自 YAML 基础设施配置，TTL ≤2min）、9 路由 REST + app.ts 接线、越权 404/坏令牌 401/commit 全链路测试。
- **批三：插件工具调用面**。`POST /api/self/v1/plugins/{installation}/tools/{tool}` 的 handler 与 `PluginToolInvoker` 端口；先盘点旧仓 bootstrap 到 pluginruntime 的派发链，无真实执行目标时保持端口+有界 503（plugin_tool_unavailable），绝不伪造工具结果。
- **批四：集成与联动**。orchestration/attachments 桥（接 P13 agent-attachments）、version_events、ReadRevisionMetadata、（如确认仍需）人类 Invoke 端点；协作回执提取与 document_verification_missing 留给 P05 侧核对。
- **批五（独立评估）：Office 内核**。16 工具契约盘点 + 内核策略决策；体量与依赖（Python 引擎/OOXML 库）单列。

## 3. 验收映射（worklist P14 验收逐条）

- 历史正文/附件摘要与版本链一致 → 批一（digest CHECK + CAS）+ 批四。
- 重复工具调用不重复改文档 → 批一 receipts 幂等 + 批三 Idempotency-Key 透传。
- 版本冲突不覆盖他人修改 → 批一 CommitBatch CAS。
- 撤权后的读写/下载拒绝 → 批二 token/claims 收窄 + 404 语义。
- 编辑器行为保持 → 批三工具面 + 批五内核。
- 不以最后写入覆盖替代旧语义 → 全部批次禁用 last-write-wins。

## 4. 依赖确认

P01（身份）/P05（协作）/P13（制品附件）均已交付并有验证记录；批三依赖的插件运行时派发面归属需在批三开工前先盘点 P02/P10 留白清单。
