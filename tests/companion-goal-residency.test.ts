import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { defaultCompanionSettings } from '@keeco/contracts';
import {
  COMPANION_GOAL_PREPARE_MAX_BYTES,
  prepareCompanionGoalMigration,
  assertCompanionGoalDestination,
  companionGoalMigrationDigest
} from '@keeco/h2h';
import type { SessionGoalRecord } from '@keeco/session';
function fixture() {
  const accountId = newEntityId(),
    now = new Date();
  const settings = {
    ...defaultCompanionSettings(),
    enabled: true,
    continuous: true,
    acceptMigratedGoals: true
  };
  const goal = {
    id: newEntityId(),
    sessionId: newEntityId(),
    revision: 0,
    status: 'active',
    objective: '继续处理',
    createdAt: new Date(now.getTime() - 120000),
    nextWake: now,
    quota: { maxWakes: 10, maxTokens: 10000, maxElapsedMs: 900000 },
    continuationPolicy: { maxWakes: 8, intervalMs: 60000 },
    authorization: {
      companionPolicy: { accountId, revision: 1 },
      execution: { modelId: 'source-model' }
    }
  } as SessionGoalRecord;
  return {
    accountId,
    goal,
    settings,
    wakes: 3,
    budget: { charged: 2000, reserved: 0 },
    history: 'user: context',
    now
  };
}
it('preserves UUID, remaining limits and original deadline without renewing authority', () => {
  const f = fixture(),
    manifest = prepareCompanionGoalMigration(f);
  expect(manifest).toMatchObject({
    goalId: f.goal.id,
    sourceRevision: 0,
    remainingWakes: 5,
    remainingTokens: 8000,
    deadline: new Date(f.goal.createdAt.getTime() + 900000).toISOString()
  });
  expect(companionGoalMigrationDigest(manifest)).toBe(
    companionGoalMigrationDigest({ ...manifest })
  );
  expect(() =>
    assertCompanionGoalDestination(manifest, f.accountId, f.settings, f.now)
  ).not.toThrow();
});
it('refuses unsettled usage, exhausted limits and account or cloud authorization mismatch', () => {
  const f = fixture();
  expect(() =>
    prepareCompanionGoalMigration({ ...f, budget: { charged: 0, reserved: 1 } })
  ).toThrow('companion_goal_unsettled');
  expect(() => prepareCompanionGoalMigration({ ...f, wakes: 8 })).toThrow(
    'companion_goal_budget_exhausted'
  );
  expect(() =>
    prepareCompanionGoalMigration({ ...f, budget: { charged: 10000, reserved: 0 } })
  ).toThrow('companion_goal_budget_exhausted');
  const m = prepareCompanionGoalMigration(f);
  expect(() => assertCompanionGoalDestination(m, newEntityId(), f.settings)).toThrow(
    'companion_account_claim_required'
  );
  expect(() =>
    assertCompanionGoalDestination(m, f.accountId, { ...f.settings, acceptMigratedGoals: false })
  ).toThrow('companion_cloud_not_authorized');
  expect(() =>
    assertCompanionGoalDestination(
      m,
      f.accountId,
      f.settings,
      new Date(Date.parse(m.deadline!) - 59000)
    )
  ).toThrow('companion_goal_budget_exhausted');
});

it('counts the complete UTF-8 JSON envelope at the byte boundary', () => {
  const manifest = prepareCompanionGoalMigration({ ...fixture(), history: '' });
  const available = COMPANION_GOAL_PREPARE_MAX_BYTES - Buffer.byteLength(JSON.stringify(manifest));
  manifest.history = '中'.repeat(Math.floor(available / 3)) + 'a'.repeat(available % 3);
  expect(Buffer.byteLength(JSON.stringify(manifest))).toBe(COMPANION_GOAL_PREPARE_MAX_BYTES);
  expect(companionGoalMigrationDigest(manifest)).toMatch(/^[a-f0-9]{64}$/);
  expect(() =>
    companionGoalMigrationDigest({ ...manifest, history: manifest.history + 'x' })
  ).toThrow('companion_migration_payload_too_large');
});
