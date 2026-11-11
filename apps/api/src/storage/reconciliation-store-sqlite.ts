import { newEntityId } from '@keeco/ids';
import {
  decimalToPicos,
  formatPicos,
  type MonthlyReconciliationStore,
  type ReconciliationClaim,
  type RecoveryReceipt,
  type BudgetRow
} from '@keeco/usage';
import type { SqliteBudgetStorage, SqliteBudgetTransaction } from './budget-store-sqlite.js';
export class SqliteMonthlyReconciliation implements MonthlyReconciliationStore {
  constructor(private readonly storage: SqliteBudgetStorage) {}
  private save(tx: SqliteBudgetTransaction, row: BudgetRow) {
    tx.save('reservation', JSON.stringify([row.tenant_id, row.request_id]), row);
  }
  async markDispatched(tenantId: string, requestId: string) {
    await this.storage.transaction(tenantId, async (tx) => {
      const row = tx.get('reservation', JSON.stringify([tenantId, requestId]));
      if (!row || row.state !== 'reserved' || row.dispatch_state !== 'prepared')
        throw Object.assign(Error('billing_dispatch_expired'), {
          code: 'billing_dispatch_expired',
          httpStatus: 409
        });
      this.save(tx, { ...row, dispatch_state: 'dispatched', updated_at: new Date().toISOString() });
    });
  }
  async observeResponse(tenantId: string, requestId: string, upstreamRequestId: string) {
    if (!/^[\x21-\x7e]{1,256}$/.test(upstreamRequestId)) return;
    await this.storage.transaction(tenantId, async (tx) => {
      const row = tx.get('reservation', JSON.stringify([tenantId, requestId]));
      if (
        row?.dispatch_state === 'dispatched' &&
        (!row.upstream_request_id || row.upstream_request_id === upstreamRequestId)
      )
        this.save(tx, { ...row, upstream_request_id: upstreamRequestId });
    });
  }
  async saveReceipt(receipt: RecoveryReceipt) {
    await this.storage.transaction(receipt.tenantId, async (tx) => {
      const row = tx.get('reservation', JSON.stringify([receipt.tenantId, receipt.requestId]));
      if (
        row &&
        ['reserved', 'uncertain'].includes(row.state) &&
        row.reconciliation_context?.event?.id === receipt.id &&
        (!row.recovery_receipt || row.recovery_receipt.errorCode === 'usage_unavailable')
      )
        this.save(tx, {
          ...row,
          recovery_receipt: receipt,
          reconciliation_next_at: new Date().toISOString(),
          reconciliation_state: 'pending',
          reconciliation_error: null
        });
    });
  }
  async claim(limit = 25): Promise<ReconciliationClaim[]> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000)
      throw Error('invalid_reconciliation_limit');
    return this.storage.transaction('*', async (tx) => {
      const now = new Date().toISOString();
      const lease = newEntityId();
      const due = tx
        .list('reservation')
        .filter(
          (r) =>
            ['reserved', 'uncertain'].includes(r.state) &&
            ['pending', 'retry'].includes(r.reconciliation_state) &&
            r.reconciliation_next_at <= now &&
            (!r.reconciliation_lease_until || r.reconciliation_lease_until < now)
        )
        .sort(
          (a, b) =>
            String(a.reconciliation_next_at).localeCompare(String(b.reconciliation_next_at)) ||
            String(a.id).localeCompare(String(b.id))
        )
        .slice(0, limit);
      return due.map((row) => {
        const claim = {
          ...row,
          reconciliation_lease: lease,
          reconciliation_lease_until: new Date(Date.now() + 600_000).toISOString(),
          reconciliation_attempts: row.reconciliation_attempts + 1
        };
        this.save(tx, claim);
        return claim as unknown as ReconciliationClaim;
      });
    });
  }
  async finish(
    id: string,
    lease: string,
    state: 'done' | 'retry' | 'manual',
    code: string | null,
    attempts: number
  ): Promise<'done' | 'retry' | 'manual' | undefined> {
    return this.storage.transaction('*', async (tx) => {
      const row = tx
        .list('reservation')
        .find((r) => r.id === id && r.reconciliation_lease === lease);
      if (!row) return undefined;
      const terminal = ['settled', 'released'].includes(row.state);
      const nextState = terminal ? 'done' : state;
      const now = new Date().toISOString();
      this.save(tx, {
        ...row,
        reconciliation_state: nextState,
        reconciliation_error: terminal && state !== 'done' ? null : code,
        reconciliation_next_at: new Date(
          Date.now() + Math.min(3_600_000, 30_000 * 2 ** Math.min(attempts - 1, 7))
        ).toISOString(),
        reconciliation_lease: null,
        reconciliation_lease_until: null,
        reconciled_at: state === 'done' ? now : row.reconciled_at
      });
      return nextState;
    });
  }
  async list(tenantId: string, after: string | null = null) {
    return this.storage.transaction(tenantId, async (tx) => {
      const pending = tx
        .list('reservation')
        .filter((r) => ['reserved', 'uncertain'].includes(r.state))
        .sort((a, b) => String(a.id).localeCompare(String(b.id)));
      const items = pending
        .filter((r) => after === null || r.id > after)
        .slice(0, 201)
        .map((row) =>
          Object.fromEntries(
            [
              'id',
              'request_id',
              'user_id',
              'account_id',
              'state',
              'estimated_cost',
              'created_at',
              'dispatch_state',
              'upstream_request_id',
              'reconciliation_state',
              'reconciliation_attempts',
              'reconciliation_error',
              'reconciliation_next_at',
              'reconciled_at'
            ].map((key) => [key, row[key] ?? null])
          )
        );
      const groups = new Map<
        string,
        { reconciliation_state: string; count: number; reserved_cost: string }
      >();
      for (const row of pending) {
        const group = groups.get(row.reconciliation_state) ?? {
          reconciliation_state: row.reconciliation_state,
          count: 0,
          reserved_cost: '0'
        };
        group.count++;
        group.reserved_cost = formatPicos(
          decimalToPicos(group.reserved_cost) + decimalToPicos(row.estimated_cost)
        );
        groups.set(row.reconciliation_state, group);
      }
      return {
        items: items.slice(0, 200),
        nextCursor: items.length > 200 ? String(items[199]!.id) : null,
        summary: Array.from(groups.values())
      };
    });
  }
}
