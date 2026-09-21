# Unbounded Collaboration Runtime Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Remove implicit execution limits, bound automatic retries to five across layers, and recover collaboration/Office work from verified checkpoints with truthful progress.

**Architecture:** Domain services own policy authority, retry accounting, ownership fencing and final transitions. Optional budget providers use the normal Harness contract path; generic execution preserves operation identity while Office-specific recovery remains in the external plugin contract/workflow. Existing reconcilers deliver persisted wakeups and the frontend projects authoritative receipts and attempt lifecycle.

**Tech Stack:** Go 1.26, PostgreSQL/pgx, Harness contracts and HTTP/MCP, React, TypeScript, Vitest and React Testing Library.

---

## Revision and Execution Rules

Review revision: 2026-09-14; supersedes the original nine-task plan in commit aeff46407.
Read the companion design first. This revision describes implementation work; its acceptance
commands have not been executed as part of document revision. The original execution-skill header
is retained as template metadata; use the available executing-plans skill when implementing, without
assuming a missing superpowers namespace exists.

Use CodeGraph before code discovery. Preserve pre-existing changes, particularly the transcript
scroll files and shared API/hooks. Stage exact reviewed paths/hunks only; do not use directory-wide
git add commands. Commit each completed coherent implementation task, not failing intermediate tests.
No ADRs, service environment-variable configuration, or product-name branches in generic runtime.

The proposed new files below are explicitly labelled Create. Reconfirm their names and migration
sequence at implementation time; 0389 is the latest migration observed during this revision.
Use existing postgrestest.Open fixtures for database tests. Run focused tests with -v when checking
new cases so a nonexistent -run match or a skipped database test is never reported as proof.

Each task follows: add the stated behavioral test; run it and confirm the intended failure; implement;
run it to completion; inspect the scoped diff and commit. The commands below are acceptance commands,
not statements that those tests already exist or have passed.

## Dependency Order

Evidence/inventory -> budget authority + persistence -> removal of hidden limits ->
retry ledger -> checkpoint recovery -> ownership/steering -> Office recovery ->
attempt tracing/detection -> progress UI -> integrated verification.

Tasks may be split into smaller commits along these boundaries. Do not expose recovery buttons
before the service implements checkpoint continuation. Do not enable nullable writers while old
workers can still process those rows.

## Task 1: Pin diagnostic evidence and inventory every implicit limit

**Files**

- Modify: docs/plans/2026-09-14-unbounded-collaboration-runtime-design.md
- Create: backend/internal/modules/orchestration/integration/eino/planning_failure_replay_test.go
- Create: backend/internal/modules/orchestration/integration/eino/testdata/planning_failure_replay.json
- Inspect: backend/internal/modules/orchestration/service/planning_budget.go
- Inspect: backend/internal/modules/orchestration/service/collaboration_input_reconciler.go
- Inspect: backend/internal/platform/harnessintegration/mode_runtime.go
- Inspect: backend/internal/modules/gateway/integration/eino/executor.go

**Step 1 — Establish the fixture's provenance**

Correlate the prior collaboration, outer/inner run, Host round, request and provider response IDs from
authorized diagnostic evidence. Capture only sanitized material sufficient to reproduce dispatch,
chunking and invalid final decisions. Keep raw reasoning/prompts out of committed logs/fixtures.
If the exact trace is unavailable, label the fixture synthetic and preserve the unresolved cause.

**Step 2 — Write a failing isolation test**

Add TestPlanningFailureReplayIsolation. Interleave two requests on the same model adapter and assert
that all output callbacks, usage and decisions remain attached to their originating attempt. Replay
the create-success/no-startgeneration sequence without asserting that prompt size caused failure.

Run: go -C backend test -v ./internal/modules/orchestration/integration/eino -run TestPlanningFailureReplayIsolation

**Step 3 — Complete the limit inventory**

Search admission, queued input, initial/Host/child/mode execution, provider parameters, quota gates,
human waits, resume/retry and transcript-history readers. Record every bound's file, enforcing
caller and disposition: explicit plugin limit, model capability, liveness, bounded batch or removal.
Include the 30-minute follow-up default, 32,768 output default and maxHostRounds history consumers.

**Step 4 — Validate evidence without overclaiming**

Run the isolation test. It may pass already: do not manufacture a production defect merely to make
a red test. Only change faulty isolation code if this test demonstrates a bug and add that concrete
fix to the scoped plan. Record unresolved evidence separately from the known liveness/UI defects.

**Step 5 — Commit**

Suggested message: test(orchestration): pin planning failure reproduction and limit inventory.

## Task 2: Define and wire explicit optional execution-budget authority

**Files**

- Create: backend/internal/harness/contract/executionbudget/contract.go
- Create: backend/internal/harness/contract/executionbudget/types.go
- Create: backend/internal/harness/contract/executionbudget/types_test.go
- Create: backend/internal/harness/compiler/executionbudget/remote.go
- Create: backend/internal/harness/compiler/executionbudget/remote_test.go
- Create: backend/internal/harness/conformance/executionbudget.go
- Modify: backend/internal/harness/contract/catalog/catalog.go
- Modify: backend/internal/bootstrap/apiprocess/harness_compilers.go
- Modify: backend/internal/platform/harnessintegration/runtime_composition.go
- Create: backend/internal/platform/harnessintegration/execution_budget.go
- Create: backend/internal/platform/harnessintegration/execution_budget_test.go
- Create: backend/internal/modules/orchestration/domain/budget.go
- Modify: backend/internal/modules/orchestration/domain/strategy.go
- Create: backend/internal/modules/orchestration/domain/budget_test.go

**Step 1 — Specify the authority boundary in tests**

TestExecutionBudgetAbsentAllowsUnbounded, TestExecutionBudgetRejectsSpoofedSelection,
TestExecutionBudgetRejectsStaleScope and TestExecutionBudgetExplicitDimensions must cover omitted,
wrong-tenant, wrong-run, stale-generation and valid HTTP/MCP provider decisions. A digest supplied by
a caller is never proof of authority. Installed-but-unselected and allow providers impose no limit.

Run: go -C backend test -v ./internal/harness/contract/executionbudget ./internal/harness/compiler/executionbudget ./internal/platform/harnessintegration ./internal/modules/orchestration/domain -run ExecutionBudget

**Step 2 — Implement the minimal contract**

Define Allocate over Host-issued anchors, current generation, explicit selection and observed usage.
The result has decision ID, expected generation, anchor, allow/limit and optional dimensions.
Omitted dimensions differ from explicit exhaustion. Deadline semantics are absolute wall-clock time.
Provider policy is a proposal; the Host validates identity, scope and dimensions and seals the receipt.

Expose pure domain predicates, for example:

    func (policy Policy) HasExecutionBudget() bool
    func (policy Policy) DeadlineExceeded(now time.Time) bool
    func (policy Policy) UsageExceeded(usage Usage) bool

Do not put context.Context construction in the domain. Register through the normal catalog,
compiler, composition and invoke paths; keep the provider optional with no default implementation.
Update contract conformance/count guards and generated schemas where the new descriptor requires it.
Inspect the existing shared transport first; avoid a separate budget-specific transport.

**Step 3 — Prove actual consumption**

Use a test HTTP/MCP provider through real composition selection to admit an unbounded run and a
budgeted run. Verify only granted dimensions are enforced. Test provider failure: a requested but
unvalidated budget must not silently become an unlimited admitted run.

**Step 4 — Re-run and commit**

Run the focused command and relevant Harness architecture tests.
Suggested message: feat(harness): add optional execution budget authority.

## Task 3: Persist effective policy and migrate legacy execution safely

**Files**

- Create: backend/migrations/0390_unbounded_orchestration_policy.sql
- Modify: backend/internal/modules/orchestration/service/run_store.go
- Modify: backend/internal/modules/orchestration/service/run_service.go
- Modify: backend/internal/modules/orchestration/repository/postgres/run.go
- Modify: backend/internal/modules/orchestration/repository/postgres/host_run_test.go
- Modify: backend/internal/modules/orchestration/repository/postgres/host_output.go
- Create: backend/internal/modules/orchestration/repository/postgres/unbounded_policy_integration_test.go
- Create: backend/internal/modules/orchestration/service/effective_policy.go
- Create: backend/internal/modules/orchestration/service/effective_policy_test.go

**Step 1 — Write the compatibility matrix**

TestPostgresUnboundedPolicyRoundTrip and TestEffectivePolicyLegacyRecovery cover terminal legacy,
active legacy, paused legacy, queued inputs, explicit grants and recovered historical runs. Original
ciphertext/digest/outcome must remain valid. New unbounded records pass validateRunRecord.

Run: go -C backend test -v ./internal/modules/orchestration/repository/postgres ./internal/modules/orchestration/service -run 'PostgresUnboundedPolicy|EffectivePolicy'

**Step 2 — Expand schema and preserve evidence**

Make deadline nullable and add versioned effective-policy/authority persistence without labelling
all historical values as explicit grants. Keep the ordering check for non-null bounded deadlines
where compatible. Read/write zero Go deadlines as absence, not an ancient timestamp.

Use a compatibility decoder and audited transactional effective-policy checkpoint for active rows;
do not blindly rewrite encrypted payloads or historical digests in SQL. Terminal records remain
terminal. New execution after explicit recovery uses validated current policy provenance.

**Step 3 — Audit every consumer**

Update scanners, validators, SQL live predicates, request digests and host-output predicates.
Unbounded live predicates accept NULL. Pause duration never turns zero into a nonzero deadline.
Do not extend an absolute plugin deadline during pause/continue. next_attempt_at stays a wake
timestamp. Test genuine expiry separately from absent budget.

**Step 4 — Validate staged rollout**

Prove readers support both formats before enabling new writers. Document the cutover/drain of old
workers, active ownership fencing, and rollback constraint for binaries unable to read NULL.
Use real PostgreSQL; report skips as unmet gates.

**Step 5 — Re-run and commit**

Suggested message: refactor(orchestration): persist versioned unbounded effective policies.

## Task 4: Remove hidden limits across all execution paths

**Files**

- Modify: backend/internal/modules/orchestration/domain/strategy.go
- Modify: backend/internal/modules/orchestration/domain/schedule.go
- Modify: backend/internal/modules/orchestration/service/planning_budget.go
- Modify: backend/internal/modules/orchestration/service/collaboration_runtime.go
- Modify: backend/internal/modules/orchestration/service/collaboration_run_executor.go
- Modify: backend/internal/modules/orchestration/service/collaboration_input_reconciler.go
- Modify: backend/internal/modules/orchestration/service/host_scheduler.go
- Modify: backend/internal/modules/orchestration/service/host_state.go
- Modify: backend/internal/modules/orchestration/service/host_input.go
- Modify: backend/internal/modules/orchestration/service/host_input_recovery.go
- Modify: backend/internal/modules/orchestration/service/host_event_wait.go
- Modify: backend/internal/modules/orchestration/repository/postgres/host_event_wait.go
- Modify: backend/internal/modules/orchestration/service/collaboration_event_wait.go
- Modify: backend/internal/modules/orchestration/service/collaboration_interaction_history.go
- Modify: backend/internal/modules/orchestration/service/host_input_history.go
- Modify: backend/internal/modules/orchestration/service/goal_task_journal.go
- Modify: backend/internal/modules/orchestration/transport/http/handler.go
- Modify: backend/internal/modules/orchestration/transport/http/collaboration_runtime.go
- Modify: backend/internal/modules/orchestration/integration/eino/planning_budget.go
- Modify: backend/internal/platform/harnessintegration/mode_runtime.go
- Modify: backend/internal/modules/gateway/integration/eino/executor.go
- Create: backend/internal/modules/orchestration/service/unbounded_execution_test.go
- Modify: backend/internal/modules/orchestration/service/model_generation_budget_test.go
- Modify: backend/internal/platform/harnessintegration/mode_budget_test.go
- Modify: backend/internal/bootstrap/apiprocess/harness_inference_budget_test.go
- Create: backend/internal/modules/gateway/integration/eino/unbounded_execution_test.go

**Step 1 — Write behavioral coverage for former limits**

TestUnboundedInitialAndQueuedRuns, TestUnboundedHostBeyond64Rounds,
TestUnboundedModeOmitsOutputLimit and TestUnboundedNonStreamingGeneration use controllable clocks,
contexts and fake providers to continue useful work beyond former thresholds. No real 30-minute
sleep is needed. Also test valid cancellation, input waits and explicit plugin exhaustion.

Run: go -C backend test -v ./internal/modules/orchestration/service ./internal/platform/harnessintegration ./internal/modules/gateway/integration/eino -run 'Unbounded|ModelGenerationBudget'

**Step 2 — Remove synthesized budgets**

Remove default admission/follow-up deadlines and preference-based planning time budgets. Introduce
service/integration context helpers that apply only a verified deadline and always preserve parent
cancellation. Remove the mode's implicit 32,768 output limit; distinguish omission from exhausted
budget all the way through provider request encoding. Update first-party request callers before
rejecting unsupported scalar budgets. Complete the inventory for lower-level quota/time gates.
Make human/event wait deadline validation and storage optional as well; extend the forward migration
where existing wait tables require a deadline. An explicit workflow wait expiry must not become a
deadline on the entire collaboration.

**Step 3 — Make long work checkpointable**

Replace fixed lifetime Host/step/handoff/replan limits with durable segmented progress and bounded
per-pass work. Audit validators, journal round IDs, history readers, prompt/context selection and
recovery references. Successful exhaustion of a scheduling batch marks the exact run due again;
it is not ErrScheduleProcessing. Schema batch bounds may remain, provided tasks can continue.

**Step 4 — Preserve real infrastructure constraints**

Separate complete-response time ceilings from connect/read-idle detection. Keep bounded cleanup
and database operations without imposing a task lifetime budget. A provider-required max output is
derived from verified capability, not a guessed replacement constant. Do not expose unbounded
production execution until Task 8's renewable ownership is ready.

**Step 5 — Re-run and commit**

Suggested message: fix(runtime): remove implicit execution limits across collaboration paths.

## Task 5: Persist shared retry accounting and budget reservations

**Files**

- Create: backend/migrations/0391_orchestration_recovery_operations.sql
- Create: backend/internal/modules/orchestration/service/recovery_operation.go
- Create: backend/internal/modules/orchestration/repository/postgres/recovery_operation.go
- Create: backend/internal/modules/orchestration/repository/postgres/recovery_operation_integration_test.go
- Create: backend/internal/modules/orchestration/service/recovery_operation_test.go
- Modify: backend/internal/modules/orchestration/service/run_store.go

**Step 1 — Write atomic reservation tests**

TestPostgresRecoveryFinalRetryRace lets two workers race for the final remaining retry and accepts
exactly one. TestRecoveryRestartRetainsCount and TestRecoveryUnknownOutcomeRetainsAttempt cover
crashes before dispatch, uncertain outcomes and checkpoint reload. Shared budget reservations must
also prevent two collaborators from each consuming the full explicit grant.

Run: go -C backend test -v ./internal/modules/orchestration/repository/postgres ./internal/modules/orchestration/service -run 'PostgresRecovery|RecoveryOperation|RecoveryRestart|RecoveryUnknown|BudgetReservation'

**Step 2 — Implement durable operation identity**

Persist recovery-chain ID, logical operation ID, payload digest, attempt ID, automaticRetriesUsed,
accepted-result reference, failure state and version, with tenant-scoped uniqueness/checks.
Enforce 0 <= automaticRetriesUsed <= 5. Reserve before dispatch by CAS/transaction; attempt IDs
differ across retries while operation IDs and unchanged write idempotency keys remain stable.
Backfill unresolved legacy operations from recorded attempts and accepted receipts. Do not assign
zero simply because the new ledger is empty. If historical nested attempts cannot be reconstructed
reliably, require explicit recovery for that operation and do not grant a fresh automatic series.

**Step 3 — Implement usage reconciliation**

For explicit shared grants, atomically reserve known allowances and reconcile reported actual
usage. Unknown spend remains distinguishable from zero; rejected model output still records usage.
No grants means usage observation without budget admission rejection.

**Step 4 — Re-run and commit**

Suggested message: feat(orchestration): persist recovery operations and atomic retry reservations.

## Task 6: Unify nested retry loops and manual attempt semantics

**Files**

- Modify: backend/internal/modules/orchestration/service/scheduler.go
- Modify: backend/internal/modules/orchestration/service/host_scheduler.go
- Modify: backend/internal/modules/orchestration/service/collaboration_run_executor.go
- Modify: backend/internal/modules/orchestration/service/collaboration_runtime.go
- Modify: backend/internal/modules/orchestration/integration/eino/planning_model.go
- Modify: backend/internal/modules/orchestration/integration/eino/contract_planning.go
- Create: backend/internal/modules/orchestration/service/retry_lineage_test.go
- Modify: backend/internal/modules/orchestration/integration/eino/planning_model_test.go

**Step 1 — Count actual invocations, not outer loops**

TestRetryLineageAcrossProtocolAndScheduler exhausts protocol repair, invalid decisions and scheduler
recovery while asserting at most six total automatic-path model invocations (initial plus five).
Test progress events, partial text, reconciliation inspection and unrelated page success do not
reset that operation. Test changing an attempt/run ID cannot obtain another allowance.

Run: go -C backend test -v ./internal/modules/orchestration/service ./internal/modules/orchestration/integration/eino -run 'RetryLineage|ManualRecoveryAttempt|ControlCancellation'

**Step 2 — Replace independent counters**

Route every retry boundary through the ledger or remove its local loop. Permanent authentication,
invalid authority and other non-retriable failures stop immediately. Read-only recovery checks do
not replenish failed writes; actual retried probe failures are bounded separately.

**Step 3 — Define exhaustion and explicit continue**

Retry 5 failure enters recoverable needs_action with durable checkpoint and failure details.
One manual continue authorizes one explicit attempt without resetting automaticRetriesUsed.
After exhausted automatic retries, another failure returns to needs_action. Typed superseded,
user-cancelled and ownership-lost outcomes do not consume failure retries.

**Step 4 — Re-run and commit**

Suggested message: fix(orchestration): share five automatic retries across all execution layers.

## Task 7: Implement checkpoint recovery before exposing controls

**Files**

- Modify: backend/internal/modules/orchestration/service/collaboration_runtime.go
- Modify: backend/internal/modules/orchestration/service/collaboration_run_executor.go
- Modify: backend/internal/modules/orchestration/service/host_scheduler.go
- Modify: backend/internal/modules/orchestration/repository/postgres/collaboration_runtime.go
- Modify: backend/internal/modules/orchestration/service/collaboration_run_projector.go
- Create: backend/internal/modules/orchestration/service/checkpoint_recovery_test.go
- Create: backend/internal/modules/orchestration/repository/postgres/checkpoint_recovery_integration_test.go

**Step 1 — Test continuation and ambiguous writes**

TestCheckpointRecoveryPreservesOperationIdentity stops after a write succeeds but before receipt
projection. Explicit retry/resume must reconcile the original operation and preserve successful
children/documents. Test a changed payload cannot reuse the original idempotency key.

Run: go -C backend test -v ./internal/modules/orchestration/service ./internal/modules/orchestration/repository/postgres -run 'CheckpointRecovery|RunControl'

**Step 2 — Replace reset-based collaboration recovery**

Do not blindly clear active_run_id, increment execution_generation and zero attempt_count using the
existing ResetExecution transition. Model recovery-chain/episode identity explicitly: a new
execution record, where needed to preserve a terminal history, still references the accepted
checkpoint, unresolved operations and retry ledger. Preserve immutable original failure outcomes.

**Step 3 — Preserve external effects**

Generic recovery consumes capability/operation receipts, not Office names. Reconcile unknown
effects before dispatch; plugins without deduplication or authoritative lookup leave the effect
in needs_action. Manual retries remain command-idempotent and cannot overwrite a changed document.

**Step 4 — Re-run and commit**

Suggested message: fix(collaboration): resume verified checkpoints without resetting effects.

## Task 8: Add renewable ownership and cross-instance steering

**Files**

- Create: backend/migrations/0392_orchestration_planning_ownership.sql
- Create: backend/internal/modules/orchestration/service/planning_attempts.go
- Create: backend/internal/modules/orchestration/repository/postgres/planning_attempts.go
- Modify: backend/internal/modules/orchestration/service/collaboration_input.go
- Modify: backend/internal/modules/orchestration/repository/postgres/collaboration_input.go
- Modify: backend/internal/modules/orchestration/repository/postgres/run_user_input.go
- Modify: backend/internal/modules/orchestration/repository/postgres/host_output.go
- Modify: backend/internal/modules/orchestration/service/host_scheduler.go
- Modify: backend/internal/modules/orchestration/service/collaboration_run_executor.go
- Modify: backend/internal/modules/orchestration/service/collaboration_run_reconciler.go
- Modify: backend/internal/modules/orchestration/service/collaboration_input_reconciler.go
- Modify: backend/internal/platform/execution/coordinator.go
- Modify: backend/internal/platform/execution/coordinator_test.go
- Create: backend/internal/modules/orchestration/repository/postgres/planning_attempts_integration_test.go
- Create: backend/internal/modules/orchestration/service/planning_attempts_test.go

**Step 1 — Reproduce the distributed liveness gap**

TestPlanningAttemptCrossReplicaSteering runs the model in worker A and admits input through B.
Cover a silent/non-streaming model, lost notification, owner crash and input concurrent with final
output. Assert old context cancellation, rejected stale commits and exactly-once input application.

Run: go -C backend test -v ./internal/modules/orchestration/service ./internal/modules/orchestration/repository/postgres ./internal/platform/execution -run 'PlanningAttempt|PendingWake|RenewableOwnership'

**Step 2 — Implement ownership and invalidation**

Persist owner instance, epoch, attempt and input generation. Renew ownership while work remains
healthy, independently of its lifetime. Input admission atomically increments generation and marks
the exact run due. Publish a content-free cross-instance invalidation signal after commit; heartbeat
checks of durable state guarantee eventual cancellation if the signal is lost. Never depend on a
future model delta to discover invalidation.

**Step 3 — Close wakeup races**

Reuse existing reconcilers and next_attempt_at. Retain a pending wake when coordinator Dispatch sees
a duplicate active worker or no capacity; re-drive after release/reconciliation. Renewals do not
invalidate ordinary output versions. Old epochs cannot project, commit decisions or admit effects.

**Step 4 — Verify controls and restart**

Only next_step steering invalidates the active planner; queued messages keep their semantics.
Do not cancel or discard admitted side effects without reconciliation. Ensure user cancellation
does not enter scheduler failure accounting. Test repeated lease renewals beyond old time limits.

**Step 5 — Re-run with race detection and commit**

Run: go -C backend test -race ./internal/modules/orchestration/service ./internal/platform/execution
Suggested message: fix(orchestration): cancel stale owners and preserve durable wakeups.

## Task 9: Prove Office page-level recovery in the plugin workflow

**Files**

- Modify: plugins/builtin/tool/keeco-office/package/mcp/keeco-office.json
- Modify: plugins/builtin/tool/keeco-office/package/plugin.json
- Modify where demonstrated necessary: plugins/builtin/tool/keeco-office/runtime/generation.go
- Modify where demonstrated necessary: plugins/builtin/tool/keeco-office/runtime/httpstore/store.go
- Modify: plugins/builtin/tool/keeco-office/runtime/generation_current_test.go
- Modify: plugins/builtin/tool/keeco-office/runtime/generation_test.go
- Create: plugins/builtin/tool/keeco-office/runtime/generation_recovery_test.go
- Create: backend/internal/modules/orchestration/service/office_recovery_integration_test.go

**Step 1 — Specify recovery against real document state**

TestOfficeRecoveryAfterSavedPageLostReceipt saves page K, drops its receipt, restarts and resumes.
Assert no duplicate page, stable generation/operation identity, preserved human edits and monotonic
verified version references. Also cover create-only interruption, outline commit uncertainty,
export failure and concurrent edits.

Run: go -C plugins/builtin/tool/keeco-office/runtime test -v ./... -run 'Generation|OfficeRecovery'
Run: go -C backend test -v ./internal/modules/orchestration/service -run OfficeRecovery

**Step 2 — Put product guidance at the plugin boundary**

Extend existing descriptions/schema guidance for inspect-existing, reuse-outline, first-incomplete
page and requested export. Validate this with the Host integration scenario; do not assume prompt
guidance alone proves recovery. No product-name branches in generic scheduler/retry code.

**Step 3 — Fix only demonstrated receipt/version gaps**

Use actual document/generation/page identities and existing idempotent storage. Apply version
preconditions to preserve edited pages. Where an operation has unknown outcome, inspect before
replay; changed content requires revalidation and cannot reuse a key for different input.

**Step 4 — Verify plugin contracts and commit**

Run: go -C plugins/tools test ./...
Run: go -C backend run ./cmd/tlaic-plugin validate ../plugins/builtin/tool/keeco-office/package
Suggested message: fix(office): preserve page progress across interrupted generation.

## Task 10: Add attempt lifecycle and validate degeneration detection

**Files**

- Create: backend/internal/modules/orchestration/integration/eino/planning_output_guard.go
- Create: backend/internal/modules/orchestration/integration/eino/planning_output_guard_test.go
- Modify: backend/internal/modules/orchestration/integration/eino/planning_direct_stream.go
- Modify: backend/internal/modules/orchestration/integration/eino/planning_model.go
- Modify: backend/internal/modules/orchestration/integration/eino/contract_planning.go
- Modify: backend/internal/modules/orchestration/service/host_output.go
- Modify: backend/internal/modules/orchestration/service/collaboration_transcript_mapping.go
- Modify: backend/internal/modules/orchestration/service/collaboration_run_projector.go
- Modify: backend/internal/modules/orchestration/transport/http/collaboration_runtime.go
- Modify: frontend/shared/src/api/collaborationRuntime.ts
- Modify: frontend/shared/src/api/types.ts
- Modify: frontend/app/src/pages/collaborationRunActivityItems.ts
- Create: backend/internal/modules/orchestration/service/planning_attempt_projection_test.go

**Step 1 — Test trace and invalidation independently of detection**

TestPlanningAttemptProjection tags provisional output with attempt ID and invalidates it after
steering/degeneration. Live WebSocket and cold-read reconstruction agree; no invalid text enters the
next planning context or becomes a canonical completion. Usage and verified effects remain.

**Step 2 — Write detector replay/false-positive tests**

Use Task 1's labelled fixture plus CJK, code, repeated table headers, quotations and long novel
reasoning. Split the same text into different provider chunks and expect the same decision.
"Final answer" phrases alone cannot fail an attempt. Verify fresh detector state on every retry.

Run: go -C backend test -v ./internal/modules/orchestration/integration/eino ./internal/modules/orchestration/service -run 'PlanningOutputGuard|PlanningFailureReplay|PlanningAttemptProjection'

**Step 3 — Implement high-confidence cycle detection**

Use bounded rolling content fingerprints with explicit normalized-cycle criteria and a typed error.
Apply to all relevant streaming paths and completed non-stream responses. Non-stream interruption
uses Task 8's ownership cancellation, not a detector waiting for the whole response.
Close the upstream reader and do not flush invalidated pending output on failure.

**Step 4 — Carry lifecycle through actual contracts**

Map started, cancelled/superseded, degenerated, retry-scheduled and exhausted events through
persistence validation, process copy declarations, HTTP/WebSocket, frontend types and refresh.
Store cause/count/identity metadata, not hidden reasoning. Validate platform text only appears on
the attributed process surface. An unverified detector must not be described as a proven root fix.

**Step 5 — Re-run and commit**

Suggested message: fix(orchestration): trace and recover degenerated planning attempts.

## Task 11: Render truthful Office progress and checkpoint recovery actions

**Files**

- Modify: frontend/shared/src/agent/officeGeneration.ts
- Modify: frontend/shared/src/agent/OfficeGenerationProgress.tsx
- Modify: frontend/app/src/pages/OfficeGenerationActivity.tsx
- Modify: frontend/app/src/pages/CollaborationRunInvocationTrace.tsx
- Modify: frontend/app/src/pages/AgentPage.tsx
- Modify: frontend/app/src/pages/CollaborationRunMessages.tsx
- Modify: frontend/app/src/pages/OfficeGenerationActivity.test.tsx
- Modify: frontend/app/src/pages/CollaborationRunInvocationTrace.test.tsx
- Modify: frontend/app/src/pages/AgentPage.test.tsx
- Modify: frontend/app/src/pages/CollaborationRunMessages.test.tsx

**Step 1 — Test document evidence separately from activity**

Successful create displays document-created. Show preparing-outline only with corresponding active
run context; cancelled/failed create-only runs must not stay busy. Show page N only after an admitted
page operation. Test multiple documents/generations, refresh, retry and late/out-of-order receipts.

**Step 2 — Test the backend recovery contract**

Expose resume/continue only for supported recoverable states. Test command replay, exhausted count,
one explicit attempt and a retained document card while a recovered snapshot loads. Depend on Task 7,
not the old reset-based behavior. Preserve the user's existing hook/API edits if integration touches
those files; avoid staging unrelated hunks.

**Step 3 — Implement stable projection**

Key document/generation activity by authenticated identities across recovery episodes. Consume
canonical document receipts and attempt status instead of inventing a second persisted document
state store. Retain prior verified progress when inspect temporarily fails.

**Step 4 — Run frontend cases and commit**

Run: npm --prefix frontend test -- OfficeGenerationActivity.test.tsx CollaborationRunInvocationTrace.test.tsx AgentPage.test.tsx CollaborationRunMessages.test.tsx
Run: npm --prefix frontend run typecheck
Suggested message: fix(collaboration): show truthful generation and checkpoint recovery progress.

## Task 12: Verify the complete failure sequence and prepare a controlled release

**Files**

- Create: backend/internal/modules/orchestration/service/collaboration_recovery_e2e_test.go
- Modify (created in Task 3): backend/internal/modules/orchestration/repository/postgres/unbounded_policy_integration_test.go
- Modify: docs/plans/2026-09-14-unbounded-collaboration-runtime-design.md
- Modify: this implementation plan with actual validation/evidence status

**Step 1 — Exercise the original boundary failure**

TestCollaborationRecoveryEndToEnd creates the working document, triggers the labelled invalid
planning fixture, admits cross-instance steering, reconciles the existing document and continues
page generation/export. Assert no default limits, no duplicate document/pages, correct retry count
and progress after a cold reconnect. Keep proven fixture behavior separate from unknown provider cause.

Run: go -C backend test -v ./internal/modules/orchestration/service -run CollaborationRecoveryEndToEnd

**Step 2 — Run scoped integration and architecture checks**

Run: go -C backend test ./internal/architecture ./internal/modules/orchestration/... ./internal/modules/gateway/... ./internal/platform/harnessintegration/... ./internal/harness/...
Run: go -C backend test -race ./internal/modules/orchestration/service ./internal/modules/orchestration/integration/eino ./internal/platform/execution
Run: go -C plugins/builtin/tool/keeco-office/runtime test ./...

Verify real PostgreSQL tests executed, including migration and concurrent final-retry reservation.
A skipped test, unavailable test provider or missing original trace is an unmet gate, not PASS.

**Step 3 — Run build and UI checks appropriate to the scope**

Run: go -C backend build ./...
Run: go -C backend vet ./...
Run: npm --prefix frontend run typecheck
Run: npm --prefix frontend run lint
Run the focused frontend cases from Task 11 and format only changed files with repository tools.

**Step 4 — Produce the release checklist**

Require compatible readers, forward migrations, verified worker cutover, new writer activation,
renewable ownership and reconciler health before enabling new execution. Record legacy active
policy migration separately from terminal historical rows. No deployment, live run restart or
external write follows automatically from a completed local implementation.

**Step 5 — Inspect and hand off**

Run: git diff --check
Run: git diff --stat
Run: git status --short

Report implemented behavior, actual tests, unresolved evidence, migration impact and release gates.
Commit only scoped completed changes. Suggested message: test(collaboration): verify unbounded checkpoint recovery.

## Review Finding Closure Map

| Review finding | Required tasks / evidence |
| --- | --- |
| Hidden default limits and zero-deadline validation | 1, 3, 4, 8; long execution and queued-follow-up tests |
| Reset-based manual recovery and unstable operation keys | 5, 7, 9, 11; saved-effect/lost-receipt tests |
| Nested retries bypass five-retry ceiling | 5, 6; actual invocation count and PostgreSQL CAS race |
| Cross-instance invalidation does not stop blocked calls | 8; silent provider, notification loss and pending wake tests |
| Legacy defaults become permanent budget authority | 2, 3; active/terminal/recovered compatibility matrix |
| Office recovery promised without executable verification | 9, 11, 12; real generation continuation and truthful UI |
| Detector assumptions exceed available diagnosis evidence | 1, 10, 12; labelled replay and false-positive/isolation tests |
| Budget plugin selection-to-enforcement path unspecified | 2, 5; actual HTTP/MCP test provider and shared reservations |
