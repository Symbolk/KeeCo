# Full migration continuation implementation plan

**Goal:** Complete the original S0–S4 migration, including original frontend business behavior, reliable Node execution, ecosystem support, data reconciliation, and cutover readiness. This goal remains active until its full evidence gates pass.

**Architecture:** Retain the original frontend and directly implement its backend contracts. Official Cordis plugins own service admission and disposal; PostgreSQL domain records own durable work and recovery. No Go proxy, replacement frontend, synthetic execution success, or count-based acceptance.

**Tech stack:** Node 24, strict TypeScript, official pinned Cordis, PostgreSQL, existing workspace tools.

## Completion gates

1. S0: application composition, actual resource cleanup on initialization/close failures, platform and deployment matrix.
2. S1: authenticated published execution through API and worker, tool/Skill/history/context parity, compaction affecting actual model input, cancellation/recovery/fairness evidence.
3. S2: account/enterprise lifecycle, model/provider/protocol governance, plugin and external ecosystem behavior, real original-page workflows. Preserve the concurrent account work; validate it rather than duplicating it.
4. S3: complete automation, Document/Office, channels, knowledge/memory/Matter, remaining product domains, durable audit/operations, storage and multiple replicas.
5. P19: original contract comparison and successful business-effect evidence per endpoint; error compatibility never closes a functional gap.
6. S4: isolated old-data migration and byte/credential reconciliation, recovery rehearsal, writer stop proofs, finalized cutover/rollback plan and approved actual cutover/retirement. Production destructive actions remain distinct from implementing and rehearsing the tools.
7. Every delivered code batch: relevant integration/failure tests, `npm run check`, read-only `npm run frontend:check`, and truthful verification record. No commits or publishing requested.

## Current batch: automation (P17)

Read-only reference: `src/client/shared/api/automation.ts`, original `backend/internal/modules/automation` and original OpenAPI in the sibling repository. Do not depend on their runtime.

- Add `packages/automation/src/schedule.ts`: normalize daily/weekly/monthly/once, IANA zones, short-month clamp, strictly future occurrence. Specify DST overlap once at the earlier instant; gaps shift forward by the offset discontinuity. Test DST and non-hour offsets.
- Add `packages/automation/src/store.ts` and an additive migration: owner-scoped CRUD, canonical definition digest, monotonic version, idempotency receipt/replay/conflict, explicit patches, pause/resume, tombstone deletion preserving run history. Tests use separate schemas.
- Persist occurrence input and advance its schedule atomically. Unique task/instant occurrence; locked selection across replicas; bounded catch-up preserves missed occurrences, with no invented success. Pending execution survives process death and task edits. Claims use expiring leases and increasing fences; stale acknowledgments cannot advance work.
- Add the published-execution adapter: verify owner liveness and current grant, freeze the published configuration before admission, use a stable idempotency key to recover an ambiguous acknowledgment, and derive success from the execution authority. Preserve the original approval posture; never treat a requested posture as a permission grant.
- Add the official Cordis service plugin with bounded single-flight polling and explicit admission/drain/cleanup ownership. Compose it in API and worker where capabilities are available.
- Replace `apps/api/src/automations.ts` placeholders with authenticated service calls matching the unchanged frontend, including write-result and owner filtering before pagination. Compare the legacy runtime execution result/navigation contract before exposing execution IDs.
- Add API and real PG tests: CRUD/restart/readback, foreign tenant/user rejection, concurrent creates/claims, occurrence recovery, edits after claim, denied/revoked Agent, real model/tool execution, actual status reconciliation, shutdown failures, and nextDue/DST behavior.
- Replace the historical expected-501 acceptance with successful create/readback/execute evidence; advance only the endpoints actually proved.

## Sequence after automation

The prerequisite native Run tool-approval ledger is implemented; see [approval behavior and evidence](../verification/2026-09-22-run-approvals.md). Pending calls remain undispatched, decisions bind the exact call/generation, and API/worker dispatch retains current authorization checks. Production automation handoff and legacy runtime/approval projection remain the next integration work; this does not close P17.

Read-only frontend contract inspection identifies two distinct approval surfaces: collaboration `approval.decide` in `src/client/shared/api/collaborationRuntime.ts` (currently handled by the outer collaboration interaction state), and workflow human-task decisions in `src/client/shared/api/endpoints.ts`. Connect the former to exact inner-call approvals without substituting workflow human-task IDs. Native Run IDs must also not be treated as legacy Agent execution/session/conversation IDs without a durable protocol mapping. The production adapter must retain its frozen approval policy alongside the publication binding on retries.

Address the remaining execution/compaction and resource-disposal gaps, then finish each outstanding business domain against the original contract and its data-migration mapping. Reconcile the API, table, file, tool and writer ledgers with concrete evidence as work completes. A completed batch does not close the overall migration goal.

## Automation execution integration increment

The production native adapter, authenticated original HTTP contracts, API/CLI-worker Cordis composition, occurrence → native Run → legacy execution identity, and native observation/result/versioned cancellation are implemented. Verification and remaining gaps: [automation execution](../verification/2026-09-22-automation-execution.md). The old manual runtime trigger now explicitly refuses instead of inserting a non-executing tracking row. Continue with runtime-session and original approval/result navigation semantics, exact plugin risk/catalog behavior, legacy data migration and successful original-page acceptance; P17 and the full goal remain open.

## Collaboration native approval integration increment

Pending native tool calls now project into the original collaboration approval card and decision protocol. Exact interactions are durable, decisions retain the original Run/Call, branch waits are serialized, and restart recovery reads native authority. Original wire permission modes and confirmed-plan modes are persisted. See [verification and remaining scope](../verification/2026-09-22-collaboration-native-approvals.md). Original-page acceptance, single-agent plan selection, runtime sessions, compaction, data migration and full S0–S4 remain open.

## Collaboration context increment

Public history now has immutable per-run snapshots and durable excerpt projections consumed by API and worker model assembly. Manual compaction changes subsequent model inputs, preserves original records and existing intents, and rechecks withdrawal/membership at dispatch. Empty or repeated compactions do not fabricate drops. This is deterministic excerpting, not semantic summarization or long-term memory; see [verification and remaining scope](../verification/2026-09-22-collaboration-context-compaction.md). Single-agent plan selection, runtime sessions, original-page journeys, publication and full data migration remain next requirements. Automation also leaves unknown local capabilities recoverable at both preparation and native admission, so a less-capable worker does not settle another executor's pending work as failed.

The next increment has implemented selected single-Agent execution, exact participant revisions at confirmation, expected installation/publication facts at native admission, scoped replay recovery and explicit refusal of unconsumed plan selections. Native idempotency also refuses an explicitly changed selected publication instead of returning an older run as a successful duplicate. See [entry-plan verification](../verification/2026-09-22-entry-plan-execution-pins.md) for current checks and remaining scope. This does not complete plan plugins, references, runtime modes, model preferences, direct run.start planRef handling or original-page acceptance. Continue those requirements alongside trusted self-service construction/admission, runtime sessions, original automation result navigation and full data migration. Coordinate with the shared workspace's ongoing native Agent construction work without replacing its changes.

## Atomic plan admission increment

Draft edits and confirmation now serialize on the collaboration transaction lock. Plan-head verification, outer-run/context/event creation and receipt persistence commit together before native start. Accepted historical plans replay; unconfirmed stale revisions cannot start work. Public run.start/message.send/input.append refuse planRef, matching the original reviewed-admission boundary. Draft request digests preserve exact retries without inventing historical proofs; additive migration 0099 preserves original data. Evidence, upgrade/deployment constraints and current checks: [atomic plan admission](../verification/2026-09-22-entry-plan-atomic-admission.md).

Next entry work must implement actual runtime-mode/catalog and preference compilation, selected plugin and reference consumption, and original-page journeys. The current WS draft transport also coerces some malformed Agent/attachment/knowledge inputs into empty selections; tighten it instead of allowing malformed inputs to become default execution. Keep unsupported business selections visible as gaps; refusal is not implementation. Continue reliable runtime-session/result navigation, all remaining domains and S4 data/byte/credential/writer reconciliation. The overall migration goal remains active.

## Explicit model selection increment

Explicit model identifiers now pass from native HTTP, collaboration HTTP and original WS into the existing execution binding authority. Plans capture exact catalog/semantic references; confirmation checks live grants and original semantics; outer admission persists the selection so API/worker recovery and continuations consume the same model. Published Agent closures cannot be widened by a choice. Historical model-bearing plans without a pin require redrafting. Runtime-mode metadata no longer claims executability from dependency contracts alone; the canonical catalog route and old alias share authenticated handling. Evidence and remaining boundaries: [model selection execution](../verification/2026-09-22-model-selection-execution.md).

Continue the full compiler and runtime-mode implementations, persisted default/parameter/thinking/speed consumption, plugin and reference execution, original-page journeys, runtime sessions, remaining business domains, and S4 migration/reconciliation/cutover requirements. Refusing unimplemented mode selections is honest behavior, not completion of those modes. The full migration goal remains active.

## Model parameter execution increment

Catalog parameter profiles now compile after native protocol serialization. Native
and collaboration submissions and plans carry scalar selections and profile
revision intent; admission seals effective values and a separate profile content
digest. Plan confirmation, continuation, dispatch and final gateway resolution
detect profile drift, including edits under the same revision. API/worker recovery
retains the parameters and original collaboration reads project them back. See
[verification and limits](../verification/2026-09-22-model-parameter-execution.md).

Continue persisted collaboration defaults and thinking/speed compilation, actual
runtime-mode executors, plugin/reference consumption and the other full-goal gates
above. Model catalog authoring validation and native MaaS passthrough parameter
semantics also need their own implementation and evidence. This increment does
not close the full compiler or S0–S4 migration.

## Persisted execution defaults increment

Saved personal collaboration preferences now enter new run and draft admission
through a shared domain store. Explicit selections override defaults; selected
Agent publications retain model authority. Thinking and speed compile through
declared parameter controls; plans, accepted runs and recovery keep frozen facts
without rereading settings. Unsupported default plugin selections refuse visibly.
See [behavior, upgrade boundaries and verification](../verification/2026-09-22-collaboration-default-execution.md).

Continue actual graph/runtime-mode execution, plugin/reference consumption,
per-branch parameters, catalog governance, runtime sessions, original-page
journeys, remaining business domains and the complete S4 data/cutover gates.
The full goal remains active; this increment is not an endpoint acceptance upgrade.

Read-only original contract review also found the catalog profile is protocol-keyed;
the execution reader and production tests now consume that shape. Continue
[catalog write governance](2026-09-22-model-catalog-parameter-governance.md), including
atomic model/default-route edits, without changing native passthrough semantics.

## Remaining collaboration read projections confirmed in source

`apps/api/src/residual.ts` still returns fixed empty activity/resource/history
responses and zero tokens/cost from collaboration usage, despite real Run usage
being persisted. Its count query also swallows database failure as zero, and its
memory update check is constant false. These are retained business gaps, not
completed read APIs. Implement membership-authorized projections from actual
Run/Call/events/usage and resource authority, with the original DTO/cursor shapes,
canonical handlers and thin old aliases. Verify nonzero readback, pagination,
foreign-user/tenant denial, restart and explicit dependency failure; never close
the gaps by merely substituting a 501 response or accepting a fixed empty result.

## Collaboration observations increment

Activity/usage placeholders have been replaced by membership-scoped native ledger
projections. Exact native attempt identities deduplicate billing across primary
and outbox records; safe public activities persist revisions and pagination cursors.
The frozen client requires model activity under a real native task, while tool
activity may use run scope. Live WS and cold REST share this projection. Long hot
windows preserve in-flight operations. See [verification and remaining limits](../verification/2026-09-23-collaboration-observations.md).

The earlier residual-source observation above describes the pre-increment state;
resource/history/memory placeholders still remain. Continue graph/step semantics,
plugin display and lifecycle, per-call/per-step billing, original page journeys,
resource authorities, long-history incremental reads, all other S0–S4 requirements
and old-data reconciliation. Do not close the full goal or promote historical
acceptance merely because these two read handlers now have real data.

The observation batch also corrected personal run-list scope, the PostgreSQL
member parameter placeholder and scope-before-limit ordering. Original-helper
shorthand request discovery now exposes the missing resource-save POST: the
current inventory is 537 entries, including one additional pending migration.
Continue [the full resource catalog/version/ingestion contract](2026-09-23-collaboration-resources.md),
not an artifact-list substitute. These findings reinforce that inventory counts
and prior green tests are not proof of full original-product migration.

## Collaboration resource catalog increment

Manual resource save/list/history now use real catalog, revision and command tables,
source-owner verification, atomic event persistence and deletion fences. The canonical
routes and original aliases share handlers, including session resolution. Single-connection
PostgreSQL integration verifies CAS, replay, revocation during verification, source ownership,
55-revision paging, restart, unavailable storage and account-purge cleanup. See
[resource verification and remaining scope](../verification/2026-09-23-collaboration-resources.md).

The inventory remains 537 entries; the formerly missing save POST is now
implemented-unverified, with no accepted promotion. Continue the **full** resource plan:
trusted native receipt ingestion and reconciliation, retained human metadata/archive state,
input material and export deduplication, original-page and tool consumption, historical
catalog/command migration with explicit digest-version handling, then every remaining
S0–S4 gate. This catalog increment does not complete resource migration or the overall goal.

## Trusted Office resource projection increment

Terminal native Office receipts now fold into the durable resource catalog after
binding and exact source verification. Automatic revisions preserve human metadata
and archive state; a separate command namespace, durable repair queue and versioned
acknowledgments make restart/concurrent reconciliation safe. API readiness kicks
the existing recovery pump immediately. Manual canonical/legacy reconcile routes
share the same authority and never replay execution. See
[verification and remaining producers](../verification/2026-09-23-collaboration-resource-projection.md).

Continue actual host artifacts, accepted Agent deliveries, selected input material,
resource tool/original-page consumption and old catalog/history/command migration,
plus every remaining full S0–S4 gate. Office projection is not proof that these
other producers or the full migration are complete.
