import type { Pool } from 'pg';
import { PgNonModelUsageLedger } from './nonmodel-pg.js';
import type { UsageStore } from './port.js';
import { summarize } from './memory.js';
import type { UsageEventInput, UsageEventRecord, UsageRange, UsageTotals } from './types.js';

interface Row {
  id: string;
  tenant_id: string;
  request_id: string;
  subject_user_id: string | null;
  model_catalog_id: string | null;
  model_id: string;
  route_id: string | null;
  provider_id: string | null;
  protocol: string;
  status: UsageEventRecord['status'];
  error_code: string | null;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cost_micros: string | null;
  currency: string | null;
  created_at: Date;
}

function toRecord(row: Row): UsageEventRecord {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    requestId: row.request_id,
    subjectUserId: row.subject_user_id,
    modelCatalogId: row.model_catalog_id,
    modelId: row.model_id,
    routeId: row.route_id,
    providerId: row.provider_id,
    protocol: row.protocol,
    status: row.status,
    errorCode: row.error_code,
    usage: {
      promptTokens: row.prompt_tokens,
      completionTokens: row.completion_tokens,
      totalTokens: row.total_tokens
    },
    costMicros: row.cost_micros === null ? null : BigInt(row.cost_micros),
    currency: row.currency,
    createdAt: row.created_at.toISOString()
  };
}

function rangeClause(range?: UsageRange): { sql: string; params: string[] } {
  const params: string[] = [];
  let sql = '';
  if (range?.from) {
    params.push(range.from);
    sql += ` AND created_at >= $${params.length + 1}`;
  }
  if (range?.to) {
    params.push(range.to);
    sql += ` AND created_at < $${params.length + 1}`;
  }
  return { sql, params };
}

/**
 * PostgreSQL usage ledger (migration 0009). Unqualified names resolve through
 * the pool's search_path into the configured schema, like every other store.
 * Dedup is the database's UNIQUE (tenant_id, request_id) with ON CONFLICT DO
 * NOTHING — the first committed write wins under any concurrency.
 */
export class PgUsageStore extends PgNonModelUsageLedger implements UsageStore {
  constructor(private readonly pool: Pool) {
    super(pool);
  }

  async record(input: UsageEventInput): Promise<{ outcome: 'recorded' | 'duplicate' }> {
    const result = await this.pool.query(
      `INSERT INTO usage_events (id, tenant_id, request_id, subject_user_id,
         model_catalog_id, model_id, route_id, provider_id, protocol, status,
         error_code, prompt_tokens, completion_tokens, total_tokens,
         cost_micros, currency)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       ON CONFLICT (tenant_id, request_id) DO NOTHING`,
      [
        input.id,
        input.tenantId,
        input.requestId,
        input.subjectUserId ?? null,
        input.modelCatalogId ?? null,
        input.modelId,
        input.routeId ?? null,
        input.providerId ?? null,
        input.protocol,
        input.status,
        input.errorCode ?? null,
        input.usage.promptTokens,
        input.usage.completionTokens,
        input.usage.totalTokens,
        input.costMicros === null || input.costMicros === undefined
          ? null
          : input.costMicros.toString(),
        input.currency ?? null
      ]
    );
    return { outcome: result.rowCount === 1 ? 'recorded' : 'duplicate' };
  }

  async list(tenantId: string, range?: UsageRange): Promise<UsageEventRecord[]> {
    const { sql, params } = rangeClause(range);
    const result = await this.pool.query<Row>(
      `SELECT * FROM usage_events WHERE tenant_id = $1${sql} ORDER BY created_at, id`,
      [tenantId, ...params]
    );
    return result.rows.map(toRecord);
  }

  async totals(tenantId: string, range?: UsageRange): Promise<UsageTotals> {
    // Aggregated in-process from the same rows list() returns: the tenant
    // range is bounded operational data, and one code path keeps memory/PG
    // semantics identical by construction.
    return summarize(await this.list(tenantId, range));
  }
}
