import type { Pool } from 'pg';
import type { ChannelBindingUserReader, ChannelBindingAuditWriter } from '@keeco/identity';
type Database = Pick<Pool, 'query'>;
export function createPgChannelBindingUserReader(pool: Database | null): ChannelBindingUserReader {
  return {
    credentialById: async (tenantId, userId) => {
      if (!pool) return null;
      const result = await pool.query(
        'SELECT id, tenant_id, status FROM identity_users WHERE id = $1 AND tenant_id = $2',
        [userId, tenantId]
      );
      const row = result.rows[0];
      return row === undefined
        ? null
        : {
            userId: String(row['id']),
            tenantId: String(row['tenant_id']),
            status: String(row['status'])
          };
    }
  };
}
/** Binding audits remain best-effort at the service boundary, outside its transaction. */
export function createPgChannelBindingAuditWriter(pool: Database): ChannelBindingAuditWriter {
  return {
    record: async (entry) => {
      await pool.query(
        `INSERT INTO identity_audit_log
   (tenant_id, actor_user_id, action, resource_type, resource_id, payload, created_at)
   VALUES ($1, $2, $3, $4, $5, $6, now())`,
        [
          entry.tenantId ?? '',
          entry.actorUserId ?? '',
          entry.action,
          entry.resourceType,
          entry.resourceId,
          JSON.stringify(entry.payload)
        ]
      );
    }
  };
}
