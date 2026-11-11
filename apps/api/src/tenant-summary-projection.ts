import { decimalToPicos } from '@keeco/usage';
export function tenantSummary(
  id: string,
  usage: {
    activeMembers: number;
    tokens: number;
    cost: string;
    unknownCost: boolean;
    missingUsage: boolean;
  },
  runs: { running: number; pending: number } | null,
  audit: {
    id: string;
    actorId: string | null;
    action: string;
    resourceType: string;
    resourceId: string;
    createdAt: Date;
  } | null
) {
  return {
    activeMembers: usage.activeMembers,
    runningInstances: runs?.running ?? null,
    queuedInstances: runs?.pending ?? null,
    monthlyTokens: usage.missingUsage ? null : usage.tokens,
    monthlyCostCents: usage.unknownCost
      ? null
      : Number((decimalToPicos(usage.cost) + 5_000_000_000n) / 10_000_000_000n),
    latestActivity: audit
      ? {
          id: audit.id,
          tenantId: id,
          actorId: audit.actorId ?? undefined,
          action: audit.action,
          resourceType: audit.resourceType,
          resourceId: audit.resourceId,
          createdAt: audit.createdAt.toISOString()
        }
      : null
  };
}
