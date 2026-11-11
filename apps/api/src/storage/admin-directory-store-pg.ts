import { PgLoginEventReader } from './login-event-reader-pg.js';
import type { LoginEventFilter } from './login-event-reader.js';
import type { Pool } from 'pg';
import type { AdminDirectoryStore, AdminUserDirectoryStore } from './admin-directory-store.js';
const usersSql = `WITH filtered AS MATERIALIZED (
       SELECT id,tenant_id,email,display_name,status,roles,password_change_required,created_at,updated_at
       FROM identity_users WHERE tenant_id=$1 AND status<>'deleted' AND ($2='' OR status=$2)
       AND ($3='' OR strpos(lower(email),lower($3))>0 OR strpos(lower(display_name),lower($3))>0)
     ), page AS (
       SELECT * FROM filtered ORDER BY created_at DESC,id LIMIT $4 OFFSET $5
     ), enriched AS (
       SELECT p.*,t.team_id,t.team_name,t.team_path,m.linked_at AS joined_at,
         CASE WHEN $6::boolean THEN (SELECT max(created_at) FROM login_events
           WHERE tenant_id=p.tenant_id AND user_id=p.id AND outcome='success') END AS last_login_at
       FROM page p
       LEFT JOIN identity_account_memberships m
         ON m.user_id=p.id AND m.tenant_id=p.tenant_id AND m.status='linked'
       LEFT JOIN LATERAL (
         WITH RECURSIVE walk AS (
           SELECT seed.id,seed.name,seed.parent_team_id,1 AS depth,ARRAY[seed.id] AS seen
           FROM (
             SELECT t.id,t.name,t.parent_team_id
             FROM team_members tm
             JOIN teams t ON t.id=tm.team_id AND t.tenant_id=p.tenant_id AND NOT t.deleted
             WHERE tm.user_id=p.id
             ORDER BY tm.is_primary DESC,t.id
             LIMIT 1
           ) seed
           UNION ALL
           SELECT parent.id,parent.name,parent.parent_team_id,walk.depth+1,walk.seen||parent.id
           FROM walk
           JOIN teams parent ON parent.id=walk.parent_team_id
             AND parent.tenant_id=p.tenant_id AND NOT parent.deleted
             AND NOT parent.id=ANY(walk.seen)
           WHERE walk.depth<8
         )
         SELECT (SELECT id FROM walk ORDER BY depth LIMIT 1) AS team_id,
           (SELECT name FROM walk ORDER BY depth LIMIT 1) AS team_name,
           (SELECT string_agg(name,' / ' ORDER BY depth DESC) FROM walk) AS team_path
       ) t ON true
     ) SELECT (SELECT count(*)::int FROM filtered) AS total,
       coalesce((SELECT jsonb_agg(enriched ORDER BY created_at DESC,id) FROM enriched),'[]'::jsonb) AS data`;
const teamsSql = `SELECT t.*, count(u.id)::int AS member_count,
      count(u.id) FILTER (WHERE u.status='active')::int AS active_count
     FROM teams t LEFT JOIN team_members m ON m.team_id=t.id
     LEFT JOIN identity_users u ON u.id=m.user_id AND u.tenant_id=t.tenant_id AND u.status<>'deleted'
     WHERE t.tenant_id=$1 AND NOT t.deleted AND ($2::text IS NULL OR t.id=$2) GROUP BY t.id ORDER BY t.created_at,t.id`;
const membersSql = `SELECT u.id,u.tenant_id,ba.account_id,u.email,u.display_name,u.status,u.roles,u.created_at,u.updated_at,
      COALESCE(m.team_ids,ARRAY[]::text[]) AS team_ids,COALESCE(m.team_names,ARRAY[]::text[]) AS team_names,
      m.primary_team_id,m.primary_team_name,
      COALESCE(q.token_limit,CASE WHEN p.status='active' AND p.token_limit>0 THEN p.token_limit+p.temporary_allowance_tokens END,inherited.tokens,$3::bigint) AS quota_tokens,
      COALESCE(q.cost_limit,CASE WHEN p.status='active' AND p.cost_limit>0 THEN p.cost_limit+p.temporary_allowance_cost END,inherited.cost,$4::numeric) AS quota_cost,
      CASE WHEN q.token_limit IS DISTINCT FROM COALESCE(CASE WHEN p.status='active' AND p.token_limit>0 THEN p.token_limit+p.temporary_allowance_tokens END,inherited.tokens,$3::bigint)
          AND q.subject_id IS NOT NULL THEN 'period' WHEN p.status='active' AND p.token_limit>0 THEN 'custom' WHEN inherited.tokens IS NOT NULL THEN 'team' ELSE 'tenant' END AS token_source,
      CASE WHEN q.cost_limit IS DISTINCT FROM COALESCE(CASE WHEN p.status='active' AND p.cost_limit>0 THEN p.cost_limit+p.temporary_allowance_cost END,inherited.cost,$4::numeric)
          AND q.subject_id IS NOT NULL THEN 'period' WHEN p.status='active' AND p.cost_limit>0 THEN 'custom' WHEN inherited.cost IS NOT NULL THEN 'team' ELSE 'tenant' END AS cost_source,
      COALESCE(q.used_tokens,0) AS used_tokens,COALESCE(q.used_cost,0) AS used_cost,
      CASE WHEN p.status='active' THEN p.warning_thresholds END AS warning_thresholds,CASE WHEN p.status='active' THEN p.overage_policy END AS overage_policy,COALESCE(p.policy_conflict,false) AS quota_conflict,
      (SELECT count(*)::int FROM gateway_api_keys k WHERE k.tenant_id=u.tenant_id AND k.user_id=u.id
        AND NOT k.deleted AND k.status='active' AND k.revoked_at IS NULL
        AND (k.expires_at IS NULL OR k.expires_at>now())) AS api_key_count
     FROM identity_users u
     LEFT JOIN billing_account_subjects ba ON ba.user_id=u.id AND ba.tenant_id=u.tenant_id
     LEFT JOIN LATERAL (
       SELECT array_agg(t.id ORDER BY t.id) AS team_ids,array_agg(t.name ORDER BY t.id) AS team_names,
         (array_agg(t.id ORDER BY t.id) FILTER (WHERE tm.is_primary))[1] AS primary_team_id,
         (array_agg(t.name ORDER BY t.id) FILTER (WHERE tm.is_primary))[1] AS primary_team_name
       FROM team_members tm JOIN teams t ON t.id=tm.team_id AND t.tenant_id=u.tenant_id AND NOT t.deleted
       WHERE tm.user_id=u.id
     ) m ON true
     LEFT JOIN LATERAL (
       WITH RECURSIVE chain AS (
         SELECT t.*,0 AS depth,ARRAY[t.id] AS path FROM team_members tm JOIN teams t ON t.id=tm.team_id
         WHERE tm.user_id=u.id AND tm.is_primary AND t.tenant_id=u.tenant_id AND NOT t.deleted AND t.status='active'
         UNION ALL SELECT t.*,c.depth+1,c.path||t.id FROM chain c JOIN teams t ON t.id=c.parent_team_id
         WHERE t.tenant_id=u.tenant_id AND NOT t.deleted AND t.status='active' AND NOT t.id=ANY(c.path) AND c.depth<64
       ) SELECT
         (SELECT member_monthly_token_limit FROM chain WHERE member_monthly_token_limit>0 ORDER BY depth,id LIMIT 1) AS tokens,
         (SELECT member_monthly_cost_limit FROM chain WHERE member_monthly_cost_limit>0 ORDER BY depth,id LIMIT 1) AS cost
     ) inherited ON true
     LEFT JOIN monthly_quotas_effective q ON q.tenant_id=u.tenant_id AND q.subject_type=CASE WHEN ba.account_id IS NULL THEN 'user' ELSE 'account' END AND q.subject_id=COALESCE(ba.account_id,u.id) AND q.month=$2
     LEFT JOIN LATERAL (SELECT p.*,
       (p.subject_type='user' AND EXISTS (
         SELECT 1 FROM monthly_quota_policies other JOIN billing_account_subjects os
         ON os.tenant_id=other.tenant_id AND os.user_id=other.subject_id
         WHERE other.tenant_id=u.tenant_id AND other.subject_type='user' AND os.account_id=ba.account_id
         AND (other.token_limit,other.cost_limit,other.temporary_allowance_tokens,other.temporary_allowance_cost,
              other.overage_policy,other.status,other.warning_thresholds)
           IS DISTINCT FROM (p.token_limit,p.cost_limit,p.temporary_allowance_tokens,p.temporary_allowance_cost,
              p.overage_policy,p.status,p.warning_thresholds))) AS policy_conflict
       FROM monthly_quota_policies p WHERE p.tenant_id=u.tenant_id
       AND ((p.subject_type='account' AND p.subject_id=ba.account_id) OR (p.subject_type='user' AND
         (p.subject_id=u.id OR EXISTS (SELECT 1 FROM billing_account_subjects old
          WHERE old.tenant_id=p.tenant_id AND old.user_id=p.subject_id AND old.account_id=ba.account_id))))
       ORDER BY (p.subject_type='account') DESC,p.id LIMIT 1) p ON true
     WHERE u.tenant_id=$1 AND u.status<>'deleted' ORDER BY u.created_at,u.id`;
export class PgAdminDirectory implements AdminDirectoryStore {
  constructor(private readonly pool: Pool) {}
  loginEvents(tenantId: string, filter: LoginEventFilter) {
    return new PgLoginEventReader(this.pool).loginEvents(tenantId, filter);
  }
  async users(tenantId: string, query: Parameters<AdminUserDirectoryStore['users']>[1]) {
    const { status, search, limit, offset, canReadLogins } = query;
    return (
      await this.pool.query(usersSql, [tenantId, status, search, limit, offset, canReadLogins])
    ).rows[0];
  }
  async teamRows(tenantId: string, id?: string) {
    return (await this.pool.query(teamsSql, [tenantId, id ?? null])).rows;
  }
  async quota(tenantId: string) {
    return (await this.pool.query('SELECT * FROM tenant_quotas WHERE tenant_id=$1', [tenantId]))
      .rows[0];
  }
  async members(tenantId: string, month: string, defaultTokens: string, defaultCost: string) {
    return (await this.pool.query(membersSql, [tenantId, month, defaultTokens, defaultCost])).rows;
  }
  async tenantKind(tenantId: string) {
    return (await this.pool.query('SELECT kind FROM identity_tenants WHERE id=$1', [tenantId]))
      .rows[0]?.kind;
  }
  async accountId(tenantId: string, userId: string) {
    return (
      (
        await this.pool.query(
          "SELECT a.id AS account_id FROM identity_users u JOIN identity_account_memberships m ON m.user_id=u.id AND m.tenant_id=u.tenant_id AND m.status='linked' JOIN identity_accounts a ON a.id=m.account_id WHERE u.tenant_id=$1 AND u.id=$2 AND u.status<>'deleted'",
          [tenantId, userId]
        )
      ).rows[0]?.account_id ?? null
    );
  }
  async changeMember(
    tenantId: string,
    userId: string,
    operation: 'delete' | 'suspend' | 'restore'
  ) {
    const statements = {
      delete:
        "UPDATE identity_users SET updated_at=CASE WHEN status='deleted' THEN updated_at ELSE now() END,status='deleted' WHERE id=$1 AND tenant_id=$2",
      suspend:
        "UPDATE identity_users SET status='suspended',updated_at=now() WHERE id=$1 AND tenant_id=$2 AND status='active'",
      restore:
        "UPDATE identity_users u SET status='active',updated_at=now() WHERE u.id=$1 AND u.tenant_id=$2 AND (u.status='suspended' OR (u.status='invited' AND EXISTS(SELECT 1 FROM identity_account_memberships m WHERE m.user_id=u.id AND m.tenant_id=u.tenant_id AND m.status='linked')))"
    };
    return !!(await this.pool.query(statements[operation], [userId, tenantId])).rowCount;
  }
  async providerBills(tenantId: string) {
    return (
      await this.pool.query(
        'SELECT id,provider,amount_cents,status FROM billing_provider_bills WHERE tenant_id=$1 ORDER BY created_at DESC,id LIMIT 50',
        [tenantId]
      )
    ).rows;
  }
}
