import { ModelAuthorityError, modelSemanticDigest } from '@keeco/agent-runtime';
import { newEntityId } from '@keeco/ids';
import type { SessionPluginSelection } from '@keeco/contracts';
import { describe, expect, it } from 'vitest';
import {
  bindingOf,
  echoCapability,
  makeAuthority,
  MODEL_A,
  PRINCIPAL,
  refusalOf,
  SCOPE,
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

  it('keeps independent tool-only defaults after a stale install or duplicate schema and guards their use', async () => {
    const selection = () => ({
      installationId: newEntityId(),
      controlVersion: 1,
      versionPolicy: 'pinned' as const,
      operations: ['read']
    });
    const stale = selection(),
      available = selection(),
      conflict = selection(),
      shadow = selection();
    const disabled = new Set([stale.installationId]);
    const fixture = makeAuthority({
      deps: () => ({
        sessionPlugins: async (_principal, selections) =>
          selections.map((item) => {
            if ('cordis' in item || disabled.has(item.installationId))
              throw new Error('provider not available');
            return {
              capability:
                item.installationId === shadow.installationId ? 'test.echo' : 'test.product',
              capabilityVersion: '1.0.0',
              plugin: {
                installationId: item.installationId,
                installationControlVersion: 1,
                packageKey: '@test/optional',
                packageVersion: '1.0.0',
                packageDigest: 'sha256:' + '1'.repeat(64)
              },
              operations: ['read'],
              sessionPlugin: item
            };
          })
      })
    });
    fixture.target.register(echoCapability);
    const submission = { idempotencyKey: 'optional-plugins', prompt: 'read', tools: ['test.echo'] };
    const automaticPlugins: SessionPluginSelection[] = [stale, available, conflict, shadow];
    const submitted = await fixture.service.submit(submission, {
      principal: PRINCIPAL,
      automaticPlugins
    });
    expect(submitted.outcome).toBe('created');
    const claim = (await fixture.store.claimDispatch({
      workerId: 'optional-default-test',
      leaseTtlMs: 60_000,
      now: new Date(),
      selectTarget: () => ({ id: 'harness-target', kind: 'local-trusted' })
    }))!;
    const binding = claim.run.binding!;
    expect(binding.tools).toEqual([
      expect.objectContaining({ capability: 'test.echo', plugin: null }),
      expect.objectContaining({
        capability: 'test.product',
        automaticSessionPlugin: true,
        sessionPlugin: available
      })
    ]);
    const useDefault = () =>
      fixture.authority.withBindingCommitGuard(binding, async () => 'ok', {
        newAdmission: false,
        capabilityId: 'test.product'
      });
    expect(await useDefault()).toBe('ok');
    expect(await fixture.authority.availableAutomaticTools(binding)).toEqual(
      new Set(['test.product'])
    );
    disabled.add(available.installationId);
    expect(await fixture.authority.availableAutomaticTools(binding)).toEqual(new Set());
    expect(await fixture.authority.revalidateForDispatch(claim)).toEqual({ ok: true });
    await expect(useDefault()).rejects.toMatchObject({ code: 'plugin_operation_revoked' });
    expect(
      await fixture.authority.resolveForSubmission({
        principal: PRINCIPAL,
        submission,
        scope: SCOPE,
        agent: null,
        existing: null,
        plugins: [available]
      })
    ).toMatchObject({ ok: false, reason: 'plugin_operation_revoked' });
  });
});
