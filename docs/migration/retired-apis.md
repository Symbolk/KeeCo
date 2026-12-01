# Retired APIs

## Assistant session APIs

Session is the conversation identity. The retired Assistant and Collaboration business interfaces have no independent writers. The former `/api/v1/assistant/` session, draft, submission, artifact, control, event and queued-input endpoints are retired. The assistant role in model histories remains part of the model protocol.

## Application catalog and installation APIs

The `/api/v1/applications` and `/api/v1/app-store` API families are retired. Published skills and agents use `/api/v1/plugin-resources`. Desktop Feishu calendar sources and authorization use `/api/v1/plugins/installations/:pluginId/feishu-calendar`. Existing resource installations keep their IDs and pinned revisions. The storefront editor, catalog initialization and package archive browsing endpoints are retired. AppWeave installs the verified generated plugin directly. Session attachments and execution bindings continue to use their existing references.

## Independent capability authorization APIs

The November 2026 retirement covers the account capability settings, the old account authorization list and revoke endpoints, and the former run approval offer and submit paths. Authenticated requests to those endpoints return HTTP 410. Current clients use `/api/v1/account/permission-activity` for permission activity and `/api/v1/runs/:runId/approvals/:callId/task-authorization` for task-scoped approval. Historical approvals remain available in permission records. Resource permissions, connected-account grants, and session approval continue to apply.

## OCI agent APIs

The October 2026 retirement covers OCI Studio snapshots, agent runtime-package drafts (including validation, compilation and image file inspection), runtime-package image inspection and local catalog routes, and the agent-center sandbox-package installation endpoint. The API coverage ledger lists each retired method and path. Native and Git builds, generic sandbox execution, container image digests and historical records retain their existing contracts.

## 历史共享库验收

P19 的批次脚本及其逐端点运行记录保存在基线提交 `873f8bd83d5c8dab16268d29ba08fc3a1304603e` 的 `scripts/acceptance/` 和 `docs/migration/api-coverage.json` 中。当前验收使用独立存储，见[隔离验收](../../scripts/acceptance/README.md)。

## 旧库一次性迁移脚本

统一 Session 割接（US12/M01/M02）的一次性排练、清点与校验工具，以及三个零引用的旧库检查脚本，已从工作区退役；最后一次包含它们的提交是 `ae3c633a`。退役范围：`scripts/migrate-data/` 下的 `import-feedback-records.mjs`、`import-runtime-sessions.mjs`、`inventory-unified-session-cutover.mjs`、`p22-model-catalog-rehearsal.mjs`、`rehearse-legacy-imports.mjs`、`verify-feishu-directory-copy.mjs`、`verify-legacy-key-copy.mjs`，以及根级的 `scripts/import-legacy-documents.mjs`、`scripts/inspect-legacy-model-tables.mjs`、`scripts/inspect-legacy-pricing.mjs`。

它们包装的恢复路径保留在包内（`@keeco/document` 的历史导入、`@keeco/model-gateway` 的旧目录导入、`@keeco/usage` 的旧用量导入、`@keeco/traces` 的旧轨迹归档）。迁移台账工具（`scripts/migrate-data/scan-ledger.ts`、`validate-ledger.ts`、`manual-overrides.ts`、`lib/`）与 `reconcile-model-catalog.mjs` 有测试消费者，继续保留。需要重跑退役脚本时，从上述提交检出。
