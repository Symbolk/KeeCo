import { ModelAuthorityError, modelSemanticDigest } from '@keeco/agent-runtime';
import { describe, expect, it } from 'vitest';
import {
  bindingOf,
  echoCapability,
  makeAuthority,
  MODEL_A,
  PRINCIPAL,
  refusalOf,
  submit,
  VIEW_A
} from './fixtures.js';

// ---------------------------------------------------------------------------
// Defect 1: the model authority is mandatory
// ---------------------------------------------------------------------------

describe('execution-binding authority: model authority is mandatory (round-4 defect 1)', () => {
  it('refuses every submission without a model authority — zero model calls, no echo downgrade', async () => {
    const fixture = makeAuthority({
      deps: () => ({ model: null })
    });
    const refusal = refusalOf(await submit(fixture));
    expect(refusal.reason).toBe('missing_service');
    expect(refusal.message).toContain('model authority unavailable');
    // Zero authority resolutions and zero model calls anywhere.
    expect(fixture.state.modelLog).toEqual([]);
    expect(fixture.state.modelCalls).toEqual([]);
  });

  it('refuses when no default model resolves — never seals a null model', async () => {
    const fixture = makeAuthority();
    fixture.state.defaultIdentifier = null;
    const refusal = refusalOf(await submit(fixture));
    expect(refusal.reason).toBe('model_unavailable');
    expect(fixture.state.modelCalls).toEqual([]);
  });

  it('maps an unauthorized model to model_not_authorized (fail closed)', async () => {
    const fixture = makeAuthority();
    fixture.state.resolveFailure = new ModelAuthorityError(
      'model_not_authorized',
      'model not available to this principal'
    );
    const refusal = refusalOf(await submit(fixture));
    expect(refusal.reason).toBe('model_not_authorized');
    expect(fixture.state.modelCalls).toEqual([]);
  });

  it('happy free run seals the model fact with the semantic digest and the wire tools', async () => {
    const fixture = makeAuthority();
    fixture.target.register(echoCapability);
    const binding = bindingOf(
      await submit(fixture, {
        submission: { idempotencyKey: 'harness-submit-0002', prompt: 'hello', tools: ['test.echo'] }
      })
    );
    expect(binding.model?.identifier).toBe(MODEL_A);
    expect(binding.model?.semanticDigest).toBe(
      modelSemanticDigest({ identifier: MODEL_A, ...VIEW_A })
    );
    expect(binding.tools).toEqual([
      { capability: 'test.echo', capabilityVersion: '1.0.0', plugin: null, operations: [] }
    ]);
    // Default consulted once, then one authorized resolution — nothing else.
    expect(fixture.state.modelLog).toEqual([
      `default:${PRINCIPAL.subject.id}`,
      `resolve:${MODEL_A}`
    ]);
  });

  it('narrows default Office with the selection and rechecks live availability before dispatch', async () => {
    let available = true;
    const tool = {
      capability: 'session.office',
      capabilityVersion: '1.0.0',
      sessionPlugin: {
        cordis: { sourceNamespace: 'bundled', packageKey: 'office' },
        operations: ['session.office#inspect']
      },
      plugin: null,
      operations: ['inspect']
    };
    const fixture = makeAuthority({
      deps: () => ({
        sessionPlugins: async () => {
          if (!available) throw new Error('released');
          return [tool];
        }
      })
    });
    fixture.target.register({ ...echoCapability, id: 'session.office' });
    const result = await fixture.service.submit(
      { idempotencyKey: 'office-selection', prompt: 'inspect', tools: ['session.office'] },
      {
        principal: PRINCIPAL,
        plugins: [
          {
            cordis: { sourceNamespace: 'bundled', packageKey: 'office' },
            operations: ['session.office#inspect']
          }
        ]
      }
    );
    expect(result.outcome).toBe('created');
    const claim = await fixture.store.claimDispatch({
      workerId: 'w-harness',
      leaseTtlMs: 60_000,
      now: new Date(),
      selectTarget: () => ({ id: 'harness-target', kind: 'local-trusted' })
    });
    expect(claim).not.toBeNull();
    expect(claim!.run.binding?.tools).toEqual([tool]);
    expect(await fixture.authority.revalidateForDispatch(claim!)).toEqual({ ok: true });
    available = false;
    expect(await fixture.authority.revalidateForDispatch(claim!)).toMatchObject({
      ok: false,
      reason: 'plugin_operation_revoked'
    });
  });
});
