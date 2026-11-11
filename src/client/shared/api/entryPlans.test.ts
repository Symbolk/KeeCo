import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CollaborationRuntimeChannel,
  draftEntryPlan,
  getEntryPlan
} from '@keeco/plugins/builtin/sessions/client/api/collaborationRuntime';
import { parseEntryPlan, type EntryPlan } from './entryPlans';

function draft(): EntryPlan {
  return {
    ref: { planId: 'plan', planRevision: 1, digest: `sha256:${'a'.repeat(64)}` },
    supersedes: null,
    createdAt: '2026-09-12T00:00:00Z',
    content: {
      goal: 'review',
      collaborationId: '',
      contextPolicy: 'smart',
      participants: [],
      plugins: { collaborationPluginIds: [], agentOverrides: [] },
      pluginCapabilities: [],
      knowledgeGrants: [],
      runtimeMode: null,
      permissionMode: 'always_ask',
      attachmentIds: [],
      rationale: [],
      degradationReason: '',
      artifacts: [],
      preferences: {
        permissionMode: 'always_ask',
        modelPreference: 'auto',
        thinkingEffort: 'standard',
        speedPreference: 'balanced'
      },
      compilationModelId: 'model'
    }
  };
}

function ack(plan: EntryPlan) {
  return {
    version: 1 as const,
    kind: 'ack' as const,
    type: 'command.accepted',
    id: 'ack',
    scope: 'collaboration' as const,
    payload: { accepted: true, plan }
  };
}

afterEach(() => vi.restoreAllMocks());

describe('entry plan protocol', () => {
  it('parses a versioned draft with explicit empty selections', () => {
    expect(parseEntryPlan(draft()).content.plugins.collaborationPluginIds).toEqual([]);
  });

  it.each([
    (plan: EntryPlan) => ({ ...plan, ref: { ...plan.ref, digest: '' } }),
    (plan: EntryPlan) => ({ ...plan, ref: { ...plan.ref, planRevision: 0 } }),
    (plan: EntryPlan) => ({ ...plan, content: { ...plan.content, contextPolicy: ['smart'] } }),
    (plan: EntryPlan) => ({ ...plan, content: { ...plan.content, permissionMode: 'full_access' } }),
    (plan: EntryPlan) => ({
      ...plan,
      content: { ...plan.content, participants: [{ capability: { id: 'forged' } }] }
    })
  ])('rejects invalid review artifacts', (mutate) => {
    expect(() => parseEntryPlan(mutate(draft()))).toThrow('入口计划格式无效');
  });

  it('keeps input idempotency without reusing an in-flight transport ID', async () => {
    const command = vi
      .spyOn(CollaborationRuntimeChannel.prototype, 'command')
      .mockResolvedValue(ack(draft()));
    await Promise.all([
      draftEntryPlan({ requestKey: 'stable', goal: 'review', agentIds: [] }),
      draftEntryPlan({ requestKey: 'stable', goal: 'review', agentIds: [] })
    ]);
    expect(command).toHaveBeenCalledTimes(2);
    for (const call of command.mock.calls) {
      expect(call[0]).toBe('plan.draft');
      expect(call[2]).toMatchObject({ requestKey: 'stable', agentIds: [] });
      expect(call[3]).not.toHaveProperty('id');
    }
  });

  it('rejects a reopened plan from a different revision or collaboration', async () => {
    vi.spyOn(CollaborationRuntimeChannel.prototype, 'command').mockResolvedValue(ack(draft()));
    await expect(getEntryPlan({ ...draft().ref, planRevision: 2 })).rejects.toThrow(
      '入口计划版本或目标会话不匹配'
    );
    await expect(getEntryPlan(draft().ref, 'other')).rejects.toThrow(
      '入口计划版本或目标会话不匹配'
    );
  });
});
