import { personalDataOwnerRef, type PersonalDataOwner } from '@keeco/identity/portable';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  companionSettingsSchema,
  storedSessionGoalExecutionSchema,
  type CompanionSettings
} from '@keeco/contracts';
import type { SessionGoalRecord } from '@keeco/session';

/** Limit the complete UTF-8 JSON envelope (including escaping) on both hosts. */
export const COMPANION_GOAL_PREPARE_MAX_BYTES = 1_048_576;
const maxHistoryLength = 500_000;
const id = z.uuidv7().regex(/^[a-f0-9-]+$/);
export const companionGoalMigrationSchema = z.strictObject({
  version: z.literal(1),
  goalId: id,
  accountId: id,
  sourceSessionId: id,
  sourceRevision: z.number().int().nonnegative(),
  sourceStatus: z.enum(['active', 'paused']),
  objective: z.string().trim().min(1).max(20_000),
  remainingWakes: z.number().int().min(1).max(1000),
  remainingTokens: z.number().int().positive().max(1_000_000_000).nullable(),
  deadline: z.iso.datetime().nullable(),
  intervalMs: z.number().int().min(1000).max(86_400_000).nullable(),
  nextWake: z.iso.datetime().nullable(),
  delegatedTools: companionSettingsSchema.shape.delegatedTools,
  execution: storedSessionGoalExecutionSchema.nullable(),
  /** Authorized text is context only, never imported as executable inputs or credentials. */
  history: z.string().max(maxHistoryLength)
});
export type CompanionGoalMigration = z.infer<typeof companionGoalMigrationSchema>;
export function companionGoalMigrationDigest(value: CompanionGoalMigration): string {
  const json = JSON.stringify(companionGoalMigrationSchema.parse(value));
  if (Buffer.byteLength(json, 'utf8') > COMPANION_GOAL_PREPARE_MAX_BYTES)
    throw new CompanionResidencyError('companion_migration_payload_too_large');
  return createHash('sha256').update(json).digest('hex');
}
export class CompanionResidencyError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** Run only over a source owner snapshot whose execution and budget reservations have settled. */
export function prepareCompanionGoalMigration(input: {
  accountId: string;
  sourceOwner?: PersonalDataOwner;
  goal: SessionGoalRecord;
  settings: CompanionSettings;
  wakes: number;
  budget: { charged: number; reserved: number } | null;
  history: string;
  now?: Date;
}): CompanionGoalMigration {
  const { goal, settings, budget } = input;
  if (
    !['active', 'paused'].includes(goal.status) ||
    !goal.authorization?.companionPolicy ||
    JSON.stringify(personalDataOwnerRef(goal.authorization.companionPolicy)) !==
      JSON.stringify(personalDataOwnerRef(input.sourceOwner ?? { accountId: input.accountId }))
  )
    throw new CompanionResidencyError('companion_goal_not_migratable');
  if (!settings.enabled || !settings.continuous)
    throw new CompanionResidencyError('companion_continuation_disabled');
  if (!Number.isSafeInteger(input.wakes) || input.wakes < 0)
    throw new CompanionResidencyError('companion_goal_usage_invalid');
  const remainingWakes =
    Math.min(goal.quota?.maxWakes ?? 1, goal.continuationPolicy?.maxWakes ?? 1000) - input.wakes;
  let remainingTokens: number | null = null;
  if (goal.quota?.maxTokens !== undefined) {
    if (
      !budget ||
      ![budget.charged, budget.reserved, budget.charged + budget.reserved].every(
        (n) => Number.isSafeInteger(n) && n >= 0
      )
    )
      throw new CompanionResidencyError('companion_goal_usage_invalid');
    // An unsettled provider call is not safe to resume on another host.
    if (budget.reserved !== 0) throw new CompanionResidencyError('companion_goal_unsettled');
    remainingTokens = goal.quota.maxTokens - budget.charged;
  }
  const deadline =
    goal.quota?.maxElapsedMs === undefined
      ? null
      : new Date(goal.createdAt.getTime() + goal.quota.maxElapsedMs).toISOString();
  if (
    remainingWakes < 1 ||
    (remainingTokens !== null && remainingTokens < 1) ||
    (deadline && Date.parse(deadline) - (input.now ?? new Date()).getTime() < 60_000)
  )
    throw new CompanionResidencyError('companion_goal_budget_exhausted');
  if (input.history.length > maxHistoryLength)
    throw new CompanionResidencyError('companion_migration_payload_too_large');
  return companionGoalMigrationSchema.parse({
    version: 1,
    goalId: goal.id,
    accountId: input.accountId,
    sourceSessionId: goal.sessionId,
    sourceRevision: goal.revision,
    sourceStatus: goal.status,
    objective: goal.objective,
    remainingWakes,
    remainingTokens,
    deadline,
    intervalMs: goal.continuationPolicy?.intervalMs ?? null,
    nextWake: goal.nextWake?.toISOString() ?? null,
    delegatedTools: settings.delegatedTools,
    execution: goal.authorization?.execution ?? null,
    history: input.history
  });
}

/** Cloud configuration is independently authorized; migration may never expand tool access. */
export function assertCompanionGoalDestination(
  input: CompanionGoalMigration,
  accountId: string,
  settings: CompanionSettings,
  now = new Date()
) {
  if (input.accountId !== accountId)
    throw new CompanionResidencyError('companion_account_claim_required');
  if (!settings.acceptMigratedGoals || !settings.enabled || !settings.continuous)
    throw new CompanionResidencyError('companion_cloud_not_authorized');
  if (settings.delegatedTools.some((tool) => !input.delegatedTools.includes(tool)))
    throw new CompanionResidencyError('companion_cloud_tools_exceed_source');
  if (input.deadline && Date.parse(input.deadline) - now.getTime() < 60_000)
    throw new CompanionResidencyError('companion_goal_budget_exhausted');
}
