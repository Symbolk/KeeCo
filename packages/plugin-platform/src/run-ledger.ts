/**
 * PostgreSQL RunLedgerPort over migrations 0146 + 0147 + 0153 (handoff B08,
 * C10.5—C10.7; §27 R04; P05 input confirmation S01—S03).
 *
 * Intent rows land in `agent_call_correlations` BEFORE external dispatch and
 * carry a dispatch state: `in-flight` under a live writer, `completed` with a
 * replayable receipt payload, `external-unknown` when a prior attempt
 * crashed unsettled, `refused` by policy, `superseded` for a proven unsent
 * input replaced atomically by a new-input successor. Recovery consumes recorded
 * receipts instead of re-calling providers (V58).
 *
 * Writer ownership is a fenced lease in `agent_session_mappings` evaluated
 * with the database clock in ONE atomic statement: a row with a live lease
 * belongs to its current writer and refuses; an absent, released, or expired
 * lease adopts the fresh per-hold fence (C10.10, R04.5) — two racing
 * processes can never both claim. Receipt writes verify the fence again, so
 * a stale process's late results cannot advance a session the new owner
 * already holds (R04.6).
 *
 * P05: run inputs are three-state — recorded (identity + inputSeq under the
 * run row lock, same-inputId replays compared, divergent ones refused),
 * session-received (acceptRunInput commits the user event AND the input's
 * acceptance receipt in ONE transaction), processed
 * (acknowledgeInputProcessed, fenced). Every accept/acknowledge writer takes
 * the locks in the same order — input row, mapping, session log — and the
 * unfenced markInputDelivered is gone: an input is never confirmed without
 * proving the write right.
 */

import { pgTransaction, pgResourceResult } from '@keeco/storage';
import type { Pool, PoolClient } from 'pg';
import {
  readNativeFinalization,
  revalidateSessionRun,
  runDeadlineExceeded,
  validNativeReferenceRevision,
  type RunRecord
} from '@keeco/agent-runtime';
import {
  AcceptRunInputRefusalError,
  LateWriteError,
  RunInputConflictError,
  mintWriterFence,
  type AcceptRunInputInput,
  type AcceptRunInputResult,
  type BeginDispatchResult,
  type CallCorrelationRecord,
  type DispatchReceipt,
  type DispatchState,
  type ToolDispatchIntent,
  type ModelDispatchInput,
  validModelDispatchInput,
  sameModelDispatchInput,
  cancelledStreamedReadReceipt,
  isSessionPlanWaitIntent,
  validNativeModelEntry,
  validNativeInputContinuation,
  validNativeInputSuccessor,
  type NativeInputContinuation,
  nativeModelBoundary,
  type QueuedRunClaim,
  type RunInputRecord,
  type RunInputResult,
  type RunLedgerPort,
  foldInputProcessing,
  type SessionClaimInput,
  type SessionOwnershipRecord,
  type WriterClaim
} from '@keeco/harness';

export interface PgRunLedgerOptions {
  /** Writer lease window; keep the default unless a role needs longer. */
  readonly leaseMs?: number;
}

/**
 * F02.6 settlement verdict. `blocked` names why a running run did NOT
 * settle: an unsettled dispatch intent (`in-flight` / `external-unknown`)
 * makes the terminal state unknowable, and `writer-lost` means the settling
 * holder's fence no longer owns the run — the new holder settles it.
 * `run-not-running` (P11/V94) means the run row is already terminal —
 * typically a user cancel that settled the row directly — so there is
 * nothing left to settle and the holder must converge and release instead
 * of retrying.
 */
export interface BridgeRunSettlement {
  readonly settled: boolean;
  readonly outcome: 'succeeded' | 'failed';
  readonly blocked?:
    'in-flight' | 'external-unknown' | 'writer-lost' | 'run-not-running' | 'input-pending';
}

interface CorrelationRow {
  readonly run_id: string;
  readonly call_id: string;
  readonly attempt_id: string;
  readonly runtime_call_id: string | null;
  readonly provider_or_tool: string;
  readonly kind: string;
  readonly dispatch_state: string;
  readonly writer_fence: string | null;
  readonly intent_recorded_at: Date;
  readonly receipt_recorded_at: Date | null;
  readonly receipt: unknown;
  readonly intent?: ToolDispatchIntent | ModelDispatchInput | null;
}

/** One `agent_run_inputs` row after migration 0153 (P05 three-state form). */
interface RunInputRow {
  readonly delivery_boundary: 'tool' | null;
  readonly input_id: string;
  readonly input_seq: number;
  readonly role: string;
  readonly content: string;
  readonly session_event_seq: number | null;
  readonly accepted_at: Date | null;
  readonly processed_at: Date | null;
  readonly processed_event_seq: number | null;
  readonly legacy_processed_at: Date | null;
  readonly delivered_at: Date | null;
  readonly created_at: Date;
}

export class PgRunLedgerPort implements RunLedgerPort {
  readonly modelInputProtocol = 'native-model-input-v1' as const;
  readonly modelEntryProtocol = 'native-model-entry-v1' as const;
  readonly resourceCommitProtocol = 'pg-atomic-v1' as const;
  readonly toolReceiptRecoveryProtocol = 'native-tool-receipt-v1' as const;
  readonly toolBatchRecoveryProtocol = 'native-tool-batch-v1' as const;
  readonly modelInputContinuationProtocol = 'native-input-continuation-v1' as const;
  private readonly leaseMs: number;

  constructor(
    private readonly pool: Pool,
    options: PgRunLedgerOptions = {}
  ) {
    this.leaseMs = options.leaseMs ?? 30_000;
  }

  private async modelBoundaryExists(
    client: PoolClient,
    ownership: SessionOwnershipRecord,
    callId: string,
    input: ModelDispatchInput
  ): Promise<boolean> {
    const boundary = input.request.boundary as
      import('@keeco/harness').NativeModelBoundary | undefined;
    if (
      !boundary ||
      boundary.version !== 'native-session-boundary-v1' ||
      !Number.isSafeInteger(boundary.seq) ||
      boundary.seq < 0 ||
      input.request.sessionId !== ownership.runtimeSessionId ||
      callId !== `dsh:${ownership.runtimeSessionId}:boundary:${boundary.seq}`
    )
      return false;
    const row = await client.query<{
      event: import('@keeco/harness/runtime/session').SessionEvent;
    }>('SELECT event FROM agent_session_events WHERE runtime_session_id=$1 AND seq=$2', [
      ownership.runtimeSessionId,
      boundary.seq
    ]);
    if (!row.rows[0]) return false;
    const event = row.rows[0].event;
    const actual = nativeModelBoundary([event]);
    const original =
      event.type === 'user/message'
        ? event.data
        : event.type === 'assistant/message' || event.type === 'tool/result'
          ? event.data.message
          : undefined;
    return (
      actual?.seq === boundary.seq &&
      actual.messageId === boundary.messageId &&
      Array.isArray(input.request.messages) &&
      input.request.messages.some(
        (message: { id?: unknown }) =>
          message?.id === boundary.messageId &&
          canonicalIntent(message) === canonicalIntent(original)
      )
    );
  }

  async replacePreparedModelInput(input: {
    ownership: SessionOwnershipRecord;
    callId: string;
    expectedDigest: string;
    sourceId: string;
    attemptId?: string;
    modelInput: ModelDispatchInput;
  }): Promise<boolean> {
    if (!validModelDispatchInput(input.modelInput) || input.modelInput.entry !== undefined)
      return false;
    input = { ...input, modelInput: structuredClone(input.modelInput) };
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const runs = await client.query<{
        status: string;
        budget: RunRecord['budget'];
        input: RunRecord['input'];
        created_at: Date;
      }>(
        'SELECT status,budget,input,created_at FROM agent_runs WHERE id=$1 AND keeco_owns_execution(execution_scope) FOR UPDATE',
        [input.ownership.runId]
      );
      await this.assertLiveHold(client, input.ownership);
      const run = runs.rows[0];
      const authorization =
        run?.status === 'running' && (await revalidateSessionRun(client, input.ownership.runId));
      const calls = await client.query<CorrelationRow>(
        'SELECT * FROM agent_call_correlations WHERE run_id=$1 AND call_id=$2',
        [input.ownership.runId, input.callId]
      );
      const row = calls.rows[0];
      if (
        !run ||
        !authorization ||
        !authorization.ok ||
        runDeadlineExceeded(
          {
            budget: { ...run.budget, runDeadlineMs: run.budget.runDeadlineMs ?? null },
            input: run.input,
            createdAt: run.created_at
          },
          new Date()
        ) ||
        !row ||
        row.kind !== 'model' ||
        row.receipt_recorded_at ||
        !['in-flight', 'external-unknown'].includes(row.dispatch_state) ||
        (input.attemptId === undefined
          ? row.writer_fence === input.ownership.writerFence
          : row.writer_fence !== input.ownership.writerFence ||
            row.attempt_id !== input.attemptId ||
            row.dispatch_state !== 'in-flight') ||
        !validNativeModelEntry(row.intent) ||
        row.intent.entry.phase !== 'prepared' ||
        row.intent.requestDigest !== input.expectedDigest ||
        (row.intent.entry.revisions?.length ?? 0) >= 2 ||
        (input.attemptId === undefined &&
          row.intent.entry.attempts >= (run.budget.maxAttemptsPerCall ?? Infinity)) ||
        !validNativeReferenceRevision(
          row.intent.request,
          input.modelInput.request,
          input.sourceId
        ) ||
        !(await this.modelBoundaryExists(client, input.ownership, input.callId, input.modelInput))
      ) {
        await client.query('COMMIT');
        return false;
      }
      const { entry, ...previous } = row.intent;
      const revised: ModelDispatchInput = {
        ...input.modelInput,
        entry: {
          ...entry,
          revisions: [...(entry.revisions ?? []), { sourceId: input.sourceId, input: previous }]
        }
      };
      await this.assertLiveHold(client, input.ownership);
      await client.query(
        'UPDATE agent_call_correlations SET intent=$3::jsonb WHERE run_id=$1 AND call_id=$2',
        [input.ownership.runId, input.callId, JSON.stringify(revised)]
      );
      await client.query('COMMIT');
      return true;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async enterModelDispatch(input: {
    ownership: SessionOwnershipRecord;
    callId: string;
    attemptId: string;
    requestDigest: string;
  }): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const run = await client.query<{
        status: string;
        budget: RunRecord['budget'];
        input: RunRecord['input'];
        created_at: Date;
      }>(
        'SELECT status,budget,input,created_at FROM agent_runs WHERE id=$1 AND keeco_owns_execution(execution_scope) FOR UPDATE',
        [input.ownership.runId]
      );
      await this.assertLiveHold(client, input.ownership);
      const active = run.rows[0];
      const authorization =
        active?.status === 'running' && (await revalidateSessionRun(client, input.ownership.runId));
      const result = await client.query<CorrelationRow>(
        'SELECT * FROM agent_call_correlations WHERE run_id=$1 AND call_id=$2',
        [input.ownership.runId, input.callId]
      );
      const row = result.rows[0];
      if (
        !active ||
        !authorization ||
        !authorization.ok ||
        runDeadlineExceeded(
          {
            budget: { ...active.budget, runDeadlineMs: active.budget.runDeadlineMs ?? null },
            input: active.input,
            createdAt: active.created_at
          },
          new Date()
        ) ||
        !row ||
        row.kind !== 'model' ||
        row.dispatch_state !== 'in-flight' ||
        row.receipt_recorded_at ||
        row.writer_fence !== input.ownership.writerFence ||
        row.attempt_id !== input.attemptId ||
        !validNativeModelEntry(row.intent) ||
        row.intent.entry.phase !== 'prepared' ||
        row.intent.requestDigest !== input.requestDigest ||
        !(await this.modelBoundaryExists(client, input.ownership, input.callId, row.intent))
      ) {
        await client.query('COMMIT');
        return false;
      }
      const entered = { ...row.intent, entry: { ...row.intent.entry, phase: 'entered' as const } };
      await client.query(
        'UPDATE agent_call_correlations SET intent=$3::jsonb WHERE run_id=$1 AND call_id=$2',
        [input.ownership.runId, input.callId, JSON.stringify(entered)]
      );
      await client.query('COMMIT');
      return true;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async beginDispatch(input: {
    readonly ownership: SessionOwnershipRecord;
    readonly callId: string;
    readonly attemptId: string;
    readonly providerOrTool: string;
    readonly kind: 'model' | 'tool';
    readonly intent?: ToolDispatchIntent;
    readonly replayOnly?: boolean;
    readonly reviewedResourceInputIds?: readonly string[];
    readonly modelInput?: ModelDispatchInput;
    readonly deferModelEntry?: boolean;
    readonly continuedFrom?: NativeInputContinuation;
  }): Promise<BeginDispatchResult> {
    if (
      input.intent?.resourceCommit &&
      (input.kind !== 'tool' || !atomicResourceIntent(input.intent))
    )
      return { state: 'refused', reason: 'dispatch_resource_protocol_invalid' };
    if (
      input.intent?.childWait &&
      (input.kind !== 'tool' || !isSessionPlanWaitIntent(input.intent))
    )
      return { state: 'refused', reason: 'dispatch_child_wait_protocol_invalid' };
    if (
      input.continuedFrom &&
      (!input.deferModelEntry ||
        input.kind !== 'model' ||
        !validNativeInputContinuation(input.continuedFrom) ||
        input.continuedFrom.callId === input.callId)
    )
      return { state: 'refused', reason: 'native_model_continuation_invalid' };
    if (
      input.modelInput &&
      (input.kind !== 'model' ||
        input.intent ||
        input.modelInput.entry !== undefined ||
        !validModelDispatchInput(input.modelInput))
    )
      return { state: 'refused', reason: 'dispatch_model_input_invalid' };
    if (input.intent) input = { ...input, intent: structuredClone(input.intent) };
    if (input.reviewedResourceInputIds)
      input = { ...input, reviewedResourceInputIds: [...input.reviewedResourceInputIds] };
    if (input.modelInput) input = { ...input, modelInput: structuredClone(input.modelInput) };
    if (input.continuedFrom)
      input = { ...input, continuedFrom: structuredClone(input.continuedFrom) };
    if (input.deferModelEntry && !input.modelInput)
      return { state: 'refused', reason: 'dispatch_model_input_invalid' };
    const evidence = input.deferModelEntry
      ? {
          ...input.modelInput!,
          entry: {
            version: 'native-model-entry-v1' as const,
            phase: 'prepared' as const,
            attempts: 1,
            priorAttempts: [],
            ...(input.continuedFrom ? { continuedFrom: input.continuedFrom } : {})
          }
        }
      : (input.modelInput ?? input.intent);
    const { ownership } = input;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Match claimQueuedRun's lock order: Run, then writer mapping. The Run
      // lock serializes child reservations and every fresh native dispatch.
      const runStatus = await client.query<{
        status: string;
        barrier: RunRecord['barrier'];
        db_now: Date;
        budget: RunRecord['budget'];
        usage: RunRecord['usage'];
        input: RunRecord['input'];
        created_at: Date;
      }>(
        'SELECT status,budget,usage,input,barrier,created_at,clock_timestamp() AS db_now FROM agent_runs WHERE id=$1 AND keeco_owns_execution(execution_scope) FOR UPDATE',
        [ownership.runId]
      );
      await this.assertLiveHold(client, ownership);
      if (runStatus.rows[0]?.status !== 'running') {
        const replay = await client.query<CorrelationRow>(
          `SELECT run_id, call_id, attempt_id, runtime_call_id, provider_or_tool, kind,
                  dispatch_state, writer_fence, intent_recorded_at, receipt_recorded_at, receipt,
                  to_jsonb(agent_call_correlations)->'intent' AS intent
           FROM agent_call_correlations WHERE run_id = $1 AND call_id = $2`,
          [ownership.runId, input.callId]
        );
        await client.query('COMMIT');
        const replayRow = replay.rows[0];
        if (replayRow) return this.mapExisting(replayRow, ownership.writerFence, input);
        return { state: 'refused', reason: 'run-not-running' };
      }
      const authorization = await revalidateSessionRun(client, ownership.runId);
      if (!authorization.ok) {
        // A completed effect stays replayable even after a grant is revoked.
        const replay = await client.query<CorrelationRow>(
          'SELECT * FROM agent_call_correlations WHERE run_id=$1 AND call_id=$2',
          [ownership.runId, input.callId]
        );
        await client.query('COMMIT');
        const existing = replay.rows[0];
        if (existing) {
          const observed = this.mapExisting(existing, ownership.writerFence, input);
          if (!(
            input.reviewedResourceInputIds &&
            (atomicResourceIntent(existing.intent) || isSessionPlanWaitIntent(existing.intent)) &&
            (observed.state === 'in-flight' || observed.state === 'external-unknown')
          ))
            return observed;
        }
        return { state: 'refused', reason: authorization.reason };
      }
      // Replays retain the exact effect without consuming budget twice.
      const replay = await client.query<CorrelationRow>(
        'SELECT * FROM agent_call_correlations WHERE run_id=$1 AND call_id=$2',
        [ownership.runId, input.callId]
      );
      if (replay.rows[0]) {
        const row = replay.rows[0];
        if (input.replayOnly) {
          await client.query('COMMIT');
          return this.mapExisting(row, ownership.writerFence, input);
        }
        const run = runStatus.rows[0]!;
        if (
          row.kind === 'tool' &&
          (atomicResourceIntent(row.intent) || isSessionPlanWaitIntent(row.intent)) &&
          row.writer_fence !== null &&
          row.writer_fence !== ownership.writerFence &&
          ['external-unknown', 'in-flight'].includes(row.dispatch_state) &&
          row.receipt === null &&
          row.receipt_recorded_at === null
        ) {
          // A missing result proves rollback only for a resource whose owner enforced
          // this commit protocol. Keep the logical attempt and its original budget charge.
          if (
            row.attempt_id !== input.attemptId ||
            row.provider_or_tool !== input.providerOrTool ||
            input.kind !== 'tool' ||
            canonicalIntent(row.intent) !== canonicalIntent(input.intent)
          ) {
            await client.query('COMMIT');
            return { state: 'refused', reason: 'dispatch_identity_conflict' };
          }
          if (input.reviewedResourceInputIds === undefined) {
            await client.query('COMMIT');
            return { state: 'refused', reason: 'dispatch_resource_recovery_required' };
          }
          if (
            run.barrier?.active !== false ||
            runDeadlineExceeded(
              {
                budget: { ...run.budget, runDeadlineMs: run.budget.runDeadlineMs ?? null },
                input: run.input,
                createdAt: run.created_at
              },
              run.db_now
            )
          ) {
            await client.query('COMMIT');
            return {
              state: 'refused',
              reason: run.barrier?.active !== false ? 'run-not-running' : 'budget_exhausted'
            };
          }
          const pending = await client.query(
            `SELECT 1 FROM agent_run_inputs WHERE run_id=$1
              AND (processed_at IS NULL OR processed_event_seq IS NULL)
              AND (session_event_seq IS NULL OR accepted_at IS NULL OR legacy_processed_at IS NOT NULL
                OR NOT EXISTS (SELECT 1 FROM unnest($2::text[]) AS reviewed(id) WHERE reviewed.id = input_id)) LIMIT 1`,
            [ownership.runId, input.reviewedResourceInputIds]
          );
          if (pending.rowCount) {
            await client.query('COMMIT');
            return { state: 'refused', reason: 'input-pending' };
          }
          await client.query(
            "UPDATE agent_call_correlations SET writer_fence=$3,dispatch_state='in-flight' WHERE run_id=$1 AND call_id=$2",
            [ownership.runId, input.callId, ownership.writerFence]
          );
          await client.query('COMMIT');
          return { state: 'new', fence: ownership.writerFence };
        }
        if (
          input.continuedFrom &&
          (!validNativeModelEntry(row.intent) ||
            canonicalIntent(row.intent.entry.continuedFrom) !==
              canonicalIntent(input.continuedFrom))
        ) {
          await client.query('COMMIT');
          return { state: 'refused', reason: 'native_model_continuation_conflict' };
        }
        if (
          input.deferModelEntry &&
          row.writer_fence !== ownership.writerFence &&
          row.kind === 'model' &&
          !row.receipt_recorded_at &&
          ['in-flight', 'external-unknown'].includes(row.dispatch_state) &&
          validNativeModelEntry(row.intent) &&
          row.intent.entry.phase === 'prepared'
        ) {
          if (
            !input.modelInput ||
            !sameModelDispatchInput(row.intent, input.modelInput) ||
            row.provider_or_tool !== input.providerOrTool ||
            !(await this.modelBoundaryExists(client, ownership, input.callId, input.modelInput))
          ) {
            await client.query('COMMIT');
            return { state: 'refused', reason: 'dispatch_identity_conflict' };
          }
          if (
            row.intent.entry.attempts >= (run.budget.maxAttemptsPerCall ?? Infinity) ||
            runDeadlineExceeded(
              {
                budget: { ...run.budget, runDeadlineMs: run.budget.runDeadlineMs ?? null },
                createdAt: run.created_at,
                input: run.input
              },
              new Date()
            )
          ) {
            await client.query('COMMIT');
            return { state: 'refused', reason: 'budget_exhausted' };
          }
          const recovered = {
            ...row.intent,
            entry: {
              ...row.intent.entry,
              attempts: row.intent.entry.attempts + 1,
              priorAttempts: [
                ...row.intent.entry.priorAttempts,
                { attemptId: row.attempt_id, writerFence: row.writer_fence }
              ]
            }
          };
          await client.query(
            "UPDATE agent_call_correlations SET writer_fence=$3,attempt_id=$4,intent=$5::jsonb,dispatch_state='in-flight' WHERE run_id=$1 AND call_id=$2",
            [
              ownership.runId,
              input.callId,
              ownership.writerFence,
              input.attemptId,
              JSON.stringify(recovered)
            ]
          );
          await client.query('UPDATE agent_runs SET usage=$2::jsonb WHERE id=$1', [
            ownership.runId,
            JSON.stringify({ ...run.usage, attemptsCreated: (run.usage.attemptsCreated ?? 0) + 1 })
          ]);
          await client.query('COMMIT');
          return { state: 'new', fence: ownership.writerFence };
        }
        await client.query('COMMIT');
        return this.mapExisting(replay.rows[0], ownership.writerFence, input);
      }
      // A recovery plan refers to an existing correlation, including when it
      // reviewed an empty set of inputs. It never authorizes a fresh call.
      if (input.reviewedResourceInputIds !== undefined) {
        await client.query('COMMIT');
        return { state: 'refused', reason: 'dispatch_resource_intent_missing' };
      }
      let superseded: CorrelationRow | undefined;
      if (input.replayOnly) {
        await client.query('COMMIT');
        return { state: 'refused', reason: 'dispatch_receipt_missing' };
      }
      if (input.continuedFrom) {
        const link = input.continuedFrom;
        const previous = await client.query<CorrelationRow>(
          'SELECT * FROM agent_call_correlations WHERE run_id=$1 AND call_id=$2',
          [ownership.runId, link.callId]
        );
        const row = previous.rows[0];
        const otherPending = await client.query(
          `SELECT 1 FROM agent_call_correlations WHERE run_id=$1 AND call_id<>$2
           AND dispatch_state <> 'superseded'
           AND (dispatch_state <> 'completed' OR receipt_recorded_at IS NULL OR receipt IS NULL
                OR receipt->>'outcome'='external-unknown') LIMIT 1`,
          [ownership.runId, link.callId]
        );
        if (
          !row ||
          row.kind !== 'model' ||
          row.receipt ||
          row.receipt_recorded_at ||
          !['in-flight', 'external-unknown'].includes(row.dispatch_state) ||
          !validNativeModelEntry(row.intent) ||
          row.intent.entry.phase !== 'prepared' ||
          row.intent.entry.supersededBy ||
          row.intent.request.purpose !== undefined ||
          row.intent.requestDigest !== link.requestDigest ||
          otherPending.rowCount ||
          row.provider_or_tool !== input.providerOrTool ||
          !(await this.modelBoundaryExists(client, ownership, link.callId, row.intent))
        ) {
          await client.query('COMMIT');
          return { state: 'refused', reason: 'native_model_continuation_unproven' };
        }
        // Inbox acceptance and these reads serialize under the writer mapping.
        // Read all newly accepted inputs, so a caller cannot omit a correction.
        const accepted = await client.query<{
          input_id: string;
          event: import('@keeco/harness/runtime/session').SessionEvent;
        }>(
          `SELECT i.input_id,e.event FROM agent_run_inputs i
           JOIN agent_session_events e ON e.runtime_session_id=$2 AND e.seq=i.session_event_seq
           WHERE i.run_id=$1 AND i.session_event_seq>$3 AND i.accepted_at IS NOT NULL
             AND i.processed_at IS NULL AND i.processed_event_seq IS NULL
             AND i.legacy_processed_at IS NULL
           ORDER BY i.input_seq,i.created_at,i.input_id`,
          [
            ownership.runId,
            ownership.runtimeSessionId,
            (row.intent.request.boundary as { seq: number }).seq
          ]
        );
        if (
          canonicalIntent(accepted.rows.map((item) => item.input_id)) !==
            canonicalIntent(link.inputIds) ||
          !accepted.rows.every(
            (item) =>
              item.event.type === 'user/message' &&
              item.event.data.source.kind === 'user' &&
              item.event.data.source.inputId === item.input_id
          ) ||
          !validNativeInputSuccessor(
            row.intent,
            input.modelInput!,
            accepted.rows.map((item) => item.event)
          )
        ) {
          await client.query('COMMIT');
          return { state: 'refused', reason: 'native_model_continuation_inputs_invalid' };
        }
        superseded = row;
      }
      if (input.deferModelEntry) {
        if (!(await this.modelBoundaryExists(client, ownership, input.callId, input.modelInput!))) {
          await client.query('COMMIT');
          return { state: 'refused', reason: 'native_model_boundary_invalid' };
        }
        const pending = await client.query(
          `SELECT 1 FROM agent_call_correlations WHERE run_id=$1 AND kind='model'
          AND receipt_recorded_at IS NULL AND dispatch_state IN ('in-flight','external-unknown')
          AND intent #>> '{request,purpose}' IS NULL AND ($2::text IS NULL OR call_id<>$2) LIMIT 1`,
          [ownership.runId, superseded?.call_id ?? null]
        );
        if (pending.rowCount) {
          await client.query('COMMIT');
          return { state: 'refused', reason: 'native_model_prior_unsettled' };
        }
        // A pre-protocol ordinary model could belong to this same unfinished
        // turn. Do not invent a new stable identity alongside ambiguous history.
        const legacy = await client.query(
          `SELECT 1 FROM agent_call_correlations WHERE run_id=$1 AND kind='model'
          AND provider_or_tool <> 'bridge-settlement' AND intent #>> '{request,purpose}' IS NULL
          AND intent #>> '{request,boundary,version}' IS DISTINCT FROM 'native-session-boundary-v1' LIMIT 1`,
          [ownership.runId]
        );
        if (legacy.rowCount) {
          await client.query('COMMIT');
          return { state: 'refused', reason: 'native_model_legacy_run' };
        }
      }
      const run = runStatus.rows[0]!;
      // Historical Harness dispatches predate usage accounting. Include them
      // before accepting either new dispatches or new child reservations.
      const count = await client.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM agent_call_correlations WHERE run_id=$1',
        [ownership.runId]
      );
      const callsCreated = Math.max(run.usage.callsCreated ?? 0, Number(count.rows[0]!.count));
      if (
        (run.budget.maxCalls != null &&
          callsCreated + (run.usage.childCallsReserved ?? 0) >= run.budget.maxCalls) ||
        runDeadlineExceeded(
          {
            budget: { ...run.budget, runDeadlineMs: run.budget.runDeadlineMs ?? null },
            createdAt: run.created_at,
            input: run.input
          },
          new Date()
        )
      ) {
        await client.query('COMMIT');
        return { state: 'refused', reason: 'budget_exhausted' };
      }
      const values = [
        ownership.runId,
        input.callId,
        input.attemptId,
        input.providerOrTool,
        input.kind,
        ownership.writerFence
      ];
      const inserted = await client.query(
        `INSERT INTO agent_call_correlations
           (run_id, call_id, attempt_id, provider_or_tool, kind, writer_fence,
            dispatch_state, intent_recorded_at${evidence ? ', intent' : ''})
         VALUES ($1, $2, $3, $4, $5, $6, 'in-flight', now()${evidence ? ', $7::jsonb' : ''})
         ON CONFLICT (run_id, call_id) DO NOTHING
         RETURNING intent_recorded_at`,
        evidence ? [...values, JSON.stringify(evidence)] : values
      );
      if (inserted.rowCount === 1) {
        if (superseded && validNativeModelEntry(superseded.intent)) {
          await this.assertLiveHold(client, ownership);
          await client.query(
            `UPDATE agent_call_correlations SET dispatch_state='superseded',intent=$3::jsonb
             WHERE run_id=$1 AND call_id=$2`,
            [
              ownership.runId,
              superseded.call_id,
              JSON.stringify({
                ...superseded.intent,
                entry: { ...superseded.intent.entry, supersededBy: input.callId }
              })
            ]
          );
        }
        await client.query('UPDATE agent_runs SET usage=$2::jsonb WHERE id=$1', [
          ownership.runId,
          JSON.stringify({
            ...run.usage,
            callsCreated: callsCreated + 1,
            attemptsCreated: (run.usage.attemptsCreated ?? 0) + 1
          })
        ]);
        await client.query('COMMIT');
        return { state: 'new', fence: ownership.writerFence };
      }
      const existing = await client.query<CorrelationRow>(
        `SELECT run_id, call_id, attempt_id, runtime_call_id, provider_or_tool, kind,
                dispatch_state, writer_fence, intent_recorded_at, receipt_recorded_at, receipt,
                  to_jsonb(agent_call_correlations)->'intent' AS intent
         FROM agent_call_correlations WHERE run_id = $1 AND call_id = $2`,
        [ownership.runId, input.callId]
      );
      const row = existing.rows[0];
      await client.query('COMMIT');
      if (!row) throw new Error(`correlation ${input.callId} vanished mid-transaction`);
      return this.mapExisting(row, ownership.writerFence, input);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async commitResourceResult(
    record: CallCorrelationRecord & { readonly writerFence: string },
    execute: () => Promise<DispatchReceipt>
  ): Promise<DispatchReceipt> {
    // A tool may convert an exception into an error result. Roll back any
    // resource writes before recording that result on a fresh transaction.
    let refusal: DispatchReceipt | undefined;
    const rollback = new Error('resource_result_refused');
    try {
      const capability = record.intent?.executionPin?.capability;
      if (!capability || record.kind !== 'tool') throw new Error('resource_dispatch_required');
      return await pgResourceResult(this.pool, capability, record, async () => {
        const receipt = await execute();
        if (receipt.outcome !== 'succeeded') {
          refusal = receipt;
          throw rollback;
        }
        await this.recordReceipt(record, receipt);
        return receipt;
      });
    } catch (error) {
      if (error !== rollback || !refusal) throw error;
      await this.recordReceipt(record, refusal);
      return refusal;
    }
  }

  async recordReceipt(
    record: CallCorrelationRecord & { readonly writerFence: string },
    receipt: DispatchReceipt
  ): Promise<void> {
    return pgTransaction(this.pool, async (client) => {
      // Lock the live mapping BEFORE its correlation (same order as claim
      // and begin). A takeover cannot race a checked receipt into this hold.
      const hold = await client.query<{ released_at: Date | null; live: boolean }>(
        `SELECT released_at, lease_expires_at > clock_timestamp() AS live FROM agent_session_mappings
         WHERE run_id=$1 AND writer_fence=$2 FOR SHARE`,
        [record.runId, record.writerFence]
      );
      const holdRow = hold.rows[0];
      if (!holdRow || holdRow.released_at !== null || !holdRow.live)
        throw new LateWriteError({
          runId: record.runId,
          callId: record.callId,
          expectedFence: record.writerFence,
          cause: !holdRow
            ? 'fence-mismatch'
            : holdRow.released_at !== null
              ? 'released'
              : 'lease-expired'
        });
      const updated = await client.query(
        `UPDATE agent_call_correlations
         SET receipt=$3::jsonb, receipt_recorded_at=now(),
             dispatch_state=CASE WHEN $4='external-unknown' THEN 'external-unknown' ELSE 'completed' END,
             runtime_call_id=COALESCE($5, runtime_call_id)
         WHERE run_id=$1 AND call_id=$2 AND writer_fence=$6 AND attempt_id=$7
           AND dispatch_state='in-flight'`,
        [
          record.runId,
          record.callId,
          JSON.stringify(receipt),
          receipt.outcome,
          record.runtimeCallId ?? null,
          record.writerFence,
          record.attemptId
        ]
      );
      if (updated.rowCount !== 1) {
        const replay = await client.query<{ matches: boolean }>(
          `SELECT receipt=$3::jsonb AND writer_fence=$4 AND attempt_id=$5 AS matches
           FROM agent_call_correlations WHERE run_id=$1 AND call_id=$2`,
          [
            record.runId,
            record.callId,
            JSON.stringify(receipt),
            record.writerFence,
            record.attemptId
          ]
        );
        if (!replay.rows[0]?.matches)
          throw new LateWriteError({
            runId: record.runId,
            callId: record.callId,
            expectedFence: record.writerFence,
            cause: 'fence-mismatch'
          });
      }
    });
  }

  /** Existing intents/receipts (with payload) for recovery (C10.6, R04.3). */
  async loadCorrelations(
    runId: string,
    callIds?: readonly string[]
  ): Promise<readonly CallCorrelationRecord[]> {
    const rows = await this.pool.query<CorrelationRow>(
      `SELECT run_id, call_id, attempt_id, runtime_call_id, provider_or_tool, kind,
              dispatch_state, writer_fence, intent_recorded_at, receipt_recorded_at, receipt,
                  to_jsonb(agent_call_correlations)->'intent' AS intent
       FROM agent_call_correlations WHERE run_id = $1
         AND ($2::text[] IS NULL OR call_id = ANY($2::text[])) ORDER BY intent_recorded_at`,
      [runId, callIds ?? null]
    );
    return rows.rows.map((row) => this.toRecord(row));
  }

  async loadCorrelationsBatch(
    calls: readonly { runId: string; callId: string }[]
  ): Promise<readonly CallCorrelationRecord[]> {
    const unique = [
      ...new Map(calls.map((call) => [JSON.stringify([call.runId, call.callId]), call])).values()
    ];
    const records: CallCorrelationRecord[] = [];
    for (let offset = 0; offset < unique.length; offset += 256) {
      const batch = unique.slice(offset, offset + 256);
      const rows = await this.pool.query<CorrelationRow>(
        `SELECT c.run_id, c.call_id, c.attempt_id, c.runtime_call_id, c.provider_or_tool, c.kind,
                c.dispatch_state, c.writer_fence, c.intent_recorded_at, c.receipt_recorded_at, c.receipt,
                to_jsonb(c)->'intent' AS intent
         FROM unnest($1::text[], $2::text[]) AS requested(run_id, call_id)
         JOIN agent_call_correlations c ON c.run_id=requested.run_id AND c.call_id=requested.call_id
         ORDER BY c.run_id, c.intent_recorded_at, c.call_id`,
        [batch.map((call) => call.runId), batch.map((call) => call.callId)]
      );
      records.push(...rows.rows.map((row) => this.toRecord(row)));
    }
    return records;
  }

  async claimWriter(
    record: SessionClaimInput,
    options: { readonly leaseMs?: number } = {}
  ): Promise<WriterClaim> {
    const statement = this.writerClaimStatement(record, options.leaseMs ?? this.leaseMs);
    const result = await this.pool.query<{
      claimed: boolean;
      fence: string | null;
      lease_expires_at: Date | null;
    }>(statement.sql, statement.params);
    return this.toWriterClaim(result.rows[0], record.runtimeSessionId);
  }

  /**
   * F02.1 — the bridge's atomic run claim. One transaction under the run
   * row lock: validate the run's state and sealed publication, perform the
   * legal `pending → running` transition (with the same `run.started` event
   * `initializeRun` emits, so UI tails see bridged runs start), demote every
   * stale foreign in-flight intent to `external-unknown` (0147 semantics —
   * the dead holder's external effect is unknowable), and mint the per-hold
   * writer fence. Any refusal rolls the whole claim back, so a run the
   * legacy loop is advancing is never half-bridged and a fenced-out claim
   * never transitions the run.
   */
  async claimQueuedRun(
    record: SessionClaimInput,
    options: {
      readonly leaseMs?: number;
      readonly expectedExecution?: { readonly generation: number; readonly bindingDigest: string };
    } = {}
  ): Promise<QueuedRunClaim> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended(current_schema()||':run-dispatch-fair',0))"
      );
      // Serialize against claimDispatch/loadRunForUpdate/settlement — all
      // take this row lock, so "check then act" windows collapse (F02.2).
      const run = await client.query<{
        status: string;
        composition_publication_id: string | null;
        lease_generation: number | string;
        binding_digest: string | null;
      }>(
        "SELECT status, composition_publication_id, lease_generation, binding->>'closureDigest' AS binding_digest FROM agent_runs WHERE id = $1 AND keeco_owns_execution(execution_scope) FOR UPDATE",
        [record.runId]
      );
      const row = run.rows[0];
      if (!row) {
        await client.query('COMMIT');
        return { claimed: false, reason: 'not-found' };
      }
      if (
        options.expectedExecution &&
        (Number(row.lease_generation) !== options.expectedExecution.generation ||
          row.binding_digest !== options.expectedExecution.bindingDigest)
      ) {
        await client.query('ROLLBACK');
        return { claimed: false, reason: 'binding-changed' };
      }
      if (row.status === 'succeeded' || row.status === 'failed' || row.status === 'canceled') {
        await client.query('COMMIT');
        return { claimed: false, reason: 'terminal' };
      }
      if (
        row.composition_publication_id !== null &&
        row.composition_publication_id !== record.publicationId
      ) {
        await client.query('COMMIT');
        return {
          claimed: false,
          reason: 'wrong-publication',
          sealedPublicationId: row.composition_publication_id
        };
      }
      // A mapping-less advancing run belongs to the legacy dispatch loop —
      // the bridge never takes a run the old loop is already stepping (the
      // in-process double-loop hole, closed I-12). A mapped run (any lease
      // state) is bridge authority: dead-fence takeover is legitimate.
      const mapped = await client.query<{ run_id: string }>(
        'SELECT run_id FROM agent_session_mappings WHERE run_id = $1 AND runtime_session_id = $2',
        [record.runId, record.runtimeSessionId]
      );
      if (row.status !== 'pending' && mapped.rowCount === 0) {
        await client.query('COMMIT');
        return { claimed: false, reason: 'already-advancing' };
      }
      // The writer claim inside the same transaction: a live foreign fence
      // refuses everything atomically (run transition included).
      const statement = this.writerClaimStatement(record, options.leaseMs ?? this.leaseMs);
      const claim = await client.query<{
        claimed: boolean;
        fence: string | null;
        lease_expires_at: Date | null;
      }>(statement.sql, statement.params);
      const claimRow = claim.rows[0];
      if (!claimRow || !claimRow.claimed) {
        await client.query('ROLLBACK');
        return {
          claimed: false,
          reason: 'writer-conflict',
          ...(claimRow?.fence != null ? { currentFence: claimRow.fence } : {})
        };
      }
      await client.query(
        `INSERT INTO resource_run_dispatch_fairness(actor,served_at)
        SELECT COALESCE(binding#>>'{principal,subject,id}',input#>>'{principal,subject,id}',tenant_id),clock_timestamp()
        FROM agent_runs WHERE id=$1 ON CONFLICT(actor) DO UPDATE SET served_at=excluded.served_at`,
        [record.runId]
      );
      // The native claim is an execution attempt too. Its generation comes
      // from this ledger transaction, never a fabricated adapter constant.
      const advanced = await client.query<{
        lease_generation: string | number;
        binding_digest: string | null;
      }>(
        "UPDATE agent_runs SET lease_generation=lease_generation+1 WHERE id=$1 RETURNING lease_generation,binding->>'closureDigest' AS binding_digest",
        [record.runId]
      );
      const sealed = advanced.rows[0]!;
      let transitioned = false;
      if (row.status === 'pending') {
        const transition = await client.query(
          "UPDATE agent_runs SET status='running', updated_at=now() WHERE id=$1 AND status='pending'",
          [record.runId]
        );
        transitioned = transition.rowCount === 1;
        if (transitioned) {
          // Event parity with initializeRun: bridged starts are visible on
          // the same monotonic run event tail the UI reads.
          const seq = await client.query<{ event_seq: string }>(
            'SELECT COALESCE(MAX(event_seq), 0) + 1 AS event_seq FROM agent_run_events WHERE run_id = $1',
            [record.runId]
          );
          const next = Number(seq.rows[0]!.event_seq);
          await client.query(
            `INSERT INTO agent_run_events (run_id, event_seq, event_id, type, occurred_at, payload)
             VALUES ($1, $2, $3, 'run.started', now(), '{}'::jsonb)`,
            [record.runId, next, `${record.runId}:${next}`]
          );
        }
      }
      // A provisional read cannot publish a value after its writer is fenced.
      // Preserve the charged attempt and its original identifiers for replay.
      await client.query(
        `UPDATE agent_call_correlations AS tool SET receipt=$3::jsonb, receipt_recorded_at=now(),
           dispatch_state='completed', runtime_call_id=substring(tool.call_id from 6)
         FROM agent_call_correlations AS model
         WHERE tool.run_id=$1 AND tool.kind='tool' AND tool.call_id LIKE 'tool:%'
           AND tool.dispatch_state='in-flight' AND tool.receipt IS NULL AND tool.writer_fence <> $2
           AND tool.intent->>'sideEffect'='none' AND tool.intent->'streamedRead'->>'modelCallId'=model.call_id
           AND model.run_id=tool.run_id AND model.kind='model' AND model.writer_fence=tool.writer_fence
           AND model.intent->'entry'->>'phase'='entered'
           AND model.intent->>'requestDigest'=tool.intent->'streamedRead'->>'requestDigest'`,
        [record.runId, claimRow.fence, JSON.stringify(cancelledStreamedReadReceipt())]
      );
      // The dead holder's unsettled intents are unknowable, not retryable:
      // demote them so settlement blocks (F02.6) until reconciled.
      await client.query(
        `UPDATE agent_call_correlations SET dispatch_state='external-unknown'
         WHERE run_id = $1 AND dispatch_state='in-flight'
           AND writer_fence IS DISTINCT FROM $2`,
        [record.runId, claimRow.fence]
      );
      await client.query('COMMIT');
      return {
        claimed: true,
        fence: claimRow.fence!,
        leaseExpiresAt: (claimRow.lease_expires_at ?? new Date()).toISOString(),
        ...(sealed.binding_digest
          ? {
              executionSeal: {
                generation: Number(sealed.lease_generation),
                bindingDigest: sealed.binding_digest
              }
            }
          : {}),
        transitioned
      };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * The conditional-upsert writer claim (R04.5) as one statement, so the
   * pool-level claimWriter and the transactional claimQueuedRun share the
   * exact same atomic semantics. One statement with the database clock:
   * INSERT for a fresh row, or steal only when the current lease is
   * absent/released/expired; the DO UPDATE ... WHERE guard makes a live
   * foreign fence a no-op and the second arm reads the surviving holder.
   */
  private writerClaimStatement(
    record: SessionClaimInput,
    leaseMs: number
  ): { readonly sql: string; readonly params: unknown[] } {
    const fence = mintWriterFence('run');
    return {
      sql: `WITH claim AS (
         INSERT INTO agent_session_mappings
           (tenant_id, conversation_id, run_id, runtime_session_id, parent_session_id,
            publication_id, generation_id, writer_fence, lease_expires_at,
            released_at, created_at, updated_at)
         SELECT $1, $2, $3, $4, $5, $6, $7, $8, now() + make_interval(secs => $9::float8), NULL, now(), now()
         WHERE EXISTS (SELECT 1 FROM agent_runs r WHERE r.id=$3 AND keeco_owns_execution(r.execution_scope))
         ON CONFLICT (run_id, runtime_session_id) DO UPDATE
           SET writer_fence = EXCLUDED.writer_fence,
               lease_expires_at = EXCLUDED.lease_expires_at,
               released_at = NULL,
               publication_id = EXCLUDED.publication_id,
               generation_id = EXCLUDED.generation_id,
               updated_at = now()
           WHERE agent_session_mappings.writer_fence = EXCLUDED.writer_fence
              OR agent_session_mappings.released_at IS NOT NULL
              OR agent_session_mappings.lease_expires_at IS NULL
              OR agent_session_mappings.lease_expires_at < now()
         RETURNING writer_fence AS fence, lease_expires_at
       )
       SELECT TRUE AS claimed, claim.fence, claim.lease_expires_at FROM claim
       UNION ALL
       SELECT FALSE, m.writer_fence, m.lease_expires_at
       FROM agent_session_mappings m
       WHERE m.run_id = $3 AND m.runtime_session_id = $4
         AND NOT EXISTS (SELECT 1 FROM claim)
       UNION ALL SELECT FALSE, NULL::text, NULL::timestamptz
         WHERE NOT EXISTS (SELECT 1 FROM claim)
           AND NOT EXISTS (SELECT 1 FROM agent_session_mappings WHERE run_id=$3 AND runtime_session_id=$4)`,
      params: [
        record.tenantId,
        record.conversationId,
        record.runId,
        record.runtimeSessionId,
        record.parentSessionId ?? null,
        record.publicationId,
        record.generationId,
        fence,
        leaseMs / 1000
      ]
    };
  }

  private toWriterClaim(
    row: { claimed: boolean; fence: string | null; lease_expires_at: Date | null } | undefined,
    runtimeSessionId: string
  ): WriterClaim {
    if (!row) throw new Error(`session mapping for ${runtimeSessionId} disappeared during claim`);
    if (row.claimed)
      return {
        claimed: true,
        fence: row.fence!,
        leaseExpiresAt: (row.lease_expires_at ?? new Date()).toISOString()
      };
    return {
      claimed: false,
      fence: row.fence ?? '(unknown)',
      leaseExpiresAt: (row.lease_expires_at ?? new Date(0)).toISOString(),
      ...(row.fence !== null && row.fence !== undefined ? { currentFence: row.fence } : {})
    };
  }

  async renewWriter(
    record: Pick<SessionOwnershipRecord, 'runId' | 'runtimeSessionId'> & {
      readonly writerFence: string;
    },
    leaseMs?: number
  ): Promise<boolean> {
    if (!(await revalidateSessionRun(this.pool, record.runId)).ok) return false;
    const updated = await this.pool.query(
      `UPDATE agent_session_mappings
       SET lease_expires_at = now() + make_interval(secs => $3::float8), updated_at = now()
       WHERE run_id = $1 AND runtime_session_id = $2 AND writer_fence = $4
         AND released_at IS NULL AND lease_expires_at > now()`,
      [record.runId, record.runtimeSessionId, (leaseMs ?? this.leaseMs) / 1000, record.writerFence]
    );
    return updated.rowCount === 1;
  }

  async isRunCancellationRequested(
    record: Pick<SessionOwnershipRecord, 'runId' | 'runtimeSessionId' | 'writerFence'>
  ): Promise<boolean> {
    const result = await this.pool.query(
      `SELECT 1 FROM agent_runs r JOIN agent_session_mappings m ON m.run_id = r.id
       WHERE r.id = $1 AND m.runtime_session_id = $2 AND m.writer_fence = $3
         AND m.released_at IS NULL AND r.status IN ('canceling', 'canceled')`,
      [record.runId, record.runtimeSessionId, record.writerFence]
    );
    return result.rows.length > 0;
  }

  async releaseWriter(
    record: Pick<SessionOwnershipRecord, 'runId' | 'runtimeSessionId'> & {
      readonly writerFence: string;
    }
  ): Promise<void> {
    await this.pool.query(
      `UPDATE agent_session_mappings
       SET released_at = now(), lease_expires_at = NULL, updated_at = now()
       WHERE run_id = $1 AND runtime_session_id = $2 AND writer_fence = $3`,
      [record.runId, record.runtimeSessionId, record.writerFence]
    );
  }

  async resolveRunForSession(runtimeSessionId: string): Promise<SessionOwnershipRecord | null> {
    const rows = await this.pool.query<{
      tenant_id: string;
      conversation_id: string;
      run_id: string;
      runtime_session_id: string;
      parent_session_id: string | null;
      publication_id: string;
      generation_id: string;
      writer_fence: string;
      created_at: Date;
    }>(
      `SELECT tenant_id, conversation_id, run_id, runtime_session_id, parent_session_id,
              publication_id, generation_id, writer_fence, created_at
       FROM agent_session_mappings WHERE runtime_session_id = $1`,
      [runtimeSessionId]
    );
    const row = rows.rows[0];
    if (!row) return null;
    return {
      tenantId: row.tenant_id,
      conversationId: row.conversation_id,
      runId: row.run_id,
      runtimeSessionId: row.runtime_session_id,
      ...(row.parent_session_id !== null ? { parentSessionId: row.parent_session_id } : {}),
      publicationId: row.publication_id,
      generationId: row.generation_id,
      writerFence: row.writer_fence,
      createdAt: row.created_at.toISOString()
    };
  }

  /**
   * P05 — record one run input under its durable identity, assigning
   * `inputSeq` while the run row lock is held (the same lock
   * claimQueuedRun/settleBridgedRun take), so concurrent recordings serialize
   * and `inputSeq` is the real arrival order — never `created_at` + random-id
   * ordering. The `(run_id, input_seq)` unique key (0153) backstops any path
   * that bypasses the lock: it errors loudly rather than mis-ordering.
   *
   * A same-inputId replay with identical role and content returns the
   * ORIGINAL record; a replay whose role or content differs throws
   * {@link RunInputConflictError} — one inputId names one (role, content)
   * pair forever, and divergent text under a consumed identity is a caller
   * defect, not an update.
   */
  async recordRunInput(input: {
    readonly deliveryBoundary?: 'tool';
    readonly runId: string;
    readonly inputId: string;
    readonly content: string;
    readonly role?: string;
  }): Promise<RunInputResult> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT id FROM agent_runs WHERE id = $1 FOR UPDATE', [input.runId]);
      const role = input.role ?? 'user';
      const inserted = await client.query<{ input_seq: number }>(
        `INSERT INTO agent_run_inputs (run_id, input_id, role, content, delivery_boundary, input_seq)
         VALUES ($1, $2, $3, $4, $5, (SELECT COALESCE(MAX(input_seq), 0) + 1 FROM agent_run_inputs WHERE run_id = $1))
         ON CONFLICT (run_id, input_id) DO NOTHING
         RETURNING input_seq`,
        [input.runId, input.inputId, role, input.content, input.deliveryBoundary ?? null]
      );
      if (inserted.rowCount === 1) {
        const inputSeq = inserted.rows[0]!.input_seq;
        await client.query('COMMIT');
        return {
          created: true,
          inputSeq,
          role,
          content: input.content,
          ...(input.deliveryBoundary ? { deliveryBoundary: input.deliveryBoundary } : {})
        };
      }
      const existing = await client.query<RunInputRow>(
        `SELECT input_id, input_seq, role, content, delivery_boundary, session_event_seq, accepted_at, processed_at, processed_event_seq, legacy_processed_at, delivered_at, created_at
         FROM agent_run_inputs WHERE run_id = $1 AND input_id = $2 FOR UPDATE`,
        [input.runId, input.inputId]
      );
      const row = existing.rows[0];
      if (!row) throw new Error(`run input ${input.inputId} vanished mid-transaction`);
      if ((row.delivery_boundary ?? null) !== (input.deliveryBoundary ?? null))
        throw new Error('run_input_delivery_boundary_conflict');
      if (row.role !== role || row.content !== input.content) {
        const conflict = row.role !== role ? 'role' : 'content';
        throw new RunInputConflictError({
          runId: input.runId,
          inputId: input.inputId,
          conflict,
          recorded: { role: row.role, content: row.content },
          replayed: { role, content: input.content }
        });
      }
      await client.query('COMMIT');
      return this.toInputResult(row, false);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * P05/S01—S03 — the input-confirmation core transaction. One PG
   * transaction, locks taken in the fixed P05 writer order (input row →
   * mapping → session log):
   *
   * 1. lock and read the recorded input (its identity must already persist);
   * 2. lock the mapping; verify tenant, then fence, then lease (a stale
   *    holder throws {@link LateWriteError} and persists nothing);
   * 3. lock the session log; CAS `expectedSessionEventCount` against the
   *    stored `event_count` — a mismatch refuses `session-seq-stale` with
   *    the fresh count, so two writers can never both append at one seq;
   * 4. append the `user/message` event carrying the inputId (the
   *    `(runtime_session_id, seq)` unique key blocks a second insert — a crashed
   *    accept replayed re-derives the same verdict instead of duplicating);
   * 5. bump `event_count`/`revision` and record the acceptance receipt on
   *    the input row (`session_event_seq`, `accepted_at`).
   *
   * A replay of an ALREADY-committed accept (input row carries
   * `session_event_seq`) skips the CAS and returns the stored verdict — the
   * caller syncs its cached seq from `nextSessionEventCount`. The caller
   * hands the input to the driver loop only after this commits.
   */
  async acceptRunInput(input: AcceptRunInputInput): Promise<AcceptRunInputResult> {
    const envelope = this.expectUserMessageEvent(input);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const inputRow = await client.query<RunInputRow>(
        `SELECT input_id, input_seq, role, content, delivery_boundary, session_event_seq, accepted_at, processed_at, processed_event_seq, legacy_processed_at, delivered_at, created_at
         FROM agent_run_inputs WHERE run_id = $1 AND input_id = $2 FOR UPDATE`,
        [input.runId, input.inputId]
      );
      const recorded = inputRow.rows[0];
      if (!recorded) {
        throw new AcceptRunInputRefusalError({
          runId: input.runId,
          runtimeSessionId: input.runtimeSessionId,
          inputId: input.inputId,
          reason: 'run-input-missing'
        });
      }
      const mapping = await client.query<{
        tenant_id: string;
        writer_fence: string;
        released_at: Date | null;
        lease_expires_at: Date | null;
      }>(
        `SELECT tenant_id, writer_fence, released_at, lease_expires_at
         FROM agent_session_mappings WHERE run_id = $1 AND runtime_session_id = $2 FOR UPDATE`,
        [input.runId, input.runtimeSessionId]
      );
      const map = mapping.rows[0];
      if (map && map.tenant_id !== input.tenantId) {
        throw new AcceptRunInputRefusalError({
          runId: input.runId,
          runtimeSessionId: input.runtimeSessionId,
          inputId: input.inputId,
          reason: 'tenant-mismatch',
          mappingTenantId: map.tenant_id
        });
      }
      if (!map) {
        throw new LateWriteError({
          runId: input.runId,
          expectedFence: input.writerFence,
          cause: 'row-missing'
        });
      }
      if (map.writer_fence !== input.writerFence) {
        throw new LateWriteError({
          runId: input.runId,
          expectedFence: input.writerFence,
          currentFence: map.writer_fence,
          cause: 'fence-mismatch'
        });
      }
      if (map.released_at !== null) {
        throw new LateWriteError({
          runId: input.runId,
          expectedFence: input.writerFence,
          cause: 'released'
        });
      }
      if (map.lease_expires_at === null || map.lease_expires_at.getTime() <= Date.now()) {
        throw new LateWriteError({
          runId: input.runId,
          expectedFence: input.writerFence,
          cause: 'lease-expired'
        });
      }
      const log = await client.query<{ event_count: number }>(
        'SELECT event_count FROM agent_session_logs WHERE runtime_session_id = $1 FOR UPDATE',
        [input.runtimeSessionId]
      );
      const logRow = log.rows[0];
      if (!logRow) {
        throw new AcceptRunInputRefusalError({
          runId: input.runId,
          runtimeSessionId: input.runtimeSessionId,
          inputId: input.inputId,
          reason: 'session-log-missing'
        });
      }
      // Replay of a committed accept: the stored receipt IS the verdict.
      if (recorded.session_event_seq !== null) {
        const slot = await client.query<{ event: unknown }>(
          'SELECT event FROM agent_session_events WHERE runtime_session_id = $1 AND seq = $2',
          [input.runtimeSessionId, recorded.session_event_seq]
        );
        const stored = slot.rows[0]?.event as
          { type?: string; data?: { source?: { inputId?: string } } } | undefined;
        if (stored?.type !== 'user/message' || stored.data?.source?.inputId !== input.inputId) {
          throw new AcceptRunInputRefusalError({
            runId: input.runId,
            runtimeSessionId: input.runtimeSessionId,
            inputId: input.inputId,
            reason: 'session-event-conflict'
          });
        }
        const sessionEventSeq = recorded.session_event_seq;
        const nextSessionEventCount = logRow.event_count;
        await client.query('COMMIT');
        return {
          inputSeq: recorded.input_seq,
          sessionEventSeq,
          replay: true,
          nextSessionEventCount
        };
      }
      if (logRow.event_count !== input.expectedSessionEventCount) {
        throw new AcceptRunInputRefusalError({
          runId: input.runId,
          runtimeSessionId: input.runtimeSessionId,
          inputId: input.inputId,
          reason: 'session-seq-stale',
          actualEventCount: logRow.event_count
        });
      }
      const appended = await client.query(
        `INSERT INTO agent_session_events (runtime_session_id, seq, event)
         VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (runtime_session_id, seq) DO NOTHING`,
        [input.runtimeSessionId, input.expectedSessionEventCount, JSON.stringify(envelope)]
      );
      if (appended.rowCount !== 1) {
        // event_count says the slot is free but a row occupies it — a state
        // no single-transaction writer can produce. Fail closed.
        throw new AcceptRunInputRefusalError({
          runId: input.runId,
          runtimeSessionId: input.runtimeSessionId,
          inputId: input.inputId,
          reason: 'session-event-conflict'
        });
      }
      await client.query(
        `UPDATE agent_session_logs
         SET event_count = event_count + 1, revision = revision + 1
         WHERE runtime_session_id = $1`,
        [input.runtimeSessionId]
      );
      await client.query(
        `UPDATE agent_run_inputs
         SET session_event_seq = $3, accepted_at = now()
         WHERE run_id = $1 AND input_id = $2`,
        [input.runId, input.inputId, input.expectedSessionEventCount]
      );
      const result: AcceptRunInputResult = {
        inputSeq: recorded.input_seq,
        sessionEventSeq: input.expectedSessionEventCount,
        replay: false,
        nextSessionEventCount: input.expectedSessionEventCount + 1
      };
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * P05 — the business-processing receipt, fenced (this REPLACES the
   * unfenced markInputDelivered). Lock order matches acceptRunInput (input
   * row → mapping): the mapping must still be held live by this fence — a
   * stale holder's acknowledgment throws {@link LateWriteError} and persists
   * nothing. Returns false for a missing or already-processed input (an
   * idempotent replay), true when this call recorded the receipt.
   */
  async acknowledgeInputProcessed(input: {
    readonly runId: string;
    readonly runtimeSessionId: string;
    readonly inputId: string;
    readonly writerFence: string;
  }): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const inputRow = await client.query<{ processed_at: Date | null; delivered_at: Date | null }>(
        `SELECT processed_at, delivered_at FROM agent_run_inputs
         WHERE run_id = $1 AND input_id = $2 FOR UPDATE`,
        [input.runId, input.inputId]
      );
      const recorded = inputRow.rows[0];
      if (!recorded || recorded.processed_at !== null) {
        await client.query('COMMIT');
        return false;
      }
      const mapping = await client.query<{
        writer_fence: string;
        released_at: Date | null;
        lease_expires_at: Date | null;
      }>(
        `SELECT writer_fence, released_at, lease_expires_at
         FROM agent_session_mappings WHERE run_id = $1 AND runtime_session_id = $2 FOR UPDATE`,
        [input.runId, input.runtimeSessionId]
      );
      const map = mapping.rows[0];
      if (!map) {
        throw new LateWriteError({
          runId: input.runId,
          expectedFence: input.writerFence,
          cause: 'row-missing'
        });
      }
      if (map.writer_fence !== input.writerFence) {
        throw new LateWriteError({
          runId: input.runId,
          expectedFence: input.writerFence,
          currentFence: map.writer_fence,
          cause: 'fence-mismatch'
        });
      }
      if (map.released_at !== null) {
        throw new LateWriteError({
          runId: input.runId,
          expectedFence: input.writerFence,
          cause: 'released'
        });
      }
      if (map.lease_expires_at === null || map.lease_expires_at.getTime() <= Date.now()) {
        throw new LateWriteError({
          runId: input.runId,
          expectedFence: input.writerFence,
          cause: 'lease-expired'
        });
      }
      const events = await client.query<{
        event: import('@keeco/harness/runtime/session').SessionEvent;
      }>('SELECT event FROM agent_session_events WHERE runtime_session_id = $1 ORDER BY seq', [
        input.runtimeSessionId
      ]);
      const completedAt = foldInputProcessing(events.rows.map((row) => row.event)).completed.get(
        input.inputId
      );
      if (completedAt === undefined) {
        await client.query('COMMIT');
        return false;
      }
      const updated = await client.query(
        `UPDATE agent_run_inputs SET processed_at = now(), processed_event_seq = $3
         WHERE run_id = $1 AND input_id = $2 AND processed_at IS NULL`,
        [input.runId, input.inputId, completedAt]
      );
      await client.query('COMMIT');
      return updated.rowCount === 1;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  /** Read one run's inputs in inputSeq order (P05), with all three states. */
  async loadRunInputs(runId: string): Promise<readonly RunInputRecord[]> {
    const rows = await this.pool.query<RunInputRow>(
      `SELECT input_id, input_seq, role, content, delivery_boundary, session_event_seq, accepted_at, processed_at, processed_event_seq, legacy_processed_at, delivered_at, created_at
       FROM agent_run_inputs WHERE run_id = $1 ORDER BY input_seq, created_at, input_id`,
      [runId]
    );
    return rows.rows.map((row) => ({
      inputId: row.input_id,
      inputSeq: row.input_seq,
      role: row.role,
      content: row.content,
      ...(row.delivery_boundary === 'tool' ? { deliveryBoundary: 'tool' as const } : {}),
      ...(row.session_event_seq !== null ? { sessionEventSeq: row.session_event_seq } : {}),
      ...(row.accepted_at !== null ? { acceptedAt: row.accepted_at.toISOString() } : {}),
      ...(row.processed_at !== null && row.processed_event_seq !== null
        ? { processedAt: row.processed_at.toISOString() }
        : {}),
      ...((row.legacy_processed_at != null ||
        (row.delivered_at !== null && row.session_event_seq === null)) &&
      row.processed_event_seq === null
        ? { recoveryRequired: true }
        : {}),
      ...(row.delivered_at !== null ? { deliveredAt: row.delivered_at.toISOString() } : {}),
      createdAt: row.created_at.toISOString()
    }));
  }

  /**
   * Envelope validation before any accept write (P05): the event must be a
   * `user/message` at exactly `expectedSessionEventCount` whose user source
   * carries THIS input's durable inputId. A malformed envelope is a caller
   * bug (not an operational refusal), so it fails as a plain invariant error.
   */
  private expectUserMessageEvent(input: AcceptRunInputInput): AcceptRunInputInput['event'] {
    const event = input.event as {
      type?: string;
      seq?: number;
      data?: { source?: { kind?: string; inputId?: string } };
    };
    if (
      event.type !== 'user/message' ||
      event.seq !== input.expectedSessionEventCount ||
      event.data?.source?.kind !== 'user' ||
      event.data.source.inputId !== input.inputId
    ) {
      throw new Error(
        `accept input ${input.inputId} on run ${input.runId}: event envelope must be user/message` +
          ` at seq ${String(input.expectedSessionEventCount)} carrying this inputId`
      );
    }
    return input.event;
  }

  /** Map one input row to the recordRunInput result shape (replay branch). */
  private toInputResult(row: RunInputRow, created: boolean): RunInputResult {
    const processedAt = row.processed_event_seq !== null ? row.processed_at : null;
    return {
      created,
      inputSeq: row.input_seq,
      role: row.role,
      content: row.content,
      ...(row.delivery_boundary === 'tool' ? { deliveryBoundary: 'tool' as const } : {}),
      ...(row.session_event_seq !== null ? { sessionEventSeq: row.session_event_seq } : {}),
      ...(processedAt !== null ? { processedAt: processedAt.toISOString() } : {}),
      ...((row.legacy_processed_at != null ||
        (row.delivered_at !== null && row.session_event_seq === null)) &&
      row.processed_event_seq === null
        ? { recoveryRequired: true }
        : {})
    };
  }

  /**
   * B08/F02.6 terminal projection: settle a bridge-served run's ledger row
   * from its durable receipts. Settlement is blocked while ANY dispatch
   * intent is still unsettled — `in-flight` or `external-unknown` — because
   * "the last completed receipt succeeded" proves nothing about a call that
   * crashed after its external effect (filtering those rows out was the
   * defect: a success receipt BEFORE an unknown-state call settled the run
   * as succeeded). Only after every intent is completed does the LAST
   * recorded receipt decide: failed/cancelled settles failed, otherwise
   * succeeded with the output projected from the real result payload. When
   * `writerFence` is supplied (the settling holder's claim-time fence) the
   * write additionally verifies that hold is still live — a fenced-out
   * holder can never project a terminal status over the new owner.
   */
  async failUnrecoverableRun(ownership: SessionOwnershipRecord, reason: string): Promise<boolean> {
    const result = await this.settleBridgedRun(ownership.runId, {
      output: null,
      failureCode: 'recovery_unavailable',
      failureMessage: reason,
      forceFailure: true,
      abandonUnresolved: true,
      writerFence: ownership.writerFence
    });
    return (
      result.settled || result.blocked === 'run-not-running' || result.blocked === 'writer-lost'
    );
  }

  async settleBridgedRun(
    runId: string,
    fallback: {
      readonly output: string | null;
      readonly failureCode?: string;
      readonly failureMessage?: string;
      readonly failureRetryCount?: number;
      readonly forceFailure?: boolean;
      readonly abandonUnresolved?: boolean;
      readonly writerFence?: string;
    }
  ): Promise<BridgeRunSettlement> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const run = await client.query<{ status: string }>(
        'SELECT status FROM agent_runs WHERE id = $1 FOR UPDATE',
        [runId]
      );
      if (run.rowCount !== 1) {
        await client.query('COMMIT');
        return { settled: false, outcome: 'failed' };
      }
      // P11/V94: an exists-but-not-running row is ALREADY terminal (a user
      // cancel settles it directly) — name it so the caller converges and
      // releases instead of retrying a settlement that can never apply.
      if (run.rows[0]!.status !== 'running') {
        await client.query('COMMIT');
        return { settled: false, outcome: 'failed', blocked: 'run-not-running' };
      }
      if (fallback.writerFence !== undefined) {
        const hold = await client.query<{
          released_at: Date | null;
          lease_expires_at: Date | null;
        }>(
          `SELECT released_at, lease_expires_at FROM agent_session_mappings
           WHERE run_id = $1 AND writer_fence = $2 FOR UPDATE`,
          [runId, fallback.writerFence]
        );
        const holdRow = hold.rows[0];
        if (
          !holdRow ||
          holdRow.released_at !== null ||
          !holdRow.lease_expires_at ||
          holdRow.lease_expires_at.getTime() <= Date.now()
        ) {
          await client.query('COMMIT');
          return { settled: false, outcome: 'failed', blocked: 'writer-lost' };
        }
      }
      // Unsettled intents block every outcome: an in-flight or
      // external-unknown call means the run's terminal state is not yet
      // knowable, however many earlier receipts succeeded.
      const unsettled = await client.query<{ dispatch_state: string }>(
        `SELECT dispatch_state FROM agent_call_correlations
         WHERE run_id = $1
           AND provider_or_tool <> 'bridge-settlement'
           AND dispatch_state IN ('in-flight', 'external-unknown')
         ORDER BY CASE WHEN dispatch_state = 'in-flight' THEN 0 ELSE 1 END LIMIT 1`,
        [runId]
      );
      const blocking = unsettled.rows[0]?.dispatch_state as
        'in-flight' | 'external-unknown' | undefined;
      const abandoning =
        fallback.forceFailure === true &&
        fallback.abandonUnresolved === true &&
        fallback.writerFence !== undefined;
      if (blocking && (!abandoning || blocking === 'in-flight')) {
        await client.query('COMMIT');
        return { settled: false, outcome: 'failed', blocked: blocking };
      }
      const pendingInputs = await client.query(
        `SELECT 1 FROM agent_run_inputs
        WHERE run_id = $1 AND (processed_at IS NULL OR processed_event_seq IS NULL)
          AND (delivery_boundary IS DISTINCT FROM 'tool' OR session_event_seq IS NOT NULL)
        LIMIT 1`,
        [runId]
      );
      // Failure is terminal for this attempt without claiming that its input
      // was processed. The live fence and settled-effects checks still apply.
      const failedAttempt = fallback.forceFailure === true && fallback.writerFence !== undefined;
      if (pendingInputs.rowCount && !abandoning && !failedAttempt) {
        await client.query('COMMIT');
        return { settled: false, outcome: 'failed', blocked: 'input-pending' };
      }
      const last = await client.query<{ kind: string; intent: unknown; receipt: unknown }>(
        `SELECT kind, intent, receipt FROM agent_call_correlations
         WHERE run_id = $1 AND receipt_recorded_at IS NOT NULL
           AND dispatch_state = 'completed'
           AND provider_or_tool <> 'bridge-settlement'
         ORDER BY receipt_recorded_at DESC,
           CASE WHEN provider_or_tool = 'agent.finish' THEN 0 ELSE 1 END, call_id DESC LIMIT 1`,
        [runId]
      );
      const receipt = last.rows[0]?.receipt as
        | {
            outcome?: string;
            reason?: string;
            result?: { text?: unknown; outputText?: unknown; finish?: { kind?: string } } | null;
          }
        | undefined;
      // No durable receipts at all → the loop never produced a settled
      // external result; idle quiescence is NOT success (R01.4, R04.8).
      const finalization = last.rows[0] ? readNativeFinalization(last.rows[0]) : null;
      const failed =
        fallback.forceFailure === true ||
        !receipt ||
        receipt.outcome !== 'succeeded' ||
        receipt.result?.finish?.kind === 'max-tokens' ||
        finalization?.status === 'blocked';
      const output =
        !failed && finalization
          ? finalization.summary
          : !failed && typeof receipt?.result?.outputText === 'string'
            ? receipt.result.outputText
            : !failed && typeof receipt?.result?.text === 'string'
              ? receipt.result.text
              : (fallback.output ?? '');
      await client.query(
        failed
          ? `UPDATE agent_runs SET status='failed', failure=$2::jsonb, updated_at=now() WHERE id=$1`
          : `UPDATE agent_runs SET status='succeeded', output=$2, updated_at=now() WHERE id=$1`,
        failed
          ? [
              runId,
              JSON.stringify({
                code:
                  !fallback.forceFailure && finalization?.status === 'blocked'
                    ? 'task_blocked'
                    : (fallback.failureCode ?? 'bridge_receipt_failed'),
                message:
                  fallback.failureMessage ??
                  (finalization?.status === 'blocked' ? finalization.summary : undefined) ??
                  receipt?.reason ??
                  'Execution ended without a successful receipt',
                ...(fallback.failureRetryCount === undefined
                  ? {}
                  : { retryCount: fallback.failureRetryCount })
              })
            ]
          : [runId, output]
      );
      await client.query(
        `INSERT INTO agent_call_correlations (run_id, call_id, attempt_id, provider_or_tool, kind, dispatch_state, intent_recorded_at, receipt, receipt_recorded_at)
         VALUES ($1, $2, $3, 'bridge-settlement', 'model', 'completed', now(), $4::jsonb, now())
         ON CONFLICT (run_id, call_id) DO NOTHING`,
        [
          runId,
          `bridge:${runId}:settlement`,
          `bridge:${runId}:final`,
          JSON.stringify({ outcome: failed ? 'failed' : 'succeeded' })
        ]
      );
      await client.query('COMMIT');
      return { settled: true, outcome: failed ? 'failed' : 'succeeded' };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  /** The mapping must be held by this fence with a live, unreleased lease. */
  private async assertLiveHold(
    client: PoolClient,
    ownership: SessionOwnershipRecord
  ): Promise<void> {
    const hold = await client.query<{
      writer_fence: string;
      released_at: Date | null;
      live: boolean;
    }>(
      `SELECT writer_fence, released_at, lease_expires_at > clock_timestamp() AS live FROM agent_session_mappings
       WHERE run_id = $1 AND runtime_session_id = $2 FOR UPDATE`,
      [ownership.runId, ownership.runtimeSessionId]
    );
    const row = hold.rows[0];
    if (!row)
      throw new LateWriteError({
        runId: ownership.runId,
        expectedFence: ownership.writerFence,
        cause: 'row-missing'
      });
    if (row.writer_fence !== ownership.writerFence)
      throw new LateWriteError({
        runId: ownership.runId,
        expectedFence: ownership.writerFence,
        currentFence: row.writer_fence,
        cause: 'fence-mismatch'
      });
    if (row.released_at !== null)
      throw new LateWriteError({
        runId: ownership.runId,
        expectedFence: ownership.writerFence,
        cause: 'released'
      });
    if (!row.live)
      throw new LateWriteError({
        runId: ownership.runId,
        expectedFence: ownership.writerFence,
        cause: 'lease-expired'
      });
  }

  private mapExisting(
    row: CorrelationRow,
    callerFence: string,
    expected?: {
      providerOrTool: string;
      kind: string;
      intent?: ToolDispatchIntent;
      modelInput?: ModelDispatchInput;
      continuedFrom?: NativeInputContinuation;
    }
  ): BeginDispatchResult {
    if (
      expected?.continuedFrom &&
      (!validNativeModelEntry(row.intent) ||
        canonicalIntent(row.intent.entry.continuedFrom) !== canonicalIntent(expected.continuedFrom))
    )
      return { state: 'refused', reason: 'native_model_continuation_conflict' };
    if (
      expected &&
      (row.provider_or_tool !== expected.providerOrTool ||
        row.kind !== expected.kind ||
        (expected.intent && !matchesToolIntent(row, expected.intent)) ||
        (expected.modelInput && !sameModelDispatchInput(row.intent, expected.modelInput)) ||
        (row.kind === 'model' && row.intent && !expected.modelInput))
    )
      return { state: 'refused', reason: 'dispatch_identity_conflict' };
    const state = row.dispatch_state as DispatchState;
    if (state === 'superseded') return { state: 'refused', reason: 'native_model_superseded' };
    if (state === 'completed') return { state: 'completed', receipt: this.toReceipt(row.receipt) };
    if (state === 'refused') return { state: 'refused', reason: 'policy refused this dispatch' };
    if (state === 'external-unknown')
      return { state: 'external-unknown', intentRecordedAt: row.intent_recorded_at.toISOString() };
    // in-flight: only distinguishable from our own fence by identity — a
    // replayed callId under the same live writer is still a duplicate.
    return { state: 'in-flight', holderFence: row.writer_fence ?? callerFence };
  }

  private toReceipt(raw: unknown): DispatchReceipt {
    if (raw === null || typeof raw !== 'object')
      return { outcome: 'external-unknown', reason: 'dispatch_receipt_missing' };
    const value = raw as Partial<DispatchReceipt>;
    if (!['succeeded', 'failed', 'cancelled', 'external-unknown'].includes(value.outcome ?? ''))
      return { outcome: 'external-unknown', reason: 'dispatch_receipt_invalid' };
    return {
      outcome: value.outcome!,
      ...(value.toolResultVersion === 'native-tool-result-v1'
        ? { toolResultVersion: value.toolResultVersion }
        : {}),
      ...(value.result !== undefined ? { result: value.result } : {}),
      ...(value.blocks !== undefined ? { blocks: value.blocks } : {}),
      ...(value.usage !== undefined ? { usage: value.usage } : {}),
      ...(value.reason !== undefined ? { reason: value.reason } : {})
    };
  }

  private toRecord(row: CorrelationRow): CallCorrelationRecord {
    return {
      runId: row.run_id,
      callId: row.call_id,
      attemptId: row.attempt_id,
      ...(row.runtime_call_id !== null ? { runtimeCallId: row.runtime_call_id } : {}),
      providerOrTool: row.provider_or_tool,
      ...(row.intent && row.kind === 'tool' ? { intent: row.intent as ToolDispatchIntent } : {}),
      ...(row.intent && row.kind === 'model'
        ? { modelInput: row.intent as ModelDispatchInput }
        : {}),
      kind: row.kind === 'tool' ? 'tool' : 'model',
      dispatchState: row.dispatch_state as DispatchState,
      ...(row.writer_fence !== null ? { writerFence: row.writer_fence } : {}),
      intentRecordedAt: row.intent_recorded_at.toISOString(),
      ...(row.receipt_recorded_at !== null
        ? { receiptRecordedAt: row.receipt_recorded_at.toISOString() }
        : {}),
      ...(row.receipt !== null && row.receipt !== undefined
        ? { receipt: this.toReceipt(row.receipt) }
        : {})
    };
  }
}

function atomicResourceIntent(intent: CorrelationRow['intent']): boolean {
  if (
    !intent ||
    !('resourceCommit' in intent) ||
    intent.resourceCommit !== 'pg-atomic-v1' ||
    intent.notDispatched ||
    !/^sha256:[a-f0-9]{64}$/.test(intent.schemaDigest)
  )
    return false;
  return (
    intent.executionPin?.capability === 'project.files.write' ||
    intent.executionPin?.capability === 'memory.write'
  );
}

function matchesToolIntent(row: CorrelationRow, expected: ToolDispatchIntent): boolean {
  if (
    row.dispatch_state === 'completed' &&
    expected.resourceCommit &&
    row.intent &&
    !('resourceCommit' in row.intent)
  ) {
    const { resourceCommit: _protocol, ...legacy } = expected;
    return canonicalIntent(row.intent) === canonicalIntent(legacy);
  }
  return canonicalIntent(row.intent) === canonicalIntent(expected);
}

/** JSONB object key order is not invocation identity. */
function canonicalIntent(value: unknown): string {
  const normalize = (entry: unknown): unknown =>
    Array.isArray(entry)
      ? entry.map(normalize)
      : entry && typeof entry === 'object'
        ? Object.fromEntries(
            Object.entries(entry)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([key, nested]) => [key, normalize(nested)])
          )
        : entry;
  return JSON.stringify(normalize(value)) ?? '';
}
