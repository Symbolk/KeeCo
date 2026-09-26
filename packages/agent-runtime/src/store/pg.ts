import type { ExecutionCommand, ExecutionReceipt } from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import { checkAttemptBudget, checkCallBudget, isTerminalRun } from '../domain/state.js';
import type {
  AttemptRecord,
  CallRecord,
  CheckpointRecord,
  RunFailureCode,
  RunRecord,
  TaskRecord
} from '../domain/state.js';
import type {
  ApplyReceiptResult,
  CancelResult,
  CreateCallInput,
  CreateCallResult,
  CommitDriverInput,
  CommitDriverResult,
  DispatchClaim,
  DriverPatch,
  EventsPage,
  RecoveryAction,
  RewindResult,
  RunEventRow,
  RunScope,
  RunStore,
  SubmitOutcome,
  SubmitRunInput
} from './port.js';
import {
  createCallApproval,
  decideCallApproval,
  type ApprovalDecisionInput,
  type ApprovalDecisionResult
} from '../domain/approval.js';
import {
  assertTransition,
  driverCommitBudgetExceeded,
  driverCommitRefusal,
  RunCompositionAdmissionError
} from './port.js';

interface RunRow extends QueryResultRow {
  id: string;
  tenant_id: string;
  workspace_id: string;
  authority: string;
  idempotency_key: string;
  idempotency_digest: string;
  binding: unknown;
  composition_publication_id: string | null;
  composition_generation: string | number | null;
  status: RunRecord['status'];
  input: RunRecord['input'];
  output: string | null;
  failure: { code: RunFailureCode; message: string } | null;
  budget: RunRecord['budget'];
  usage: RunRecord['usage'];
  lease_generation: string | number;
  barrier: RunRecord['barrier'];
  driver_state: unknown;
  driver_version: string | number;
  created_at: Date;
  updated_at: Date;
}

interface CallRow extends QueryResultRow {
  approval: CallRecord['approval'];
  id: string;
  run_id: string;
  task_id: string;
  kind: CallRecord['kind'];
  status: CallRecord['status'];
  capability_id: string;
  capability_version: string;
  input: Record<string, unknown>;
  idempotency_key: string;
  generation: string | number;
  attempt_count: number;
  side_effect: CallRecord['sideEffect'];
  deadline_at: Date | null;
  result: Record<string, unknown> | null;
  error: { code: string; message: string } | null;
  created_at: Date;
  updated_at: Date;
}

interface AttemptRow extends QueryResultRow {
  id: string;
  call_id: string;
  run_id: string;
  generation: string | number;
  target_id: string;
  status: AttemptRecord['status'];
  lease_expires_at: Date;
  dispatched_at: Date;
  settled_at: Date | null;
  receipt: unknown;
}

interface CheckpointRow extends QueryResultRow {
  id: string;
  run_id: string;
  generation: string | number;
  state: unknown;
  reason: string;
  created_at: Date;
}

interface EventRow extends QueryResultRow {
  run_id: string;
  event_seq: string | number;
  event_id: string;
  type: string;
  occurred_at: Date;
  payload: Record<string, unknown>;
}

const num = (value: string | number): number => Number(value);

const toRun = (row: RunRow): RunRecord => ({
  id: row.id,
  tenantId: row.tenant_id,
  workspaceId: row.workspace_id,
  idempotencyKey: row.idempotency_key,
  idempotencyDigest: row.idempotency_digest,
  binding: (row.binding as RunRecord['binding']) ?? null,
  composition:
    row.composition_generation === null
      ? null
      : {
          publicationId: row.composition_publication_id,
          generation: num(row.composition_generation)
        },
  authority: row.authority,
  status: row.status,
  input: row.input,
  output: row.output,
  failure: row.failure,
  budget: row.budget,
  usage: row.usage,
  leaseGeneration: num(row.lease_generation),
  barrier: row.barrier,
  driverState: row.driver_state,
  driverVersion: num(row.driver_version),
  createdAt: row.created_at,
  updatedAt: row.updated_at
});

const toCall = (row: CallRow): CallRecord => ({
  approval: row.approval ?? null,
  id: row.id,
  runId: row.run_id,
  taskId: row.task_id,
  kind: row.kind,
  status: row.status,
  capabilityId: row.capability_id,
  capabilityVersion: row.capability_version,
  input: row.input,
  idempotencyKey: row.idempotency_key,
  generation: num(row.generation),
  attemptCount: row.attempt_count,
  sideEffect: row.side_effect,
  deadlineAt: row.deadline_at,
  result: row.result,
  error: row.error,
  createdAt: row.created_at,
  updatedAt: row.updated_at
});

const toAttempt = (row: AttemptRow): AttemptRecord => ({
  id: row.id,
  callId: row.call_id,
  runId: row.run_id,
  generation: num(row.generation),
  targetId: row.target_id,
  status: row.status,
  leaseExpiresAt: row.lease_expires_at,
  dispatchedAt: row.dispatched_at,
  settledAt: row.settled_at,
  receipt: row.receipt
});

const toCheckpoint = (row: CheckpointRow): CheckpointRecord => ({
  id: row.id,
  runId: row.run_id,
  generation: num(row.generation),
  state: row.state,
  reason: row.reason,
  createdAt: row.created_at
});

const toEvent = (row: EventRow): RunEventRow => ({
  runId: row.run_id,
  eventSeq: num(row.event_seq),
  eventId: row.event_id,
  type: row.type,
  occurredAt: row.occurred_at,
  payload: row.payload
});

/**
 * PostgreSQL RunStore: the authoritative ledger. State changes, outbox writes
 * and event appends commit in one transaction per operation, so a crash
 * between intent and dispatch leaves a consistent, recoverable ledger.
 */
export class PgRunStore implements RunStore {
  constructor(
    private readonly pool: Pool,
    private readonly compositionAdmission?: {
      /** Same scope passed to PgCompositionPublicationStore.publish. */
      scope: string;
      /** Null denotes the unpublished static profile. */
      localPublicationId: string | null;
    }
  ) {}

  private async withClient<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      return await work(client);
    } finally {
      client.release();
    }
  }

  private async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      try {
        const result = await work(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    } finally {
      client.release();
    }
  }

  private async emit(
    client: PoolClient,
    runId: string,
    type: string,
    payload: Record<string, unknown>,
    now: Date
  ): Promise<RunEventRow> {
    const next = await client.query<{ event_seq: string }>(
      'SELECT COALESCE(MAX(event_seq), 0) + 1 AS event_seq FROM agent_run_events WHERE run_id = $1',
      [runId]
    );
    const seq = num(next.rows[0]!.event_seq);
    const row = await client.query<EventRow>(
      `INSERT INTO agent_run_events (run_id, event_seq, event_id, type, occurred_at, payload)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb) RETURNING *`,
      [runId, seq, `${runId}:${seq}`, type, now, JSON.stringify(payload)]
    );
    return toEvent(row.rows[0]!);
  }

  private async loadRunForUpdate(client: PoolClient, runId: string): Promise<RunRow | null> {
    const result = await client.query<RunRow>('SELECT * FROM agent_runs WHERE id = $1 FOR UPDATE', [
      runId
    ]);
    return result.rows[0] ?? null;
  }

  async submitRun(input: SubmitRunInput): Promise<SubmitOutcome> {
    return this.transaction(async (client) => {
      let composition: { publicationId: string | null; generation: number } | null = null;
      if (this.compositionAdmission) {
        // Publisher takes the same transaction advisory lock before changing
        // the head. Absence of a row is protected too: a concurrent first
        // publication cannot slip between the read and Run insert.
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [
          this.compositionAdmission.scope
        ]);
        const head = await client.query<{
          publication_id: string;
          generation: string | number;
        }>('SELECT publication_id, generation FROM plugin_composition_heads WHERE scope = $1', [
          this.compositionAdmission.scope
        ]);
        const published = head.rows[0];
        const publicationId = published?.publication_id ?? null;
        if (publicationId !== this.compositionAdmission.localPublicationId)
          throw new RunCompositionAdmissionError();
        composition = {
          publicationId,
          generation: published ? num(published.generation) : 0
        };
      }
      const inserted = await client.query<RunRow>(
        `INSERT INTO agent_runs (id, tenant_id, workspace_id, authority, idempotency_key, idempotency_digest,
           status, input, output, failure, budget, usage, lease_generation, barrier, driver_state, driver_version,
           binding, composition_publication_id, composition_generation, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7::jsonb, NULL, NULL, $8::jsonb, $9::jsonb, 1,
           $10::jsonb, $11::jsonb, 0, $12::jsonb, $13, $14, $15, $15)
         ON CONFLICT (tenant_id, workspace_id, idempotency_key) DO NOTHING
         RETURNING *`,
        [
          input.runId,
          input.tenantId,
          input.workspaceId,
          input.authority,
          input.idempotencyKey,
          input.idempotencyDigest,
          // E01 H1: the persisted input carries the submitting principal and
          // the accepted history references alongside prompt/tools — one jsonb
          // row, read back by the same authority path on every later load.
          JSON.stringify({
            prompt: input.prompt,
            tools: input.tools,
            principal: input.principal,
            history: input.history,
            ...(input.context ? { context: input.context } : {}),
            ...(input.approvalMode ? { approvalMode: input.approvalMode } : {})
          }),
          JSON.stringify(input.budget),
          JSON.stringify({ callsCreated: 0, attemptsCreated: 0 }),
          JSON.stringify({ active: false, reason: null, targetCheckpointId: null }),
          JSON.stringify(null),
          input.binding === null ? null : JSON.stringify(input.binding),
          composition?.publicationId ?? null,
          composition?.generation ?? null,
          input.now
        ]
      );
      if (inserted.rows[0]) {
        await client.query(
          `INSERT INTO agent_tasks (id, run_id, status, checkpoint_id, created_at, updated_at)
           VALUES ($1, $2, 'pending', NULL, $3, $3)`,
          [input.taskId, input.runId, input.now]
        );
        await this.emit(client, input.runId, 'run.created', { prompt: input.prompt }, input.now);
        return { outcome: 'created', run: toRun(inserted.rows[0]) } satisfies SubmitOutcome;
      }
      const existing = await client.query<RunRow>(
        'SELECT * FROM agent_runs WHERE tenant_id = $1 AND workspace_id = $2 AND idempotency_key = $3',
        [input.tenantId, input.workspaceId, input.idempotencyKey]
      );
      const run = existing.rows[0]!;
      return {
        outcome: run.idempotency_digest === input.idempotencyDigest ? 'duplicate' : 'conflict',
        run: toRun(run)
      } satisfies SubmitOutcome;
    });
  }

  async getRun(runId: string): Promise<RunRecord | null> {
    const result = await this.pool.query<RunRow>('SELECT * FROM agent_runs WHERE id = $1', [runId]);
    return result.rows[0] ? toRun(result.rows[0]) : null;
  }

  async getRunByIdempotency(scope: RunScope, idempotencyKey: string): Promise<RunRecord | null> {
    const result = await this.pool.query<RunRow>(
      'SELECT * FROM agent_runs WHERE tenant_id = $1 AND workspace_id = $2 AND idempotency_key = $3',
      [scope.tenantId, scope.workspaceId, idempotencyKey]
    );
    return result.rows[0] ? toRun(result.rows[0]) : null;
  }

  async listRuns(
    scope: RunScope,
    options: { limit: number; afterCreatedAt?: Date; afterRunId?: string; ownerId?: string }
  ): Promise<RunRecord[]> {
    const values: unknown[] = [scope.tenantId, scope.workspaceId, options.limit];
    let clause = '';
    if (options.afterCreatedAt && options.afterRunId) {
      values.push(options.afterCreatedAt, options.afterRunId);
      clause = 'AND (created_at, id) > ($4::timestamptz, $5)';
    }
    if (options.ownerId) {
      values.push(options.ownerId);
      clause += ` AND input->'principal'->'subject'->>'kind' = 'user' AND input->'principal'->'subject'->>'id' = ${values.length}`;
    }
    const result = await this.pool.query<RunRow>(
      `SELECT * FROM agent_runs WHERE tenant_id = $1 AND workspace_id = $2 ${clause}
       ORDER BY created_at, id LIMIT $3`,
      values
    );
    return result.rows.map(toRun);
  }

  async getTask(taskId: string): Promise<TaskRecord | null> {
    const result = await this.pool.query('SELECT * FROM agent_tasks WHERE id = $1', [taskId]);
    const row = result.rows[0] as
      | (QueryResultRow & {
          id: string;
          run_id: string;
          status: TaskRecord['status'];
          checkpoint_id: string | null;
          created_at: Date;
          updated_at: Date;
        })
      | undefined;
    return row
      ? {
          id: row.id,
          runId: row.run_id,
          status: row.status,
          checkpointId: row.checkpoint_id,
          createdAt: row.created_at,
          updatedAt: row.updated_at
        }
      : null;
  }

  async advanceDriver(
    runId: string,
    expectedVersion: number,
    patch: DriverPatch,
    now: Date
  ): Promise<RunRecord | null> {
    return this.transaction(async (client) => {
      const row = await this.loadRunForUpdate(client, runId);
      if (!row || num(row.driver_version) !== expectedVersion) return null;
      const status = patch.status ?? row.status;
      if (status !== row.status) assertTransition(row.status, status);
      const driverState = patch.driverState !== undefined ? patch.driverState : row.driver_state;
      const output = patch.output !== undefined ? patch.output : row.output;
      const failure = patch.failure !== undefined ? patch.failure : row.failure;
      const barrier = patch.barrier ?? row.barrier;
      const updated = await client.query<RunRow>(
        `UPDATE agent_runs SET status = $2, driver_state = $3::jsonb, output = $4, failure = $5::jsonb,
           barrier = $6::jsonb, driver_version = driver_version + 1, updated_at = $7
         WHERE id = $1 RETURNING *`,
        [
          runId,
          status,
          JSON.stringify(driverState),
          output,
          JSON.stringify(failure),
          JSON.stringify(barrier),
          now
        ]
      );
      if (patch.event) await this.emit(client, runId, patch.event.type, patch.event.payload, now);
      return toRun(updated.rows[0]!);
    });
  }

  async commitDriver(command: CommitDriverInput): Promise<CommitDriverResult> {
    const input = structuredClone(command);
    return this.transaction(async (client) => {
      const row = await this.loadRunForUpdate(client, input.runId);
      const run = row ? toRun(row) : null;
      const refusal = driverCommitRefusal(run, input);
      if (refusal) return { outcome: 'rejected', reason: refusal };
      const current = run!;
      if (input.calls.length) {
        const duplicates = await client.query(
          `SELECT 1 FROM agent_calls WHERE id = ANY($1::text[]) OR
           (run_id = $2 AND idempotency_key = ANY($3::text[])) LIMIT 1`,
          [
            input.calls.map((call) => call.callId),
            input.runId,
            input.calls.map((call) => call.idempotencyKey)
          ]
        );
        if (duplicates.rows.length) return { outcome: 'rejected', reason: 'duplicate' };
      }
      if (driverCommitBudgetExceeded(current, input))
        return { outcome: 'rejected', reason: 'budget' };
      const { patch, now } = input;
      const nextState = patch.driverState !== undefined ? patch.driverState : current.driverState;
      const calls: CallRecord[] = [];
      for (const intent of input.calls)
        calls.push(await this.insertCall(client, current, { ...intent, runId: current.id, now }));
      let checkpoint: CheckpointRecord | null = null;
      if (input.checkpoint) {
        const inserted = await client.query<CheckpointRow>(
          `INSERT INTO agent_checkpoints (id, run_id, generation, state, reason, created_at)
           VALUES ($1, $2, $3, $4::jsonb, $5, $6) RETURNING *`,
          [
            input.checkpoint.id,
            current.id,
            current.leaseGeneration,
            JSON.stringify(nextState),
            input.checkpoint.reason,
            now
          ]
        );
        checkpoint = toCheckpoint(inserted.rows[0]!);
      }
      const updated = await client.query<RunRow>(
        `UPDATE agent_runs SET status = $2, driver_state = $3::jsonb, output = $4,
         failure = $5::jsonb, barrier = $6::jsonb, usage = $7::jsonb,
         driver_version = driver_version + 1, updated_at = $8 WHERE id = $1 RETURNING *`,
        [
          current.id,
          patch.status ?? current.status,
          JSON.stringify(nextState),
          patch.output !== undefined ? patch.output : current.output,
          JSON.stringify(patch.failure !== undefined ? patch.failure : current.failure),
          JSON.stringify(patch.barrier ?? current.barrier),
          JSON.stringify({
            ...current.usage,
            callsCreated: current.usage.callsCreated + calls.length
          }),
          now
        ]
      );
      if (patch.event)
        await this.emit(client, current.id, patch.event.type, patch.event.payload, now);
      return { outcome: 'committed', run: toRun(updated.rows[0]!), calls, checkpoint };
    });
  }

  async saveCheckpoint(input: {
    id: string;
    runId: string;
    generation: number;
    state: unknown;
    reason: string;
    now: Date;
  }): Promise<CheckpointRecord> {
    const result = await this.pool.query<CheckpointRow>(
      `INSERT INTO agent_checkpoints (id, run_id, generation, state, reason, created_at)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6) RETURNING *`,
      [
        input.id,
        input.runId,
        input.generation,
        JSON.stringify(input.state),
        input.reason,
        input.now
      ]
    );
    return toCheckpoint(result.rows[0]!);
  }

  async getCheckpoint(checkpointId: string): Promise<CheckpointRecord | null> {
    const result = await this.pool.query<CheckpointRow>(
      'SELECT * FROM agent_checkpoints WHERE id = $1',
      [checkpointId]
    );
    return result.rows[0] ? toCheckpoint(result.rows[0]) : null;
  }

  async listCheckpoints(runId: string, limit = 50): Promise<CheckpointRecord[]> {
    const result = await this.pool.query<CheckpointRow>(
      'SELECT * FROM agent_checkpoints WHERE run_id = $1 ORDER BY created_at, id LIMIT $2',
      [runId, limit]
    );
    return result.rows.map(toCheckpoint);
  }

  /** Caller holds the run lock and owns the enclosing transaction. */
  private async insertCall(
    client: PoolClient,
    run: RunRecord,
    input: CreateCallInput
  ): Promise<CallRecord> {
    const task = await client.query<{ id: string }>(
      'SELECT id FROM agent_tasks WHERE run_id = $1 ORDER BY created_at LIMIT 1',
      [input.runId]
    );
    if (!task.rows[0]) throw new Error(`Run ${input.runId} has no task`);
    const call = await client.query<CallRow>(
      `INSERT INTO agent_calls (id, run_id, task_id, kind, status, capability_id, capability_version,
           input, idempotency_key, generation, attempt_count, side_effect, deadline_at, result, error,
           created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'intended', $5, $6, $7::jsonb, $8, $9, 0, $10, $11, NULL, NULL, $12, $12)
         RETURNING *`,
      [
        input.callId,
        input.runId,
        task.rows[0].id,
        input.kind,
        input.capabilityId,
        input.capabilityVersion,
        JSON.stringify(input.input),
        input.idempotencyKey,
        run.leaseGeneration,
        input.sideEffect,
        input.deadlineAt,
        input.now
      ]
    );
    const record = toCall(call.rows[0]!);
    record.approval = createCallApproval(run, record);
    if (record.approval) {
      await client.query('UPDATE agent_calls SET approval = $2::jsonb WHERE id = $1', [
        record.id,
        JSON.stringify(record.approval)
      ]);
      await this.emit(
        client,
        run.id,
        'call.approval_requested',
        { callId: record.id, requestDigest: record.approval.requestDigest },
        input.now
      );
    }
    await client.query(
      'INSERT INTO agent_outbox (run_id, call_id, generation, created_at) VALUES ($1, $2, $3, $4)',
      [input.runId, input.callId, run.leaseGeneration, input.now]
    );
    return record;
  }

  async createCall(input: CreateCallInput): Promise<CreateCallResult> {
    return this.transaction(async (client) => {
      const run = await this.loadRunForUpdate(client, input.runId);
      if (!run) return { outcome: 'rejected', reason: 'run-missing' } satisfies CreateCallResult;
      const runRecord = toRun(run);
      if (run.status !== 'running')
        return { outcome: 'rejected', reason: 'run-not-active' } satisfies CreateCallResult;
      if (run.barrier.active)
        return { outcome: 'rejected', reason: 'barrier-active' } satisfies CreateCallResult;
      const duplicate = await client.query(
        'SELECT 1 FROM agent_calls WHERE run_id = $1 AND idempotency_key = $2',
        [input.runId, input.idempotencyKey]
      );
      if (duplicate.rows.length)
        return { outcome: 'rejected', reason: 'duplicate' } satisfies CreateCallResult;
      if (!checkCallBudget(runRecord, input.now).ok)
        return { outcome: 'rejected', reason: 'budget' } satisfies CreateCallResult;
      const record = await this.insertCall(client, runRecord, input);
      const usage = { ...run.usage, callsCreated: run.usage.callsCreated + 1 };
      await client.query('UPDATE agent_runs SET usage = $2::jsonb, updated_at = $3 WHERE id = $1', [
        input.runId,
        JSON.stringify(usage),
        input.now
      ]);
      return { outcome: 'created', call: record } satisfies CreateCallResult;
    });
  }

  async listCalls(runId: string, statuses?: CallRecord['status'][]): Promise<CallRecord[]> {
    const values: unknown[] = [runId];
    let clause = '';
    if (statuses?.length) {
      values.push(statuses);
      clause = 'AND status = ANY($2)';
    }
    const result = await this.pool.query<CallRow>(
      `SELECT * FROM agent_calls WHERE run_id = $1 ${clause} ORDER BY created_at, id`,
      values
    );
    return result.rows.map(toCall);
  }

  async decideApproval(input: ApprovalDecisionInput): Promise<ApprovalDecisionResult> {
    return this.transaction(async (client) => {
      const row = await this.loadRunForUpdate(client, input.runId);
      const callRow = (
        await client.query<CallRow>('SELECT * FROM agent_calls WHERE id = $1 AND run_id = $2', [
          input.callId,
          input.runId
        ])
      ).rows[0];
      const result = decideCallApproval(
        row ? toRun(row) : null,
        callRow ? toCall(callRow) : null,
        input
      );
      if (result.outcome === 'decided') {
        await client.query(
          'UPDATE agent_calls SET approval = $2::jsonb, updated_at = $3 WHERE id = $1',
          [input.callId, JSON.stringify(result.approval), input.now]
        );
        await this.emit(
          client,
          input.runId,
          'call.approval_decided',
          { callId: input.callId, ...result.approval },
          input.now
        );
      }
      return result;
    });
  }

  async claimDispatch(input: {
    workerId: string;
    leaseTtlMs: number;
    now: Date;
    skipUnserviceable?: boolean;
    canServeRun?: (run: RunRecord) => boolean;
    selectTarget?: (info: { call: CallRecord; run: RunRecord }) => {
      id: string;
      kind: 'local-trusted' | 'sandbox' | 'remote-device';
    } | null;
  }): Promise<DispatchClaim | null> {
    return this.transaction(async (client) => {
      // Voided entries (rewound/canceled branch) are consumed and skipped so
      // they never strand later dispatchable work behind them.
      const skipped: string[] = [];
      for (;;) {
        const claimed = await client.query<{ id: string; call_id: string; run_id: string }>(
          `SELECT o.id, o.call_id, o.run_id FROM agent_outbox o
           JOIN agent_runs r ON r.id = o.run_id
           WHERE o.claimed = false AND NOT (o.id::text = ANY($1::text[]))
             ${this.compositionAdmission ? 'AND r.composition_generation IS NOT NULL AND r.composition_publication_id IS NOT DISTINCT FROM $2' : ''}
           ORDER BY o.id LIMIT 1 FOR UPDATE OF r SKIP LOCKED`,
          this.compositionAdmission
            ? [skipped, this.compositionAdmission.localPublicationId]
            : [skipped]
        );
        const entry = claimed.rows[0];
        if (!entry) return null;
        // Lock the run before its children, matching cancel/rewind/approval.
        // Recheck the outbox after acquiring that lock: the candidate query's
        // snapshot may predate another dispatcher's commit.
        const owned = await client.query(
          'UPDATE agent_outbox SET claimed = true, claimed_by = $2, claimed_at = $3 WHERE id = $1 AND claimed = false RETURNING id',
          [entry.id, input.workerId, input.now]
        );
        if (!owned.rows.length) continue;
        const callRow = (
          await client.query<CallRow>('SELECT * FROM agent_calls WHERE id = $1 FOR UPDATE', [
            entry.call_id
          ])
        ).rows[0];
        const runRow = await this.loadRunForUpdate(client, entry.run_id);
        if (!callRow || !runRow) return null;
        if (input.canServeRun && !input.canServeRun(toRun(runRow))) {
          await client.query(
            'UPDATE agent_outbox SET claimed = false, claimed_by = NULL, claimed_at = NULL WHERE id = $1',
            [entry.id]
          );
          skipped.push(String(entry.id));
          continue;
        }
        if (
          callRow.status !== 'intended' ||
          runRow.status !== 'running' ||
          runRow.barrier.active ||
          num(callRow.generation) !== num(runRow.lease_generation)
        )
          continue;
        if (
          callRow.approval?.status === 'pending' ||
          (callRow.approval &&
            input.now.getTime() - runRow.created_at.getTime() > runRow.budget.runDeadlineMs)
        ) {
          if (input.now.getTime() - runRow.created_at.getTime() > runRow.budget.runDeadlineMs) {
            const active = await client.query(
              "SELECT 1 FROM agent_attempts WHERE run_id = $1 AND status = 'in-flight' LIMIT 1",
              [entry.run_id]
            );
            if (!active.rows.length) {
              await client.query(
                "UPDATE agent_calls SET status = 'canceled', updated_at = $2 WHERE run_id = $1 AND status = 'intended'",
                [entry.run_id, input.now]
              );
              await client.query(
                "UPDATE agent_outbox SET claimed = true, claimed_by = 'approval-deadline', claimed_at = $2 WHERE run_id = $1 AND claimed = false",
                [entry.run_id, input.now]
              );
              await client.query(
                "UPDATE agent_runs SET status = 'failed', failure = $2::jsonb, updated_at = $3 WHERE id = $1",
                [
                  entry.run_id,
                  JSON.stringify({
                    code: 'budget_exhausted',
                    message: 'Run deadline expired while awaiting tool approval'
                  }),
                  input.now
                ]
              );
              await this.emit(
                client,
                entry.run_id,
                'run.failed',
                { code: 'budget_exhausted' },
                input.now
              );
              continue;
            }
          }
          await client.query(
            'UPDATE agent_outbox SET claimed = false, claimed_by = NULL, claimed_at = NULL WHERE id = $1',
            [entry.id]
          );
          skipped.push(String(entry.id));
          continue;
        }
        // A PRESENT selector returning null means "no admissible target" —
        // that is 'unassigned' and the caller refuses with zero execution.
        // Only an ABSENT selector falls back to the local-trusted default.
        const selected = input.selectTarget
          ? input.selectTarget({ call: toCall(callRow), run: toRun(runRow) })
          : ({ id: 'local-trusted', kind: 'local-trusted' } as const);
        if (!selected && input.skipUnserviceable) {
          await client.query(
            'UPDATE agent_outbox SET claimed = false, claimed_by = NULL, claimed_at = NULL WHERE id = $1',
            [entry.id]
          );
          skipped.push(String(entry.id));
          continue;
        }
        const target = selected ?? null;
        const attemptId = newEntityId();
        const leaseExpiresAt = new Date(input.now.getTime() + input.leaseTtlMs);
        const attempt = (
          await client.query<AttemptRow>(
            `INSERT INTO agent_attempts (id, call_id, run_id, generation, target_id, status,
               lease_expires_at, dispatched_at, settled_at, receipt)
             VALUES ($1, $2, $3, $4, $5, 'in-flight', $6, $7, NULL, NULL) RETURNING *`,
            [
              attemptId,
              entry.call_id,
              entry.run_id,
              num(runRow.lease_generation),
              target?.id ?? 'unassigned',
              leaseExpiresAt,
              input.now
            ]
          )
        ).rows[0]!;
        await client.query(
          "UPDATE agent_calls SET status = 'dispatched', attempt_count = attempt_count + 1, updated_at = $2 WHERE id = $1",
          [entry.call_id, input.now]
        );
        const usage = { ...runRow.usage, attemptsCreated: runRow.usage.attemptsCreated + 1 };
        await client.query(
          'UPDATE agent_runs SET usage = $2::jsonb, updated_at = $3 WHERE id = $1',
          [entry.run_id, JSON.stringify(usage), input.now]
        );
        const call = toCall({
          ...callRow,
          status: 'dispatched',
          attempt_count: callRow.attempt_count + 1
        });
        const run = toRun(runRow);
        const command: ExecutionCommand = {
          callId: call.id,
          attemptId,
          leaseGeneration: num(runRow.lease_generation),
          capabilityId: call.capabilityId,
          capabilityVersion: call.capabilityVersion,
          input: call.input,
          idempotencyKey: call.idempotencyKey,
          deadlineMs: call.deadlineAt ? call.deadlineAt.getTime() - input.now.getTime() : 60_000,
          authorization: {
            tenantId: run.tenantId,
            workspaceId: run.workspaceId,
            subject: `run:${run.id}`,
            grants: [call.capabilityId]
          },
          target: { id: target?.id ?? 'unassigned', kind: target?.kind ?? 'local-trusted' }
        };
        return { command, attempt: toAttempt(attempt), call, run } satisfies DispatchClaim;
      }
    });
  }

  async renewDispatchLease(input: {
    attemptId: string;
    generation: number;
    leaseTtlMs: number;
    now: Date;
  }): Promise<boolean> {
    const leaseExpiresAt = new Date(input.now.getTime() + input.leaseTtlMs);
    // Generation-fenced renewal (O05): the attempt must still be in-flight on
    // the same generation, its call still dispatched, its run still running,
    // and the old lease not yet expired (an expired lease belongs to the
    // recovery scan — renewal never revives it).
    const result = await this.pool.query(
      `UPDATE agent_attempts a SET lease_expires_at = $3
       FROM agent_calls c, agent_runs r
       WHERE a.id = $1 AND a.status = 'in-flight' AND a.generation = $2
         AND a.lease_expires_at > $4
         AND c.id = a.call_id AND c.status = 'dispatched'
         AND r.id = a.run_id AND r.status = 'running' AND r.lease_generation = $2`,
      [input.attemptId, input.generation, leaseExpiresAt, input.now]
    );
    return (result.rowCount ?? 0) === 1;
  }

  async applyReceipt(input: {
    attemptId: string;
    receipt: ExecutionReceipt;
    authorization?: { subject: string };
    now: Date;
  }): Promise<ApplyReceiptResult> {
    return this.transaction(async (client) => {
      const attemptRow = (
        await client.query<AttemptRow>('SELECT * FROM agent_attempts WHERE id = $1 FOR UPDATE', [
          input.attemptId
        ])
      ).rows[0];
      if (!attemptRow) throw new Error('Attempt not found');
      if (attemptRow.status !== 'in-flight') {
        // E01 R: an identical redelivery is a duplicate; a LATER real outcome
        // is archived as fact (event only) — receive and advance stay
        // separated, matching the memory store's semantics.
        if (input.receipt.outcome === attemptRow.status)
          return {
            result: 'duplicate',
            attempt: toAttempt(attemptRow)
          } satisfies ApplyReceiptResult;
        await this.emit(
          client,
          attemptRow.run_id,
          'attempt.late_receipt_archived',
          {
            attemptId: attemptRow.id,
            callId: attemptRow.call_id,
            settledOutcome: attemptRow.status,
            lateOutcome: input.receipt.outcome
          },
          input.now
        );
        const lateCall = (
          await client.query<CallRow>('SELECT * FROM agent_calls WHERE id = $1', [
            attemptRow.call_id
          ])
        ).rows[0]!;
        return {
          result: 'archived',
          attempt: toAttempt(attemptRow),
          reason: 'attempt-settled',
          call: toCall(lateCall)
        } satisfies ApplyReceiptResult;
      }
      const settled = (
        await client.query<AttemptRow>(
          `UPDATE agent_attempts SET status = $2, settled_at = $3, receipt = $4::jsonb WHERE id = $1 RETURNING *`,
          [input.attemptId, input.receipt.outcome, input.now, JSON.stringify(input.receipt)]
        )
      ).rows[0]!;
      const callRow = (
        await client.query<CallRow>('SELECT * FROM agent_calls WHERE id = $1 FOR UPDATE', [
          attemptRow.call_id
        ])
      ).rows[0]!;
      const runRow = await this.loadRunForUpdate(client, attemptRow.run_id);
      if (!callRow || !runRow) throw new Error('Ledger references missing records');
      if (
        num(attemptRow.generation) !== num(runRow.lease_generation) ||
        num(callRow.generation) !== num(runRow.lease_generation) ||
        callRow.status !== 'dispatched'
      ) {
        await this.emit(
          client,
          attemptRow.run_id,
          'attempt.receipt-archived',
          { attemptId: attemptRow.id, callId: callRow.id, outcome: input.receipt.outcome },
          input.now
        );
        return {
          result: 'archived',
          attempt: toAttempt(settled),
          reason: callRow.status !== 'dispatched' ? 'call-inactive' : 'stale-generation',
          call: toCall(callRow)
        } satisfies ApplyReceiptResult;
      }
      let callStatus: CallRow['status'];
      let callResult: Record<string, unknown> | null = null;
      let callError: { code: string; message: string } | null = null;
      switch (input.receipt.outcome) {
        case 'succeeded':
          callStatus = 'succeeded';
          callResult = input.receipt.output ?? {};
          break;
        case 'failed':
          callStatus = 'failed';
          callError = input.receipt.error ?? { code: 'unknown', message: 'Failed' };
          break;
        case 'timed-out':
          callStatus = 'failed';
          callError = { code: 'timed_out', message: 'Attempt timed out' };
          break;
        case 'canceled':
          callStatus = 'canceled';
          break;
        case 'external-unknown':
          // E01 R: settles the call UNKNOWN — never a fabricated 'failed'.
          callStatus = 'unknown';
          callError = input.receipt.error ?? {
            code: 'external_unknown',
            message: 'No terminal evidence for the external effect'
          };
          break;
      }
      const callUpdated = (
        await client.query<CallRow>(
          `UPDATE agent_calls SET status = $2, result = $3::jsonb, error = $4::jsonb, updated_at = $5
           WHERE id = $1 RETURNING *`,
          [callRow.id, callStatus, JSON.stringify(callResult), JSON.stringify(callError), input.now]
        )
      ).rows[0]!;
      await this.emit(
        client,
        attemptRow.run_id,
        'call.settled',
        { callId: callRow.id, outcome: input.receipt.outcome },
        input.now
      );
      const inFlight = await client.query(
        "SELECT 1 FROM agent_attempts WHERE run_id = $1 AND status = 'in-flight' LIMIT 1",
        [attemptRow.run_id]
      );
      if (shouldFinalizeCancel(runRow.status, inFlight.rows.length === 0)) {
        const runUpdated = (
          await client.query<RunRow>(
            "UPDATE agent_runs SET status = 'canceled', updated_at = $2 WHERE id = $1 RETURNING *",
            [attemptRow.run_id, input.now]
          )
        ).rows[0]!;
        await this.emit(client, attemptRow.run_id, 'run.canceled', { via: 'receipt' }, input.now);
        return {
          result: 'settled',
          call: toCall(callUpdated),
          run: toRun(runUpdated),
          runFinalized: true
        };
      }
      return {
        result: 'settled',
        call: toCall(callUpdated),
        run: toRun(runRow),
        runFinalized: false
      } satisfies ApplyReceiptResult;
    });
  }

  async cancelRun(runId: string, now: Date, expectedVersion?: number): Promise<CancelResult> {
    return this.transaction(async (client) => {
      const runRow = await this.loadRunForUpdate(client, runId);
      if (!runRow) return { outcome: 'rejected', reason: 'run-missing' } satisfies CancelResult;
      if (expectedVersion !== undefined && num(runRow.driver_version) !== expectedVersion)
        return { outcome: 'rejected', reason: 'version-conflict' } satisfies CancelResult;
      if (isTerminalRun(runRow.status))
        return { outcome: 'rejected', reason: 'terminal' } satisfies CancelResult;
      // Undispatched intents are dropped outright; dispatched calls stay open so
      // their receipts can record what the executor actually did before converging.
      await client.query(
        "UPDATE agent_calls SET status = 'canceled', updated_at = $2 WHERE run_id = $1 AND status = 'intended'",
        [runId, now]
      );
      await client.query(
        `UPDATE agent_outbox o SET claimed = true, claimed_by = 'cancel', claimed_at = $2
         WHERE o.run_id = $1 AND o.claimed = false`,
        [runId, now]
      );
      const inFlight = await client.query(
        "SELECT 1 FROM agent_attempts WHERE run_id = $1 AND status = 'in-flight' LIMIT 1",
        [runId]
      );
      const alreadyCanceling = runRow.status === 'canceling';
      const target = inFlight.rows.length ? 'canceling' : 'canceled';
      if (!alreadyCanceling) assertTransition(runRow.status, 'canceling');
      if (target === 'canceled') assertTransition('canceling', 'canceled');
      const runUpdated = (
        await client.query<RunRow>(
          'UPDATE agent_runs SET status = $2, driver_version = driver_version + 1, updated_at = $3 WHERE id = $1 RETURNING *',
          [runId, target, now]
        )
      ).rows[0]!;
      if (!alreadyCanceling || target === 'canceled')
        await this.emit(
          client,
          runId,
          target === 'canceling' ? 'run.cancel_requested' : 'run.canceled',
          {},
          now
        );
      return { outcome: target, run: toRun(runUpdated) } satisfies CancelResult;
    });
  }

  async rewindRun(runId: string, checkpointId: string, now: Date): Promise<RewindResult> {
    return this.transaction(async (client) => {
      const runRow = await this.loadRunForUpdate(client, runId);
      if (!runRow) return { outcome: 'rejected', reason: 'run-missing' } satisfies RewindResult;
      if (isTerminalRun(runRow.status))
        return { outcome: 'rejected', reason: 'terminal' } satisfies RewindResult;
      if (runRow.barrier.active)
        return { outcome: 'rejected', reason: 'barrier-active' } satisfies RewindResult;
      const checkpointRow = (
        await client.query<CheckpointRow>('SELECT * FROM agent_checkpoints WHERE id = $1', [
          checkpointId
        ])
      ).rows[0];
      if (!checkpointRow)
        return { outcome: 'rejected', reason: 'checkpoint-missing' } satisfies RewindResult;
      if (checkpointRow.run_id !== runId)
        return { outcome: 'rejected', reason: 'checkpoint-foreign' } satisfies RewindResult;
      const nextGeneration = num(runRow.lease_generation) + 1;
      // Old in-flight attempts stay open: their late receipts must be archived
      // as facts (F2), not silently discarded as duplicates.
      await client.query(
        `UPDATE agent_calls SET status = 'canceled', updated_at = $2
         WHERE run_id = $1 AND status IN ('intended', 'dispatched')`,
        [runId, now]
      );
      await client.query(
        `UPDATE agent_outbox SET claimed = true, claimed_by = 'rewind', claimed_at = $2
         WHERE run_id = $1 AND claimed = false`,
        [runId, now]
      );
      const runUpdated = (
        await client.query<RunRow>(
          `UPDATE agent_runs SET lease_generation = $2, driver_state = $3::jsonb, driver_version = driver_version + 1,
             barrier = $4::jsonb, updated_at = $5 WHERE id = $1 RETURNING *`,
          [
            runId,
            nextGeneration,
            JSON.stringify(checkpointRow.state),
            JSON.stringify({ active: false, reason: 'rewound', targetCheckpointId: checkpointId }),
            now
          ]
        )
      ).rows[0]!;
      await this.emit(
        client,
        runId,
        'run.rewound',
        { checkpointId, generation: nextGeneration },
        now
      );
      return {
        outcome: 'rewound',
        run: toRun(runUpdated),
        checkpoint: toCheckpoint(checkpointRow)
      } satisfies RewindResult;
    });
  }

  async listActiveRunIds(limit: number): Promise<string[]> {
    const result = await this.pool.query<{ id: string }>(
      `SELECT id FROM agent_runs WHERE status IN ('pending', 'running', 'canceling')
         ${this.compositionAdmission ? 'AND composition_generation IS NOT NULL AND composition_publication_id IS NOT DISTINCT FROM $2' : ''}
       ORDER BY created_at, id LIMIT $1`,
      this.compositionAdmission ? [limit, this.compositionAdmission.localPublicationId] : [limit]
    );
    return result.rows.map((row) => row.id);
  }

  async recoverExpired(input: {
    now: Date;
    limit: number;
    canServeRun?: (run: RunRecord) => boolean;
  }): Promise<RecoveryAction[]> {
    const candidates = await this.pool.query<{ id: string; run_id: string }>(
      `SELECT a.id, a.run_id FROM agent_attempts a
       JOIN agent_runs r ON r.id = a.run_id
       WHERE a.status = 'in-flight' AND a.lease_expires_at <= $1
         ${this.compositionAdmission ? 'AND r.composition_generation IS NOT NULL AND r.composition_publication_id IS NOT DISTINCT FROM $3' : ''}
       ORDER BY a.dispatched_at LIMIT $2`,
      this.compositionAdmission
        ? [input.now, input.limit, this.compositionAdmission.localPublicationId]
        : [input.now, input.limit]
    );
    const actions: RecoveryAction[] = [];
    for (const candidate of candidates.rows) {
      const action = await this.transaction(async (client): Promise<RecoveryAction> => {
        const attemptRow = (
          await client.query<AttemptRow>('SELECT * FROM agent_attempts WHERE id = $1 FOR UPDATE', [
            candidate.id
          ])
        ).rows[0];
        if (!attemptRow || attemptRow.status !== 'in-flight')
          return { action: 'skipped', runId: candidate.run_id };
        const callRow = (
          await client.query<CallRow>('SELECT * FROM agent_calls WHERE id = $1 FOR UPDATE', [
            attemptRow.call_id
          ])
        ).rows[0]!;
        const runRow = await this.loadRunForUpdate(client, attemptRow.run_id);
        if (!runRow) throw new Error('Ledger references missing run');
        if (input.canServeRun && !input.canServeRun(toRun(runRow)))
          return { action: 'skipped', runId: attemptRow.run_id };
        await client.query(
          "UPDATE agent_attempts SET status = 'stale', settled_at = $2 WHERE id = $1",
          [attemptRow.id, input.now]
        );
        const runRecord = toRun(runRow);
        if (callRow.status !== 'dispatched') {
          const inFlight = await client.query(
            "SELECT 1 FROM agent_attempts WHERE run_id = $1 AND status = 'in-flight' LIMIT 1",
            [attemptRow.run_id]
          );
          if (shouldFinalizeCancel(runRow.status, inFlight.rows.length === 0)) {
            await client.query(
              "UPDATE agent_runs SET status = 'canceled', updated_at = $2 WHERE id = $1",
              [attemptRow.run_id, input.now]
            );
            await this.emit(
              client,
              attemptRow.run_id,
              'run.canceled',
              { via: 'lease-expiry' },
              input.now
            );
          }
          return { action: 'skipped', runId: attemptRow.run_id };
        }
        // A durable rejection proves this attempt could not cross admission.
        if (callRow.approval?.status === 'rejected') {
          const error = { code: 'tool_approval_rejected', message: 'Tool call was rejected' };
          await client.query(
            'UPDATE agent_calls SET status = $4, error = $2::jsonb, updated_at = $3 WHERE id = $1',
            [
              callRow.id,
              JSON.stringify(error),
              input.now,
              runRow.status === 'canceling' ? 'canceled' : 'failed'
            ]
          );
          await this.emit(
            client,
            attemptRow.run_id,
            'call.failed',
            { callId: callRow.id, code: error.code },
            input.now
          );
          if (runRow.status === 'canceling') {
            const active = await client.query(
              "SELECT 1 FROM agent_attempts WHERE run_id = $1 AND status = 'in-flight' LIMIT 1",
              [attemptRow.run_id]
            );
            if (!active.rows.length) {
              await client.query(
                "UPDATE agent_runs SET status = 'canceled', updated_at = $2 WHERE id = $1",
                [attemptRow.run_id, input.now]
              );
              await this.emit(
                client,
                attemptRow.run_id,
                'run.canceled',
                { via: 'rejected-approval-recovery' },
                input.now
              );
              return { action: 'run-canceled', runId: attemptRow.run_id };
            }
          }
          return {
            action: 'call-failed',
            runId: attemptRow.run_id,
            callId: callRow.id,
            code: error.code
          };
        }
        const deadlineExceeded =
          runRecord.createdAt.getTime() + runRecord.budget.runDeadlineMs <= input.now.getTime();
        const decision =
          deadlineExceeded && callRow.side_effect === 'none'
            ? 'fail-run'
            : callRow.side_effect === 'external-unknown'
              ? 'unknown'
              : 'retry';
        if (decision === 'unknown') {
          await client.query(
            "UPDATE agent_calls SET status = 'unknown', updated_at = $2 WHERE id = $1",
            [callRow.id, input.now]
          );
          await this.emit(
            client,
            attemptRow.run_id,
            'call.side-effect-unknown',
            { callId: callRow.id },
            input.now
          );
          assertTransition(runRow.status, 'failed');
          const failure = {
            code: 'unknown_side_effect' as RunFailureCode,
            message: `Call ${callRow.id} expired with unknown external side effect`
          };
          await client.query(
            'UPDATE agent_runs SET status = $2, failure = $3::jsonb, updated_at = $4 WHERE id = $1',
            [attemptRow.run_id, 'failed', JSON.stringify(failure), input.now]
          );
          await this.emit(
            client,
            attemptRow.run_id,
            'run.failed',
            { code: failure.code },
            input.now
          );
          return { action: 'run-failed', runId: attemptRow.run_id, ...failure };
        }
        if (runRow.status === 'canceling') {
          // A canceling run never re-queues work: the expired attempt's call
          // converges to canceled once nothing is in flight (unknown external
          // effects already failed the run above instead).
          await client.query(
            "UPDATE agent_calls SET status = 'canceled', updated_at = $2 WHERE id = $1",
            [callRow.id, input.now]
          );
          const inFlight = await client.query(
            "SELECT 1 FROM agent_attempts WHERE run_id = $1 AND status = 'in-flight' LIMIT 1",
            [attemptRow.run_id]
          );
          if (inFlight.rows.length === 0) {
            await client.query(
              "UPDATE agent_runs SET status = 'canceled', updated_at = $2 WHERE id = $1",
              [attemptRow.run_id, input.now]
            );
            await this.emit(
              client,
              attemptRow.run_id,
              'run.canceled',
              { via: 'lease-expiry' },
              input.now
            );
            return { action: 'run-canceled', runId: attemptRow.run_id };
          }
          return { action: 'skipped', runId: attemptRow.run_id };
        }
        if (decision === 'fail-run') {
          await client.query(
            "UPDATE agent_calls SET status = 'failed', error = $3::jsonb, updated_at = $2 WHERE id = $1",
            [
              callRow.id,
              input.now,
              JSON.stringify({ code: 'deadline_exceeded', message: 'Run deadline exceeded' })
            ]
          );
          assertTransition(runRow.status, 'failed');
          const failure = {
            code: 'budget_exhausted' as RunFailureCode,
            message: 'Run deadline exceeded'
          };
          await client.query(
            'UPDATE agent_runs SET status = $2, failure = $3::jsonb, updated_at = $4 WHERE id = $1',
            [attemptRow.run_id, 'failed', JSON.stringify(failure), input.now]
          );
          await this.emit(
            client,
            attemptRow.run_id,
            'run.failed',
            { code: failure.code },
            input.now
          );
          return { action: 'run-failed', runId: attemptRow.run_id, ...failure };
        }
        if (!checkAttemptBudget(runRecord, toCall(callRow), input.now).ok) {
          await client.query(
            "UPDATE agent_calls SET status = 'failed', error = $3::jsonb, updated_at = $2 WHERE id = $1",
            [
              callRow.id,
              input.now,
              JSON.stringify({ code: 'attempt_budget', message: 'Attempt budget exhausted' })
            ]
          );
          await this.emit(
            client,
            attemptRow.run_id,
            'call.settled',
            { callId: callRow.id, outcome: 'failed' },
            input.now
          );
          return {
            action: 'call-failed',
            runId: attemptRow.run_id,
            callId: callRow.id,
            code: 'attempt_budget'
          };
        }
        await client.query(
          "UPDATE agent_calls SET status = 'intended', updated_at = $2 WHERE id = $1",
          [callRow.id, input.now]
        );
        await client.query(
          'INSERT INTO agent_outbox (run_id, call_id, generation, created_at) VALUES ($1, $2, $3, $4)',
          [attemptRow.run_id, callRow.id, num(runRow.lease_generation), input.now]
        );
        await this.emit(
          client,
          attemptRow.run_id,
          'call.re-dispatched',
          { callId: callRow.id },
          input.now
        );
        return { action: 're-dispatched', runId: attemptRow.run_id, callId: callRow.id };
      });
      actions.push(action);
    }
    return actions;
  }

  async appendEvent(
    runId: string,
    event: { type: string; payload: Record<string, unknown> },
    now: Date
  ): Promise<RunEventRow> {
    return this.transaction(async (client) => {
      await this.loadRunForUpdate(client, runId);
      return this.emit(client, runId, event.type, event.payload, now);
    });
  }

  async listEvents(runId: string, afterSequence: number, limit: number): Promise<EventsPage> {
    const result = await this.pool.query<EventRow>(
      'SELECT * FROM agent_run_events WHERE run_id = $1 AND event_seq > $2 ORDER BY event_seq LIMIT $3',
      [runId, afterSequence, limit]
    );
    const headResult = await this.pool.query<{ head: string | null }>(
      'SELECT MAX(event_seq) AS head FROM agent_run_events WHERE run_id = $1',
      [runId]
    );
    const head = num(headResult.rows[0]?.head ?? 0);
    const events = result.rows.map(toEvent);
    return {
      events,
      cursor: events.length ? events[events.length - 1]!.eventSeq : afterSequence,
      head,
      gap: false,
      snapshotRequired: afterSequence > head
    };
  }
}

function shouldFinalizeCancel(status: string, noInFlight: boolean): boolean {
  return status === 'canceling' && noInFlight;
}
