import { AgentRunService, ModelAuthorityError } from '@keeco/agent-runtime';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  AGENT_IDS,
  digest,
  EMPTY_SPEC,
  makeAuthority,
  MODEL_A,
  MODEL_B,
  PRINCIPAL,
  releaseView,
  SCOPE,
  VIEW_A,
  VIEW_B
} from './fixtures.js';

describe('explicit model selection admission', () => {
  it('executes the chosen model and rejects a changed choice under the same key', async () => {
    const fixture = makeAuthority({
      responses: [{ content: 'chosen model result', toolCalls: [] }]
    });
    const input = {
      idempotencyKey: 'chosen-model-run',
      prompt: 'Choose B',
      modelPreference: MODEL_B
    };
    const created = await fixture.service.submit(input, { principal: PRINCIPAL });
    expect(created).toMatchObject({
      outcome: 'created',
      run: { binding: { model: { identifier: MODEL_B, ...VIEW_B } } }
    });
    await fixture.service.dispatchAll();
    expect(fixture.target.modelRequests[0]?.invocation?.modelIdentifier).toBe(MODEL_B);
    fixture.state.defaultIdentifier = MODEL_A;
    expect(await fixture.service.submit(input, { principal: PRINCIPAL })).toMatchObject({
      outcome: 'duplicate'
    });
    expect(
      await fixture.service.submit({ ...input, modelPreference: MODEL_A }, { principal: PRINCIPAL })
    ).toMatchObject({ outcome: 'conflict' });
    expect(
      await fixture.service.submit(
        { idempotencyKey: input.idempotencyKey, prompt: input.prompt },
        { principal: PRINCIPAL }
      )
    ).toMatchObject({ outcome: 'conflict' });
    expect(fixture.target.modelRequests).toHaveLength(1);
  });

  it('preflights without writing, pins route semantics and refuses drift or revoked access', async () => {
    const fixture = makeAuthority();
    const input = {
      idempotencyKey: 'review-model-plan',
      prompt: 'Select B',
      modelPreference: MODEL_B
    };
    const prepared = await fixture.service.prepareModelSelection(input, { principal: PRINCIPAL });
    if (prepared.outcome !== 'resolved') throw new Error('model was not resolved');
    expect(prepared.model.expected?.modelCatalogId).toBe(VIEW_B.modelCatalogId);
    expect(await fixture.store.listRuns(SCOPE, { limit: 10 })).toEqual([]);
    fixture.state.resolvedViews.set(MODEL_B, { ...VIEW_B, upstreamModelId: 'changed' });
    expect(
      await fixture.service.submit(input, { principal: PRINCIPAL, model: prepared.model })
    ).toMatchObject({ outcome: 'refused', reason: 'model_route_drift' });
    fixture.state.resolvedViews.set(MODEL_B, VIEW_B);
    fixture.state.resolveFailure = new ModelAuthorityError('model_not_authorized', 'revoked');
    expect(
      await fixture.service.submit(input, { principal: PRINCIPAL, model: prepared.model })
    ).toMatchObject({ outcome: 'refused', reason: 'model_not_authorized' });
    expect(await fixture.store.listRuns(SCOPE, { limit: 10 })).toEqual([]);
    expect(fixture.target.modelRequests).toHaveLength(0);
  });

  it('cannot widen a published model closure or change the inherited model', async () => {
    const fixture = makeAuthority({
      release: releaseView({
        spec: {
          ...EMPTY_SPEC,
          dependencyRequirements: [{ id: 'model', kind: 'model', revisionDigest: digest(10) }]
        },
        configuration: {
          models: [
            { ...VIEW_A, dependencyId: 'model', modelId: MODEL_A, revisionDigest: digest(10) }
          ],
          skills: [],
          plugins: []
        }
      })
    });
    const agent = { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId };
    const input = {
      idempotencyKey: 'bounded-model-selection',
      prompt: 'Choose model',
      modelPreference: MODEL_B
    };
    expect(await fixture.service.submit(input, { principal: PRINCIPAL, agent })).toMatchObject({
      outcome: 'refused',
      reason: 'model_not_authorized'
    });
    const first = await fixture.service.submit(
      { ...input, modelPreference: MODEL_A },
      { principal: PRINCIPAL, agent }
    );
    if (first.outcome !== 'created') throw new Error('expected first execution');
    expect(
      await fixture.service.submit(
        { ...input, idempotencyKey: 'changed-continuation' },
        { principal: PRINCIPAL, agent, existingBinding: first.run.binding }
      )
    ).toMatchObject({ outcome: 'refused', reason: 'model_route_drift' });
    expect(await fixture.store.listRuns(SCOPE, { limit: 10 })).toHaveLength(1);
  });

  it('accepts the published catalog UUID selected by the existing frontend', async () => {
    const fixture = makeAuthority({
      release: releaseView({
        spec: {
          ...EMPTY_SPEC,
          dependencyRequirements: [{ id: 'model', kind: 'model', revisionDigest: digest(10) }]
        },
        configuration: {
          models: [
            { ...VIEW_A, dependencyId: 'model', modelId: MODEL_A, revisionDigest: digest(10) }
          ],
          skills: [],
          plugins: []
        }
      })
    });
    if (!VIEW_A.modelCatalogId) throw new Error('Expected published catalog identity');
    fixture.state.resolvedViews.set(VIEW_A.modelCatalogId, VIEW_A);
    const result = await fixture.service.submit(
      {
        idempotencyKey: 'published-catalog-selection',
        prompt: 'Use published model',
        modelPreference: VIEW_A.modelCatalogId
      },
      {
        principal: PRINCIPAL,
        agent: { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId }
      }
    );
    expect(result).toMatchObject({
      outcome: 'created',
      run: { binding: { model: { modelCatalogId: VIEW_A.modelCatalogId } } }
    });
  });

  it('keeps legacy digests stable and canonicalizes server pins after JSONB key reordering', () => {
    const input = { idempotencyKey: 'model-digest-test', prompt: 'unchanged' };
    const legacy = createHash('sha256')
      .update(
        JSON.stringify({
          prompt: input.prompt,
          tools: [],
          budget: null,
          principal: { kind: 'user', id: PRINCIPAL.subject.id },
          history: null
        })
      )
      .digest('hex');
    expect(AgentRunService.digest(input, PRINCIPAL)).toBe(legacy);
    const pin = {
      identifier: MODEL_B,
      expected: { modelCatalogId: VIEW_B.modelCatalogId, semanticDigest: digest(3) }
    };
    expect(AgentRunService.digest(input, PRINCIPAL, null, undefined, undefined, pin)).toBe(
      AgentRunService.digest(input, PRINCIPAL, null, undefined, undefined, {
        expected: { semanticDigest: digest(3), modelCatalogId: VIEW_B.modelCatalogId },
        identifier: MODEL_B
      })
    );
  });
});
