# Standard Plugin Market Bridge Implementation Plan

**Goal:** Make the unchanged tenant plugin-management page manage real standard Agent Plugins installations through the existing durable service.

**Architecture:** Keep `StandardPluginService` and `InstalledMcpOwner` as the only installation and resource authorities. The market HTTP layer is a shape adapter: its list and synchronous lifecycle commands re-read tenant-scoped standard records, enforce the standard service's authorization/CAS checks, and project owner liveness. A legacy market release without an exact standard package revision remains non-installable; the bridge never interprets its arbitrary JSON as executable bytes.

**Tech stack:** TypeScript, Fastify, PostgreSQL, Vitest, official MCP SDK, unchanged React client.

---

### Task 1: Tenant-scoped standard reads

- Extend `packages/plugin-platform/src/standard-service.ts` with authorized revision and installation listing methods; return copied records only for the actor's tenant.
- Test reads and cross-tenant isolation in the standard service suite.

### Task 2: Market lifecycle adapter

- Extend `apps/api/src/plugin-market-lifecycle.ts` with the composed standard service and MCP owner readiness callbacks.
- Serve installable standard revisions and installed-package list/detail. Translate market install, activation, revocation and retirement requests into standard service calls with exact package/installation identity, idempotency and CAS; never acknowledge an operation before the standard service settles.
- Add a durable market activation command receipt so replaying an idempotency key after later disable cannot silently re-enable a package. A claimed but unsettled command must fail closed rather than guessing whether the external resource was acquired.
- Keep unsupported legacy releases and configuration operations explicitly unavailable; do not invent plugin configuration or resource ownership.

### Task 3: Production composition and truthful catalog

- Wire the adapter in `apps/api/src/app.ts` only when the durable standard service exists.
- Mark market releases without a standard package binding as non-executable in `apps/api/src/plugin-market-catalog.ts`; keep their catalog metadata discoverable.

### Task 4: Verification and commit

- Add PostgreSQL API coverage for standard package import → market install/list → approval/enable → live projection → disable/retire, including failure and cross-tenant cases.
- Verify the existing tenant page in Chrome against the real single-port application.
- Run focused tests, `npm run check`, update the migration audit and commit the verified changes.
