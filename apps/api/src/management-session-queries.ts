import type { Pool } from 'pg';
import { z } from 'zod';

const timestamp = z.string().datetime({ offset: true }).optional();
export const sessionMonitorQuery = z
  .object({
    q: z.string().trim().max(200).default(''),
    owner: z.string().trim().max(200).default(''),
    status: z
      .enum(['', 'pending', 'running', 'succeeded', 'failed', 'canceled', 'canceling', 'idle'])
      .default(''),
    lifecycle: z.enum(['', 'open', 'archived']).default(''),
    from: timestamp,
    to: timestamp,
    page: z.coerce.number().int().min(1).max(100000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20)
  })
  .refine((q) => !q.from || !q.to || Date.parse(q.from) <= Date.parse(q.to));

// Resolve historical user IDs and current account IDs only within the session's enterprise.
// Left memberships remain useful for historical attribution; they confer no access here.
const ownerJoin = `LEFT JOIN LATERAL (
  SELECT u.display_name AS name, u.email FROM identity_users u
  LEFT JOIN identity_account_memberships m ON m.user_id=u.id AND m.tenant_id=u.tenant_id
  WHERE s.owner_type='human' AND u.tenant_id=s.tenant_id
    AND (u.id=s.owner_id OR m.account_id=s.owner_id)
  ORDER BY (u.id=s.owner_id) DESC, u.id LIMIT 1
) owner ON true`;
const runJoin = `LEFT JOIN LATERAL (
  SELECT r.id, r.status FROM agent_runs r WHERE r.tenant_id=s.tenant_id AND r.session_id=s.id
    AND r.workspace_id=s.workspace_id
  ORDER BY r.created_at DESC, r.id DESC LIMIT 1
) latest ON true`;
const literalPattern = (s: string) => `%${s.replace(/[\\%_]/g, '\\$&')}%`;

// Gateway request IDs and their recovery attempts are protocol identifiers. Bind them
// through the recorded model attempt within the same enterprise and workspace.
const associatedRequests = `SELECT DISTINCT r.session_id, t.request_id
  FROM (
    SELECT request_id,COALESCE(request_snapshot->>'logicalRequestId',request_id) AS logical_id FROM request_traces WHERE tenant_id=$1
    UNION ALL SELECT request_id,COALESCE(logical_request_id,request_id) AS logical_id FROM trace_archive_ledger WHERE tenant_id=$1
  ) t
  JOIN agent_call_correlations c ON c.attempt_id=split_part(t.logical_id,':',2) AND c.kind='model'
  JOIN agent_runs r ON r.id=c.run_id AND r.tenant_id=$1 AND r.workspace_id=$2
  WHERE t.logical_id ~ '^attempt:[^:]+(:recovery:[1-9][0-9]*)?$'`;

export async function listEnterpriseSessions(
  pool: Pool,
  tenantId: string,
  workspaceId: string,
  query: z.infer<typeof sessionMonitorQuery>,
  exactSessionId?: string
) {
  const values: unknown[] = [tenantId, workspaceId];
  const where = ['s.tenant_id=$1', 's.workspace_id=$2', "s.lifecycle<>'tombstoned'"];
  const param = (v: unknown) => {
    values.push(v);
    return '$' + values.length;
  };
  if (exactSessionId) where.push(`s.id=${param(exactSessionId)}`);
  if (query.q) {
    const p = param(literalPattern(query.q));
    where.push(
      `(s.title ILIKE ${p} OR s.id ILIKE ${p} OR EXISTS (SELECT 1 FROM requests t WHERE t.session_id=s.id AND t.request_id=${param(query.q)}))`
    );
  }
  if (query.owner) {
    const p = param(literalPattern(query.owner));
    where.push(`(owner.name ILIKE ${p} OR owner.email ILIKE ${p} OR s.owner_id ILIKE ${p})`);
  }
  if (query.status) where.push(`COALESCE(latest.status,'idle')=${param(query.status)}`);
  if (query.lifecycle) where.push(`s.lifecycle=${param(query.lifecycle)}`);
  if (query.from) where.push(`s.updated_at>=${param(query.from)}::timestamptz`);
  if (query.to) where.push(`s.updated_at<=${param(query.to)}::timestamptz`);
  const source = `FROM sessions s ${ownerJoin} ${runJoin} WHERE ${where.join(' AND ')}`;
  // One snapshot keeps pagination totals aligned with filtered rows during live updates.
  const result = await pool.query<{ total: string; sessions: EnterpriseSession[] }>(
    `
    WITH requests AS (${associatedRequests}), matching AS (SELECT s.id,s.title,s.owner_id AS "ownerId",s.owner_type AS "ownerType",
      owner.name AS "ownerName",owner.email AS "ownerEmail",s.lifecycle,
      COALESCE(latest.status,'idle') AS status,latest.id AS "runId",
      s.created_at AS "createdAt",s.updated_at AS "updatedAt" ${source})
    SELECT (SELECT count(*)::text FROM matching) AS total,
      COALESCE((SELECT jsonb_agg(to_jsonb(p) ${exactSessionId ? '' : "|| jsonb_build_object('requestCount',(SELECT count(*) FROM requests t WHERE t.session_id=p.id))"}) FROM (SELECT * FROM matching
        ORDER BY "updatedAt" DESC,id DESC LIMIT ${param(query.pageSize)} OFFSET ${param((query.page - 1) * query.pageSize)}) p),'[]'::jsonb) AS sessions`,
    values
  );
  return {
    sessions: result.rows[0]!.sessions,
    total: Number(result.rows[0]!.total),
    page: query.page,
    pageSize: query.pageSize
  };
}
interface EnterpriseSession {
  requestCount?: number;
  id: string;
  title: string;
  ownerId: string;
  ownerType: string;
  ownerName: string | null;
  ownerEmail: string | null;
  lifecycle: string;
  status: string;
  runId: string | null;
  createdAt: string;
  updatedAt: string;
}

export async function listSessionAuthorizations(
  pool: Pool,
  tenantId: string,
  sessionId: string,
  page: number,
  target?: { runId: string; callId: string }
) {
  const result = await pool.query<{ total: string; authorizations: unknown[] }>(
    `
    WITH approvals AS (
      SELECT a.run_id AS "runId",a.call_id AS "callId",a.tool_name AS tool,
        CASE WHEN a.status='pending' AND r.status IN ('succeeded','failed','canceled') THEN 'cancelled'
          WHEN a.status='pending' AND a.expires_at<=now() THEN 'expired' ELSE a.status END AS status,
        a.reason,a.requested_at AS "requestedAt",a.expires_at AS "expiresAt",a.decided_at AS "decidedAt",
        a.decided_by AS "decidedBy",a.policy_side_effect AS "sideEffect",
        NULL::text AS mode,
        'runtime' AS source
      FROM agent_run_tool_approvals a JOIN agent_runs r ON r.id=a.run_id
      WHERE r.tenant_id=$1 AND r.session_id=$2
      UNION ALL
      SELECT c.run_id,c.id,c.capability_id,
        CASE WHEN c.approval->>'status'='pending' AND r.status IN ('succeeded','failed','canceled')
          THEN 'cancelled' ELSE c.approval->>'status' END,c.approval->>'reason',
        (c.approval->>'requestedAt')::timestamptz,NULL,(c.approval->>'decidedAt')::timestamptz,
        c.approval->>'decidedBy',c.side_effect,c.approval->>'mode','ledger'
      FROM agent_calls c JOIN agent_runs r ON r.id=c.run_id
      WHERE r.tenant_id=$1 AND r.session_id=$2 AND c.kind='tool' AND c.approval IS NOT NULL
        AND c.approval<>'null'::jsonb
    ), rows AS (
      SELECT a.*,person.display_name AS "decidedByName" FROM approvals a
      LEFT JOIN LATERAL (
        SELECT u.display_name FROM identity_users u
        LEFT JOIN identity_account_memberships m ON m.user_id=u.id AND m.tenant_id=u.tenant_id
        WHERE u.tenant_id=$1 AND (u.id=a."decidedBy" OR m.account_id=a."decidedBy")
        ORDER BY (u.id=a."decidedBy") DESC,u.id LIMIT 1
      ) person ON true
      WHERE ($4::text IS NULL OR (a."runId"=$4 AND a."callId"=$5))
    )
    SELECT (SELECT count(*)::text FROM rows) AS total,
      COALESCE((SELECT jsonb_agg(p) FROM (SELECT * FROM rows
        ORDER BY "requestedAt" DESC,"runId","callId",source LIMIT 20 OFFSET $3) p),'[]'::jsonb) AS authorizations`,
    [tenantId, sessionId, (page - 1) * 20, target?.runId ?? null, target?.callId ?? null]
  );
  return {
    authorizations: result.rows[0]!.authorizations,
    total: Number(result.rows[0]!.total),
    page,
    pageSize: 20
  };
}
