import { formatPicos, accountBudgetTotals, type BudgetRow } from '@keeco/usage';
import type { MonthlyQuotaAdminStore, MonthlyQuotaOperation } from './monthly-quota-admin-store.js';
import type { SqliteBudgetStorage, SqliteBudgetTransaction } from './budget-store-sqlite.js';
import { SqliteTenantQuotaEditor } from './tenant-quota-store-sqlite.js';
import { SqliteMonthlyReconciliation } from './reconciliation-store-sqlite.js';
import { SqliteCostGovernanceStore } from './cost-governance-store-sqlite.js';
import { tenantCostGovernance } from '../cost-governance.js';
export class SqliteMonthlyQuotaAdmin implements MonthlyQuotaAdminStore<SqliteBudgetTransaction> {
  readonly editor;
  readonly reconciliation;
  constructor(readonly budget: SqliteBudgetStorage) {
    this.editor = new SqliteTenantQuotaEditor(budget);
    this.reconciliation = new SqliteMonthlyReconciliation(budget);
  }
  transaction<T>(tenantId: string, work: (tx: SqliteBudgetTransaction) => Promise<T>) {
    return this.budget.transaction(tenantId, work);
  }
  async subjectExists(
    tx: SqliteBudgetTransaction,
    tenantId: string,
    type: 'tenant' | 'team',
    id: string
  ) {
    if (type === 'tenant')
      return (
        id === tenantId &&
        !!(await this.budget.database.query('SELECT 1 FROM identity_tenants WHERE id=?', [id])).rows
          .length
      );
    const row = tx.get('team', id);
    return !!row && !row.deleted && row.status === 'active';
  }
  costGovernance(tenantId: string, query: Record<string, unknown>) {
    return tenantCostGovernance(new SqliteCostGovernanceStore(this.budget), tenantId, query);
  }
  async execute(
    tx: SqliteBudgetTransaction | null,
    operation: MonthlyQuotaOperation,
    values: unknown[]
  ): Promise<{ rows: BudgetRow[]; rowCount: number | null }> {
    if (!tx)
      return this.transaction(operation === 'ratesPage' ? '*' : String(values[0]), (inner) =>
        this.execute(inner, operation, values)
      );
    if (!tx.active || tx.database !== this.budget.database)
      throw Error('foreign_or_closed_quota_transaction');
    const [a, b, c, d, e, f, g, h, i, j, k, l] = values;
    const now = new Date().toISOString();
    const result = (...rows: (BudgetRow | undefined)[]) => ({
      rows: rows.filter((r): r is BudgetRow => !!r),
      rowCount: rows.filter(Boolean).length
    });
    switch (operation) {
      case 'audit':
        tx.statements.push({
          sql: "INSERT INTO identity_audit_log(tenant_id,actor_user_id,action,resource_type,resource_id,payload,created_at) VALUES(?,?,?,'monthly_quota',?,?,?)",
          params: [String(b), String(c), String(d), String(e), String(f), now]
        });
        return result();
      case 'memberSubject':
        return result(
          ...(
            await this.budget.database.query(
              `SELECT m.user_id FROM identity_account_memberships m JOIN identity_users u ON u.id=m.user_id AND u.tenant_id=m.tenant_id AND u.status='active' WHERE m.tenant_id=? AND m.status='linked' AND ((?='user' AND m.user_id=?) OR (?='account' AND m.account_id=?))`,
              [String(a), String(b), String(c), String(b), String(c)]
            )
          ).rows
        );
      case 'tenantQuota':
        return result(tx.get('tenant', String(a)));
      case 'reconciliationError':
        return result(tx.list('reservation').find((r) => r.tenant_id === a && r.id === b));
      case 'retryReconciliation': {
        const row = tx
          .list('reservation')
          .find(
            (r) =>
              r.tenant_id === a &&
              r.id === b &&
              r.reconciliation_state === 'manual' &&
              ['reserved', 'uncertain'].includes(r.state) &&
              (!r.reconciliation_lease_until || r.reconciliation_lease_until < now)
          );
        if (!row) return result();
        return result(
          tx.save('reservation', JSON.stringify([a, row.request_id]), {
            ...row,
            reconciliation_state: 'pending',
            reconciliation_attempts: 0,
            reconciliation_next_at: now,
            reconciliation_error: null,
            reconciliation_lease: null,
            reconciliation_lease_until: null
          })
        );
      }
      case 'policy':
        return result(tx.get('policy', JSON.stringify([a, b, c])));
      case 'upsertPolicy': {
        const key = JSON.stringify([b, c, d]),
          previous = tx.get('policy', key);
        return result(
          tx.save('policy', key, {
            id: previous?.id ?? a,
            tenant_id: b,
            subject_type: c,
            subject_id: d,
            token_limit: e,
            cost_limit: f,
            warning_thresholds: g,
            overage_policy: h,
            temporary_allowance_tokens: i,
            temporary_allowance_cost: j,
            status: k,
            updated_by: l,
            created_at: previous?.created_at ?? now,
            updated_at: now
          })
        );
      }
      case 'savePeriodLimits':
        return this.budget.execute(tx, 'savePeriodLimits', [g, a, b, c, d, e, f]);
      case 'period':
        return this.budget.execute(tx, 'periodForSubject', values);
      case 'resetPeriod': {
        const row = tx.list('period').find((r) => r.id === a);
        if (row)
          tx.save(
            'period',
            JSON.stringify([row.tenant_id, row.subject_type, row.subject_id, row.month]),
            { ...row, used_tokens: '0', used_cost: '0', updated_at: now }
          );
        return result();
      }
      case 'ratesPage': {
        const limit = Number(a),
          requested = Number(b);
        const all = tx
          .list('rate')
          .sort(
            (x, y) =>
              String(y.rate_date).localeCompare(String(x.rate_date)) ||
              String(x.base_currency).localeCompare(String(y.base_currency)) ||
              String(x.quote_currency).localeCompare(String(y.quote_currency))
          );
        const current = Math.min(requested, Math.max(1, Math.ceil(all.length / limit)));
        const rows = all
          .slice((current - 1) * limit, current * limit)
          .map((r) => ({ ...r, total: all.length, current }));
        return result(...(rows.length ? rows : [{ total: 0, current: 1, base_currency: null }]));
      }
      case 'riskRows': {
        const bindings = new Map(
          (
            await this.budget.database.query(
              'SELECT user_id,account_id FROM billing_account_subjects WHERE tenant_id=?',
              [String(a)]
            )
          ).rows.map((r) => [String(r.user_id), String(r.account_id)])
        );
        const groups = new Map<string, BudgetRow[]>();
        for (const row of tx.list('period').filter((r) => r.month === b)) {
          const account = row.subject_type === 'user' ? bindings.get(row.subject_id) : null;
          const key = JSON.stringify([
            account ? 'account' : row.subject_type,
            account ?? row.subject_id
          ]);
          const rows = groups.get(key) ?? [];
          rows.push(row);
          groups.set(key, rows);
        }
        const names = new Map<string, string>();
        for (const row of (
          await this.budget.database.query(
            'SELECT id,display_name FROM identity_users WHERE tenant_id=?',
            [String(a)]
          )
        ).rows)
          names.set('user:' + row.id, String(row.display_name));
        for (const row of (
          await this.budget.database.query(
            'SELECT account_id,display_name FROM identity_account_credentials WHERE account_id IN(SELECT account_id FROM billing_account_subjects WHERE tenant_id=?)',
            [String(a)]
          )
        ).rows)
          names.set('account:' + row.account_id, String(row.display_name));
        const tenant = (
          await this.budget.database.query('SELECT name FROM identity_tenants WHERE id=?', [
            String(a)
          ])
        ).rows[0];
        if (tenant) names.set('tenant:' + a, String(tenant.name));
        for (const team of tx.list('team')) names.set('team:' + team.id, team.name);
        const rows: BudgetRow[] = [];
        for (const [key, periods] of groups) {
          const [type, id] = JSON.parse(key) as [string, string];
          const own = periods.find((r) => r.subject_type === type) ?? periods[0]!;
          const totals = accountBudgetTotals(periods);
          const policy =
            type === 'account'
              ? await this.budget.accountPolicy(tx, String(a), id)
              : tx.get('policy', JSON.stringify([a, type, id]));
          rows.push({
            ...own,
            subject_type: type,
            subject_id: id,
            used_tokens: totals.usedTokens.toString(),
            used_cost: formatPicos(totals.usedCost),
            reserved_tokens: totals.reservedTokens.toString(),
            reserved_cost: formatPicos(totals.reservedCost),
            subject_label: names.get(type + ':' + id) ?? id,
            overage_policy: policy?.status === 'active' ? policy.overage_policy : 'block',
            warning_thresholds:
              policy?.status === 'active' ? policy.warning_thresholds : [80, 90, 100]
          });
        }
        return result(...rows);
      }
    }
  }
}
