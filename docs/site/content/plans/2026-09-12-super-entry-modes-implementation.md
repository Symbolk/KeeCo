# Super Entry Modes Implementation Plan

**Goal:** Deliver one functional homepage entry for smart routing, explicit context selection, and the original new collaboration flow.

**Architecture:** Reuse existing owned collaborations, accessible matters, knowledge grants, uploads, and message admission. A read-only server entry resolver uses the configured model to choose only authorized candidate references. Explicit references are reauthorized and materialized on durable admission; new collaboration bypasses routing. No plan review screen or replacement runtime.

**Tech Stack:** Go orchestration service and native inference adapter; React/Ant Design shared entry components; Vitest and Go tests.

## 1. Context and routing service
- Add `service/super_entry.go`: bounded owned candidate lists, reference validation, server materialization, model-only semantic routing and safe no-match handling.
- Add `integration/eino/super_entry.go`: structured decision schema, reject invented references/tool calls, bounded inference and permission failures.
- Add HTTP list/resolve endpoints and bind the service in the existing module assembly.
- Test unauthorized sources, empty/ambiguous matches, invalid model references, bounds and new-mode bypass.

## 2. Durable reference admission
- Add typed entry references to the message request; include them in the idempotency digest.
- Materialize after command replay, before sealing. Preserve exact human text; mark source contents as untrusted reference data.
- Keep existing collaboration context policies unchanged and preserve references across follow-up turns.
- Test reference resolution and exact replay behavior.

## 3. Unified frontend flow
- Add one context picker for matters, collaborations, knowledge and current attachments, with loading/error/empty states and removable selections.
- Share it between homepage and reused composer; preserve references through handoff.
- Smart mode resolves before sending and continues the selected collaboration or opens the selected matter's existing entry. Explicit mode sends selected references; new mode remains the legacy direct path.
- Preserve draft, attachments and request identity on failure. Cache the resolution for retries of the same request.

## 4. Verification
- Component tests, route-level submission tests and backend service/transport/inference tests.
- Frontend production build, Go build/vet, relevant architecture guards and real local API health checks.
- Verify the authenticated browser journey if a login session is available; report any concrete remaining blocker without treating fixtures as live model verification.

## Completed verification — 2026-09-13

The three entry modes are implemented and share the themed dropdown at the upper left of the composer. There is no homepage plan-review action. Original agent, document, upload and message-admission paths remain in use.

### Automated checks
- `npm --prefix frontend run build`: passed, including TypeScript. Vite reports the existing large-chunk advisory.
- Focused ESLint for changed frontend implementation and tests: passed.
- Entry controls, context/API and full AgentPage suites: 155 passed, 2 existing resource-workbench assertions failed (missing `协作成果` region/label). These failures are not counted as passing.
- Latest focused AgentPage entry/context/handoff/routing rerun: 16 passed.
- `go -C backend build ./...`: passed.
- `go -C backend vet ./internal/modules/orchestration/... ./internal/bootstrap/apihttp/...`: passed.
- Orchestration service, transport, inference/integrations, repository, HTTP router/OpenAPI sync and architecture suites: passed.
- Backend regressions cover source reauthorization, rejected invented model targets, immutable command replay after source revocation, exact visible user text, explicit references and knowledge restrictions across subsequent turns, and retaining this conversation's own history without automatic external memory.

### Authenticated browser and real model
Used the existing Chrome login at `http://localhost:5173/`, in a separate test tab. No user credentials or provider configuration were changed.

1. **New collaboration:** direct send returned the requested acknowledgement; collaboration `01a09666-4f8c-71c0-b707-166e67650869` was created.
2. **Explicit context:** selected that collaboration from the real context catalog and asked for a test code that was absent from the new prompt. The new collaboration `01a09668-204b-73b0-a755-094808b9009f` correctly answered `蓝桥松果`. A follow-up turn also retained and returned the code.
3. **Smart collaboration continuation:** a homepage request naming the earlier test collaboration automatically entered its original ID and correctly answered from its history.
4. **Smart Matter grouping:** created and activated the clearly labeled local test Matter `SE0913 超级入口归并联调`, associated with the first test collaboration. The homepage request naming that Matter produced a successful routing response, called `POST /api/self/v1/matter/collaboration` successfully, entered its existing collaboration and answered from its background.

The initial live router call exposed a real reasoning-model budget issue: 1,024 output tokens were consumed before any JSON was returned (`finish_reason=length`). The router now allows up to 4,096 output tokens within 45 seconds and applies only the selected model's declared low-effort control. Retesting the same request succeeded. Observed successful routing latency with the current GLM-5.2 model was about 19–21 seconds; this is additional to execution latency.

Local API assembly is in `.local/super-entry-modes-20260913/`, using the original YAML and five original orchestrator plugin configurations. Health was checked after updates. Two test collaborations and one clearly labeled test Matter remain as reviewable local verification records.

### Deliberate bounds
Context selection lists the latest 100 authorized Matters and 100 owned collaborations, with a truncation notice. Smart routing chooses among at most 24 ranked candidates and at most four references; explicit selection supports eight source references, alongside existing knowledge/file controls. Reference excerpts are bounded, with current Matter memory and durable public conversation answers included. Unknown target IDs are rejected by code. Ambiguity handling is a model instruction and has not been validated against a real labeled ambiguity corpus; it is not a guarantee of correct semantic grouping.

## Follow-up audit: completeness and remaining gaps

The successful main-path browser checks above do not constitute complete production acceptance. The following gaps were identified by inspecting the implementation after the user questioned completeness:

- When smart routing returns both an existing target and additional context references, AgentPage only uses the extra references in the new-collaboration branch. Existing-target branches drop those references; runtime admission currently rejects adding entry references to an existing Collaboration. This requires a coherent per-message reference contract, including active-run/queued delivery, rather than removing the guard in isolation.
- Explicit knowledge inheritance currently treats an omitted knowledge grant as “keep the previous selection.” The frontend also omits the grant when the user clears all selected knowledge bases. Therefore an intentional clear can silently retain the old restriction. The API needs to distinguish “unchanged” from “explicitly cleared,” with tests for both idle and active executions.
- Scene support added here consists of classification and scenario-specific output instructions through the existing execution system. There has not been full real-task acceptance for each research, office, meeting, data-analysis, industrial and scheduling workflow.
- Smart candidate discovery is limited to recent sources and uses collaboration titles, not a semantic index over complete collaboration content. Tests with explicitly named targets demonstrate routing connectivity, not general intent-classification accuracy.
- The exact request replay regression uses service fixtures. This task has not performed a dedicated multi-client concurrency/load test, complete multi-model matrix, or all combinations of knowledge sources, files, runtime plugins and permission changes against the live system.

These are outstanding implementation/acceptance gaps. Existing passing tests must not be described as testing every branch, and the two pre-existing resource-workbench frontend failures remain separately recorded above.

## Business acceptance follow-up

The subsequent user-directed acceptance uses ordinary multi-turn business requests rather than short-answer connectivity probes. See [the business acceptance record](2026-09-13-super-entry-business-acceptance.md) for exact scenarios, collaboration IDs, failures and retest results. It exposed a further source-fidelity bug: per-message 220-character excerpts removed ordinary business facts. Source resolution now carries full public turns and authorized attachment text within a shared 48K-character budget; oversized sources explicitly mark omitted material and retain original background plus latest corrections. The three orchestration test packages, architecture guards, API/OpenAPI tests, Go build and service vet passed after this correction. Office delivery and duplicated transcript presentation remain distinct acceptance failures, not passing entry-mode checks.
