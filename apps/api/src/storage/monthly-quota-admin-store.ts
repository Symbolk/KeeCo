import type { BudgetRow, BudgetStorage, MonthlyReconciliationStore } from '@keeco/usage';
import type { TenantQuotaEditor } from '../tenant-quota-service.js';
export type MonthlyQuotaOperation =
  | 'audit'
  | 'memberSubject'
  | 'tenantQuota'
  | 'reconciliationError'
  | 'retryReconciliation'
  | 'policy'
  | 'upsertPolicy'
  | 'savePeriodLimits'
  | 'period'
  | 'resetPeriod'
  | 'riskRows'
  | 'ratesPage';
export interface MonthlyQuotaAdminStore<Tx> {
  budget: BudgetStorage<Tx>;
  editor: TenantQuotaEditor<Tx>;
  reconciliation: Pick<MonthlyReconciliationStore, 'list'>;
  transaction<T>(tenantId: string, work: (tx: Tx) => Promise<T>): Promise<T>;
  subjectExists(tx: Tx, tenantId: string, type: 'tenant' | 'team', id: string): Promise<boolean>;
  execute(
    tx: Tx | null,
    operation: MonthlyQuotaOperation,
    values: unknown[]
  ): Promise<{ rows: BudgetRow[]; rowCount: number | null }>;
  costGovernance(tenantId: string, query: Record<string, unknown>): Promise<unknown>;
}
