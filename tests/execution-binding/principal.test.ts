import { describe, expect, it } from 'vitest';
import { makeAuthority, PRINCIPAL, refusalOf, submit } from './fixtures.js';

// ---------------------------------------------------------------------------
// Principal derivation and scope
// ---------------------------------------------------------------------------

describe('execution-binding authority: principal and scope (fail closed)', () => {
  it('refuses a null principal', async () => {
    const fixture = makeAuthority();
    const refusal = refusalOf(await submit(fixture, { principal: null }));
    expect(refusal.reason).toBe('principal_missing');
    expect(fixture.state.modelLog).toEqual([]);
  });

  it('refuses a principal from another tenant or workspace before any authority call', async () => {
    const fixture = makeAuthority();
    const otherTenant = refusalOf(
      await submit(fixture, { principal: { ...PRINCIPAL, tenantId: 'other-tenant' } })
    );
    expect(otherTenant.reason).toBe('principal_missing');
    const otherWorkspace = refusalOf(
      await submit(fixture, { principal: { ...PRINCIPAL, workspaceId: 'other-workspace' } })
    );
    expect(otherWorkspace.reason).toBe('principal_missing');
    expect(fixture.state.modelLog).toEqual([]);
  });
});
