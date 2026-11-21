import { newEntityId } from '@keeco/ids';
import type { Pool } from 'pg';

/** One durable child identity for a logical Session tool call across writer takeovers. */
export function pgDelegationCommand(pool: Pick<Pool, 'query'>) {
  return async (tenantId: string, sessionId: string, commandKey: string): Promise<string> => {
    const row = await pool.query<{ delegation_id: string }>(
      `INSERT INTO session_delegation_commands (tenant_id,session_id,command_key,delegation_id)
       VALUES($1,$2,$3,$4) ON CONFLICT(tenant_id,session_id,command_key) DO UPDATE
       SET command_key=EXCLUDED.command_key RETURNING delegation_id`,
      [tenantId, sessionId, commandKey, newEntityId()]
    );
    return row.rows[0]!.delegation_id;
  };
}
