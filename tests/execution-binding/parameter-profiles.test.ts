import { describe, expect, it } from 'vitest';
import { reasoningProfile } from '../fixtures/model-parameters.js';
import {
  bindingOf,
  claimRun,
  makeAuthority,
  MODEL_A,
  PRINCIPAL,
  refusalOf,
  SCOPE,
  submit,
  VIEW_A
} from './fixtures.js';

describe('parameter profile binding lifecycle', () => {
  it('refuses explicit neutral preferences without declared controls before creating a run', async () => {
    const fixture = makeAuthority();
    for (const preferences of [
      { thinkingEffort: 'standard' as const },
      { speedPreference: 'balanced' as const }
    ]) {
      expect(
        await fixture.service.submit(
          {
            idempotencyKey: 'unsupported-preferences',
            prompt: 'hello',
            ...preferences
          },
          { principal: PRINCIPAL }
        )
      ).toMatchObject({
        outcome: 'refused',
        reason: 'model_parameters_invalid'
      });
    }
    fixture.state.resolvedViews.set(MODEL_A, {
      ...VIEW_A,
      protocolCapabilities: { parameterProfile: reasoningProfile }
    });
    expect(
      await fixture.service.submit(
        {
          idempotencyKey: 'unsupported-speed',
          prompt: 'hello',
          thinkingEffort: 'high',
          speedPreference: 'balanced'
        },
        { principal: PRINCIPAL }
      )
    ).toMatchObject({
      outcome: 'refused',
      reason: 'model_parameters_invalid'
    });
    expect(await fixture.store.listRuns(SCOPE, { limit: 10 })).toEqual([]);
    expect(fixture.target.modelRequests).toHaveLength(0);
  });

  it('captures defaults, rejects parameter changes in continuations and refuses drift before dispatch', async () => {
    const fixture = makeAuthority();
    fixture.state.resolvedViews.set(MODEL_A, {
      ...VIEW_A,
      protocolCapabilities: { parameterProfile: reasoningProfile }
    });
    const binding = bindingOf(await submit(fixture));
    expect(binding.model?.parameters).toEqual({ 'reasoning.effort': 'medium' });
    expect(binding.model?.parameterProfileRevision).toBe('profile-1');
    expect(
      refusalOf(
        await submit(fixture, {
          existing: binding,
          submission: {
            idempotencyKey: 'changed-parameter',
            prompt: 'hello',
            modelParameters: { 'reasoning.effort': 'high' }
          }
        })
      ).reason
    ).toBe('model_parameters_invalid');
    expect(
      refusalOf(
        await submit(fixture, {
          submission: {
            idempotencyKey: 'unknown-parameter',
            prompt: 'hello',
            modelParameters: { 'unknown.control': true }
          }
        })
      ).reason
    ).toBe('model_parameters_invalid');
    const claim = await claimRun(fixture);
    const changed = structuredClone(reasoningProfile);
    changed.controls[0]!.default = 'high';
    fixture.state.resolvedViews.set(MODEL_A, {
      ...VIEW_A,
      protocolCapabilities: { parameterProfile: changed }
    });
    expect(await fixture.authority.revalidateForDispatch(claim)).toMatchObject({
      ok: false,
      reason: 'model_parameter_profile_drift'
    });
    expect(refusalOf(await submit(fixture, { existing: binding })).reason).toBe(
      'model_parameter_profile_drift'
    );
    expect(fixture.state.modelCalls).toEqual([]);
    fixture.state.resolvedViews.set(MODEL_A, VIEW_A);
    expect(refusalOf(await submit(fixture, { existing: binding })).reason).toBe(
      'model_parameter_profile_drift'
    );
  });

  it('projects explicit parameters from persisted authority into actual model invocation', async () => {
    const fixture = makeAuthority({ responses: [{ content: 'done', toolCalls: [] }] });
    fixture.state.resolvedViews.set(MODEL_A, {
      ...VIEW_A,
      protocolCapabilities: { parameterProfile: reasoningProfile }
    });
    const result = await fixture.service.submit(
      {
        idempotencyKey: 'explicit-parameter',
        prompt: 'hello',
        modelParameters: { 'reasoning.effort': 'high' },
        modelParameterProfileRevision: 'profile-1'
      },
      { principal: PRINCIPAL }
    );
    expect(result.outcome).toBe('created');
    await fixture.service.dispatchAll();
    expect(fixture.model?.requests[0]?.invocation).toMatchObject({
      modelParameters: { 'reasoning.effort': 'high' },
      modelParameterProfileDigest: expect.stringMatching(/^sha256:/)
    });
  });
});

it('uses the published model for a parameter-only submission through current admission and dispatch', async () => {
  const { AGENT, EMPTY_SPEC, MODEL_B, VIEW_B, digest, releaseView } = await import('./fixtures.js');
  const { executionPreferenceProfile } = await import('../fixtures/model-parameters.js');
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
  const outcome = await fixture.service.submit(
    {
      idempotencyKey: 'current-parameter-only',
      prompt: 'Use publication',
      modelParameters: { 'reasoning.effort': 'high' }
    },
    { principal: PRINCIPAL, agent: AGENT }
  );
  expect(outcome.outcome).toBe('created');
  expect(fixture.state.modelLog).toEqual([`resolve:${MODEL_B}`]);
  await fixture.service.dispatchAll();
  expect(fixture.model?.requests[0]?.invocation).toMatchObject({
    modelIdentifier: MODEL_B,
    modelParameters: { 'reasoning.effort': 'high' }
  });
});
