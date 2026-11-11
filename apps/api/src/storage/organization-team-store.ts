import type { BudgetRow, MonthlyBudgetEngine } from '@keeco/usage';
export type OrganizationTeamOperation =
  | 'parents'
  | 'organizationLock'
  | 'budgetLock'
  | 'audit'
  | 'getTeam'
  | 'insertTeam'
  | 'cycleDay'
  | 'descendants'
  | 'primaryMembers'
  | 'refreshTeamLimits'
  | 'existsTeam'
  | 'hasDependents'
  | 'deleteTeam'
  | 'verifyTeam'
  | 'verifyUsers'
  | 'deleteMember'
  | 'clearPrimary'
  | 'upsertMember'
  | 'detachSync'
  | 'hasPolicy';
export interface OrganizationTeamStore<Tx> {
  budget: Pick<MonthlyBudgetEngine<Tx>, 'refreshCurrentLimitsInTransaction'>;
  transaction<T>(tenantId: string, work: (tx: Tx) => Promise<T>): Promise<T>;
  execute(
    tx: Tx,
    operation: OrganizationTeamOperation,
    values: unknown[]
  ): Promise<{ rows: BudgetRow[]; rowCount: number | null }>;
  update(tx: Tx, id: string, tenantId: string, changes: Record<string, unknown>): Promise<void>;
  teamRows(tx: Tx | null, tenantId: string, id?: string): Promise<BudgetRow[]>;
}
