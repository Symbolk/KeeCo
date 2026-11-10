import type { Pool } from 'pg';
import { decimalToPicos } from '@keeco/usage';
import { CNY_COST, ORIGINAL_COST, USAGE_FROM } from './usage-statistics.js';

/** List projection only: usage ledger, running execution ledger, identity audit.
 * A month is the Shanghai calendar month, matching the existing usage API.
 * Missing FX/pricing remains unknown; it must never be reported as free usage. */
export async function readTenantListSummaries(pool: Pool, ids: string[], includeAudit: boolean) {
  const summaries = new Map<string, Record<string, unknown>>();
  if (!ids.length) return summaries;
  const usage = await pool.query<{
    tenant_id: string;
    active_members: number;
    tokens: number;
    cost: string;
    unknown_cost: number;
    missing_usage: number;
  }>(
    `SELECT e.tenant_id,
      count(DISTINCT coalesce(nullif(e.account_id,''),(SELECT bs.account_id FROM billing_account_subjects bs WHERE bs.tenant_id=e.tenant_id AND bs.user_id=e.subject_user_id),nullif(e.subject_user_id,'')))::int AS active_members,
      coalesce(sum(e.total_tokens),0)::float8 AS tokens,
      coalesce(sum(${CNY_COST}),0)::text AS cost,
      count(*) FILTER(WHERE e.error_code='usage_unavailable' OR e.legacy_has_usage IS FALSE)::int AS missing_usage,
      count(*) FILTER(WHERE ${ORIGINAL_COST} IS NULL OR nullif(trim(e.currency),'') IS NULL OR ${CNY_COST} IS NULL)::int AS unknown_cost
    FROM ${USAGE_FROM}
    WHERE e.tenant_id=ANY($1::text[])
      AND e.created_at >= date_trunc('month',now() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai'
      AND e.created_at < (date_trunc('month',now() AT TIME ZONE 'Asia/Shanghai') + interval '1 month') AT TIME ZONE 'Asia/Shanghai'
    GROUP BY e.tenant_id`,
    [ids]
  );
  // Counts share the ops instance projection's execution-ledger scope.
  // A pending run is admitted but has not started executing.
  const runs = await pool.query<{ tenant_id: string; running: number; pending: number }>(
    `SELECT tenant_id, count(*) FILTER(WHERE status='running')::int AS running,
       count(*) FILTER(WHERE status='pending')::int AS pending FROM agent_runs
     WHERE tenant_id=ANY($1::text[]) AND status IN ('pending','running') GROUP BY tenant_id`,
    [ids]
  );
  const audits = includeAudit
    ? await pool.query<{
        id: string;
        tenant_id: string;
        actor_id: string | null;
        action: string;
        resource_type: string;
        resource_id: string;
        created_at: Date;
      }>(
        `SELECT DISTINCT ON (enterprise_id) id,enterprise_id AS tenant_id,actor_id,action,resource_type,resource_id,created_at FROM (
       SELECT id,CASE WHEN resource_type='tenant' AND resource_id=ANY($1::text[]) THEN resource_id ELSE tenant_id END AS enterprise_id,
       coalesce(actor_subject_id,actor_user_id) AS actor_id,action,resource_type,resource_id,created_at
       FROM identity_audit_log WHERE tenant_id=ANY($1::text[]) OR (resource_type='tenant' AND resource_id=ANY($1::text[]))
     ) audit ORDER BY enterprise_id,created_at DESC,id DESC`,
        [ids]
      )
    : undefined;
  for (const id of ids) {
    const row = usage.rows.find((row) => row.tenant_id === id);
    const runCounts = runs.rows.find((item) => item.tenant_id === id);
    const audit = audits?.rows.find((row) => row.tenant_id === id);
    summaries.set(id, {
      activeMembers: row?.active_members ?? 0,
      runningInstances: runCounts?.running ?? 0,
      queuedInstances: runCounts?.pending ?? 0,
      monthlyTokens: row?.missing_usage ? null : (row?.tokens ?? 0),
      monthlyCostCents: row?.unknown_cost
        ? null
        : Number((decimalToPicos(row?.cost ?? '0') + 5_000_000_000n) / 10_000_000_000n),
      latestActivity: audit
        ? {
            id: audit.id,
            tenantId: id,
            actorId: audit.actor_id ?? undefined,
            action: audit.action,
            resourceType: audit.resource_type,
            resourceId: audit.resource_id,
            createdAt: audit.created_at.toISOString()
          }
        : null
    });
  }
  return summaries;
}
