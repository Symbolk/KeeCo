# Document + Office Completion Implementation Plan

**Goal:** Restore the seven legacy Document formats and 16 Office operations in the Node application, preserve historical authority data, and strengthen correctness, recovery, and resource limits without changing `src/client`.

**Architecture:** `packages/document` remains the sole authority for revisions, proposals, receipts, and owner scope. `packages/office` owns format-specific pure computation behind one `FormatEngine` seam; the existing bounded `ComputeHost` runs those computations. `packages/execution-plane` supplies the same Office executor to API and worker. The API's `/api/v1/*` handlers own protocol translation and old `/api/self/v1/*` paths stay thin aliases.

**Tech stack:** Node.js 24, strict TypeScript, Fastify, PostgreSQL, worker threads, Vitest, the existing Office kernel and artifact store. No Go/Python runtime dependency or replacement frontend.

## Design choice

1. **Use the existing per-format engine seam (chosen).** Port the legacy Go behavior by format, preserving each format's exact-byte export, supported commands, and explicit refusals. All formats share the Document transaction and receipt path.
2. Convert every input to PPTX. This would discard DOCX/XLSX/PDF/source semantics and conflict with the original editor contracts.
3. Add an external office service. This would introduce a second runtime and authority/failure boundary, contrary to the Node application architecture.

## Invariants and acceptance evidence

- A mutation commits an immutable revision plus one idempotency receipt, or neither; stale version/digest and changed-input key replays fail. Owner and current membership checks apply before reads and receipt replay.
- Original bytes survive `open`/`inspect`/`export` when no edit occurs. Text editing preserves BOM, UTF-16 byte order, line endings, and all untouched characters. OOXML editing preserves unrelated package parts. Unsupported commands fail explicitly.
- The frontend's 16 operations retain their request/response shapes. A format becomes `available: true` only after its engine and its editor flow are covered by behavior tests.
- CPU, decompression, input size, queue, cancellation, and shutdown remain bounded. Worker threads are load control, not a tenant security boundary.
- Historical revisions, proposals, receipts, attachments, owner mapping, collaboration links, and visible resource history are reconciled before production cutover. Dry-run plans never write to shared source data.
- Completion requires `npm run frontend:check`, focused memory/PG/API/worker tests, original-page flows for all seven formats, `npm run check`, and data reconciliation. Fixture model tests do not prove a live provider.
- Completion also requires a real Collaboration UI run for each Office document journey: the user can inspect the admitted capability, model/tool activity, operation outcome, failure/retry and resource receipt in the collaboration itself, and can open the actual persisted artifact. A passing test script or model text describing a file is not UI or artifact evidence. Sensitive credentials and private reasoning are never displayed as debug data.

## Work sequence

### 1. Unify compute dispatch and format identity

**Files:** `packages/office/src/formats.ts`, `packages/office/src/worker-host.ts`, `packages/office/src/service.ts`, `tests/office/office-worker.test.ts`, `tests/office/office-service.test.ts`.

- Add explicit format to compute jobs, including creation and content reads. For historical revisions with empty format, detect only binary formats from bytes. Text needs stored format or an authorized filename alias on import.
- Dispatch to the requested engine in the bounded worker. Keep PPTX outputs and wire shape unchanged.
- Test wrong-format rejection, unmodified-byte round trips, cancellation, and worker disposal.

### 2. Restore Markdown, text, and code

**Files:** new `packages/office/src/text-format.ts`; update the files in step 1 and `packages/office/src/arguments.ts`; add `tests/office/office-text.test.ts` and API contract tests.

- Port the production source behavior in `linkee-office/runtime/text_engine.go` and `text_patch.go`: strict UTF-8/UTF-16 decode, BOM and EOL retention, scalar-indexed 16k windows, bounded search, `patchSourceRange` and `replaceSourceText`, stale-text rejection, non-overlap, exact effects, and explicit compose refusal.
- Resolve imported source format from portable filename and validated bytes; require a source extension for code creation. Wire `inspect` pagination/search and `render` metadata without publishing a fabricated SVG preview.
- Preserve review-scope selection and partial proposal acceptance/continuation semantics. Test the original source editor request and response shapes, including historic revisions.

### 3. Restore DOCX, XLSX, and PDF engines

**Files:** add format-specific modules under `packages/office/src/`; update compute dispatch and service orchestration; add per-format unit, HTTP, PG, and original-page flow tests.

- Port DOCX package parse/inspect/edit/compose/render and proposal selection against the old Go runtime and fixtures. Preserve unknown parts and reject unsupported edit targets.
- Port XLSX sheet windows, formulas, styles, searches, edit and proposal groups. Preserve workbook parts and the exact read-only reasons for unsafe/unsupported workbooks.
- Port PDF inspect/render/annotations and the production command limits. Do not advertise general PDF editing beyond the old descriptor and tested operations.
- Enable each format only after byte preservation, conflict, review, export, and UI contract tests pass.

### 4. Finish platform and migration integration

**Files:** `packages/document/src/legacy-import.ts`, artifact/collaboration import modules, `apps/api/src/*` protocol adapters, integration tests and migration verification records.

- Keep a single `/api/v1` handler per new route; old self path is a thin alias. Ensure API and independent worker run the same Office executor and confirm actual compute shutdown.
- Extend the dry-run/reconciliation plan across Document, artifacts, collaboration resources, and receipts. Apply only after source write freeze, reviewed plan digest, and cross-domain byte/owner/sequence checks.
- Exercise real account and team revocation, shared editing and handoff, trusted receipt projection and restart recovery. Validate original frontend journeys and a live model provider separately.
- Reconcile the existing frontend-unchanged rule with the UI-debug acceptance requirement before any `src/client` edit. Until then, improve backend evidence without inventing a substitute debug surface, and keep the UI gate open.

## Real UI audit, 2026-09-23

On the running local app (`127.0.0.1:4310`), collaboration `colb_c2924c66c410e8ab39393268` received a request to create a one-page PPTX. Its capability picker said no plugins were available. The response contained Python source and a described `协作调试.pptx`, but the collaboration's 成果 tab was empty. The durable inner Run `crun_41f4c067e57c55fb7b98e295` had one succeeded `model.generate` call and zero tool calls. The page exposed the answer and token usage, but no model/tool diagnostic details. This run does not satisfy the Office artifact or UI-debug acceptance gate; do not count it as a generated file.

The wiring cause is now concrete: `apps/api/src/app.ts` passes only `StandardMcpPluginCatalog` to the collaboration plugin route. That catalog projects approved, process-owned MCP installations, while the separately registered first-party Office executor is not represented by a selectable catalog projection. The collaboration activity projection also emits model calls as `analysis` without operation evidence; the unchanged client excludes `analysis` from the invocation stream. A real Office call with a durable Document receipt, a bounded/safe activity projection, and a visible artifact must be verified in this same collaboration before this gate closes.

## Real installation audit, 2026-09-23

The `local` tenant now has an actual `first-party/keeco-office@1.1.0` package and enabled installation `01a0cda4-ab5a-762b-b6e9-e3487469f576` (`controlVersion: 2`). Registration, installation, and activation ran through `PluginPlatformService` in a real `buildApp` context, not the test fixture. The service was restarted and its current-process Cordis activation was reassembled; the original collaboration's plugin picker then visibly listed “KeeCo Office” with `pluginKey: keeco-office`. Catalog visibility now requires the exact compiled digest, a trusted enabled installation, a live Document executor, and the current process's activation handle. Shutdown releases that handle without mutating the durable desired state.

This closes installation and collaboration-catalog visibility only. The unchanged Agent editor filters its “已安装插件” list to `protocol === 'mcp'`, so it displays no Office item even though the collaboration picker does. The existing frontend also emits the obsolete `keeco.office.office` identifier in its Office-reference flow, whereas the canonical Node execution key is `keeco-office`. A published Agent with the canonical Office binding is still required by collaboration plan composition. No new Office tool call or persisted collaboration artifact has been observed; the prior PPTX description remains a model-only answer. A narrow frontend exception has been requested but not assumed.

Later in the same dirty worktree, another concurrent change added `builtin` to the Agent editor's plugin filter and type union. This is not yet a verified published-Agent journey and the Office-reference flow still emits `keeco.office.office`; preserve the concurrent edit and re-audit the live page after it settles. The three current original-client AgentWorkbenchPage tests fail even when rerun alone, while the three frozen frontend contract snapshots remain unchanged. Do not attribute those failures to the PDF backend change or claim frontend acceptance from the filter edit.

The concurrent Agent-editor change was subsequently committed as `80d3853`. In a fresh Chrome tab on the actual local app, the Agent creation page now lists “KeeCo Office · office” under installed plugins, so editor visibility is verified. Initial GLM-5.2 and DeepSeek-V4-Pro selections cleared after loading, reporting no OpenAI Chat channel, despite durable `model_publication_revisions` snapshots saying `openai.chat`. A later fresh attempt with Chrome Network open captured the authenticated `POST /api/v1/models/12GXbwzRTE3c/publication-revisions` returning 201 with a bare JSON `ingressProtocol: openai.chat`; the Agent editor then retained GLM-5.2. The earlier failure was not reproduced under this observed request, so model binding is not currently a proven hard blocker. The local Vite-served frontend is being modified concurrently; an unsaved Office draft with GLM-5.2 and the `keeco-office` plugin visibly selected was reset by a page remount before Save. No durable Agent draft, publication, or installation is claimed.

The current collaboration activity projection keeps Office tool IDs/status/attempt counts/error codes and successful Document ID/version/digest/format receipts in bounded `details`, but model calls are projected as `analysis`. The existing client excludes `analysis` from `collectCollaborationRunInvocationItems`, and `CollaborationRunInvocationTrace` is the only expandable renderer for those details. A model-only run therefore cannot show its call record there; the general process list presents a coarse “分析与整理” row. This is a real UI-debug gap, not something a backend test can close. Do not reclassify a model as a tool merely to make it appear in the trace. A narrow, separately authorized `src/client` change is needed to expose truthful safe model-call evidence and to fix stale `keeco.office.office` references while respecting the frontend-unchanged rule.

The backend now projects a bounded “模型调用证据” section for model activities as well: call ID, capability, status, attempt count, and allowlisted error code only. Prompt, response, credentials, and provider internals remain excluded. The PostgreSQL collaboration-observation check passes with this evidence. This prepares the read contract but does not make the original page render the model evidence yet. After `80d3853`, the focused AgentWorkbenchPage client test passes (49/49); that removes the earlier isolated test failure, not the reproduced live model-binding failure.

The subsequent `npm run check` exited 0: lint, strict typecheck, 3545 backend tests passed (32 skipped), 2988 client tests passed, production server/client build, and whole-tree Prettier check. This is a code-quality gate only. No Agent installation exists, and no Office call or Document artifact has yet been shown in Collaboration.

A second live attempt selected KeeCo Office in that same collaboration and submitted an explicit request for a real PPTX, Document resource ID, and tool-call record. The original page rejected it with `selected plugins require a published Agent`; no new message, tool call, or resource appeared. Retrying the same failed command within one WebSocket connection reported `command id reused within this connection`, so a fresh connection was used to isolate the first rejection. The backend's installed-Office catalog now passes an actual candidate plugin-resolution exercise as a `platform`/`builtin` provider with the `create` operation, but this test is only backend evidence; it does not clear the published-Agent or visible-debug gates.

The subsequent `npm run check` passed backend tests (3540 passed, 32 skipped), client tests (2984 passed), typecheck, lint, and production build, but exited 1 at the final Prettier check because `apps/api/src/collaboration-ws.ts` was being changed concurrently and was not formatted at that instant. A standalone `npm run format:check` passed after that concurrent edit settled. The umbrella check itself did not exit green, so rerun it on a stable worktree before claiming a clean gate.

After conservative PDF region extraction, the next `npm run check` passed lint and strict typecheck, then stopped in the backend suite at one API coverage ledger locator drift: three committed `plugin-market-offers.ts` handlers had moved by 16 lines. The run reported 3546 backend tests passed, 32 skipped, and one failed; no client suite/build/format stage ran. The three ledger locators were updated to the discovered handler lines, and the isolated API coverage file then passed all 33 tests. The umbrella command has not yet passed on this state. A fresh Chrome UI tab also redirected to login; no real Office call or document artifact was observed in that attempt.

The next `npm run check` passed lint, architecture guards and strict typecheck, then stopped at `tests/automation-execution.pg.test.ts` recovery convergence (3546 backend passed, 32 skipped, one failed). The same one of seven tests also failed when the file ran alone, so it must not be dismissed as a concurrency-only flake. This test is outside the Office path but still blocks a green umbrella gate. After additionally rejecting zero-width PDF text items from region disclosure, the focused PDF and API-ledger files passed 39 tests. Separately, the full original-client suite passed 2988 tests, server/client production build passed, whole-tree Prettier passed, and `frontend:check` verified the three frozen snapshots unchanged. The original browser page is awaiting login; a limited `src/client` debug-rendering exception was requested, not assumed.

After the initial PDF reader was added, a new `npm run check` passed lint, boundaries, typecheck and all backend tests (3543 passed, 32 skipped) but stopped on one intermittent original-client workflow-canvas assertion (2983/2984). That test file passed when isolated (50/50), and the full client suite passed on rerun (2984/2984); production build also passed. A later whole-repo format check first caught a concurrent edit to `scripts/acceptance/uuid-v7-inventory.ts`, then passed after that file settled. These checks are evidence for this batch, not a claim that the umbrella command or collaboration UI is green.

After PDF review-target narrowing, another `npm run check` passed lint and typecheck but exited in backend tests: 3543 passed, 32 skipped, one automation PG recovery timeout and one API coverage-ledger drift. The automation PG file passed when rerun; the ledger drift remains reproducible and points to concurrent model-catalog route-line changes plus a frontend publication-revision route absent from the committed ledger. Standalone `frontend:check`, whole-repo `format:check`, and production `build` passed. Current full client tests failed 3 AgentWorkbenchPage tests (2984 passed) and the same three fail in isolation; `src/client` is concurrently dirty. No all-green umbrella check or live Collaboration Office artifact is claimed.

## Current execution boundary

Steps 1–2 have initial implementations; DOCX and XLSX are in progress under step 3. The XLSX internal engine now supports `addSheet` and `renameSheet`, including OOXML relationship/content-type updates and local filter-name repair, but its public format descriptor remains unavailable. PDF has a first Node-only parser path: exact-byte inspect/export/render, page geometry, extracted text and annotation inventory run in the timed compute worker, with 20 MiB input, 1000-page, 200k-character and 10k-annotation caps. Its parser-internal decode memory has not yet been proven bounded. PDF target reads now select one page in the worker and omit document-wide text; a sealed review scope derives that target when omitted and rejects a wider page/region request. Region reads now use PDF.js display-space transforms and font ascent/descent to return only whole text items whose glyph box is fully inside the sealed region; unsupported direction/metrics and partial overlaps remain hidden, with `textPositionStatus` reporting the incomplete positioning. Tests cover a same-page outside item, a clipped item, another page, and service-level review scope. This is a conservative subset, not proof of exact arbitrary selection semantics. PDF note/page mutation, full positioned text-layer parity, and original editor flow are not yet implemented, so the public descriptor remains unavailable. Additional XLSX commands, migration reconciliation, Agent publishing, UI debug rendering, and real collaboration artifact acceptance remain open. A bounded/safe Office receipt projection is implemented and covered by a PostgreSQL test, but not yet observed in a real Office tool run. The presence of a plan, an enabled installation, or green narrow tests does not mark the overall capability complete.

The XLSX internal engine now also creates a blank workbook with a `数据` worksheet, default Songti style, a title in A1 and core metadata, using a complete small OOXML package. Direct engine plus timed worker create→edit→export tests pass (29 focused tests across the format and worker files). A locally generated 3,574-byte XLSX was independently opened by LibreOffice Calc and converted to CSV; the exported first row matched the title. WPS visual opening was attempted but its file picker did not yield a reliable local-path interaction, so that is **not** counted as WPS evidence. The engine still lacks style/delete/sort/compose and original-editor acceptance, and `FORMATS.xlsx.available` remains false. The local temporary workbook is not a Collaboration artifact.
