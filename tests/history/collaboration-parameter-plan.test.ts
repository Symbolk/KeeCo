import { expect, it } from 'vitest';
import { executionPreferenceProfile } from '../fixtures/model-parameters.js';
import {
  CollaborationService,
  InMemoryCollaborationDefaultsStore,
  InMemoryCollaborationStore
} from '../helpers/retired-collaboration/index.js';
import {
  AGENT_IDS,
  digest,
  EMPTY_SPEC,
  makeAuthority,
  MODEL_A,
  MODEL_B,
  PRINCIPAL,
  RELEASE_DIGESTS,
  releaseView,
  SCOPE,
  VIEW_B
} from '../execution-binding/fixtures.js';

it('historical Collaboration plan compiles a parameter-only plan against the selected Agent publication model instead of the user default', async () => {
  const defaults = new InMemoryCollaborationDefaultsStore();
  await defaults.write(
    { tenantId: SCOPE.tenantId, userId: PRINCIPAL.subject.id },
    {
      modelPreference: MODEL_A,
      permissionMode: 'on_demand',
      thinkingEffort: 'high',
      speedPreference: 'balanced',
      pluginIds: []
    }
  );
  const fixture = makeAuthority({
    responses: [{ content: 'done', toolCalls: [] }],
    release: releaseView({
      spec: {
        ...EMPTY_SPEC,
        dependencyRequirements: [{ id: 'dep_model00001', kind: 'model', revisionDigest: digest(4) }]
      },
      configuration: {
        models: [
          { ...VIEW_B, dependencyId: 'dep_model00001', modelId: MODEL_B, revisionDigest: digest(4) }
        ],
        skills: [],
        plugins: []
      }
    })
  });
  fixture.state.resolvedViews.set(MODEL_B, {
    ...VIEW_B,
    protocolCapabilities: { parameterProfile: executionPreferenceProfile }
  });
  const collaboration = new CollaborationService({
    defaults,
    store: new InMemoryCollaborationStore(),
    runs: fixture.service,
    runLedger: fixture.store,
    scope: SCOPE,
    publishedAgents: {
      async resolve(input) {
        return {
          agentId: input.agentId,
          prompt: input.outerPrompt,
          tools: [],
          pin: {
            installationId: AGENT_IDS.installationId,
            installationVersion: 2,
            releaseId: AGENT_IDS.releaseId,
            revisionId: AGENT_IDS.revisionId,
            revisionDigest: RELEASE_DIGESTS.revision
          }
        };
      }
    }
  });
  const col = await collaboration.createCollaboration({
    kind: 'group',
    purpose: 'general',
    title: 'Agent parameters',
    ownerId: PRINCIPAL.subject.id
  });
  const principal = {
    subjectKind: 'user' as const,
    subjectId: PRINCIPAL.subject.id,
    source: 'ws-session'
  };
  const draft = await collaboration.draftPlan({
    collaborationId: col.id,
    requestKey: 'agent-parameter-plan',
    goal: 'use the published model',
    agentIds: [AGENT_IDS.agentId],
    modelParameters: { 'reasoning.effort': 'high' },
    principal
  });
  if (draft.outcome !== 'drafted') throw new Error(JSON.stringify(draft));
  expect(draft.plan.content['modelSelection']).toMatchObject({
    identifier: MODEL_B,
    parameters: { 'reasoning.effort': 'high' }
  });
  expect(fixture.state.modelLog).toEqual([`resolve:${MODEL_B}`]);
  const confirmed = await collaboration.confirmPlan(
    col.id,
    { planId: draft.plan.planId, planRevision: draft.plan.planRevision, digest: draft.plan.digest },
    principal
  );
  expect(confirmed.outcome).toBe('confirmed');
  await fixture.service.dispatchAll();
  expect(fixture.model?.requests[0]?.invocation).toMatchObject({
    modelIdentifier: MODEL_B,
    modelParameters: { 'reasoning.effort': 'high' }
  });
});
