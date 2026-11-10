import type { Pool } from 'pg';

export async function listAdminUsers(
  pool: Pool,
  tenantId: string,
  query: Record<string, unknown>,
  canReadLogins: boolean
) {
  const rawLimit = query.limit === undefined ? null : Number(query.limit);
  const limit =
    rawLimit === null
      ? null
      : Number.isSafeInteger(rawLimit)
        ? Math.min(200, Math.max(1, rawLimit))
        : 20;
  const rawOffset = Number(query.offset ?? 0);
  const offset = limit && Number.isSafeInteger(rawOffset) ? Math.max(0, rawOffset) : 0;
  const search = typeof query.search === 'string' ? query.search.trim() : '';
  const status = typeof query.status === 'string' ? query.status : '';
  const result = await pool.query(
    `WITH filtered AS MATERIALIZED (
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
       coalesce((SELECT jsonb_agg(enriched ORDER BY created_at DESC,id) FROM enriched),'[]'::jsonb) AS data`,
    [tenantId, status, search, limit, offset, canReadLogins]
  );
  const row = result.rows[0]!;
  return {
    data: (row.data as Record<string, unknown>[]).map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      email: r.email,
      displayName: r.display_name,
      status: r.status,
      roles: r.roles,
      teamId: r.team_id,
      teamName: r.team_name ?? '',
      teamPath: r.team_path ?? '',
      passwordResetRequired: r.password_change_required,
      ...(canReadLogins ? { lastLoginAt: r.last_login_at } : {}),
      joinedAt: r.joined_at,
      createdAt: new Date(String(r.created_at)).toISOString(),
      updatedAt: new Date(String(r.updated_at)).toISOString()
    })),
    ...(limit === null
      ? {}
      : {
          pagination: { current: Math.floor(offset / limit) + 1, pageSize: limit, total: row.total }
        })
  };
}
