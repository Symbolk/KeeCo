import { ModelAuthorityError } from '@keeco/agent-runtime';
import { describe, expect, it } from 'vitest';
import { claimRun, makeAuthority, MODEL_A, VIEW_A } from './fixtures.js';

// ---------------------------------------------------------------------------
// Dispatch fact core
// ---------------------------------------------------------------------------

describe('execution-binding authority: dispatch revalidation (shared fact core)', () => {
  it('accepts a healthy sealed claim', async () => {
    const fixture = makeAuthority();
    const claim = await claimRun(fixture);
    expect(await fixture.authority.revalidateForDispatch(claim)).toEqual({ ok: true });
  });

  it('refuses a claim without a binding (missing_binding)', async () => {
    const fixture = makeAuthority();
    const claim = await claimRun(fixture);
    const unbound = { ...claim, run: { ...claim.run, binding: null } };
    expect(await fixture.authority.revalidateForDispatch(unbound)).toMatchObject({
      ok: false,
      reason: 'missing_binding'
    });
  });

  it('refuses a tampered stored binding (binding_digest_drift)', async () => {
    const fixture = makeAuthority();
    const claim = await claimRun(fixture);
    const intact = claim.run.binding;
    if (!intact) throw new Error('claim carries no binding');
    const tampered = {
      ...claim,
      run: {
        ...claim.run,
        binding: {
          ...intact,
          budget: { ...intact.budget, maxCalls: (intact.budget.maxCalls ?? 0) + 1 }
        }
      }
    };
    expect(await fixture.authority.revalidateForDispatch(tampered)).toMatchObject({
      ok: false,
      reason: 'binding_digest_drift'
    });
  });

  it('refuses a claimed capability outside the sealed tools (unknown_capability)', async () => {
    const fixture = makeAuthority();
    const claim = await claimRun(fixture);
    const foreign = { ...claim, command: { ...claim.command, capabilityId: 'tool.never-sealed' } };
    expect(await fixture.authority.revalidateForDispatch(foreign)).toMatchObject({
      ok: false,
      reason: 'unknown_capability'
    });
  });

  it('refuses logical model identity drift between sealing and dispatch (model_route_drift)', async () => {
    const fixture = makeAuthority();
    const claim = await claimRun(fixture);
    // A route may change; a different logical catalog is never a fallback.
    fixture.state.resolvedViews.set(MODEL_A, { ...VIEW_A, modelCatalogId: 'mca_drifted0001' });
    expect(await fixture.authority.revalidateForDispatch(claim)).toMatchObject({
      ok: false,
      reason: 'model_route_drift'
    });
  });

  it('refuses when the model authority degrades after sealing', async () => {
    const fixture = makeAuthority();
    const claim = await claimRun(fixture);
    fixture.state.resolveFailure = new ModelAuthorityError('model_unavailable', 'route died');
    expect(await fixture.authority.revalidateForDispatch(claim)).toMatchObject({
      ok: false,
      reason: 'model_unavailable'
    });
  });
});
