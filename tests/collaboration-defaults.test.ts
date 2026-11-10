import { describe, expect, it, vi } from 'vitest';
import {
  AgentRunService,
  ExecutionBindingAuthority,
  InMemoryRunStore,
  requestedModelParameters
} from '@keeco/agent-runtime';
import {
  CollaborationService,
  InMemoryCollaborationStore,
  InMemoryCollaborationDefaultsStore
} from './helpers/retired-collaboration/index.js';
import { executionPreferenceProfile } from './fixtures/model-parameters.js';

describe('execution preference intent and default snapshots', () => {
  it('maps shorthand preferences with explicit canonical parameters taking precedence', () => {
    expect(requestedModelParameters({})).toBeUndefined();
    expect(
      requestedModelParameters({ thinkingEffort: 'standard', speedPreference: 'fast' })
    ).toEqual({ 'reasoning.effort': 'medium', 'execution.speed': 'fast' });
    expect(
      requestedModelParameters({
        thinkingEffort: 'high',
        speedPreference: 'fast',
        modelParameters: { 'reasoning.effort': 'low', 'execution.speed': 'stable' }
      })
    ).toEqual({ 'reasoning.effort': 'low', 'execution.speed': 'stable' });
    const input = { idempotencyKey: 'same-preferences', prompt: 'same' };
    expect(AgentRunService.digest({ ...input, thinkingEffort: 'standard' })).not.toBe(
      AgentRunService.digest(input)
    );
  });

  it('accepts neutral composer preferences for an imported model without parameter controls', async () => {
    const scope = { tenantId: 'tenant-neutral', workspaceId: 'workspace-neutral' };
    const authority = new ExecutionBindingAuthority({
      scope,
      targets: [],
      account: {
        async userById() {
          return { status: 'active' };
        }
      },
      model: {
        async defaultIdentifier() {
          return 'legacy-model';
        },
        async resolveAuthorized(_principal, identifier) {
          return {
            modelCatalogId: 'legacy-catalog',
            routeId: 'legacy-route',
            providerId: 'legacy-provider',
            routeProtocol: 'openai.chat',
            upstreamModelId: identifier,
            providerBaseUrl: 'https://provider.example/v1',
            protocolCapabilities: {}
          };
        }
      },
      agents: null,
      skills: null,
      plugins: null,
      services: null
    });
    const ledger = new InMemoryRunStore();
    const runs = new AgentRunService({
      store: ledger,
      targets: [],
      resolver: authority,
      revalidator: authority,
      authority: 'neutral-test',
      scope,
      workerId: 'neutral-worker',
      leaseTtlMs: 1000
    });
    const store = new InMemoryCollaborationStore();
    const service = new CollaborationService({ store, runs, runLedger: ledger, scope });
    const collaboration = await service.createCollaboration({
      kind: 'group',
      purpose: 'general',
      title: 'Neutral defaults',
      ownerId: 'user-neutral'
    });
    const principal = {
      subjectKind: 'user' as const,
      subjectId: 'user-neutral',
      source: 'http-session'
    };
    const input = {
      collaborationId: collaboration.id,
      prompt: 'hello',
      principal,
      thinkingEffort: 'standard' as const,
      speedPreference: 'balanced' as const,
      modelPreference: 'legacy-model'
    };
    const run = await service.submitRun({ ...input, requestKey: 'neutral-run' });
    if (run.outcome !== 'created') throw new Error(JSON.stringify(run));
    expect(run.run.model).toMatchObject({ identifier: 'legacy-model' });
    expect(run.run.model?.parameters).toBeUndefined();
    const draft = await service.draftPlan({
      collaborationId: collaboration.id,
      requestKey: 'neutral-plan',
      goal: 'hello',
      principal,
      thinkingEffort: 'standard',
      speedPreference: 'balanced',
      modelPreference: 'legacy-model'
    });
    expect(draft.outcome).toBe('drafted');
    if (draft.outcome !== 'drafted') throw new Error('expected plan');
    expect(
      await service.confirmPlan(
        collaboration.id,
        {
          planId: draft.plan.planId,
          planRevision: draft.plan.planRevision,
          digest: draft.plan.digest
        },
        principal
      )
    ).toMatchObject({ outcome: 'confirmed' });
    expect(
      await service.submitRun({
        ...input,
        requestKey: 'unsupported-high',
        thinkingEffort: 'high'
      })
    ).toMatchObject({ outcome: 'rejected-model', reason: 'model_parameters_invalid' });
    expect(
      await service.submitRun({
        ...input,
        requestKey: 'unsupported-explicit',
        modelParameters: { 'reasoning.effort': 'medium' }
      })
    ).toMatchObject({ outcome: 'rejected-model', reason: 'model_parameters_invalid' });
  });

  it('checks replay before mutable defaults, freezes approval/parameters and isolates owners', async () => {
    const scope = { tenantId: 'tenant-defaults', workspaceId: 'workspace-defaults' };
    const defaults = new InMemoryCollaborationDefaultsStore();
    const owner = { tenantId: scope.tenantId, userId: 'user-defaults' };
    await defaults.write(owner, {
      modelPreference: 'model-a',
      permissionMode: 'always_ask',
      thinkingEffort: 'high',
      speedPreference: 'fast',
      pluginIds: []
    });
    expect(await defaults.read({ ...owner, userId: 'other' })).toBeNull();
    expect(await defaults.read({ ...owner, tenantId: 'other' })).toBeNull();
    const authority = new ExecutionBindingAuthority({
      scope,
      targets: [],
      account: {
        async userById() {
          return { status: 'active' };
        }
      },
      model: {
        async defaultIdentifier() {
          return 'catalog-default';
        },
        async resolveAuthorized(_principal, identifier) {
          return {
            modelCatalogId: 'model-catalog',
            routeId: 'route-defaults',
            providerId: 'provider-defaults',
            routeProtocol: 'openai.chat',
            upstreamModelId: identifier,
            providerBaseUrl: 'https://provider.example/v1',
            protocolCapabilities: { parameterProfile: executionPreferenceProfile }
          };
        }
      },
      agents: null,
      skills: null,
      plugins: null,
      services: null
    });
    const ledger = new InMemoryRunStore();
    const runs = new AgentRunService({
      store: ledger,
      targets: [],
      resolver: authority,
      revalidator: authority,
      authority: 'defaults-test',
      scope,
      workerId: 'defaults-worker',
      leaseTtlMs: 1000
    });
    const store = new InMemoryCollaborationStore();
    const service = new CollaborationService({ store, runs, runLedger: ledger, scope, defaults });
    const col = await service.createCollaboration({
      kind: 'group',
      purpose: 'general',
      title: 'Defaults',
      ownerId: owner.userId
    });
    const principal = {
      subjectKind: 'user' as const,
      subjectId: owner.userId,
      source: 'http-session'
    };
    const input = {
      collaborationId: col.id,
      requestKey: 'saved-defaults',
      prompt: 'Original default',
      principal
    };
    const created = await service.submitRun(input);
    if (created.outcome !== 'created') throw new Error(JSON.stringify(created));
    expect(created.run.model).toMatchObject({
      identifier: 'model-a',
      thinkingEffort: 'high',
      speedPreference: 'fast',
      parameters: { 'reasoning.effort': 'high', 'execution.speed': 'fast' }
    });
    expect(created.run.approvalMode).toBe('always_ask');
    await defaults.write(owner, {
      modelPreference: 'model-b',
      permissionMode: 'full_access',
      thinkingEffort: 'low',
      speedPreference: 'stable',
      pluginIds: []
    });
    expect(await service.submitRun(input)).toMatchObject({
      outcome: 'duplicate',
      run: { id: created.run.id, model: created.run.model, approvalMode: 'always_ask' }
    });
    const draft = await service.draftPlan({
      collaborationId: col.id,
      requestKey: 'saved-plan',
      goal: 'Frozen draft',
      principal
    });
    if (draft.outcome !== 'drafted') throw new Error(JSON.stringify(draft));
    expect(draft.plan.content['modelSelection']).toMatchObject({
      identifier: 'model-b',
      thinkingEffort: 'low'
    });
    vi.spyOn(defaults, 'read').mockRejectedValue(new Error('settings unavailable'));
    expect(await service.submitRun(input)).toMatchObject({ outcome: 'duplicate' });
    expect(
      await service.draftPlan({
        collaborationId: col.id,
        requestKey: 'saved-plan',
        goal: 'Frozen draft',
        principal
      })
    ).toMatchObject({ outcome: 'drafted', created: false });
    expect(
      await service.draftPlan({
        collaborationId: col.id,
        requestKey: 'saved-plan',
        goal: 'Frozen draft',
        thinkingEffort: 'standard',
        principal
      })
    ).toMatchObject({ outcome: 'rejected', reason: 'plan-request-conflict' });
    for (const selection of [
      { permissionMode: 'on_demand' as const },
      { plugins: { collaborationPluginIds: [], agentOverrides: [] } },
      { principal: { ...principal, subjectId: 'another-member' } }
    ]) {
      expect(
        await service.draftPlan({
          collaborationId: col.id,
          requestKey: 'saved-plan',
          goal: 'Frozen draft',
          principal,
          ...selection
        })
      ).toMatchObject({ outcome: 'rejected', reason: 'plan-request-conflict' });
    }
    expect(await service.submitRun({ ...input, requestKey: 'new-defaults' })).toEqual({
      outcome: 'rejected-model',
      reason: 'missing_service'
    });
    expect(
      await service.confirmPlan(
        col.id,
        {
          planId: draft.plan.planId,
          planRevision: draft.plan.planRevision,
          digest: draft.plan.digest
        },
        principal
      )
    ).toMatchObject({
      outcome: 'confirmed',
      run: { model: { identifier: 'model-b', thinkingEffort: 'low' }, approvalMode: 'full_access' }
    });
    expect(await store.listOuterRuns({ limit: 10 })).toHaveLength(2);
    vi.restoreAllMocks();
    await defaults.write(owner, {
      modelPreference: 'model-a',
      permissionMode: 'on_demand',
      thinkingEffort: 'standard',
      speedPreference: 'balanced',
      pluginIds: ['unavailable-plugin']
    });
    expect(await service.submitRun({ ...input, requestKey: 'plugin-defaults' })).toEqual({
      outcome: 'rejected-model',
      reason: 'unknown_capability'
    });
    const pluginPlan = await service.draftPlan({
      collaborationId: col.id,
      requestKey: 'plugin-plan',
      goal: 'Keep plugin intent',
      principal
    });
    expect(pluginPlan).toEqual({ outcome: 'rejected', reason: 'plan-plugins-require-agent' });
    expect(await store.listOuterRuns({ limit: 10 })).toHaveLength(2);
  });
});
