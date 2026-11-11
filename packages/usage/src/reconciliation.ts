import { newEntityId } from '@keeco/ids';
import type { Pool } from 'pg';
import type { MonthlyBudgetService } from './monthly-budget.js';
import type { UsageMeter } from './service.js';
import type { TokenUsage, UsageEventInput } from './types.js';

export type RecoveryReceipt = Omit<UsageEventInput, 'costMicros' | 'costDecimal' | 'currency'>;
export interface ReconciliationContext {
  event: Omit<RecoveryReceipt, 'status' | 'errorCode' | 'usage'>;
  providerTenantId: string;
  upstreamModel: string;
}
export interface UsageLookupRequest {
  context: ReconciliationContext;
  upstreamRequestId: string;
}
export type UsageLookupResult =
  | { status: 'confirmed'; usage: TokenUsage; evidence: string }
  | { status: 'pending' | 'manual'; code: string };
export type UsageLookup = (request: UsageLookupRequest) => Promise<UsageLookupResult>;

export class PgMonthlyReconciliation {
  constructor(private readonly pool: Pool) {}

  async markDispatched(tenantId: string, requestId: string): Promise<void> {
    const result = await this.pool.query(
      `UPDATE monthly_quota_reservations SET dispatch_state='dispatched',updated_at=now()
       WHERE tenant_id=$1 AND request_id=$2 AND state='reserved' AND dispatch_state='prepared'
       RETURNING id`,
      [tenantId, requestId]
    );
    if (!result.rowCount)
      throw Object.assign(new Error('billing_dispatch_expired'), {
        code: 'billing_dispatch_expired',
        httpStatus: 409
      });
  }

  async observeResponse(
    tenantId: string,
    requestId: string,
    upstreamRequestId: string
  ): Promise<void> {
    if (!/^[\x21-\x7e]{1,256}$/.test(upstreamRequestId)) return;
    await this.pool.query(
      `UPDATE monthly_quota_reservations SET upstream_request_id=$3
       WHERE tenant_id=$1 AND request_id=$2 AND dispatch_state='dispatched'
       AND (upstream_request_id IS NULL OR upstream_request_id=$3)`,
      [tenantId, requestId, upstreamRequestId]
    );
  }

  async saveReceipt(receipt: RecoveryReceipt): Promise<void> {
    await this.pool.query(
      `UPDATE monthly_quota_reservations SET recovery_receipt=$3,reconciliation_next_at=now(),
       reconciliation_state='pending',reconciliation_error=NULL
       WHERE tenant_id=$1 AND request_id=$2 AND state IN ('reserved','uncertain')
       AND reconciliation_context->'event'->>'id'=$4
       AND (recovery_receipt IS NULL OR recovery_receipt->>'errorCode'='usage_unavailable')`,
      [receipt.tenantId, receipt.requestId, JSON.stringify(receipt), receipt.id]
    );
  }

  async claim(limit = 25) {
    return (
      await this.pool.query<{
        id: string;
        tenant_id: string;
        request_id: string;
        dispatch_state: string;
        reconciliation_context: ReconciliationContext | null;
        recovery_receipt: RecoveryReceipt | null;
        upstream_request_id: string | null;
        reconciliation_lease: string;
        reconciliation_attempts: number;
      }>(
        `WITH due AS (
         SELECT id FROM monthly_quota_reservations
         WHERE state IN ('reserved','uncertain') AND reconciliation_state IN ('pending','retry')
         AND reconciliation_next_at<=now()
         AND (reconciliation_lease_until IS NULL OR reconciliation_lease_until<now())
         ORDER BY reconciliation_next_at,id FOR UPDATE SKIP LOCKED LIMIT $1
       ) UPDATE monthly_quota_reservations r SET reconciliation_lease=$2,
         reconciliation_lease_until=now()+interval '10 minutes',
         reconciliation_attempts=reconciliation_attempts+1
       FROM due WHERE r.id=due.id RETURNING r.*`,
        [limit, newEntityId()]
      )
    ).rows;
  }

  async finish(
    id: string,
    lease: string,
    state: 'done' | 'retry' | 'manual',
    code: string | null,
    attempts: number
  ) {
    const result = await this.pool.query<{ reconciliation_state: 'done' | 'retry' | 'manual' }>(
      `UPDATE monthly_quota_reservations SET reconciliation_state=CASE WHEN state IN ('settled','released') THEN 'done' ELSE $3 END,
       reconciliation_error=CASE WHEN state IN ('settled','released') AND $3<>'done' THEN NULL ELSE $4 END,
       reconciliation_next_at=now()+($5::bigint * interval '1 millisecond'),
       reconciliation_lease=NULL,reconciliation_lease_until=NULL,
       reconciled_at=CASE WHEN $3='done' THEN now() ELSE reconciled_at END
       WHERE id=$1 AND reconciliation_lease=$2 RETURNING reconciliation_state`,
      [id, lease, state, code, Math.min(3_600_000, 30_000 * 2 ** Math.min(attempts - 1, 7))]
    );
    return result.rows[0]?.reconciliation_state;
  }

  async list(tenantId: string, after: string | null = null) {
    const items = (
      await this.pool.query(
        `SELECT id,request_id,user_id,account_id,state,estimated_cost,created_at,dispatch_state,
       upstream_request_id,reconciliation_state,reconciliation_attempts,reconciliation_error,
       reconciliation_next_at,reconciled_at
       FROM monthly_quota_reservations WHERE tenant_id=$1 AND state IN ('reserved','uncertain')
       AND ($2::text IS NULL OR id>$2) ORDER BY id LIMIT 201`,
        [tenantId, after]
      )
    ).rows;
    const summary = (
      await this.pool.query(
        `SELECT reconciliation_state,count(*)::integer AS count,sum(estimated_cost)::text AS reserved_cost
       FROM monthly_quota_reservations WHERE tenant_id=$1 AND state IN ('reserved','uncertain')
       GROUP BY reconciliation_state`,
        [tenantId]
      )
    ).rows;
    return {
      items: items.slice(0, 200),
      nextCursor: items.length > 200 ? (items[199]!.id as string) : null,
      summary
    };
  }
}

export type MonthlyReconciliationStore = Pick<
  PgMonthlyReconciliation,
  'markDispatched' | 'observeResponse' | 'saveReceipt' | 'claim' | 'finish' | 'list'
>;
export type ReconciliationClaim = Awaited<ReturnType<PgMonthlyReconciliation['claim']>>[number];

export class MonthlyQuotaReconciler {
  private timer: ReturnType<typeof setInterval> | undefined;
  private inFlight: Promise<void> | undefined;
  private closed = false;
  constructor(
    private readonly store: MonthlyReconciliationStore,
    private readonly monthly: Pick<
      MonthlyBudgetService,
      'recoverStoredReceipt' | 'releaseUndispatched'
    >,
    private readonly meter: UsageMeter,
    private readonly lookup?: UsageLookup,
    private readonly onError?: (message: string) => void
  ) {}

  flushOnce(): Promise<void> {
    if (this.closed) return Promise.resolve();
    this.inFlight ??= this.flush().finally(() => {
      this.inFlight = undefined;
    });
    return this.inFlight;
  }

  private async flush(): Promise<void> {
    for (const row of await this.store.claim()) {
      let outcome: 'done' | 'retry' | 'manual' = 'done';
      let code: string | null = null;
      try {
        if (!(await this.monthly.recoverStoredReceipt(row.tenant_id, row.request_id))) {
          if (row.dispatch_state === 'prepared') {
            await this.monthly.releaseUndispatched(row.tenant_id, row.id);
          } else if (
            row.recovery_receipt &&
            row.recovery_receipt.errorCode !== 'usage_unavailable'
          ) {
            await this.meter.record(row.recovery_receipt);
          } else if (!row.reconciliation_context || !row.upstream_request_id || !this.lookup) {
            outcome = 'manual';
            code = !row.upstream_request_id
              ? 'upstream_request_id_missing'
              : 'usage_lookup_unavailable';
          } else {
            const result = await this.lookup({
              context: row.reconciliation_context,
              upstreamRequestId: row.upstream_request_id
            });
            if (result.status === 'confirmed') {
              const receipt: RecoveryReceipt = {
                ...row.reconciliation_context.event,
                status: row.recovery_receipt?.status ?? 'failed',
                errorCode: 'usage_reconciled',
                usage: result.usage
              };
              await this.store.saveReceipt(receipt);
              await this.meter.record(receipt);
              code = result.evidence;
            } else {
              outcome = result.status === 'manual' ? 'manual' : 'retry';
              code = result.code;
            }
          }
          if (
            outcome === 'done' &&
            !(await this.monthly.recoverStoredReceipt(row.tenant_id, row.request_id))
          ) {
            outcome = 'retry';
            code = 'billing_receipt_unconfirmed';
          }
        }
      } catch (error) {
        const errorCode = (error as { code?: unknown })?.code;
        code =
          typeof errorCode === 'string' && /^[a-z_]{1,80}$/.test(errorCode)
            ? errorCode
            : 'reconciliation_failed';
        outcome = 'retry';
      }
      if (outcome === 'retry' && row.reconciliation_attempts >= 12) outcome = 'manual';
      const persisted = await this.store.finish(
        row.id,
        row.reconciliation_lease,
        outcome,
        code,
        row.reconciliation_attempts
      );
      if (persisted === 'manual')
        this.onError?.(
          `monthly_quota_reconciliation_manual requestId=${row.request_id} code=${code}`
        );
    }
  }

  start(): void {
    if (this.closed || this.timer) return;
    const tick = () => {
      void this.flushOnce().catch(() => this.onError?.('monthly_quota_reconciliation_failed'));
    };
    this.timer = setInterval(tick, 30_000);
    this.timer.unref?.();
    tick();
  }
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
  async close(): Promise<void> {
    this.closed = true;
    this.stop();
    await this.inFlight;
  }
}
