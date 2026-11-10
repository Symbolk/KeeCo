import type { Pool } from 'pg';
import { PgNonModelUsageLedger } from './nonmodel-pg.js';
import type { UsageStore } from './port.js';
import { summarize } from './memory.js';
import type { UsageEventInput, UsageEventRecord, UsageRange, UsageTotals } from './types.js';
import { decimalToPicos, formatPicos } from './money.js';
import { MonthlyBudgetService, MonthlyBudgetError } from './monthly-budget.js';
import { PgMonthlyReconciliation } from './reconciliation.js';

interface Row {
  account_id: string | null;
  funding_kind: 'enterprise' | 'account' | null;
  funding_owner_id: string | null;
  billing_mode: 'platform' | 'provider-direct' | 'legacy';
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
  cost_decimal: string | null;
  usage_detail: Record<string, number>;
  currency: string | null;
  created_at: Date;
}

function toRecord(row: Row): UsageEventRecord {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    requestId: row.request_id,
    subjectUserId: row.subject_user_id,
    accountId: row.account_id,
    fundingSource:
      row.funding_kind && row.funding_owner_id
        ? { kind: row.funding_kind, ownerId: row.funding_owner_id }
        : null,
    billingMode: row.billing_mode,
    modelCatalogId: row.model_catalog_id,
    modelId: row.model_id,
    routeId: row.route_id,
    providerId: row.provider_id,
    protocol: row.protocol,
    status: row.status,
    errorCode: row.error_code,
    usage: {
      ...row.usage_detail,
      promptTokens: row.prompt_tokens,
      completionTokens: row.completion_tokens,
      totalTokens: row.total_tokens
    },
    costMicros: row.cost_micros === null ? null : BigInt(row.cost_micros),
    costDecimal: row.cost_decimal,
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
  readonly monthlyBudget: MonthlyBudgetService;
  readonly reconciliation: PgMonthlyReconciliation;
  constructor(private readonly pool: Pool) {
    super(pool);
    this.monthlyBudget = new MonthlyBudgetService(pool);
    this.reconciliation = new PgMonthlyReconciliation(pool);
  }

  async record(input: UsageEventInput): Promise<{ outcome: 'recorded' | 'duplicate' }> {
    const amount =
      input.costDecimal != null
        ? decimalToPicos(input.costDecimal)
        : input.costMicros != null
          ? input.costMicros * 1_000_000n
          : null;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT pg_advisory_xact_lock(hashtext('monthly-budget'),hashtext($1))", [
        input.tenantId
      ]);
      const reservation = (
        await client.query(
          'SELECT * FROM monthly_quota_reservations WHERE tenant_id=$1 AND request_id=$2',
          [input.tenantId, input.requestId]
        )
      ).rows[0];
      // A late receipt belongs to the original account/source even after departure.
      const subject = (
        await client.query(
          `SELECT s.account_id,t.kind FROM billing_account_subjects s JOIN identity_tenants t ON t.id=s.tenant_id
         WHERE s.user_id=$2 AND s.tenant_id=$1`,
          [input.tenantId, input.subjectUserId ?? null]
        )
      ).rows[0];
      const accountId = reservation?.account_id ?? subject?.account_id ?? null;
      let fundingKind =
        reservation?.funding_kind ??
        (subject ? (subject.kind === 'personal' ? 'account' : 'enterprise') : null);
      let fundingOwnerId =
        reservation?.funding_owner_id ??
        (subject ? (subject.kind === 'personal' ? subject.account_id : input.tenantId) : null);
      const billingMode = reservation ? 'platform' : (input.billingMode ?? 'legacy');
      if (input.billingMode === 'provider-direct') {
        const provider = (
          await client.query(
            `SELECT s.account_id FROM model_providers p JOIN billing_account_subjects s
           ON s.user_id=p.owner_user_id AND s.tenant_id=p.tenant_id
           WHERE p.id=$1 AND p.tenant_id=$2`,
            [input.providerId ?? null, input.tenantId]
          )
        ).rows[0];
        if (reservation || amount !== null || !provider || provider.account_id !== accountId)
          throw new MonthlyBudgetError('billing_source_conflict', 409);
        fundingKind = 'account';
        fundingOwnerId = accountId;
      }
      if (
        (input.accountId != null && input.accountId !== accountId) ||
        (input.fundingSource != null &&
          (input.fundingSource.kind !== fundingKind ||
            input.fundingSource.ownerId !== fundingOwnerId))
      )
        throw new MonthlyBudgetError('billing_receipt_identity_conflict', 409);
      if (reservation) {
        const previous = (
          await client.query<Row>(
            'SELECT * FROM usage_events WHERE tenant_id=$1 AND request_id=$2 FOR UPDATE',
            [input.tenantId, input.requestId]
          )
        ).rows[0];
        if (previous) {
          const sameIdentity =
            previous.subject_user_id === (input.subjectUserId ?? null) &&
            previous.model_catalog_id === (input.modelCatalogId ?? null) &&
            previous.model_id === input.modelId &&
            previous.route_id === (input.routeId ?? null) &&
            previous.provider_id === (input.providerId ?? null) &&
            previous.protocol === input.protocol;
          if (!sameIdentity) throw new MonthlyBudgetError('billing_receipt_identity_conflict', 409);
          if (previous.cost_decimal !== null) {
            if (
              amount !== null &&
              (decimalToPicos(previous.cost_decimal) !== amount ||
                previous.currency !== input.currency ||
                previous.total_tokens !== input.usage.totalTokens ||
                previous.prompt_tokens !== input.usage.promptTokens ||
                previous.completion_tokens !== input.usage.completionTokens)
            )
              throw new MonthlyBudgetError('billing_receipt_conflict', 409);
            await this.monthlyBudget.settleReceiptInTransaction(client, {
              tenantId: input.tenantId,
              requestId: input.requestId,
              userId: previous.subject_user_id,
              currency: previous.currency,
              tokens: BigInt(previous.total_tokens),
              cost: previous.cost_decimal
            });
            await client.query('COMMIT');
            return { outcome: 'duplicate' };
          }
        }
      }
      const result = await client.query(
        `INSERT INTO usage_events (id, tenant_id, request_id, subject_user_id,
         model_catalog_id, model_id, route_id, provider_id, protocol, status,
         error_code, prompt_tokens, completion_tokens, total_tokens,
         cost_micros, currency, cost_decimal, usage_detail,account_id,funding_kind,funding_owner_id,billing_mode)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$20,$21,$22,$23)
       ON CONFLICT (tenant_id, request_id) DO UPDATE SET
         status=EXCLUDED.status,error_code=EXCLUDED.error_code,prompt_tokens=EXCLUDED.prompt_tokens,
         completion_tokens=EXCLUDED.completion_tokens,total_tokens=EXCLUDED.total_tokens,
         cost_micros=EXCLUDED.cost_micros,currency=EXCLUDED.currency,
         cost_decimal=EXCLUDED.cost_decimal,usage_detail=EXCLUDED.usage_detail
       WHERE $19::boolean AND usage_events.cost_decimal IS NULL AND EXCLUDED.cost_decimal IS NOT NULL`,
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
          input.currency ?? null,
          amount === null ? null : formatPicos(amount),
          JSON.stringify(input.usage),
          Boolean(reservation),
          accountId,
          fundingKind,
          fundingOwnerId,
          billingMode
        ]
      );
      await this.monthlyBudget.settleReceiptInTransaction(client, {
        tenantId: input.tenantId,
        requestId: input.requestId,
        userId: input.subjectUserId ?? null,
        currency: input.currency ?? null,
        tokens: BigInt(input.usage.totalTokens),
        cost: amount === null ? null : formatPicos(amount)
      });
      await client.query('COMMIT');
      return { outcome: result.rowCount === 1 ? 'recorded' : 'duplicate' };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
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
