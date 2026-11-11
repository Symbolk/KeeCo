import { MonthlyBudgetError, decimalToPicos, type BudgetRow } from '@keeco/usage';
export type QuotaActor = { tenantId: string; userId: string };
export interface TenantQuotaEditor<Tx> {
  transaction<T>(actor: QuotaActor, work: (tx: Tx) => Promise<T>): Promise<T>;
  ensureOrganization(tx: Tx, tenantId: string): Promise<void>;
  get(tx: Tx, tenantId: string): Promise<BudgetRow | undefined>;
  update(tx: Tx, tenantId: string, changes: Record<string, number>): Promise<void>;
  refresh(tx: Tx, tenantId: string, refresh: { tenant: boolean; members: boolean }): Promise<void>;
  audit(tx: Tx, actor: QuotaActor, payload: unknown): Promise<void>;
}
const safe = (value: unknown) => {
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw new MonthlyBudgetError('billing_display_overflow', 503);
  return n;
};
const cents = (value: string) => safe((decimalToPicos(value) + 5_000_000_000n) / 10_000_000_000n);
export const tenantQuotaView = (r: BudgetRow) => ({
  id: r.tenant_id,
  tenantId: r.tenant_id,
  maxUsers: r.max_users,
  maxInstances: r.max_instances,
  maxRunningInstances: r.max_running_instances,
  billingCycleDay: r.billing_cycle_day,
  monthlyTokenLimit: safe(r.monthly_token_limit),
  monthlyCostLimitCents: cents(r.monthly_cost_limit),
  memberMonthlyTokenLimit: safe(r.member_monthly_token_limit),
  memberMonthlyCostLimitCents: cents(r.member_monthly_cost_limit),
  createdAt: r.created_at,
  updatedAt: r.updated_at
});
export const tenantQuotaColumns: Readonly<Record<string, string>> = {
  maxUsers: 'max_users',
  maxInstances: 'max_instances',
  maxRunningInstances: 'max_running_instances',
  billingCycleDay: 'billing_cycle_day',
  monthlyTokenLimit: 'monthly_token_limit',
  monthlyCostLimitCents: 'monthly_cost_limit_cents',
  memberMonthlyTokenLimit: 'member_monthly_token_limit',
  memberMonthlyCostLimitCents: 'member_monthly_cost_limit_cents'
};
export function updateTenantQuota<Tx>(
  storage: TenantQuotaEditor<Tx>,
  actor: QuotaActor,
  body: Record<string, unknown>,
  confirmation?: { reason: string; acknowledged: true }
) {
  const changes: Record<string, number> = {};
  for (const [field, column] of Object.entries(tenantQuotaColumns)) {
    const value = body[field];
    if (value === undefined) continue;
    if (
      typeof value !== 'number' ||
      !Number.isSafeInteger(value) ||
      value < 0 ||
      (field === 'billingCycleDay' && (value < 1 || value > 31)) ||
      (['maxUsers', 'maxInstances', 'maxRunningInstances'].includes(field) && value > 2147483647)
    )
      throw new MonthlyBudgetError('invalid_quota', 400);
    changes[column] = value;
  }
  if (!Object.keys(changes).length) throw new MonthlyBudgetError('invalid_quota', 400);
  return storage.transaction(actor, async (tx) => {
    if (confirmation) await storage.ensureOrganization(tx, actor.tenantId);
    const previous = await storage.get(tx, actor.tenantId);
    if (!previous) throw new MonthlyBudgetError('billing_policy_unavailable', 503);
    await storage.update(tx, actor.tenantId, changes);
    const updated = await storage.get(tx, actor.tenantId);
    if (!updated) throw new MonthlyBudgetError('billing_policy_unavailable', 503);
    await storage.refresh(tx, actor.tenantId, {
      tenant: body.monthlyTokenLimit !== undefined || body.monthlyCostLimitCents !== undefined,
      members:
        body.memberMonthlyTokenLimit !== undefined || body.memberMonthlyCostLimitCents !== undefined
    });
    const after = tenantQuotaView(updated);
    await storage.audit(
      tx,
      actor,
      confirmation ? { before: tenantQuotaView(previous), after, ...confirmation } : after
    );
    return updated;
  });
}
