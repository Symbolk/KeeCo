# CLAUDE.md

@AGENTS.md

`AGENTS.md` 是 Claude Code、Codex 及其他智能体共用的唯一项目指令。新增或修改项目规则只改 `AGENTS.md`，不要在本文件重复。

所有前端新增、修改、重构和审查任务，先读取 [AGENTS.md](./AGENTS.md) 的当前规则，并主动应用 `product-first-frontend` Skill，无需用户提醒。Claude 路径为 `~/.claude/skills/product-first-frontend/SKILL.md`；Codex 路径为 `~/.codex/skills/product-first-frontend/SKILL.md`。其他机器按技能名称定位；缺失时说明实际情况并遵循 AGENTS.md 中的原则。

页面只组织标题、次级标题、标签与真实正文，删除功能介绍、设计意图和 AI 视角填充。每次任务同时优化相关路径的可发现性、操作步骤、信息优先级、上下文保留、等待/失败恢复及窄屏/键盘体验，并以实际行为验收；不能只做文字和样式清理。必要错误、授权及操作后果不得删除，共享问题优先修复共享组件。

本节及 AGENTS.md 的当前前端要求取代下文历史迁移阶段的前端冻结说明；不扩大本次任务范围，不解除身份、授权、数据和隔离验收约束。

## Unified Session design handoff (2026-09-29, next assigned phase)

2026-10-06 scope amendment: independent WorkItem tracking is formally retired, as permitted by the user. `runtime/WORK-ITEM-RETIREMENT.md` supersedes the earlier requirement to migrate work-items into Session. Historical tables and regression code remain; no Session work-item capability is claimed. Participants, delegation, interactions and resources retain their existing Session ownership.

Latest explicit decision: retire both Assistant and Collaboration as product/business concepts while preserving useful capabilities. Retire AssistantSessionService, legacy assistant_* business writers, app/assistant, assistantApi, its dedicated reducer, and the default /assistant entry; use Session directly. Standard model protocol role="assistant" and provider/log format fields remain valid only at protocol/history boundaries, not as product identity or business mode. Do not globally replace these protocol strings. The final runtime must not retain a Collaboration aggregate/mode/root ID, outer-run authority, dual membership mirrors, or a production dependency on `@keeco/collaboration`. Move capabilities into Session participants/delegation/work-items/interactions and existing execution/document/artifact owners. `bindSession`/`SessionJoinMirror` are transitional, not final acceptance. Preserve migration evidence and historical data; do not delete data or overwrite ongoing work. Apply this requirement to US08–US11 and M06; prior package-retention guidance is superseded.

The user has requested a neutral, stable Session identity above ordinary/assistant/collaboration forms and authorized necessary breaking changes for that refactor, including the relevant frontend data flow. The consolidated design entry is `docs/plans/2026-09-29-harness-session-system-design.md`, covering Harness completeness through the product Session. The sole implementation plan remains `docs/plans/2026-09-29-unified-session-runtime-implementation.md` (US01–US14). Generic execution contracts and coverage are in `runtime/HARNESS-EXECUTION-CONTRACTS.md` and `runtime/HARNESS-COMPLETENESS-MATRIX.md`; Session contracts, UX, acceptance, and the agent prompt remain under `runtime/UNIFIED-SESSION-*`. For a task explicitly assigned to implement this plan, it supersedes the old "all sessions are collaboration rows" direction and the frontend freeze only within the required unified-session scope. It does not authorize unrelated UI redesign, deleting existing data, or starting implementation/deployment merely by reading this note. The current handoff is design only; deployed runtime status is unchanged. Preserve the existing execution ledger, input evidence, fences, receipts, and local Cordis ownership; retire duplicate authorities rather than adding another engine. The root KEECO Markdown ledgers were removed on 2026-10-19 at the user’s request. Determine implementation status from current code, tests, and retained reviews; historical ledger references are not instructions to recreate those files. Continue to honor the development/then-unified-verification rule below.

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Current runtime design and development rules (2026-09-29)

The project plugin system means Cordis plugins. User-facing plugin lists must come from real Cordis Profile/Loader declarations, sealed native entries, and current-process Cordis Fibers, not generic tool offers, MCP connection records or Agent Plugins market packages. Use the current Cordis Profile/Loader inventory and sealed native entries as the implementation authority. Plugin discovery does not grant an Agent execution binding or tenant rights to unload infrastructure. Keep business capability ports separate while adapting them to the same Cordis ownership.

Retained behavior contracts: `runtime/KEECO-CONTRACTS.md`; reuse map: `runtime/ADOPTION-MAP.md`. The former root handoff, status, development, verification, and delivery documents have been removed; their historical P01–P16 references do not establish current completion status. Complete C01–C12 mechanisms before full business adaptation; switch all direct module consumers together at P10, never mix upstream services with the local Cordis kernel. The old DSH-named documents and source-migration plan are navigation only.

Use the local Cordis kernel and KeeCo-owned contracts. Reuse good upstream source, implementation logic, interface shapes, and Profile/Include semantics where useful; preserve correct existing behavior and avoid unnecessary large rewrites. Do not import, re-export, alias, dynamically load or depend on DSH application runtime modules. Do not restore the 23 removed mirror workspaces or copy more upstream packages to satisfy their dependency graph. Preserve attribution for adopted code. Format compatibility does not require native DSH plugin runtime compatibility.

Start with K01, then complete the core before full business adaptation. Retain correct F01–F04 ledger/persistence/stream logic and complete F05–F07; the old module-migration route is cancelled, not the necessary business and reliability requirements. Database physical names and persisted keys/values still migrate through new migrations; applied migration history is immutable. Before resuming the stopped migration session, read `runtime/CORRECTION-HANDOFF.md` and the current contracts.

By explicit user instruction, do not run tests, builds, typechecks, lint, services, probes or database migrations during development. Prepare code and test cases first; after all development and static handover, run unified K07/F08 verification. The commands below are for that final stage or explicit later user requests, not permission to run them during development.

## What this is

KeeCo is the Node.js/TypeScript backend that replaces an older Go backend for an **existing React frontend that must not be changed**. It is a local backend foundation in active migration — serving the frontend's static assets does **not** mean its business APIs are implemented. Never fake login or Agent execution to make the UI appear functional. Do not add Go code, proxies, RPC bridges, or request fallback to the old Go backend.

All backend code is ESM TypeScript, strict mode, built with project references (`tsc -b`). Node 24 / npm 11 only (`.nvmrc`, `engine-strict=true`).

## Commands

```sh
npm ci                      # install (single npm lockfile for all workspaces)
npm run setup               # create config/local.yaml if missing (never overwrites)
npm run infra:up            # local PostgreSQL via docker compose (port 55432)

npm run dev                 # tsc --watch + node --watch API on http://127.0.0.1:4320
npm run dev:client          # frontend-only dev (Vite 5173, /api proxied to gateway)
npm run build               # build:server (tsc -b) + build:client (→ dist/client)
npm start                   # serve API + built frontend on one port
npm run cli -- doctor       # CLI: doctor | monitor | runs list/show/events | users | db migrate | acp serve/connect | secrets generate-key
# First account (identity lives in PostgreSQL, never YAML):
npm run cli -- users create --email you@example.com --name "You"
```

### Tests

All backend tests live in root `tests/` (~350 files; packages and apps have no co-located tests). `npm test` = `build:server` + `vitest run`. Backend tests import packages via their `dist`, so build before running vitest directly.

```sh
npm test                                    # everything
npm test -- tests/collaboration-work.test.ts   # single file (args append to vitest)
npx vitest run tests/foo.test.ts            # single file, assumes dist is fresh
npm run test:client                         # src/client tests (own Vitest + jsdom)
```

- `fileParallelism: false` — test files share one integration database and TRUNCATE each other; don't circumvent this.
- Naming: `api-*.test.ts` = route-level suites; `*.pg.test.ts` = real Postgres; `tests/integration/` = cross-peer protocol interop (A2A/ACP/MCP); `tests/helpers/` holds fixtures (incl. `p21a-pg.ts`, a throwaway-schema PG harness that never touches the shared `keeco` schema).
- PostgreSQL-backed tests (`*.pg.test.ts` and anything using PgRunStore/Pg stores) **skip silently** unless `.local/test-database.yaml` exists. After `npm run infra:up`, create it:

  ```yaml
  database:
    connectionString: postgresql://keeco:keeco_dev_only@127.0.0.1:55432/keeco
    maxConnections: 3
  ```

- `npm run check` = lint + typecheck + server tests + client tests + build + format check. Run it (plus relevant integration checks) before delivery. CI (`.github/workflows/check.yml`) does the same against a throwaway Postgres.

## Architecture

npm workspaces: `apps/*`, `packages/*`, `src/client`.

### Entrypoints and Cordis assembly

- `apps/api` — Fastify gateway. `src/index.ts` (process entry, `--publication sha256:…` mounts a verified composition release) → `buildApp` in `src/app.ts`, a ~5,000-line **composition root**: ~150 hand-wired services (`Pg*` stores with `InMemory*` fallbacks chosen by config presence) and ~78 `register*Routes` calls. Each `apps/api/src/<feature>.ts` module's job is validate → map errors → call the service. Cordis assembly lives in `src/runtime.ts`; a single-flight execution pump in `app.ts` dispatches runs so HTTP submission never blocks on model calls.
- `apps/cli` — operator CLI plus the standalone execution worker (`src/worker.ts`), which composes the same capability plugins as the API under a separate `worker` profile. `HarnessBootstrap` (the runtime host) is created first and closed last in both entrypoints.
- Composition goes through `packages/plugins` (`@keeco/plugins`): ordered, versioned bundles → profiles (`api` / `worker` / `office`) → the local Cordis loader. Existing upstream package imports are migration work, not the target architecture. Only pre-registered trusted modules load; peer Cordis/loader versions are verified at startup; the system status exposes a config revision ID. Code replacement requires a verified publication (`sha256:…`), never a YAML name. The root Context, plugin mounting, and shutdown coordination belong to these entrypoints — do not build a parallel runtime abstraction or another plugin registry (there is no `cordis-runtime` package; it is explicitly forbidden).
- API and worker share the same PostgreSQL ledger; runs are dispatched by whichever process holds the lease (the API also runs an in-process dispatch loop). Run/call/attempt/checkpoint state lives **only** in the database; in-process state is never authoritative, restart recovery replays from the ledger.

### Key packages

- `contracts` — browser-safe Zod schemas/types only; its transitive closure may not touch Node builtins, Cordis, or the database (enforced).
- `agent-runtime` — authority ledger (runs/calls/attempts/checkpoints, monotonic per-run event log, transactional outbox), AgentRunService submit→step→dispatch→receipt loop, generation idempotency keys, leases, cancellation convergence, Run-level rollback barrier, budgets. `InMemoryRunStore` exists only for single-node no-database setups.
- `execution-plane` — the integration hub (depends on ~26 packages): ExecutionTarget / ToolCapability / ExecutionCommand / ExecutionReceipt contracts; local trusted adapters; isolated subprocess host for untrusted tools (scrubbed env, fd-3 protocol, per-call timeout; unsupported platforms refuse to execute); ModelClient port (echo/scripted test adapters, openai.chat, anthropic.messages); `HarnessBootstrap` + `AgentRunOrchestrator` — where business concerns meet the runtime host.
- `harness` — the KeeCo host and runtime contracts (package store, module resolution, closure building, adopted Profile semantics, generation and service lifecycle). Target dependencies are local Cordis/support and neutral local contracts, never DSH application modules, concrete business implementations or apps. Existing DSH service consumers must be replaced while retaining useful behavior.
- `agent-platform`, `collaboration` (outer collaboration Runs wrapping inner agent-runtime runs; SSE event tails; multi-agent branch fan-out; legacy collaboration WebSocket compat in `apps/api/src/collaboration-ws.ts`), `model-gateway` (model catalog/publications/credentials — database is authoritative), `identity` (email+password, PG-backed revocable sessions, team spaces), `document`/`office`/`office-kernel` (Office execution as a Cordis `OfficeHost` plugin), `plugin-platform`, `protocol-a2a`/`protocol-acp`/`protocol-mcp`, `skills`, `imports` (manifest static inspection; imported ≠ executable, `executable` is always false), `monitor` (bounded in-memory diagnostics, L2–L5; never an execution authority), `storage` (PG pool), `config` (strict YAML).

### Frontend

`src/client` (`@keeco/client`) is the migrated legacy frontend (React 19 + AntD v6 + Vite) with its own pinned toolchain. Build it unchanged and serve `dist/client` from the Node API. Do not design replacement React pages or adjust existing UI/components. It keeps legacy `@tlaic/shared/*` import specifiers resolved via Vite aliases — not a real package. Its production code may only reach browser-safe code, `@keeco/contracts`, and the vendored plugin packages. `npm run frontend:check` (the frozen-contract SHA-256 baseline) currently reports `PENDING`/exits 0 because the baseline file was removed with the docs — it deliberately does not fake a pass.

### Configuration

Services read validated YAML only (`config/local.yaml`, `--config` flag). **Never** read `process.env` or `.env` in `apps/` or `packages/` (boundary guard enforces this). YAML holds infrastructure connections and runtime settings only — model providers, credentials, catalogs, routes, and grants live in the database, never in YAML. Never commit `config/local.yaml` or secrets.

### HTTP API conventions

New endpoints register at `/api/v1/*`. Do **not** encode access-plane semantics (`self/`, `center/`) in path prefixes — data scoping comes from the authenticated principal. The legacy frontend still calls `/api/self/v1/*` and `/api/center/v1/*`; those are thin aliases forwarding to the same `/api/v1` handlers. Never create new self/center handler branches.

### Database

PostgreSQL, everything in a dedicated schema (default `keeco`) — safe to share a database with the legacy system (its `public` tables untouched). Migrations are hand-written numbered SQL in `migrations/` (`NNNN_snake_name.sql`), applied transactionally under an advisory lock with SHA-256 checksums of applied files; never insert a migration earlier than already-applied ones, and the UUID-v7 data rewrites (`0113_*`, `0114_*`) are gated behind an explicit flag. Apply with `npm run db:migrate` (`db migrate --through NNNN` applies a safe prefix; `db migrate-identity` and `db restore-legacy-passwords` are dry-run by default). Adding a migration usually means adding/adjusting a `*.pg.test.ts` suite. Keep the pool at ≥2 connections when using the standard plugin lifecycle (release locks and owner cleanup run in parallel).

### Boundary guard

`npm run lint` runs `scripts/check-boundaries.mjs` (AST import-graph checks): no Go anywhere; YAML-only config; `packages/**` never imports `apps/**`; `contracts` stays browser-safe as a closure; no desktop-shell/cloud-vendor SDKs in packages; client browser code can't reach Node/Cordis/backend workspaces; no old Go backend/RPC dependencies. Don't weaken these without explicit tier metadata (see TIER NOTE in the script).

## Working rules

- Match repo style: strict TS, two spaces, single quotes, semicolons, Prettier (`npm run format`). Backend relative imports use `.js` extensions; Cordis typings require `moduleResolution: Bundler`.
- Untrusted plugins/tools never run in the API process — Cordis Context and worker threads are not tenant security boundaries.
- Test behavior, shutdown, and failure boundaries — not just interfaces. Claims of "done" require verification evidence; this codebase is emphatic about not overstating completeness (much of the docs consists of staged acceptance ledgers).
- Don't create commits or publish unless the task requires it.
- The branch carries heavy shared work-in-progress. Earlier `docs/`, README and AGENTS removals must not be reset or restored as current instructions. Root KEECO Markdown documents were also removed by request on 2026-10-19; old DSH references are historical navigation only. Historical material is evidence, not an alternative plan. Preserve unrelated frontend and backend changes.
