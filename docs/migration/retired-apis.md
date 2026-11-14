# Retired APIs

## Assistant session APIs

Session is the conversation identity. The retired Assistant and Collaboration business interfaces have no independent writers. The former `/api/v1/assistant/` session, draft, submission, artifact, control, event and queued-input endpoints are retired. The assistant role in model histories remains part of the model protocol.

## Application catalog and installation APIs

The `/api/v1/applications` and `/api/v1/app-store` API families are retired. Published skills and agents use `/api/v1/plugin-resources`. Desktop Feishu calendar sources and authorization use `/api/v1/plugins/installations/:pluginId/feishu-calendar`. Existing resource installations keep their IDs and pinned revisions. Historical application packages and Session deliveries remain readable.

## OCI agent APIs

The October 2026 retirement covers OCI Studio snapshots, agent runtime-package drafts (including validation, compilation and image file inspection), runtime-package image inspection and local catalog routes, and the agent-center sandbox-package installation endpoint. The API coverage ledger lists each retired method and path. Native and Git builds, generic sandbox execution, container image digests and historical records retain their existing contracts.

## 历史共享库验收

P19 的批次脚本及其逐端点运行记录保存在基线提交 `873f8bd83d5c8dab16268d29ba08fc3a1304603e` 的 `scripts/acceptance/` 和 `docs/migration/api-coverage.json` 中。当前验收使用独立存储，见[隔离验收](../../scripts/acceptance/README.md)。
