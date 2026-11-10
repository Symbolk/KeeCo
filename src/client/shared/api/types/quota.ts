import type { UsageBillingPeriod } from './usage';
import type { QuotaActionDetail } from './common';

// ---- Quota ----

export interface TenantQuota {
  id: string;
  tenantId: string;
  maxUsers: number;
  maxInstances: number;
  maxRunningInstances: number;
  /** 每月周期起始日；例如 6 日对应 08-06 至 09-05，短月不存在该日期时使用月末。 */
  billingCycleDay: number;
  monthlyTokenLimit: number;
  monthlyCostLimitCents: number;
  /** 全员成员默认月度 Token 上限，0 表示无上限；保存后同步为成员当前有效额度，后续以最后保存为准。 */
  memberMonthlyTokenLimit: number;
  /** 全员成员默认月度费用上限（分），0 表示无上限；保存后同步为成员当前有效额度，后续以最后保存为准。 */
  memberMonthlyCostLimitCents: number;
  createdAt: string;
  updatedAt: string;
}

export interface UpdateTenantQuotaRequest {
  maxUsers?: number;
  maxInstances?: number;
  maxRunningInstances?: number;
  billingCycleDay?: number;
  monthlyTokenLimit?: number;
  monthlyCostLimitCents?: number;
  memberMonthlyTokenLimit?: number;
  memberMonthlyCostLimitCents?: number;
  reason?: string;
  acknowledged?: boolean;
}

export type AccountQuota = {
  accountId?: string;
  fundingSource?: { kind: 'enterprise' | 'account'; ownerId: string };
  tenantId: string;
  tenantName: string;
  kind: 'personal' | 'organization' | 'team';
} & (
  | { status: 'available'; quota: MonthlyQuota }
  | {
      status: 'not_configured' | 'unavailable' | 'authentication_required';
    }
);

export interface MonthlyQuota {
  accountId?: string;
  fundingSource?: { kind: 'enterprise' | 'account'; ownerId: string };
  reservedTokens?: string;
  reservedCost?: string;
  tenantId: string;
  subjectType: 'tenant' | 'team' | 'user' | 'account';
  subjectId: string;
  month: string;
  billingPeriod?: UsageBillingPeriod;
  tokenLimit: number;
  costLimitCents: number;
  usedTokens: number;
  usedCostCents: number;
  reservedCostCents?: number;
  availableCostCents?: number | null;
  availableCost?: string | null;
}

export type OveragePolicy = 'notify' | 'limit' | 'block' | 'approve';

export interface QuotaPolicy {
  id: string;
  tenantId: string;
  subjectType: 'tenant' | 'team' | 'user' | 'account';
  subjectId: string;
  tokenLimit: number;
  costLimitYuan: number;
  costLimitCents: number;
  warningThresholds: number[];
  overagePolicy: OveragePolicy;
  temporaryAllowanceTokens: number;
  temporaryAllowanceCostYuan: number;
  temporaryAllowanceCostCents: number;
  status: string;
  updatedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertQuotaPolicyRequest {
  subjectType: 'tenant' | 'team' | 'user' | 'account';
  subjectId?: string;
  tokenLimit?: number;
  costLimitYuan?: number;
  costLimitCents?: number;
  warningThresholds?: number[];
  overagePolicy?: OveragePolicy;
  temporaryAllowanceTokens?: number;
  temporaryAllowanceCostYuan?: number;
  temporaryAllowanceCostCents?: number;
  status?: string;
}

export interface QuotaUsageResetRequest {
  subjectType: 'tenant' | 'team' | 'user' | 'account';
  subjectId: string;
  month?: string;
  reason?: string;
  acknowledged?: boolean;
}

export interface QuotaRisk {
  tenantId: string;
  subjectType: 'tenant' | 'team' | 'user' | 'account';
  subjectId: string;
  subjectLabel: string;
  month: string;
  tokenLimit: number;
  costLimitCents: number;
  usedTokens: number;
  usedCostCents: number;
  tokenPercent: number;
  costPercent: number;
  triggeredLevel: number;
  overagePolicy: OveragePolicy;
  primarySource: 'tokens' | 'cost';
  recommendedAction: string;
}

export interface QuotaActionRequest {
  subjectType: 'tenant' | 'team' | 'user' | 'account';
  subjectId?: string;
  action: string;
  detail?: QuotaActionDetail;
}
