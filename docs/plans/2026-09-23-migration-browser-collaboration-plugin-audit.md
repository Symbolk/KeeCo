# Migration, Browser, Collaboration and Plugin Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Establish the truthful current migration gap inventory, then make the unchanged original browser collaboration journey and the installed plugin execution path usable against the real Node application.

**Architecture:** Keep `src/client` unchanged and treat its HTTP/WebSocket traffic as the compatibility contract. Fix behavior in the canonical `/api/v1/*` services and expose old `/api/self/v1/*` or `/api/center/v1/*` routes only as thin aliases to the same handlers. Official Cordis plugins own service lifecycle; PostgreSQL ledgers remain execution, collaboration, installation and recovery authority.

**Tech Stack:** Node.js 24, strict TypeScript, Fastify, official `cordis`, PostgreSQL, Vitest, Vite, the existing React client and a real Chromium browser session.

---

### Task 1: Re-establish a truthful build and migration baseline

**Files:**

- Modify: `packages/agent-platform/src/types.ts`
- Create: `docs/verification/2026-09-23-migration-browser-collaboration-plugin-audit.md`
- Read: `docs/migration/api-coverage.json`
- Read: `docs/plans/2026-09-19-migration-status.md`

**Step 1: Run the repository gate before product debugging**

Run: `npm run check`

Expected: either PASS, or the first concrete compiler/test/format failure is recorded without promoting migration status.

**Step 2: Add the missing graph build error code**

Add `native_graph_invalid` to `AgentPlatformErrorCode`, matching the already implemented `compileNativeGraphBuild` failure path.

**Step 3: Verify the graph builder and TypeScript closure**

Run: `npx vitest run tests/native-graph-build.test.ts && npx tsc -b`

Expected: PASS.

**Step 4: Re-run the gate far enough to expose the next real blocker**

Run: `npm run check`

Expected: PASS or a captured, reproducible next blocker.

### Task 2: Audit declared coverage against code and the frozen browser client

**Files:**

- Modify: `docs/verification/2026-09-23-migration-browser-collaboration-plugin-audit.md`
- Read: `src/client/shared/api/`
- Read: `apps/api/src/`
- Read: `packages/`

**Step 1: Regenerate and validate the route ledger**

Run: `node scripts/check-api-coverage.mjs`

Expected: the ledger reports all locator/digest drift; no count is interpreted as business acceptance.

**Step 2: Classify every migration domain**

Record each domain as implemented-and-exercised, implemented-unverified, partial, explicitly unsupported, or missing. Separate HTTP shape, authorization, durable business effect, restart recovery, old-data migration and original-page evidence.

**Step 3: Prioritize the user-visible critical path**

The first implementation priority is: register/login → create/open collaboration → WebSocket subscribe/reconnect → send/continue/cancel → select an installed plugin → observe a real tool result. Do not promote unrelated endpoint status while this path is broken.

### Task 3: Boot the real application and capture the browser failure trace

**Files:**

- Read: `config/local.yaml`
- Read: `apps/api/src/app.ts`
- Read: `src/client/app/pages/AgentPage.tsx`
- Read: `src/client/shared/api/collaborationRuntime.ts`

**Step 1: Start PostgreSQL and apply forward-only migrations**

Run: `npm run infra:up && npm run db:migrate`

Expected: readiness dependencies are available and all migrations through the current repository head are applied.

**Step 2: Build and start the single-port application**

Run: `npm run build && npm start`

Expected: `http://127.0.0.1:4310` serves the unchanged client and `/health/ready` reports ready.

**Step 3: Exercise the browser as a real personal user**

Use the original page to register or log in, create a collaboration, open its runtime channel, send a request and inspect visible state plus HTTP/WS traffic.

Expected: the first failing request/frame and server-side error are captured with exact route, status/code and UI symptom.

**Step 4: Turn the browser failure into a focused regression test**

Create or extend the nearest existing test in `tests/api-collaboration-legacy.test.ts`, `tests/collaboration-ws.test.ts`, `tests/collaboration-ws-p06.test.ts` or `tests/collaboration-ws-session.test.ts`.

Expected: the new test fails before the behavior fix.

### Task 4: Repair the core collaboration journey

**Files:**

- Modify when evidence requires: `apps/api/src/collaboration-legacy.ts`
- Modify when evidence requires: `apps/api/src/collaboration-ws.ts`
- Modify when evidence requires: `apps/api/src/collaborations.ts`
- Modify when evidence requires: `packages/collaboration/src/service.ts`
- Test: the focused collaboration tests selected in Task 3

**Step 1: Implement the smallest canonical service fix**

Keep identity, membership, tenant/workspace scope, idempotency, replay cursor and runtime authority checks in the shared service path. Legacy routes must delegate and must not own divergent business logic.

**Step 2: Verify reconnect and revocation behavior**

Run the focused WS/REST tests for subscribe, replay, session revalidation, membership loss and command idempotency.

Expected: PASS with no fabricated run, event or tool success.

**Step 3: Repeat the browser journey**

Expected: collaboration state survives refresh/reconnect; commands visibly settle from persisted events.

### Task 5: Verify and repair plugin installation-to-execution accuracy

**Files:**

- Modify when evidence requires: `apps/api/src/plugin-platform.ts`
- Modify when evidence requires: `apps/api/src/plugin-tools.ts`
- Modify when evidence requires: `apps/api/src/plugin-execution.ts`
- Modify when evidence requires: `apps/api/src/execution-binding.ts`
- Modify when evidence requires: `packages/plugin-platform/src/service.ts`
- Modify when evidence requires: `packages/execution-plane/src/worker.ts`
- Test: `tests/api-plugin-platform.test.ts`
- Test: `tests/api-plugin-tools.test.ts`
- Test: `tests/plugin-platform.test.ts`
- Test: `tests/production-execution-wiring.test.ts`

**Step 1: Exercise a real installed trusted plugin from the browser-visible flow**

Verify catalog/revision selection, installation, activation, capability discovery, authorization binding, actual tool execution and cleanup. Imported-but-not-executable packages must remain visibly distinct.

**Step 2: Verify API and worker parity**

Run a published Agent with a pinned Skill/plugin through both API and independent worker composition. Assert the same instruction bytes, capability identity, grant checks, usage/trace handling and terminal result.

**Step 3: Add a regression test for every discovered drift**

Expected: tests fail on stale revision, missing grant, unsupported host, missing executor or activation cleanup failure; no path reports a synthetic success.

### Task 6: Close the first implementation batch with evidence

**Files:**

- Modify: `docs/verification/2026-09-23-migration-browser-collaboration-plugin-audit.md`
- Modify only if evidence changes: `docs/plans/2026-09-19-migration-status.md`

**Step 1: Run focused tests and browser replay**

Expected: the collaboration and plugin critical path passes in the original page and in focused automated tests.

**Step 2: Run repository gates**

Run: `npm run frontend:check && npm run check`

Expected: PASS. If a shared-workspace blocker remains, record its exact owner/file/failure and retain the goal as active.

**Step 3: Publish the remaining gap matrix**

Record what is still missing by domain, with the next three implementation priorities. Do not mark S4 complete without migration, byte/credential reconciliation, writer-stop and rollback evidence.
