# Automation migration: durable scheduling foundation

This is a completed implementation slice of the full migration goal, not automation production acceptance or overall migration completion. The original API remains unchanged until its execution adapter and authentication are composed together.

## Implemented

- `packages/automation`: validated original daily/weekly/monthly/once schedule shapes, IANA timezone resolution, strictly future occurrences, short-month clamp. DST overlaps fire once at the earlier instant; gaps advance by the offset jump. Missed occurrences are preserved and caught up in bounded passes; resume calculates from the resume time.
- Migration `0088`: owner-scoped task/receipt/run tables, unique task/instant occurrences, immutable occurrence input, prepared handoff, leases and increasing fences. Personal-space purge barriers cover all new tables.
- Transactional CRUD, normalized definition digests and replay keys, explicit patches, monotonically increasing versions, pagination after owner filtering, soft deletion preserving history. Pause/delete skips unclaimed occurrences while retaining ambiguous admissions for reconciliation.
- Atomic due selection/snapshot/schedule advance; crash-recoverable claims; stale consumers cannot prepare, start, release or finish a newer claim. Success requires a recorded execution ID and a running state.
- Dispatcher port distinguishes explicit business refusal from transport failure. It recovers an admission whose acknowledgment was lost using the stable occurrence key and frozen preparation, and obtains completion from the execution authority.
- Official Cordis plugin owns polling and service admission. Disposal stops acceptance and waits for actual database operations; it borrows rather than closes the root's pool.
- Personal-space deletion refuses claimed/running automation work, preventing it from erasing an unresolved execution handoff. Unclaimed tasks and terminal history are removed transactionally with their receipts.

## Evidence

`tests/automation-schedule.test.ts` and `tests/automation-store.pg.test.ts` cover UTC/IANA calendars, both DST transitions, half-hour DST, quarter-hour offsets, a skipped calendar date, leap/short months, owner/tenant isolation, concurrent creation/selection/claim, rollback after injected advancement failure, snapshot preservation after edits, stale fencing, lost acknowledgment recovery and actual locked-transaction disposal. PostgreSQL tests create and drop independent schemas.

Together with `tests/identity-account-purge.test.ts` and `tests/account-closure.pg.test.ts`: **4 files / 31 tests passed**, log `/tmp/keeco-automation-related-tests.log`.

The execution port in these dispatcher tests is a controlled fixture. It does not prove a real published Agent ran. No API ledger entry has been promoted to accepted.

## Required next work

1. Compose a production execution adapter that checks owner/grant liveness, persists the exact published configuration and approval posture, and submits to the actual execution authority idempotently.
2. Correct the legacy runtime execution path, which currently creates a tracked row without driving actual execution; map automation result/navigation to real execution IDs and outcomes.
3. Wire authenticated original HTTP contracts and the official plugin into API/worker, including shutdown and capability boundaries. Keep unavailable operations explicit until those dependencies exist.
4. Verify real published Agent/model/tool execution, approval/revocation, restart after each handoff boundary, original frontend workflows and data migration from legacy automation records.
5. Replace expected-501 acceptance with successful business readback and execution evidence; only then close the automation API gaps.

Concrete integration dependencies found during source comparison: `apps/api/src/runtime-executions.ts` currently inserts `agent_executions` without dispatching a native Run; native `runSubmitSchema` has no automation approval posture, and `PrincipalSource` has no scheduled-user provenance. Do not route all three original permission modes to an identical unrestricted native submission. Extend the shared execution/interaction contract and production adapter, keep current grants authoritative, and expose the real execution projection through the original runtime read/cancel/result paths. The unchanged frontend's `fromAutomationRunWire` currently copies execution ID to `sessionId` but does not populate conversation ID, so result navigation also requires explicit contract inspection rather than assuming any Run ID is a legacy session ID.

Subsequent increment: the native submission/ledger now supports durable tool approval modes and owner decisions; see [Run approvals](2026-09-22-run-approvals.md). This resolves the native approval prerequisite above, but does not yet implement the automation permission mapping, production adapter, scheduled-user provenance, or original-page interaction projection. The automation HTTP surface remains unconnected.

Full migration continuation and other domains remain in `docs/plans/2026-09-22-full-migration-continuation.md`. The overall goal remains active.

## Full repository gate

- `npm run check` passed lint and typechecking; backend tests reported 2901 passed, 2 failed and 26 skipped. The failures were a plugin-tools route locator drift and the concurrently implemented Document test comparing PostgreSQL bigint strings to numbers. This command exited 1; it is not recorded as a complete green run. Log: `/tmp/keeco-automation-foundation-check.log`.
- Route discovery was resynchronized without promoting acceptance, and the Document fixture now converts its version values. Final automation, deletion, account closure, ledger, Document execution and Office execution regressions: **7 files / 67 tests passed**. Log: `/tmp/keeco-automation-final-regressions.log`.
- Complete server/frontend build and full formatting check passed independently: `/tmp/keeco-automation-build.log`, `/tmp/keeco-automation-format.log`.
- Original frontend contract baseline: all 3 recorded digests unchanged. No frontend source edits, commits or publishing performed by this task.
- Full frontend tests passed separately: **390 files / 2984 tests**, log `/tmp/keeco-automation-client-tests.log`. Final ledger read-only validation and `git diff --check` passed. Other tasks are concurrently editing the same worktree; test results apply to their recorded execution snapshot.

## 后续生产接线增量

后续已接入原自动化 HTTP、原生 Run 适配、独立 worker、持久旧执行 ID 对应和真实结果投影。上文“HTTP 尚未接入/仍为 501”描述的是本基础批交付时状态，已由[自动化执行接线](2026-09-22-automation-execution.md)中的实现与剩余边界取代。旧页面审批/导航和数据迁移尚未完成，P17 不因此关闭。
