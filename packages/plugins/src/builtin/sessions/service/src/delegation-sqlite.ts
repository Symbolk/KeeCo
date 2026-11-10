/**
 * Desktop-lite (single SQLite owner) delegation store — the same
 * SessionDelegationStore contract as the PG twin inside PgSessionStore and
 * the in-memory twin. EC-06a durable substrate: the personal-local
 * composition can finally wire SessionDelegation/SessionDelegationPump over
 * persisted session_delegations / session_delegation_resources /
 * session_questions rows instead of falling back to memory (a crashed host
 * would otherwise forget every pending join, claim and unanswered question).
 *
 * DDL authority: A03's SqliteSessionStore.initialize (sessions domain v2).
 * This file never re-declares those tables — initialize() probes their
 * existence and fails closed when the migration has not run, because a
 * missing durable fact must never degrade into an in-memory lie.
 *
 * Concurrency: SQLite has no interactive transactions, so every multi-step
 * mutation serializes on `session:<tenant>:<id>` — the SAME coordinate key
 * the session/admission/resource adapters use — and commits its writes as
 * one transaction batch. `coordinate` is not reentrant; no method here calls
 * another coordinated method under its own lock.
 *
 * Statement-for-statement PG parity notes:
 * - createDelegation: identity replay/conflict, cumulative parent cap,
 *   exclusive resource claims (release-then-reclaim upsert) in one batch.
 * - scanSessionsWithActiveDelegations: `keeco_owns_execution(d.execution_scope)`
 *   becomes `d.execution_scope IS NULL` — the single local owner owns exactly
 *   the NULL scope (PG's DEFAULT keeco_execution_scope() writes NULL on an
 *   unset node). A delegation stamped with a REMOTE scope is skipped here;
 *   the target-side inbox owns its dispatch (EC-06a seam). The sessions table
 *   has no execution_scope column on SQLite — every local session row is
 *   local by construction, so the PG session-side filter is vacuous here.
 * - settleDelegation mirrors the PG divergence from the memory twin: a row
 *   already terminal returns the RECORD (not null), so a concurrent second
 *   settlement still appends the idempotent settled event.
 * - answerQuestions re-checks membership live inside the lock (a stale HTTP
 *   permission check can never authorize the write).
 * - refuseQuestionFollowUp closes the question AND appends the evidence event
 *   with the session's next_event_seq allocation in ONE transaction.
 */

import type { AppendEventInput, SessionTenantScope } from './ports.js';
import { roleAllows, SessionError, type PrincipalType, type SessionMemberRole } from './domain.js';
import {
  DELEGATION_READ_LIMIT_CAP,
  questionOffersOption,
  sameDelegationIntent
} from './delegation.js';
import type {
  CreateDelegationInput,
  CreateDelegationOutcome,
  DelegationSettlement,
  DelegationState,
  DelegationKind,
  DelegationRecoveryCapability,
  DelegationResultSchema,
  DelegationContext,
  SessionDelegationRecord,
  SessionDelegationStore,
  SessionQuestionRecord
} from './delegation.js';
import type { SessionSqlStatement, SessionSqlValue, SessionSqliteDatabase } from './sqlite.js';

// ---- Row helpers ----------------------------------------------------------------

type Row = Record<string, SessionSqlValue>;
const num = (value: SessionSqlValue | undefined): number =>
  value === null || value === undefined ? 0 : Number(value);
const text = (value: SessionSqlValue | undefined): string => String(value ?? '');
const time = (value: SessionSqlValue | undefined): Date => new Date(Number(value ?? 0));
const json = (value: SessionSqlValue | undefined): unknown => {
  if (value === null || value === undefined || value === '') return null;
  return JSON.parse(String(value)) as unknown;
};

function mapDelegationRow(row: Row): SessionDelegationRecord {
  return {
    id: text(row['id']),
    sessionId: text(row['session_id']),
    tenantId: text(row['tenant_id']),
    parentRunId: text(row['parent_run_id']),
    childRunId: row['child_run_id'] === null ? null : text(row['child_run_id']),
    kind: text(row['kind']) as DelegationKind,
    taskPrompt: text(row['task_prompt']),
    resultSchema: json(row['result_schema']) as DelegationResultSchema,
    context: json(row['context']) as DelegationContext,
    recoveryCapability:
      row['recovery_capability'] === null
        ? null
        : (text(row['recovery_capability']) as DelegationRecoveryCapability),
    depth: num(row['depth']),
    resourceKeys: (json(row['resource_keys']) as string[]) ?? [],
    waitFor: (json(row['wait_for']) as string[]) ?? [],
    state: text(row['state']) as DelegationState,
    result: json(row['result']),
    resultDigest: row['result_digest'] === null ? null : text(row['result_digest']),
    resultValid:
      row['result_valid'] === null || row['result_valid'] === undefined
        ? null
        : num(row['result_valid']) === 1,
    failure: (json(row['failure']) as SessionDelegationRecord['failure']) ?? null,
    createdByType: text(row['created_by_type']) as SessionDelegationRecord['createdByType'],
    createdById: text(row['created_by_id']),
    authorityCeiling: json(row['authority_ceiling']),
    executionScope: row['execution_scope'] == null ? null : text(row['execution_scope']),
    createdAt: time(row['created_at']),
    updatedAt: time(row['updated_at'])
  };
}

function mapQuestionRow(row: Row): SessionQuestionRecord {
  return {
    tenantId: text(row['tenant_id']),
    sessionId: text(row['session_id']),
    questionId: text(row['question_id']),
    sourceKey: row['source_key'] === null ? null : text(row['source_key']),
    responseMode: (text(row['response_mode']) || 'continue') as 'continue' | 'respond',
    question: text(row['question']),
    options: (json(row['options']) as SessionQuestionRecord['options']) ?? null,
    blocking: text(row['blocking']) as SessionQuestionRecord['blocking'],
    askedByRun: row['asked_by_run'] === null ? null : text(row['asked_by_run']),
    sourceInputSeq:
      row['source_input_seq'] === null || row['source_input_seq'] === undefined
        ? null
        : num(row['source_input_seq']),
    waitingDelegationIds: (json(row['waiting_delegation_ids']) as string[]) ?? [],
    status: text(row['status']) as SessionQuestionRecord['status'],
    answer: json(row['answer']),
    answeredByType:
      row['answered_by_type'] === null
        ? null
        : (text(row['answered_by_type']) as SessionQuestionRecord['answeredByType']),
    answeredById: row['answered_by_id'] === null ? null : text(row['answered_by_id']),
    answeredAt: row['answered_at'] === null ? null : time(row['answered_at']),
    followUpInputId: row['follow_up_input_id'] === null ? null : text(row['follow_up_input_id']),
    followUpRequested: num(row['follow_up_requested']) === 1,
    answerEffectsPending: num(row['answer_effects_pending']) === 1,
    answerRecoveryAfter:
      row['answer_recovery_after'] === null ? null : time(row['answer_recovery_after']),
    createdAt: time(row['created_at'])
  };
}

const TERMINAL_DELEGATION_STATES: ReadonlySet<string> = new Set(['settled', 'failed', 'canceled']);

/**
 * Boot-time fail-closed signal (NOT a SessionError: the sessions-domain error
 * vocabulary is a closed union owned by domain.ts; this is a composition
 * prerequisite, not a session contract outcome).
 */
export class DelegationStoreUnavailableError extends Error {
  readonly code = 'delegation_store_unavailable';
  constructor(message: string) {
    super(message);
    this.name = 'DelegationStoreUnavailableError';
  }
}

// ---- Store ------------------------------------------------------------------------

export class SqliteSessionDelegationStore implements SessionDelegationStore {
  private readonly database: SessionSqliteDatabase;

  constructor(database: SessionSqliteDatabase) {
    this.database = database;
  }

  /** Fail closed when the sessions-domain v2 DDL has not been applied. */
  async initialize(): Promise<void> {
    const tables = (
      await this.database.query(
        `SELECT name FROM sqlite_master WHERE type='table'
         AND name IN ('session_delegations','session_delegation_resources','session_questions')`
      )
    ).rows.map((row) => text(row['name']));
    const missing = [
      'session_delegations',
      'session_delegation_resources',
      'session_questions'
    ].filter((name) => !tables.includes(name));
    if (missing.length)
      throw new DelegationStoreUnavailableError(
        `委托持久表未就绪（${missing.join(', ')}）：需先应用 sessions 域 v2 迁移。`
      );
  }

  private lockKey(tenantId: string, sessionId: string): string {
    return `session:${tenantId}:${sessionId}`;
  }

  // ---- Delegations -----------------------------------------------------------------

  async createDelegation(
    scope: SessionTenantScope,
    sessionId: string,
    input: CreateDelegationInput
  ): Promise<CreateDelegationOutcome> {
    return this.database.coordinate(this.lockKey(scope.tenantId, sessionId), async () => {
      const existing = (
        await this.database.query('SELECT * FROM session_delegations WHERE id = ?', [
          input.delegationId
        ])
      ).rows[0];
      if (existing) {
        const record = mapDelegationRow(existing);
        if (
          record.tenantId !== scope.tenantId ||
          record.sessionId !== sessionId ||
          !sameDelegationIntent(record, input)
        )
          throw new SessionError('delegation_identity_conflict', '委托凭据已用于其他内容。');
        return { outcome: 'replay' as const };
      }
      // Cumulative per-parent cap (the same ALL-rows count the PG twin takes;
      // the service pre-checks ACTIVE children before calling).
      if (input.maxChildren !== undefined) {
        const count = (
          await this.database.query(
            `SELECT count(*) AS count FROM session_delegations
             WHERE tenant_id=? AND session_id=? AND parent_run_id=?`,
            [scope.tenantId, sessionId, input.parentRunId]
          )
        ).rows[0];
        if (num(count?.['count']) >= input.maxChildren) return { outcome: 'max_children' as const };
      }
      for (const resourceKey of input.resourceKeys) {
        const held = (
          await this.database.query(
            `SELECT delegation_id FROM session_delegation_resources
             WHERE tenant_id=? AND session_id=? AND resource_key=? AND released_at IS NULL`,
            [scope.tenantId, sessionId, resourceKey]
          )
        ).rows[0];
        if (held)
          return {
            outcome: 'resource_conflict' as const,
            resourceKey,
            heldBy: text(held['delegation_id'])
          };
      }
      const now = input.now.getTime();
      const statements: SessionSqlStatement[] = [
        {
          sql: `INSERT INTO session_delegations
            (id, tenant_id, session_id, parent_run_id, child_run_id,
             kind, task_prompt, result_schema, context, recovery_capability, depth,
             resource_keys, wait_for, state, created_by_type, created_by_id,
             authority_ceiling, execution_scope, created_at, updated_at)
            VALUES (?,?,?,?,NULL,?,?,?,?,?,?,?,?, 'pending', ?,?,?,?,?,?)`,
          params: [
            input.delegationId,
            scope.tenantId,
            sessionId,
            input.parentRunId,
            input.kind,
            input.taskPrompt,
            JSON.stringify(input.resultSchema),
            JSON.stringify(input.context),
            input.recoveryCapability,
            input.depth,
            JSON.stringify([...input.resourceKeys]),
            JSON.stringify([...input.waitFor]),
            input.createdByType,
            input.createdById,
            JSON.stringify(input.authorityCeiling ?? null),
            input.executionScope ?? null,
            now,
            now
          ]
        }
      ];
      for (const resourceKey of input.resourceKeys) {
        statements.push({
          sql: `INSERT INTO session_delegation_resources
             (tenant_id, session_id, resource_key, delegation_id)
            VALUES (?,?,?,?)
            ON CONFLICT (tenant_id, session_id, resource_key) DO UPDATE
              SET delegation_id = excluded.delegation_id, released_at = NULL
              WHERE released_at IS NOT NULL`,
          params: [scope.tenantId, sessionId, resourceKey, input.delegationId]
        });
      }
      await this.database.transaction(statements);
      return { outcome: 'created' as const };
    });
  }

  async getDelegation(
    scope: SessionTenantScope,
    sessionId: string,
    delegationId: string
  ): Promise<SessionDelegationRecord | null> {
    const row = (
      await this.database.query(
        `SELECT * FROM session_delegations
         WHERE id=? AND tenant_id=? AND session_id=?`,
        [delegationId, scope.tenantId, sessionId]
      )
    ).rows[0];
    return row ? mapDelegationRow(row) : null;
  }

  async listDelegations(
    scope: SessionTenantScope,
    sessionId: string
  ): Promise<SessionDelegationRecord[]> {
    const rows = (
      await this.database.query(
        `SELECT * FROM session_delegations WHERE tenant_id=? AND session_id=?
         ORDER BY created_at ASC, id ASC`,
        [scope.tenantId, sessionId]
      )
    ).rows;
    return rows.map(mapDelegationRow);
  }

  // A05 read seam (二十三轮). One bound guard, shared by both list methods:
  // a negative LIMIT means "no limit" in SQLite, and an unbounded cross-
  // session tenant read is exactly what this seam must never become.
  private boundReadLimit(limit: number): number {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new TypeError(
        `delegation read limit must be a positive integer (got ${String(limit)})`
      );
    }
    return Math.min(limit, DELEGATION_READ_LIMIT_CAP);
  }

  async listOpenDelegations(
    scope: SessionTenantScope,
    limit: number
  ): Promise<readonly SessionDelegationRecord[]> {
    const rows = (
      await this.database.query(
        `SELECT * FROM session_delegations WHERE tenant_id=?
           AND state NOT IN ('settled', 'failed', 'canceled')
         ORDER BY updated_at DESC, created_at DESC, id DESC
         LIMIT ?`,
        [scope.tenantId, this.boundReadLimit(limit)]
      )
    ).rows;
    return rows.map(mapDelegationRow);
  }

  async listRecentDelegations(
    scope: SessionTenantScope,
    limit: number
  ): Promise<readonly SessionDelegationRecord[]> {
    const rows = (
      await this.database.query(
        `SELECT * FROM session_delegations WHERE tenant_id=?
         ORDER BY updated_at DESC, created_at DESC, id DESC
         LIMIT ?`,
        [scope.tenantId, this.boundReadLimit(limit)]
      )
    ).rows;
    return rows.map(mapDelegationRow);
  }

  async scanSessionsWithActiveDelegations(
    limit: number,
    afterSessionId?: string
  ): Promise<readonly { sessionId: string; tenantId: string }[]> {
    const rows = (
      await this.database.query(
        `SELECT DISTINCT d.session_id, d.tenant_id
         FROM session_delegations d
         JOIN sessions s ON s.id = d.session_id AND s.tenant_id = d.tenant_id
         WHERE d.execution_scope IS NULL AND s.lifecycle = 'open'
           AND d.state IN ('pending', 'dispatched')
           AND d.session_id > ?
         ORDER BY d.session_id
         LIMIT ?`,
        [afterSessionId ?? '', limit]
      )
    ).rows;
    return rows.map((row) => ({
      sessionId: text(row['session_id']),
      tenantId: text(row['tenant_id'])
    }));
  }

  async scanSessionsWithOutboundDelegations(
    limit: number,
    afterSessionId?: string
  ): Promise<readonly { sessionId: string; tenantId: string }[]> {
    // F-B: NO `JOIN sessions` and NO lifecycle filter — a closed parent
    // session's SENT orders still owe convergence (settleDelegation has no
    // lifecycle gate). Local rows carry NULL execution_scope on this twin, so
    // `IS NOT NULL` is exactly "sent to a remote target".
    const rows = (
      await this.database.query(
        `SELECT DISTINCT d.session_id, d.tenant_id
         FROM session_delegations d
         WHERE d.execution_scope IS NOT NULL
           AND d.state IN ('pending', 'dispatched')
           AND d.session_id > ?
         ORDER BY d.session_id
         LIMIT ?`,
        [afterSessionId ?? '', limit]
      )
    ).rows;
    return rows.map((row) => ({
      sessionId: text(row['session_id']),
      tenantId: text(row['tenant_id'])
    }));
  }

  async delegationOfChildRun(
    scope: SessionTenantScope,
    sessionId: string,
    childRunId: string
  ): Promise<SessionDelegationRecord | null> {
    const row = (
      await this.database.query(
        `SELECT * FROM session_delegations
         WHERE tenant_id=? AND session_id=? AND child_run_id=?`,
        [scope.tenantId, sessionId, childRunId]
      )
    ).rows[0];
    return row ? mapDelegationRow(row) : null;
  }

  async countActiveByParent(
    scope: SessionTenantScope,
    sessionId: string,
    parentRunId: string
  ): Promise<number> {
    const row = (
      await this.database.query(
        `SELECT count(*) AS count FROM session_delegations
         WHERE tenant_id=? AND session_id=? AND parent_run_id=?`,
        [scope.tenantId, sessionId, parentRunId]
      )
    ).rows[0];
    return num(row?.['count']);
  }

  async attachChildRun(
    scope: SessionTenantScope,
    sessionId: string,
    delegationId: string,
    childRunId: string,
    now: Date
  ): Promise<'attached' | 'already' | 'not_found'> {
    return this.database.coordinate(this.lockKey(scope.tenantId, sessionId), async () => {
      const updated = await this.database.query(
        `UPDATE session_delegations
         SET child_run_id=?, state='dispatched', updated_at=?
         WHERE id=? AND tenant_id=? AND session_id=?
           AND state NOT IN ('settled','failed','canceled')
           AND child_run_id IS NULL`,
        [childRunId, now.getTime(), delegationId, scope.tenantId, sessionId]
      );
      if (updated.changes === 1) return 'attached';
      const current = await this.getDelegation(scope, sessionId, delegationId);
      if (!current) return 'not_found';
      return current.childRunId === childRunId ? 'already' : 'not_found';
    });
  }

  async setDelegationState(
    scope: SessionTenantScope,
    sessionId: string,
    delegationId: string,
    state: DelegationState,
    now: Date
  ): Promise<SessionDelegationRecord | null> {
    await this.database.query(
      `UPDATE session_delegations SET state=?, updated_at=?
       WHERE id=? AND tenant_id=? AND session_id=?
         AND state NOT IN ('settled', 'failed', 'canceled')`,
      [state, now.getTime(), delegationId, scope.tenantId, sessionId]
    );
    return this.getDelegation(scope, sessionId, delegationId);
  }

  async settleDelegation(
    scope: SessionTenantScope,
    sessionId: string,
    delegationId: string,
    settlement: DelegationSettlement,
    now: Date
  ): Promise<SessionDelegationRecord | null> {
    return this.database.coordinate(this.lockKey(scope.tenantId, sessionId), async () => {
      const current = (
        await this.database.query(
          `SELECT * FROM session_delegations WHERE id=? AND tenant_id=? AND session_id=?`,
          [delegationId, scope.tenantId, sessionId]
        )
      ).rows[0];
      if (!current) return null;
      // PG parity: an already-terminal row returns the record (never null),
      // so a concurrent second settlement still converges its idempotent
      // event — only a missing row is null.
      if (TERMINAL_DELEGATION_STATES.has(text(current['state']))) return mapDelegationRow(current);
      const settled = settlement.status === 'settled';
      const statements: SessionSqlStatement[] = [
        {
          sql: `UPDATE session_delegations
            SET state=?, result=?, result_digest=?, result_valid=?, failure=?, updated_at=?
            WHERE id=? AND tenant_id=? AND session_id=?`,
          params: [
            settlement.status,
            settled ? JSON.stringify(settlement.result) : null,
            settled ? settlement.resultDigest : null,
            settled ? (settlement.resultValid ? 1 : 0) : null,
            settled ? null : JSON.stringify(settlement.failure),
            now.getTime(),
            delegationId,
            scope.tenantId,
            sessionId
          ]
        }
      ];
      // Abandoning the final waiter releases its question without fabricating
      // an answer; questions shared by a live sibling stay blocking.
      if (settlement.status === 'canceled' && settlement.failure.code === 'user_abandoned') {
        const asked = (
          await this.database.query(
            `SELECT * FROM session_questions WHERE tenant_id=? AND session_id=? AND status='asked'`,
            [scope.tenantId, sessionId]
          )
        ).rows.map(mapQuestionRow);
        if (asked.length) {
          const rows = (
            await this.database.query(
              `SELECT id, state FROM session_delegations WHERE tenant_id=? AND session_id=?`,
              [scope.tenantId, sessionId]
            )
          ).rows;
          const liveById = new Map(
            rows
              .map(
                (row) =>
                  [text(row['id']), TERMINAL_DELEGATION_STATES.has(text(row['state']))] as const
              )
              .filter(([, terminal]) => !terminal)
          );
          for (const question of asked) {
            if (!question.waitingDelegationIds.includes(delegationId)) continue;
            const liveWaiter = question.waitingDelegationIds.some(
              (id) => id !== delegationId && liveById.has(id)
            );
            if (!liveWaiter)
              statements.push({
                sql: `UPDATE session_questions SET blocking='none'
                      WHERE tenant_id=? AND session_id=? AND question_id=?`,
                params: [scope.tenantId, sessionId, question.questionId]
              });
          }
        }
      }
      // Terminal delegations hold no claims (R10 release-on-settle).
      statements.push({
        sql: `UPDATE session_delegation_resources SET released_at=?
              WHERE tenant_id=? AND session_id=? AND delegation_id=? AND released_at IS NULL`,
        params: [now.getTime(), scope.tenantId, sessionId, delegationId]
      });
      await this.database.transaction(statements);
      return this.getDelegation(scope, sessionId, delegationId);
    });
  }

  // ---- Questions --------------------------------------------------------------------

  async createQuestion(
    scope: SessionTenantScope,
    sessionId: string,
    input: {
      questionId: string;
      sourceKey?: string;
      responseMode?: 'continue' | 'respond';
      question: string;
      options: SessionQuestionRecord['options'];
      blocking: SessionQuestionRecord['blocking'];
      askedByRun: string | null;
      sourceInputSeq?: number | null;
      waitingDelegationIds: readonly string[];
      now: Date;
    }
  ): Promise<
    | { outcome: 'created'; record: SessionQuestionRecord }
    | { outcome: 'duplicate'; record: SessionQuestionRecord }
  > {
    return this.database.coordinate(this.lockKey(scope.tenantId, sessionId), async () => {
      let existing = (
        await this.database.query(
          `SELECT * FROM session_questions
           WHERE tenant_id=? AND session_id=? AND question_id=?`,
          [scope.tenantId, sessionId, input.questionId]
        )
      ).rows[0];
      if (!existing && input.sourceKey)
        existing = (
          await this.database.query(
            `SELECT * FROM session_questions
             WHERE tenant_id=? AND session_id=? AND source_key=?`,
            [scope.tenantId, sessionId, input.sourceKey]
          )
        ).rows[0];
      if (existing) return { outcome: 'duplicate' as const, record: mapQuestionRow(existing) };
      await this.database.transaction([
        {
          sql: `INSERT INTO session_questions
            (tenant_id, session_id, question_id, question, options, blocking, asked_by_run,
             waiting_delegation_ids, status, answer, created_at, source_input_seq, source_key,
             response_mode)
            VALUES (?,?,?,?,?,?,?,?,'asked',NULL,?,?,?,?)`,
          params: [
            scope.tenantId,
            sessionId,
            input.questionId,
            input.question,
            input.options === null ? null : JSON.stringify([...input.options]),
            input.blocking,
            input.askedByRun,
            JSON.stringify([...input.waitingDelegationIds]),
            input.now.getTime(),
            input.sourceInputSeq ?? null,
            input.sourceKey ?? null,
            input.responseMode ?? 'continue'
          ]
        }
      ]);
      const created = (
        await this.database.query(
          `SELECT * FROM session_questions
           WHERE tenant_id=? AND session_id=? AND question_id=?`,
          [scope.tenantId, sessionId, input.questionId]
        )
      ).rows[0];
      if (!created)
        throw new SessionError('question_not_found', `question ${input.questionId} disappeared`);
      return { outcome: 'created' as const, record: mapQuestionRow(created) };
    });
  }

  async getQuestion(
    scope: SessionTenantScope,
    sessionId: string,
    questionId: string
  ): Promise<SessionQuestionRecord | null> {
    const row = (
      await this.database.query(
        `SELECT * FROM session_questions
         WHERE tenant_id=? AND session_id=? AND question_id=?`,
        [scope.tenantId, sessionId, questionId]
      )
    ).rows[0];
    return row ? mapQuestionRow(row) : null;
  }

  async listQuestions(
    scope: SessionTenantScope,
    sessionId: string,
    options?: { status?: 'asked' | 'answered' }
  ): Promise<SessionQuestionRecord[]> {
    // No status filter when omitted (ask()'s sourceKey lookup scans both
    // statuses; the PG twin's `($3 IS NULL OR status=$3)` shape).
    const rows = options?.status
      ? (
          await this.database.query(
            `SELECT * FROM session_questions WHERE tenant_id=? AND session_id=? AND status=?
             ORDER BY created_at ASC, question_id ASC`,
            [scope.tenantId, sessionId, options.status]
          )
        ).rows
      : (
          await this.database.query(
            `SELECT * FROM session_questions WHERE tenant_id=? AND session_id=?
             ORDER BY created_at ASC, question_id ASC`,
            [scope.tenantId, sessionId]
          )
        ).rows;
    return rows.map(mapQuestionRow);
  }

  async answerQuestion(
    scope: SessionTenantScope,
    sessionId: string,
    questionId: string,
    answer: unknown,
    actor: { type: PrincipalType; id: string },
    now: Date,
    followUpRequested = true
  ): Promise<'answered' | 'replay' | 'answer_conflict' | 'not_found' | 'permission_denied'> {
    return this.answerQuestions(
      scope,
      sessionId,
      [{ questionId, answer }],
      actor,
      now,
      followUpRequested
    );
  }

  async answerQuestions(
    scope: SessionTenantScope,
    sessionId: string,
    answers: readonly { questionId: string; answer: unknown }[],
    actor: { type: PrincipalType; id: string },
    now: Date,
    followUpRequested = true
  ): Promise<'answered' | 'replay' | 'answer_conflict' | 'not_found' | 'permission_denied'> {
    return this.database.coordinate(this.lockKey(scope.tenantId, sessionId), async () => {
      const sessionRow = (
        await this.database.query(
          'SELECT lifecycle, next_input_seq FROM sessions WHERE id=? AND tenant_id=?',
          [sessionId, scope.tenantId]
        )
      ).rows[0];
      if (!sessionRow) return 'not_found' as const;
      const lifecycle = text(sessionRow['lifecycle']);
      const nextInputSeq = num(sessionRow['next_input_seq']);
      const membership = (
        await this.database.query(
          `SELECT role, history_grant, history_from_input_seq FROM session_memberships
           WHERE session_id=? AND tenant_id=? AND principal_type=? AND principal_id=? AND status='active'`,
          [sessionId, scope.tenantId, actor.type, actor.id]
        )
      ).rows[0];
      const role = membership ? (text(membership['role']) as SessionMemberRole) : null;
      const historyGrant = membership ? num(membership['history_grant']) === 1 : false;
      const historyFrom = membership?.['history_from_input_seq'];
      const updates: { questionId: string; answer: unknown }[] = [];
      for (const { questionId, answer } of answers) {
        const row = (
          await this.database.query(
            `SELECT * FROM session_questions
             WHERE tenant_id=? AND session_id=? AND question_id=?`,
            [scope.tenantId, sessionId, questionId]
          )
        ).rows[0];
        if (!row) return 'not_found' as const;
        const question = mapQuestionRow(row);
        if (
          !membership ||
          !role ||
          !roleAllows(role, 'interaction.respond') ||
          (!roleAllows(role, 'input.submit') && !questionOffersOption(question.options, answer)) ||
          (role !== 'owner' &&
            !historyGrant &&
            (question.sourceInputSeq == null ||
              question.sourceInputSeq < (historyFrom == null ? nextInputSeq : num(historyFrom)))) ||
          (question.status === 'asked' && lifecycle !== 'open')
        )
          return 'permission_denied' as const;
        if (question.status === 'answered') {
          const same =
            JSON.stringify(question.answer) === JSON.stringify(answer) ||
            (question.answer === null && answer === null);
          if (!same) return 'answer_conflict' as const;
          continue;
        }
        updates.push({ questionId, answer });
      }
      if (updates.length)
        await this.database.transaction(
          updates.map(({ questionId, answer }) => ({
            sql: `UPDATE session_questions
              SET status='answered', answer=?, answered_by_type=?, answered_by_id=?,
                  answered_at=?, follow_up_requested=?, answer_effects_pending=1,
                  answer_recovery_after=?
              WHERE tenant_id=? AND session_id=? AND question_id=?`,
            params: [
              JSON.stringify(answer),
              actor.type,
              actor.id,
              now.getTime(),
              followUpRequested ? 1 : 0,
              now.getTime(),
              scope.tenantId,
              sessionId,
              questionId
            ] as SessionSqlValue[]
          }))
        );
      return updates.length ? ('answered' as const) : ('replay' as const);
    });
  }

  async setFollowUpInput(
    scope: SessionTenantScope,
    sessionId: string,
    questionId: string,
    inputId: string
  ): Promise<void> {
    await this.database.query(
      `UPDATE session_questions SET follow_up_input_id=?
       WHERE tenant_id=? AND session_id=? AND question_id=? AND follow_up_input_id IS NULL`,
      [inputId, scope.tenantId, sessionId, questionId]
    );
  }

  async scanPendingQuestionEffects(
    limit: number,
    now: Date
  ): Promise<
    readonly {
      sessionId: string;
      tenantId: string;
      questionId: string;
    }[]
  > {
    const rows = (
      await this.database.query(
        `SELECT session_id, tenant_id, question_id FROM session_questions
         WHERE status='answered' AND answer_effects_pending=1
           AND (answer_recovery_after IS NULL OR answer_recovery_after <= ?)
         ORDER BY (answer_recovery_after IS NULL) DESC, answer_recovery_after ASC,
                  answered_at ASC, session_id ASC, question_id ASC
         LIMIT ?`,
        [now.getTime(), limit]
      )
    ).rows;
    return rows.map((row) => ({
      sessionId: text(row['session_id']),
      tenantId: text(row['tenant_id']),
      questionId: text(row['question_id'])
    }));
  }

  async refuseQuestionFollowUp(
    scope: SessionTenantScope,
    sessionId: string,
    questionId: string,
    event: AppendEventInput
  ): Promise<boolean> {
    return this.database.coordinate(this.lockKey(scope.tenantId, sessionId), async () => {
      const sessionRow = (
        await this.database.query(
          'SELECT next_event_seq FROM sessions WHERE id=? AND tenant_id=?',
          [sessionId, scope.tenantId]
        )
      ).rows[0];
      if (!sessionRow) return false;
      // Guard: only a still-pending, follow-up-requested, un-inputted answer.
      const guard = (
        await this.database.query(
          `SELECT 1 FROM session_questions q
           WHERE q.session_id=? AND q.tenant_id=? AND q.question_id=? AND q.status='answered'
             AND q.follow_up_requested=1 AND q.answer_effects_pending=1 AND q.follow_up_input_id IS NULL
             AND NOT EXISTS (SELECT 1 FROM session_inputs i
               WHERE i.session_id=q.session_id AND i.tenant_id=q.tenant_id
                 AND i.actor_type='service' AND i.actor_id='delegation'
                 AND json_extract(i.content, '$.questionId')=q.question_id)`,
          [sessionId, scope.tenantId, questionId]
        )
      ).rows[0];
      if (!guard) return false;
      const statements: SessionSqlStatement[] = [];
      const stored = (
        await this.database.query(
          'SELECT 1 FROM session_events WHERE session_id=? AND source_kind=? AND source_event_id=?',
          [sessionId, event.source.kind, event.source.eventId]
        )
      ).rows[0];
      if (!stored) {
        const seq = num(sessionRow['next_event_seq']);
        statements.push(
          {
            sql: 'UPDATE sessions SET next_event_seq=?,updated_at=? WHERE id=? AND tenant_id=?',
            params: [seq + 1, Date.now(), sessionId, scope.tenantId]
          },
          {
            sql: `INSERT INTO session_events
              (session_id,seq,event_id,schema_version,source_kind,source_id,source_event_id,
               actor_type,actor_id,type,item_id,audience,payload,occurred_at)
              VALUES (?,?,?,1,?,?,?,?,?,?,?,?,?,?)`,
            params: [
              sessionId,
              seq,
              event.eventId,
              event.source.kind,
              event.source.id,
              event.source.eventId,
              event.actor.type,
              event.actor.id,
              event.type,
              event.itemId ?? null,
              event.audience ?? 'members',
              JSON.stringify(event.payload ?? null),
              event.occurredAt.getTime()
            ]
          }
        );
      }
      statements.push({
        sql: `UPDATE session_questions
              SET follow_up_requested=0, answer_effects_pending=0, answer_recovery_after=NULL
              WHERE tenant_id=? AND session_id=? AND question_id=?`,
        params: [scope.tenantId, sessionId, questionId]
      });
      await this.database.transaction(statements);
      return true;
    });
  }

  async markQuestionEffects(
    scope: SessionTenantScope,
    sessionId: string,
    questionId: string,
    complete: boolean,
    retryAfter: Date | null
  ): Promise<void> {
    await this.database.query(
      `UPDATE session_questions
       SET answer_effects_pending=CASE WHEN ? THEN 0 ELSE 1 END, answer_recovery_after=?
       WHERE tenant_id=? AND session_id=? AND question_id=? AND status='answered' AND answer_effects_pending=1`,
      [
        complete ? 1 : 0,
        retryAfter === null ? null : retryAfter.getTime(),
        scope.tenantId,
        sessionId,
        questionId
      ]
    );
  }

  async countActiveResourceClaims(scope: SessionTenantScope, resourceKey: string): Promise<number> {
    // Exit facts (read-only, no coordinate needed): claims are released by
    // settleDelegation's coordinated batch, so an unreleased row means its
    // delegation is still non-terminal — work the exit plan must show.
    const result = await this.database.query(
      `SELECT count(*) AS count FROM session_delegation_resources
       WHERE tenant_id=? AND resource_key=? AND released_at IS NULL`,
      [scope.tenantId, resourceKey]
    );
    return num((result.rows[0] as Row)['count']);
  }
}
