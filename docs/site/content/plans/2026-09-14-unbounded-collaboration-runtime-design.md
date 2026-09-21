# Unbounded Collaboration Runtime and Recoverable Office Generation

Review revision: 2026-09-14. This document supersedes the original design in commit aeff46407.
Scope: platform execution policy, recoverable planning, and Office generation observability.
Implementation is not complete merely because these documents exist.

## Evidence and Remaining Uncertainty

The earlier investigation of collaboration 01a09e0f-f9a7-7281-98c2-dfecaf24b180 recorded:

- The Office capabilities and create calls succeeded; no startgeneration receipt was observed.
- The GLM-5.2 Host output repeatedly drifted into unrelated Kotlin reasoning. The recorded request
  usage was 54,840 input tokens and 10,351 output tokens, with zero reported cached tokens.
- The stream kept emitting data. An inactivity watchdog therefore could not classify it as idle.
- User input waited for a Host scheduling boundary; it did not promptly invalidate the active call.
- The inspected collaboration memory sources contained no visible stored content. This narrows one
  hypothesis but does not prove the complete model request was free of contamination.
- The existing frontend requires a generation receipt/reference to show the Office progress card.
  A create-only workflow is invisible to that card even though a working document exists.

These observations establish the observed failure sequence, not the origin of the unrelated text.
The earlier run was subsequently stopped. A current live reproduction has not been performed.
Do not label context length, provider malfunction, or response cross-association as a proven root
cause without reconstructing the exact request/response identities and context provenance.

The investigation must correlate collaboration, outer run, inner run, Host round, model attempt,
gateway request and provider response IDs. Replay a sanitized reproduction of the observed failure,
and separately test routing, context assembly and concurrent response isolation. An unavailable
original trace is an explicit evidence gap, not permission to claim the hypothesis was reproduced.

## Product Rules and Scope

1. No platform-imposed task duration, cumulative token, or cost limit applies by default.
2. Only an explicitly selected and Host-validated budget plugin decision can impose such a limit.
   Installing a plugin alone, caller scalar fields, legacy defaults, or a digest alone confer no
   budget authority. No execution-budget provider is selected automatically.
3. One logical operation permits one initial attempt and at most five automatic retries in total
   across all layers. Five is a ceiling; permanent errors stop earlier.
4. Valid progress may continue without a lifetime Host-round, handoff, or replan ceiling. Bounded
   batches and bounded in-memory working sets must yield/checkpoint and continue, not end the task.
5. Successful external effects, unresolved operation identities and retry accounting survive
   process restarts and manual recovery. Resume does not mean replay from the initial prompt.
6. User steering, cancellation, ownership loss, invalid protocol rejection and transport liveness
   checks remain effective. They are not execution budgets.
7. Provider context-window/output capabilities and external service restrictions remain factual
   constraints. Do not invent a 32,768-token output ceiling, or silently truncate context, in the
   absence of a selected limiting policy. Omit optional limits where the provider allows omission;
   when its API requires a bound, derive it from verified model capabilities and expose its source.
8. Existing authorization and tenant isolation remain mandatory. Any platform execution quota in
   the scoped path must be inventoried: cost/token enforcement needs explicit budget provenance.
   Infrastructure capacity may queue work without terminating it as budget exhaustion.

The existing contextbudget contract retains its context-construction semantics. Its explicit
limiting decisions must retain provenance; its default allow result is not a spending grant.
An execution-budget contract does not silently replace or bypass that contract.

## Execution Budget Authority

Introduce an optional harness.executionbudget.v1 contract through the normal descriptor, catalog,
compiler, HTTP/MCP transport, composition and invoke lifecycle. This revision defines the contract
and consumption path; a production allocation algorithm or budget-management UI is separate work.
A test provider must prove the full selection-to-enforcement path. Without a selected provider,
execution is unbounded and the provider is not invoked.

The provider evaluates only Host-issued scope anchors and returns allow or limit, with a decision
ID, expected generation, scope anchor, policy revision and optional deadline/token/cost dimensions.
The Host supplies trusted tenant/run identity and observed usage. It validates the selected provider
identity and pinned composition, scope, generation, schema and dimension values before persisting
an immutable authority receipt. A client cannot submit that receipt as its own authorization.
The receipt includes the explicit selection reference, provider identity/revision, decision ID,
scope, dimensions and a content digest. The digest detects changes; authentication and composition
binding establish trust.

Zero or absent dimension means no limit; an exhausted explicit limit must have a distinct state,
not be decoded as absence. Define deadline as absolute wall-clock time in this contract. Pausing or
resuming does not extend it automatically; changing it requires a new verified plugin decision.
Shared-scope token/cost grants require Host-owned atomic reservations and usage reconciliation so
parallel collaborators cannot each consume the entire allowance. Cancellation and uncertain usage
must not silently refund spend. Persist usage even for rejected/invalid model output when reported.

Provider unavailability with an already pinned grant does not remove its constraints. A newly
requested budget whose decision cannot be validated leaves admission pending/failed visibly; it
does not silently admit an unlimited run. Caller scalar limits without a selected grant return a
specific validation error. Update first-party callers and replay decoding alongside this change.

The domain owns validated policy data and enforcement predicates. Context cancellation and timers
belong to service/integration helpers, not a context-producing method on domain.Policy.

## Complete Limit Inventory

Each row is a required implementation and verification surface, not an exhaustive search substitute.

| Surface | Existing evidence | Required behavior |
| --- | --- | --- |
| Admission and queued follow-up | collaboration_runtime.go, handler.go, collaboration_input_reconciler.go synthesize 30 minutes | No default deadline on any entry, queued input or recovery |
| Planning | service/planning_budget.go supplies 45–180 seconds and 15 minutes | Conditional execution policy only; keep explicit cancellation |
| Mode inference | platform/harnessintegration/mode_runtime.go calls WithModelGenerationBudget and defaults output to 32,768 | No synthesized generation or output budget |
| Model gateway | gateway/integration/eino/executor.go has a complete-response timeout for non-streaming requests | Separate connect/read liveness from complete-response execution budget |
| Initial planning ownership | collaboration_run_executor.go binds execution to a fixed 15-minute lease window | Renewable ownership lease, independent of valid task duration |
| Host lifetime | host_scheduler.go and host_state.go enforce 64 rounds/steps; policy carries handoff/replan bounds | Checkpoint/segment long work; do not stop useful work at a fixed lifetime count |
| Validation and persistence | run_store.go rejects zero deadline; SQL and scanners assume timestamps | Accept unbounded effective policy and nullable deadline throughout |
| Human/event waits | host_input.go, host_event_wait.go and recovery paths synthesize/extend windows | No default wait expiry; an explicit workflow business deadline applies only to that wait |
| Prompt budget view | integration/eino/planning_budget.go derives remaining values from scalars | Model sees limits only from verified authority, with observed usage separate |

Search all scoped deadline arithmetic, WithTimeout/WithDeadline, max_tokens/output settings, quota
rejection and round/replan termination paths. Keep a disposition for each remaining bound:
explicit plugin policy, verified model capability, infrastructure liveness, or bounded batch.
Structural schema bounds must not become hidden lifetime limits. Audit history readers using
maxHostRounds as well; segmenting execution must not silently discard required recovery evidence.

## Effective Policy and Migration

Use versioned effective policy with nullable deadlines for unbounded execution. Database readers,
validators, admission digests, HTTP/WebSocket serializers, planning prompts, scheduler predicates,
tool contexts, pause/resume and retry paths must agree on absence versus exhaustion.

Do not grant blanket "legacy budget" authority to old scalar defaults:

- Terminal historical runs retain their recorded outcome, policy and usage. Migration never
  schedules or revives them.
- Nonterminal legacy work without verifiable plugin provenance receives an audited unbounded
  effective policy at the controlled cutover.
- Explicit recovery of a historical run creates/activates a recovery episode using the new policy
  rules while retaining the old outcome as evidence. It does not inherit an implicit old deadline.
- Verified explicit plugin grants retain their actual scope and expiry. A new run cannot borrow an
  unrelated grant; queued input requires scope validation or a new decision.

Preserve original snapshots/digests as evidence. Do not update encrypted payloads or their integrity
metadata using blind SQL. Use a versioned compatibility decoder and a transactional service-level
migration/checkpoint where an effective policy changes. Old and new snapshots must be distinguishable.

Roll out compatible readers and schema expansion before enabling nullable writers/new semantics.
All serving workers must understand the new policy and recovery protocol at cutover; drain old
workers and fence old ownership. Avoid mixed-version processing of unbounded rows. A rollback to a
binary that rejects NULL is not supported until affected rows are handled by a compatible release.
Migration tests cover cold reads, queued inputs, paused runs, active leases and explicit recovery.

## Durable Attempts, Retries and Side Effects

Persist an operation/failure-lineage ledger with tenant, collaboration, recovery-chain ID, logical
operation ID, attempt ID, automaticRetriesUsed, latest failure, state and optimistic version.
Run generations and scheduler checkpoints may change without changing the unresolved operation ID.
Legacy recovery reconstructs counts from recorded evidence; an empty new ledger is not evidence
of zero retries. If the old attempt history is insufficient, mark the unresolved operation as
requiring explicit recovery instead of silently granting another five automatic retries.

All model protocol repair, invalid-decision retries, scheduler recovery and tool retries must reserve
from the relevant shared lineage before retrying. Remove independent nested retry loops or make
them call the same reservation interface. Increment atomically before dispatch. A reserved attempt
with an unknown remote outcome is reconciled; it is not refunded or silently dispatched as a new
automatic attempt. Concurrent workers cannot each consume the final available retry.

"Progress" means committing the accepted result of that logical operation, not writing a retry
event, heartbeat, partial reasoning, version bump or recovery inspection. A newly admitted next
operation gets its own lineage. Read-only recovery probes do not reset the failed write's lineage;
their own actual failed calls are bounded. Ordinary passive waiting/polling is not a model retry.

After the initial failure, permit automatic retries 1 through 5. Failure of retry 5 exhausts
automatic recovery. No seventh automatic invocation is permitted, including nested repairs.
User steering and explicit cancellation use typed control outcomes and do not spend failure retries.

A manual continue authorizes one explicit attempt of the unresolved operation, after reconciliation,
without resetting its automatic count. If automatic retries are already exhausted, failure returns
to needs_action without starting another automatic series. Accepted success closes that lineage.

Keep operation IDs distinct from attempt IDs. Same operation plus same payload digest reuses its
idempotency identity; a changed payload cannot reuse that key. Replanning must not fabricate a new
identity for the same uncertain write. If an external plugin does not support idempotency or an
authoritative outcome query, leave that uncertain effect in needs_action instead of blindly
repeating it. Do not promise exactly-once external effects from a database CAS alone.

Recoverable execution state must reference the last accepted checkpoint, unfinished operation,
existing child/document receipts and retry ledger. Do not globally change retry semantics for
unrelated products. For collaboration recovery, replace the existing reset-based resume/retry path
with explicit checkpoint continuation. Preserve cancelled/failed historical execution records.

## Ownership, Steering and Wakeup

An active model attempt is identified by tenant, outer/inner run, recovery chain, Host round,
attempt ID, owner instance, ownership epoch and durable input generation. Model work is cancellable
but has no default execution deadline. Renewable leases fence ownership; lease renewal metadata
must not unnecessarily invalidate output checkpoint versions.

When next_step input commits, the same transaction advances the durable input generation and marks
the exact run due for re-drive. Duplicate input commands are idempotent. Queued-next-run messages do
not cancel the current run. Already admitted tool writes are reconciled at the effect boundary;
steering is not authority to discard their receipts.

Signal the owner through a content-free cross-instance notification and cancel same-process calls
immediately. The owner independently checks its durable generation/lease during heartbeat renewal,
including while blocked on a non-streaming provider. Notifications optimize latency; missed
notifications cannot prevent cancellation. A lost lease cancels the old owner, and every output,
decision and tool-admission commit checks the durable epoch/input generation.

Reuse CollaborationRunReconciler and CollaborationInputReconciler for persisted wakeups, due retries
and restart recovery. Extend the existing execution coordinator's duplicate suppression so a wakeup
arriving while the old worker exits remains pending and re-dispatches after release. Do not require
a browser reconnect and do not add a competing work-discovery loop.

A control-plane cancellation must not enter ordinary failure recovery or terminalize healthy child
work. Tests cover two replicas, no response deltas, notification loss, database interruption, owner
crash, saturated/duplicate dispatch and steering concurrent with a final model response.

## Office Recovery and Progress

Office remains an external tool plugin. Product-specific inspect/startgeneration/generatepage/export
instructions belong in its description/schema, selected skill or an explicit workflow. Generic
Host scheduling and retry code must not branch on "keeco-office".

Recover from the authenticated document ID, generation ID, latest version/digest, page identities
and verified receipts. Inspect current state after an uncertain outcome. Start an outline only if
one does not exist for this generation intent; resume an existing outline at the first incomplete
page. A failed page write is retried under the same logical operation where its payload is unchanged.
Protect human edits with version checks; a conflicting page requires reinspection and revalidation.
Export only when requested and all required content/verification is complete.

Document progress and run activity are separate:

| Durable evidence | Visible phase |
| --- | --- |
| Successful create | Document created |
| Run currently planning the requested generation, no outline yet | Preparing outline |
| Saved generation outline | Outline ready |
| Admitted page operation / saved page receipt | Generating page N / page N completed |
| Generation verified and requested export admitted | Exporting |
| Required deliverable receipt verified | Completed |
| Cancelled/interrupted/exhausted attempt | Stopped or needs action, retaining latest document progress |

A create receipt alone never proves the model is currently preparing an outline. No page number is
shown until its operation is admitted. Every page may cycle through running/completed/failed; this
is not a one-pass linear state machine. With multiple documents/generations, key cards by observed
document and generation identities. Keep the same card across run recovery, refresh and reconnect;
do not rely solely on the current run's invocation list.

The decisive Office test fails after page K is saved but before its receipt reaches the Host,
then restarts and resumes without duplicating page K, losing edited pages or resetting retries.
Also cover create-before-outline interruption, outline commit ambiguity, export failure, multiple
documents, and a cancelled create-only run that must not show a busy spinner.

## Degeneration Detection and Observability

Treat a repetition detector as a recoverability aid, not proof of the original provider root cause.
First establish actual attempt tracing, cancellation and retry isolation; only then enable
deterministic high-confidence repeated-cycle detection.

Detection operates on normalized content across arbitrary chunk boundaries with bounded memory.
The boundary policy and normalization must preserve meaningful differences in code/tables and
support CJK/multilingual text. Repeated "final answer" phrases alone are not sufficient evidence.
Use real sanitized reproduction cases plus legitimate repetition cases. Non-streaming output can
only be checked after arrival; the independent owner cancellation path must still interrupt it.

Each attempt starts a fresh detector and provisional-output segment. On a typed degeneration
failure, stop that stream, discard uncommitted actions, retain confirmed effects/usage, and exclude
invalidated provisional output from subsequent model context. Test both native/direct streaming
and contract-planning paths. Output already published is invalidated by attempt ID, including after
refresh; it is not silently mixed with accepted text.

Record started, invalidated/cancelled, degenerated, retry-scheduled and exhausted lifecycle events
with identities, cause codes and counts. Do not copy hidden reasoning or raw prompts into telemetry.
Sanitized reproduction fixtures need separate handling from production event content. Map event
types through backend persistence, HTTP/WebSocket contracts, cold-read projection and frontend
types/renderers. Platform status copy belongs on the attributed process surface, never as a
fabricated assistant answer.

## Acceptance and Release Gates

- Traceable diagnosis distinguishes observed symptoms from unproven origins.
- No selected budget plugin means no synthesized task/time/token/cost or lifetime round limit in
  initial, queued, child/mode, resumed and recovered execution.
- Valid explicit plugin grants enforce exactly their dimensions; spoofed/stale grants fail.
- Long virtual-time runs outlive former 15/30-minute and 64-round boundaries with renewable ownership.
- Initial plus five automatic attempts is the maximum per operation across layers and restarts.
- Cross-instance steering interrupts streaming and non-streaming work, without browser reconnect.
- Recovery preserves side effects, edited pages, operation identity and exhausted counters.
- Progress is truthful before outline creation and throughout interruption, refresh and export.
- Detection passes sanitized failure replay and legitimate long/repetitive output cases.
- Real PostgreSQL concurrency/migration tests and Office integration tests actually execute; skipped
  database tests or missing original traces must be reported, not counted as successful proof.

The companion implementation plan maps these gates to files, sequencing and focused tests.
