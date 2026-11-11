import type { Pool } from 'pg';
import type { AdminAuditQuery, AdminAuditRow, AdminAuditStore } from './admin-audit-store.js';
export class PgAdminAuditStore implements AdminAuditStore {
  constructor(private readonly pool: Pool) {}
  async list(query: AdminAuditQuery) {
    return (
      await this.pool.query<AdminAuditRow>(
        `SELECT a.id::text, a.tenant_id, NULLIF(btrim(t.name), '') AS tenant_name,
             coalesce(a.actor_subject_id, a.actor_user_id) AS actor_id,
             NULLIF(btrim(actor.email), '') AS actor_email,
             a.action, a.resource_type, a.resource_id, a.created_at,
             CASE
               WHEN a.action = 'enterprise_code.issue' THEN a.payload->>'expiresAt'
             END AS invite_expires_at
           FROM identity_audit_log a
           LEFT JOIN identity_tenants t ON t.id = a.tenant_id
           LEFT JOIN LATERAL (
             SELECT u.email
             FROM identity_users u
             WHERE u.tenant_id = a.tenant_id
               AND (
                 u.id = a.actor_user_id
                 OR (a.actor_kind = 'user' AND u.id = a.actor_subject_id)
                 OR (
                   a.actor_kind = 'account'
                   AND EXISTS (
                     SELECT 1 FROM identity_account_memberships m
                     WHERE m.user_id = u.id
                       AND m.account_id = a.actor_subject_id
                       AND m.tenant_id = a.tenant_id
                       AND m.status = 'linked'
                   )
                 )
               )
             ORDER BY u.id
             LIMIT 1
           ) actor ON true
           WHERE ($1::text IS NULL OR a.tenant_id = $1)
             AND ($2::text IS NULL OR a.id::text = $2)
             AND ($3::text IS NULL OR a.action = $3)
             AND ($4::text IS NULL OR a.resource_type = $4)
             AND ($5::text IS NULL OR a.resource_id = $5)
           ORDER BY a.created_at DESC, a.id DESC
           LIMIT $6 OFFSET $7`,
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
  }
}
