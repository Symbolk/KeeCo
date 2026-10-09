import type { Pool } from 'pg';

/**
 * During the coordinated schema rename, current workspace code can run on
 * either schema generation. The only legacy table-name dependency lives here.
 * Resolve per operation so the cutover does not leave a stale cached relation.
 * Identifiers are a closed set; never interpolate caller-provided names.
 */
export async function feedbackTable(
  pool: Pool
): Promise<'feedback_records' | 'aaas_agent_requests'> {
  const result = await pool.query<{ current: string | null }>(
    "SELECT to_regclass('feedback_records')::text AS current"
  );
  return result.rows[0]?.current ? 'feedback_records' : 'aaas_agent_requests';
}
