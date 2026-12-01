/**
 * A2 real SessionRunBindingPort over the single-owner SQLite ledger — the
 * twin of PgSessionStore.bindSessionRun (pg.ts:1230-1319), statement for
 * statement: claim a previously unbound agent_run as a session's mainline
 * root/continuation or child, stamping a bind-time sessionContext snapshot
 * on first binding (a bound run's context is never rewritten).
 *
 * Concurrency: the CALLER (SqliteSessionStore.bindRun) already serializes
 * same-session binds on the session coordinate — this port must not re-enter
 * it (coordinate is not reentrant), so like the delegation twins it runs
 * read-then-mutate with the mutation as ONE guarded statement under the
 * single-writer transaction discipline. The `(session_id IS NULL OR
 * session_id = ?)` guard classifies a lost race from fresh state; the
 * one-live-root-per-session invariant is enforced BY THE INDEX
 * (agent_runs_one_live_root_per_session, the verbatim 0164 partial unique
 * index in agent-runtime v1) — a violation maps to live_root_exists exactly
 * as PG maps its isUniqueViolation. A destructive rebind of another
 * session's run is impossible: the guard refuses it (run_already_bound).
 */
import type {
  SessionRunBindingPort,
  SessionRunBindingRequest,
  SessionRunBindingResult
} from './sqlite.js';
import type { SessionSqlResult, SessionSqlValue, SessionSqliteDatabase } from './sqlite.js';

const num = (value: SessionSqlValue | undefined): number =>
  value === null || value === undefined ? 0 : Number(value);
const text = (value: SessionSqlValue | undefined): string => String(value ?? '');

// The storage taxonomy collapses SQLITE_CONSTRAINT into 'sqlite_query_failed'
// but preserves the native detail in .message (worker posts the raw driver
// message; workerError builds SqliteOwnerError(code, message)) — so the
// UNIQUE token in the message is the discriminator, and matching UNIQUE
// specifically keeps other constraint classes surfacing as errors instead
// of silently becoming live_root_exists.
const isUniqueFailure = (error: unknown): boolean =>
  error instanceof Error && error.message.includes('UNIQUE constraint failed');

export class SqliteRunBindingPort implements SessionRunBindingPort {
  constructor(private readonly database: SessionSqliteDatabase) {}

  async bindSessionRun(request: SessionRunBindingRequest): Promise<SessionRunBindingResult> {
    const run = (
      await this.database.query(
        `SELECT session_id, json_extract(input, '$.sessionContext') AS session_context
         FROM agent_runs WHERE id = ? AND tenant_id = ?`,
        [request.runId, request.tenantId]
      )
    ).rows[0];
    if (!run) return { outcome: 'run_not_found' };
    if (run['session_id'] != null && text(run['session_id']) !== request.sessionId) {
      return { outcome: 'run_already_bound', sessionId: text(run['session_id']) };
    }
    // Stamp only a previously-unbound run (pg.ts's stampContext): the digest
    // formula over an empty section list — what a projected lane authorizes
    // at the session's current input position — comes in on the request.
    // Replaying a binding also preserves its original execution fence.
    const stampContext =
      run['session_context'] == null ? JSON.stringify(request.bindContext) : null;
    try {
      if (num((await this.update(request, stampContext)).changes) === 1) {
        return { outcome: 'bound' };
      }
      // The guarded UPDATE lost a race (a run row is never deleted, so this
      // is a concurrent bind): classify from fresh state, and finish the
      // bind exactly once if the row is still claimable — recomputing the
      // stamp from the fresh context, never reusing the first read.
      const fresh = (
        await this.database.query(
          `SELECT session_id, json_extract(input, '$.sessionContext') AS session_context
           FROM agent_runs WHERE id = ? AND tenant_id = ?`,
          [request.runId, request.tenantId]
        )
      ).rows[0];
      if (!fresh) return { outcome: 'run_not_found' };
      if (fresh['session_id'] != null && text(fresh['session_id']) !== request.sessionId) {
        return { outcome: 'run_already_bound', sessionId: text(fresh['session_id']) };
      }
      const freshStamp =
        fresh['session_context'] == null ? JSON.stringify(request.bindContext) : null;
      return num((await this.update(request, freshStamp)).changes) === 1
        ? { outcome: 'bound' }
        : { outcome: 'run_not_found' };
    } catch (error) {
      if (isUniqueFailure(error)) return { outcome: 'live_root_exists' };
      throw error;
    }
  }

  private update(
    request: SessionRunBindingRequest,
    stampContext: string | null
  ): Promise<SessionSqlResult> {
    return this.database.query(
      `UPDATE agent_runs
       SET session_id = ?, run_role = ?, parent_run_id = ?, sealed_strategy = ?,
           session_stop_epoch = CASE WHEN session_id IS NULL THEN ? ELSE session_stop_epoch END,
           input = CASE WHEN ? IS NULL THEN input
                        ELSE json_set(input, '$.sessionContext', json(?)) END
       WHERE id = ? AND tenant_id = ? AND (session_id IS NULL OR session_id = ?)`,
      [
        request.sessionId,
        request.runRole,
        request.parentRunId,
        request.sealedStrategy,
        request.stopEpoch,
        stampContext,
        stampContext,
        request.runId,
        request.tenantId,
        request.sessionId
      ]
    );
  }
}
