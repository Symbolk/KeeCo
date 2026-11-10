import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import { encodeExperienceJson, isValidExperience } from './experience.js';
import type {
  ConversionAuditEntry,
  ConversionAuditWriter,
  ConversionStore,
  ConversionTransactor,
  ConversionTx
} from './ports.js';
import {
  ConversionError,
  type ConversionEvent,
  type ConversionJob,
  type EventKind,
  type ExperienceSnapshot,
  type JobStatus,
  type TargetKind
} from './types.js';

/**
 * PostgreSQL Conversion persistence, ported from the legacy Go
 * `capabilityconversion/repository/postgres/store.go` against the candidate
 * schema docs/verification/P21e-schema.sql (legacy 0301/0302/0314/0316/0321/
 * 0323/0366 columns plus this port's recovery-lease columns). All statements
 * are constant, parameterized SQL; the pool's search_path resolves the
 * unqualified table names into the configured schema.
 */

interface JobRow extends QueryResultRow {
  tenant_id: string;
  id: string;
  owner_user_id: string;
  target_kind: string;
  prompt: string;
  status: string;
  sandbox_id: string;
  service_name: string;
  task_id: string;
  run_id: string;
  agent_id: string;
  collaboration_id: string;
  grant_id: string;
  route: string;
  reason_code: string;
  policy_revision_id: string;
  policy_digest: string;
  agent_slot_binding_ref: string;
  authoring_plugin_key: string;
  external_task_id: string;
  external_queue_id: string;
  external_run_id: string;
  external_trace_id: string;
  result_text: string;
  product_id: string;
  product_name: string;
  product_revision: string;
  write_receipt_operation_id: string;
  write_receipt_idempotency_key: string;
  write_receipt_digest: string;
  write_receipt_occurred_at: Date | null;
  last_error: string;
  idempotency_key: string;
  created_at: Date;
  updated_at: Date;
  experience_snapshot: unknown;
  lease_owner: string;
  lease_until: Date | null;
}

interface EventRow extends QueryResultRow {
  job_id?: string;
  seq: string;
  event_kind: string;
  run_id: string;
  task_id: string;
  agent_id: string;
  text: string;
  tool_name: string;
  file_path: string;
  terminal: boolean;
  occurred_at: Date;
}

const JOB_COLUMNS = `tenant_id, id, owner_user_id, target_kind, prompt, status,
  sandbox_id, service_name, task_id, run_id, agent_id, collaboration_id, grant_id,
  route, reason_code, policy_revision_id, policy_digest, agent_slot_binding_ref,
  authoring_plugin_key, external_task_id, external_queue_id, external_run_id, external_trace_id,
  result_text, product_id, product_name, product_revision,
  write_receipt_operation_id, write_receipt_idempotency_key, write_receipt_digest, write_receipt_occurred_at,
  last_error, idempotency_key, created_at, updated_at, experience_snapshot, lease_owner, lease_until`;

const INSERT_JOB_SQL = `
  INSERT INTO capability_conversion_jobs (
    tenant_id, id, owner_user_id, target_kind, prompt, status,
    sandbox_id, service_name, task_id, run_id, agent_id, collaboration_id, grant_id,
    route, reason_code, policy_revision_id, policy_digest, agent_slot_binding_ref,
    authoring_plugin_key, external_task_id, external_queue_id, external_run_id, external_trace_id,
    result_text, product_id, product_name, product_revision,
    write_receipt_operation_id, write_receipt_idempotency_key, write_receipt_digest, write_receipt_occurred_at,
    last_error, idempotency_key, created_at, updated_at, experience_snapshot, lease_owner, lease_until
  ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,
            $25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36,$37,$38)`;

const UPDATE_JOB_SQL = `
  UPDATE capability_conversion_jobs SET
    status = $3, sandbox_id = $4, service_name = $5, task_id = $6, run_id = $7, agent_id = $8,
    collaboration_id = $9, grant_id = $10, route = $11, reason_code = $12, policy_revision_id = $13,
    policy_digest = $14, agent_slot_binding_ref = $15, authoring_plugin_key = $16,
    external_task_id = $17, external_queue_id = $18, external_run_id = $19, external_trace_id = $20,
    result_text = $21, product_id = $22, product_name = $23,
    product_revision = $24, write_receipt_operation_id = $25, write_receipt_idempotency_key = $26,
    write_receipt_digest = $27, write_receipt_occurred_at = $28, last_error = $29, updated_at = $30,
    lease_owner = $31, lease_until = $32
  WHERE tenant_id = $1 AND id = $2`;

const DELETE_EVENTS_SQL = `
  DELETE FROM capability_conversion_events WHERE tenant_id = $1 AND job_id = $2`;

const INSERT_EVENT_SQL = `
  INSERT INTO capability_conversion_events (
    tenant_id, job_id, seq, event_kind, run_id, task_id, agent_id,
    text, tool_name, file_path, terminal, occurred_at
  ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`;

const LIST_EVENTS_SQL = `
  SELECT seq, event_kind, run_id, task_id, agent_id, text, tool_name, file_path, terminal, occurred_at
  FROM capability_conversion_events
  WHERE tenant_id = $1 AND job_id = $2
  ORDER BY seq ASC`;

const LIST_EVENTS_BY_JOBS_SQL = `
  SELECT job_id, seq, event_kind, run_id, task_id, agent_id, text, tool_name, file_path, terminal, occurred_at
  FROM capability_conversion_events
  WHERE tenant_id = $1 AND job_id = ANY($2)
  ORDER BY job_id, seq ASC`;

/** Atomic lease claim: a row is claimable only while its lease is absent or
 * expired; FOR UPDATE SKIP LOCKED in the candidate subquery keeps concurrent
 * sweeps off the same rows (the classic queue pattern). */
const CLAIM_ACTIVE_JOBS_SQL = `
  UPDATE capability_conversion_jobs AS j
  SET lease_owner = $1, lease_until = $3
  FROM (
    SELECT tenant_id, id FROM capability_conversion_jobs
    WHERE status IN ('queued','admitted','running','waiting_product','waiting_approval','cancelling')
      AND (lease_owner = '' OR lease_until IS NULL OR lease_until <= $2)
    ORDER BY created_at ASC
    LIMIT $4
    FOR UPDATE SKIP LOCKED
  ) AS candidates
  WHERE j.tenant_id = candidates.tenant_id AND j.id = candidates.id
  RETURNING ${JOB_COLUMNS.split(',')
    .map((column) => `j.${column.trim()}`)
    .join(', ')}`;

const RELEASE_LEASE_SQL = `
  UPDATE capability_conversion_jobs
  SET lease_owner = '', lease_until = NULL
  WHERE tenant_id = $1 AND id = $2 AND lease_owner = $3`;

function mapUniqueViolation(error: unknown): never {
  if (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === '23505'
  ) {
    throw new ConversionError(
      'conflict',
      'conversion_idempotency_conflict',
      '转化幂等键已绑定其他请求。'
    );
  }
  throw error;
}

function scanExperience(raw: unknown): ExperienceSnapshot | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object') {
    throw new ConversionError('internal', 'conversion_job_write', 'stored experience is corrupt');
  }
  const stored = raw as Record<string, unknown>;
  const acceptance = (stored.acceptance ?? {}) as Record<string, unknown>;
  const goals = Array.isArray(stored.goals) ? stored.goals : [];
  const snapshot: ExperienceSnapshot = {
    version: Number(stored.version),
    id: String(stored.id ?? ''),
    digest: String(stored.digest ?? ''),
    tenantId: String(stored.tenantId ?? ''),
    ownerUserId: String(stored.ownerUserId ?? ''),
    matterId: String(stored.matterId ?? ''),
    rowVersion: Number(stored.rowVersion),
    factRevision: Number(stored.factRevision),
    title: String(stored.title ?? ''),
    description: String(stored.description ?? ''),
    memory: String(stored.memory ?? ''),
    memoryRevision: Number(stored.memoryRevision),
    goals: goals.map((goal) => {
      const entry = goal as Record<string, unknown>;
      return {
        goalId: String(entry.goalId ?? ''),
        runId: String(entry.runId ?? ''),
        checkpointVersion: Number(entry.checkpointVersion),
        goalRevision: Number(entry.goalRevision),
        goalDigest: String(entry.goalDigest ?? ''),
        bindingId: String(entry.bindingId ?? ''),
        bindingRevision: Number(entry.bindingRevision),
        bindingDigest: String(entry.bindingDigest ?? ''),
        criteria: Array.isArray(entry.criteria) ? entry.criteria.map(String) : []
      };
    }),
    acceptance: {
      eventId: String(acceptance.eventId ?? ''),
      sequence: Number(acceptance.sequence),
      actorId: String(acceptance.actorId ?? ''),
      occurredAt: new Date(String(acceptance.occurredAt ?? '')),
      summary: String(acceptance.summary ?? ''),
      evidenceRefs: Array.isArray(acceptance.evidenceRefs)
        ? acceptance.evidenceRefs.map(String)
        : []
    }
  };
  if (!isValidExperience(snapshot)) {
    throw new ConversionError('internal', 'conversion_job_write', 'stored experience is corrupt');
  }
  return snapshot;
}

function scanJob(row: JobRow, events: ConversionEvent[] = []): ConversionJob {
  return {
    tenantId: row.tenant_id,
    id: row.id,
    ownerUserId: row.owner_user_id,
    targetKind: row.target_kind as TargetKind,
    prompt: row.prompt,
    status: row.status as JobStatus,
    sandboxId: row.sandbox_id,
    serviceName: row.service_name,
    taskId: row.task_id,
    runId: row.run_id,
    agentId: row.agent_id,
    collaborationId: row.collaboration_id,
    grantId: row.grant_id,
    route: row.route as ConversionJob['route'],
    reasonCode: row.reason_code,
    policyRevisionId: row.policy_revision_id,
    policyDigest: row.policy_digest,
    agentSlotBindingRef: row.agent_slot_binding_ref,
    authoringPluginKey: row.authoring_plugin_key,
    externalExecution: {
      taskId: row.external_task_id,
      queueId: row.external_queue_id,
      runId: row.external_run_id,
      traceId: row.external_trace_id
    },
    resultText: row.result_text,
    productId: row.product_id,
    productName: row.product_name,
    productRevision: row.product_revision,
    writeReceipt: {
      tenantId: row.tenant_id,
      operationId: row.write_receipt_operation_id,
      idempotencyKey: row.write_receipt_idempotency_key,
      definitionDigest: row.write_receipt_digest,
      occurredAt: row.write_receipt_occurred_at
    },
    lastError: row.last_error,
    idempotencyKey: row.idempotency_key,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    experience: scanExperience(row.experience_snapshot),
    events,
    leaseOwner: row.lease_owner,
    leaseUntil: row.lease_until
  };
}

function scanEvent(row: EventRow): ConversionEvent {
  return {
    kind: row.event_kind as EventKind,
    seq: Number(row.seq),
    occurredAt: row.occurred_at,
    runId: row.run_id,
    taskId: row.task_id,
    agentId: row.agent_id,
    text: row.text,
    toolName: row.tool_name,
    filePath: row.file_path,
    terminal: row.terminal
  };
}

function jobValues(job: ConversionJob): unknown[] {
  return [
    job.tenantId,
    job.id,
    job.ownerUserId,
    job.targetKind,
    job.prompt,
    job.status,
    job.sandboxId,
    job.serviceName,
    job.taskId,
    job.runId,
    job.agentId,
    job.collaborationId,
    job.grantId,
    job.route,
    job.reasonCode,
    job.policyRevisionId,
    job.policyDigest,
    job.agentSlotBindingRef,
    job.authoringPluginKey,
    job.externalExecution.taskId,
    job.externalExecution.queueId,
    job.externalExecution.runId,
    job.externalExecution.traceId,
    job.resultText,
    job.productId,
    job.productName,
    job.productRevision,
    job.writeReceipt.operationId,
    job.writeReceipt.idempotencyKey,
    job.writeReceipt.definitionDigest,
    job.writeReceipt.occurredAt,
    job.lastError,
    job.idempotencyKey,
    job.createdAt,
    job.updatedAt,
    marshalExperience(job.experience),
    job.leaseOwner,
    job.leaseUntil
  ];
}

/** The jsonb column stores the versioned camelCase representation (legacy
 * storedExperience tags); the seal is re-verified before any write. */
function marshalExperience(snapshot: ExperienceSnapshot | null): string | null {
  if (snapshot === null) return null;
  if (!isValidExperience(snapshot)) {
    throw new ConversionError('internal', 'conversion_job_write', 'invalid experience snapshot');
  }
  return encodeExperienceJson(snapshot, 'camel');
}

export interface PgConversionTx extends ConversionTx {
  readonly client: PoolClient;
}

interface Executor {
  query<R extends QueryResultRow>(sql: string, values: readonly unknown[]): Promise<QueryResult<R>>;
}

export class PgConversionStore implements ConversionStore {
  constructor(private readonly pool: Pool) {}

  private executor(tx?: ConversionTx): Executor {
    if (tx === undefined) return this.pool;
    if (!('client' in tx))
      throw new Error('foreign transaction handle passed to PgConversionStore');
    return (tx as PgConversionTx).client;
  }

  async insertJob(job: ConversionJob, tx?: ConversionTx): Promise<void> {
    await this.executor(tx).query(INSERT_JOB_SQL, jobValues(job)).catch(mapUniqueViolation);
  }

  async getJob(tenantId: string, id: string, tx?: ConversionTx): Promise<ConversionJob> {
    const result = await this.executor(tx).query<JobRow>(
      `SELECT ${JOB_COLUMNS} FROM capability_conversion_jobs WHERE tenant_id = $1 AND id = $2`,
      [tenantId, id]
    );
    const row = result.rows[0];
    if (!row) throw notFound();
    return scanJob(row, await this.listEvents(tenantId, id, tx));
  }

  async getJobByIdempotencyKey(
    tenantId: string,
    ownerUserId: string,
    key: string,
    tx?: ConversionTx
  ): Promise<ConversionJob> {
    const trimmed = key.trim();
    if (trimmed === '') throw notFound();
    const result = await this.executor(tx).query<JobRow>(
      `SELECT ${JOB_COLUMNS} FROM capability_conversion_jobs
       WHERE tenant_id = $1 AND owner_user_id = $2 AND idempotency_key = $3 AND idempotency_key <> ''`,
      [tenantId, ownerUserId, trimmed]
    );
    const row = result.rows[0];
    if (!row) throw notFound();
    return scanJob(row, await this.listEvents(tenantId, row.id, tx));
  }

  async listJobs(
    tenantId: string,
    ownerUserId: string,
    limit: number,
    tx?: ConversionTx
  ): Promise<ConversionJob[]> {
    const result = await this.executor(tx).query<JobRow>(
      `SELECT ${JOB_COLUMNS} FROM capability_conversion_jobs
       WHERE tenant_id = $1 AND owner_user_id = $2
       ORDER BY created_at DESC
       LIMIT $3`,
      [tenantId, ownerUserId, limit]
    );
    const jobs = result.rows.map((row) => scanJob(row, []));
    if (jobs.length === 0) return jobs;
    const events = await this.executor(tx).query<EventRow>(LIST_EVENTS_BY_JOBS_SQL, [
      tenantId,
      jobs.map((job) => job.id)
    ]);
    const byJob = new Map<string, ConversionEvent[]>();
    for (const job of jobs) byJob.set(job.id, []);
    for (const row of events.rows) {
      const list = byJob.get(row.job_id ?? '');
      if (list) list.push(scanEvent(row));
    }
    for (const job of jobs) job.events = byJob.get(job.id) ?? [];
    return jobs;
  }

  async updateJob(job: ConversionJob, tx?: ConversionTx): Promise<void> {
    const values = jobValues(job);
    // UPDATE drops prompt/target_kind/idempotency_key/created_at/experience
    // from the writable set (legacy updateJobSQL) and moves lease columns in:
    // tenant, id, status, cols 6..31, updated_at, lease_owner, lease_until.
    const updateValues = [
      values[0],
      values[1],
      values[5],
      ...values.slice(6, 32),
      values[34],
      values[36],
      values[37]
    ];
    await this.executor(tx).query(UPDATE_JOB_SQL, updateValues);
  }

  async replaceEvents(
    tenantId: string,
    jobId: string,
    events: ConversionEvent[],
    tx?: ConversionTx
  ): Promise<void> {
    const executor = this.executor(tx);
    await executor.query(DELETE_EVENTS_SQL, [tenantId, jobId]);
    for (const event of events) {
      await executor.query(INSERT_EVENT_SQL, [
        tenantId,
        jobId,
        event.seq,
        event.kind,
        event.runId,
        event.taskId,
        event.agentId,
        event.text,
        event.toolName,
        event.filePath,
        event.terminal,
        event.occurredAt
      ]);
    }
  }

  async claimActiveJobs(
    leaseOwner: string,
    now: Date,
    leaseUntil: Date,
    limit: number
  ): Promise<ConversionJob[]> {
    const result = await this.pool.query<JobRow>(CLAIM_ACTIVE_JOBS_SQL, [
      leaseOwner,
      now,
      leaseUntil,
      limit
    ]);
    return result.rows.map((row) => scanJob(row, []));
  }

  async releaseLease(tenantId: string, id: string, leaseOwner: string): Promise<void> {
    await this.pool.query(RELEASE_LEASE_SQL, [tenantId, id, leaseOwner]);
  }

  private async listEvents(
    tenantId: string,
    jobId: string,
    tx?: ConversionTx
  ): Promise<ConversionEvent[]> {
    const result = await this.executor(tx).query<EventRow>(LIST_EVENTS_SQL, [tenantId, jobId]);
    return result.rows.map(scanEvent);
  }
}

const notFound = (): ConversionError =>
  new ConversionError('not_found', 'conversion_job_not_found', '转化任务不存在。');

export class PgConversionTransactor implements ConversionTransactor {
  constructor(private readonly pool: Pool) {}

  async within<T>(work: (tx: ConversionTx) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work({ conversionTx: 'conversion-tx', client } as PgConversionTx);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Connection is being discarded; the original failure is the answer.
      }
      throw error;
    } finally {
      client.release();
    }
  }
}

/**
 * Persistent, transactional audit log: every record inserts on the same
 * client as the domain mutation, so a rolled-back mutation leaves no success
 * audit. Monitor stays a diagnostics surface and never feeds this.
 */
export class PgConversionAuditWriter implements ConversionAuditWriter {
  constructor(private readonly pool: Pool) {}

  async record(entry: ConversionAuditEntry, tx?: ConversionTx): Promise<void> {
    const executor: Executor =
      tx !== undefined && 'client' in tx ? (tx as PgConversionTx).client : this.pool;
    await executor.query(
      `INSERT INTO capability_conversion_audit_log
         (tenant_id, actor_user_id, action, resource_id, payload, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        entry.tenantId,
        entry.actorUserId,
        entry.action,
        entry.resourceId,
        JSON.stringify(entry.payload),
        entry.at
      ]
    );
  }
}
