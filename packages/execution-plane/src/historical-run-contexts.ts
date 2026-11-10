import type { Pool } from 'pg';
import type { AgentMemoryContexts } from '@keeco/plugins/builtin/memory';

/** Minimal read boundary for pre-Session memory references. The archive is
 * immutable; aliases and the memory owner still enforce current authorization. */
export class PgHistoricalRunContexts {
  constructor(private readonly pool: Pool) {}
  get memoryContexts(): AgentMemoryContexts {
    return {
      getOuterRun: async (id) => {
        const result = await this.pool.query(
          `SELECT r.tenant_id,r.record->>'workspace_id' AS workspace_id,
         r.record->'principal' AS principal,a.session_id
         FROM retired_product_records r JOIN session_aliases a
         ON a.tenant_id=r.tenant_id AND a.source_kind='collaboration'
         AND a.source_id=r.record->>'collaboration_id'
         WHERE r.source_table='collaboration_runs' AND r.record->>'id'=$1`,
          [id]
        );
        const row = result.rows[0];
        return row
          ? {
              tenantId: row.tenant_id,
              workspaceId: row.workspace_id,
              principal: row.principal,
              collaborationId: row.session_id
            }
          : null;
      }
    };
  }
}
