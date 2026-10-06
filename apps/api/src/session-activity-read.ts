import type { Pool } from 'pg';

/** Settlement is written only after call/plan/adoption projection. A terminal
 * mainline with no later ledger changes does not need its transcript replayed
 * on every page read or SSE heartbeat. Missing evidence always falls back to
 * the existing recovery path; this is not a time-based cache. */
export async function sessionActivityIsSettled(
  pool: Pool,
  tenantId: string,
  sessionId: string
): Promise<boolean> {
  const result = await pool.query<{ settled: boolean }>(
    `SELECT EXISTS (
      SELECT 1 FROM sessions s JOIN agent_runs r ON r.id=s.main_run_id
      JOIN session_events e ON e.session_id=s.id AND e.source_kind='run'
        AND e.source_id=r.id AND e.type='run.settled'
      WHERE s.tenant_id=$1 AND r.tenant_id=$1 AND s.id=$2 AND r.session_id=s.id
        AND r.status IN ('succeeded','failed','canceled')
        AND r.updated_at <= e.occurred_at
        AND NOT EXISTS (SELECT 1 FROM agent_calls c
          WHERE c.run_id=r.id AND c.updated_at > e.occurred_at)
        AND NOT EXISTS (SELECT 1 FROM agent_call_correlations c WHERE c.run_id=r.id
          AND (c.intent_recorded_at > e.occurred_at OR c.receipt_recorded_at > e.occurred_at))
    ) AS settled`,
    [tenantId, sessionId]
  );
  return result.rows[0]?.settled === true;
}
