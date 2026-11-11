import type { SqliteDatabase } from '@keeco/storage/local';
import type { AdminAuditQuery, AdminAuditRow, AdminAuditStore } from './admin-audit-store.js';

export class SqliteAdminAuditStore implements AdminAuditStore {
  constructor(private readonly database: SqliteDatabase) {}
  async list(query: AdminAuditQuery): Promise<AdminAuditRow[]> {
    const rows = (
      await this.database.query(
        `
      SELECT CAST(a.seq AS TEXT) AS id, a.tenant_id, nullif(trim(t.name),'') AS tenant_name,
        coalesce(a.actor_subject_id,a.actor_user_id) AS actor_id,
        (SELECT nullif(trim(u.email),'') FROM identity_users u WHERE u.tenant_id=a.tenant_id
          AND (u.id=a.actor_user_id OR (a.actor_kind='user' AND u.id=a.actor_subject_id)
            OR (a.actor_kind='account' AND EXISTS(SELECT 1 FROM identity_account_memberships m
              WHERE m.user_id=u.id AND m.account_id=a.actor_subject_id AND m.tenant_id=a.tenant_id
                AND m.status='linked'))) ORDER BY u.id LIMIT 1) AS actor_email,
        a.action,a.resource_type,a.resource_id,a.created_at,
        CASE WHEN a.action='enterprise_code.issue' THEN json_extract(a.payload,'$.expiresAt') END AS invite_expires_at
      FROM identity_audit_log a LEFT JOIN identity_tenants t ON t.id=a.tenant_id
      WHERE (?1 IS NULL OR a.tenant_id=?1) AND (?2 IS NULL OR CAST(a.seq AS TEXT)=?2)
        AND (?3 IS NULL OR a.action=?3) AND (?4 IS NULL OR a.resource_type=?4)
        AND (?5 IS NULL OR a.resource_id=?5)
      ORDER BY a.created_at DESC,a.seq DESC LIMIT ?6 OFFSET ?7`,
        [
          query.tenantId,
          query.id ?? null,
          query.action ?? null,
          query.resourceType ?? null,
          query.resourceId ?? null,
          query.limit,
          query.offset
        ]
      )
    ).rows;
    return rows.map((row) => ({
      id: String(row.id),
      tenant_id: String(row.tenant_id),
      tenant_name: row.tenant_name as string | null,
      actor_id: row.actor_id as string | null,
      actor_email: row.actor_email as string | null,
      action: String(row.action),
      resource_type: String(row.resource_type),
      resource_id: String(row.resource_id),
      created_at: new Date(String(row.created_at)),
      invite_expires_at: row.invite_expires_at as string | null
    }));
  }
}
