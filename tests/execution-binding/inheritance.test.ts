import { describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  AGENT_IDS,
  bindingOf,
  makeAuthority,
  PRINCIPAL,
  refusalOf,
  releaseView,
  submit
} from './fixtures.js';

// ---------------------------------------------------------------------------
// Defect 4: inheritance cross-checks
// ---------------------------------------------------------------------------

describe('execution-binding authority: inheritance cross-checks (round-4 defect 4)', () => {
  it('accepts fresh verification of the same local owner without widening owner, device or channel', async () => {
    const fixture = makeAuthority();
    const proof = {
      kind: 'local-owner' as const,
      ownerId: newEntityId(),
      deviceId: newEntityId(),
      proof: {
        kind: 'loopback' as const,
        channel: 'trusted-host' as const,
        verifiedAt: '2026-11-12T00:00:00Z'
      }
    };
    const principal = {
      ...PRINCIPAL,
      source: 'trusted-local' as const,
      localOwnerAuthentication: proof
    };
    const sealed = bindingOf(await submit(fixture, { principal }));
    const fresh = {
      ...principal,
      localOwnerAuthentication: {
        ...proof,
        proof: { ...proof.proof, verifiedAt: '2026-11-12T01:00:00Z' }
      }
    };
    const continued = bindingOf(await submit(fixture, { existing: sealed, principal: fresh }));
    expect(continued.principal).toEqual(fresh);
    expect(continued.tools).toEqual(sealed.tools);
    expect(continued.model).toEqual(sealed.model);
    for (const changed of [
      { ...proof, ownerId: newEntityId() },
      { ...proof, deviceId: newEntityId() },
      { ...proof, proof: { ...proof.proof, channel: 'loopback' as const } }
    ]) {
      expect(
        refusalOf(
          await submit(fixture, {
            existing: sealed,
            principal: { ...principal, localOwnerAuthentication: changed }
          })
        ).reason
      ).toBe('principal_missing');
    }
  });
  it('reseals answer continuation provenance without changing its resource pins', async () => {
    const fixture = makeAuthority();
    const sealed = bindingOf(await submit(fixture));
    const principal = { ...PRINCIPAL, source: 'automation' as const };
    const continued = bindingOf(await submit(fixture, { existing: sealed, principal }));
    expect(continued.principal).toEqual(principal);
    expect(continued.bindingId).not.toBe(sealed.bindingId);
    expect(continued.closureDigest).not.toBe(sealed.closureDigest);
    expect(continued.model).toEqual(sealed.model);
    expect(continued.tools).toEqual(sealed.tools);
    expect(continued.skills).toEqual(sealed.skills);
    expect(continued.budget).toEqual(sealed.budget);
    expect(sealed.principal).toEqual(PRINCIPAL);
    fixture.state.accounts.set(PRINCIPAL.subject.id, 'disabled');
    expect(refusalOf(await submit(fixture, { existing: sealed, principal })).reason).toBe(
      'account_disabled'
    );
  });

  it('does not treat a changed delegation as a provenance-only continuation', async () => {
    const fixture = makeAuthority();
    const sealed = bindingOf(await submit(fixture));
    expect(
      refusalOf(
        await submit(fixture, {
          existing: sealed,
          principal: {
            ...PRINCIPAL,
            source: 'automation',
            delegatedBy: { source: 'http-session', subject: { kind: 'user', id: 'someone-else' } }
          }
        })
      ).reason
    ).toBe('principal_missing');
  });

  it('returns the SAME binding for the same principal/scope/agent', async () => {
    const fixture = makeAuthority();
    const first = bindingOf(await submit(fixture));
    const again = await submit(fixture, { existing: first });
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.binding).toBe(first);
  });

  it('refuses cross-principal continuation before any authority call', async () => {
    const fixture = makeAuthority();
    const sealed = bindingOf(await submit(fixture));
    const callsBefore = fixture.state.modelLog.length;
    const refusal = refusalOf(
      await submit(fixture, {
        existing: sealed,
        principal: { ...PRINCIPAL, subject: { kind: 'user', id: 'usr_other00000001' } }
      })
    );
    expect(refusal.reason).toBe('principal_missing');
    expect(refusal.message).toContain('different principal');
    expect(fixture.state.modelLog.length).toBe(callsBefore);
  });

  it('refuses cross-scope continuation', async () => {
    const fixture = makeAuthority();
    const sealed = bindingOf(await submit(fixture));
    const refusal = refusalOf(
      await submit(fixture, {
        existing: sealed,
        scope: { tenantId: 'other-tenant', workspaceId: 'default' }
      })
    );
    expect(refusal.reason).toBe('principal_missing');
    expect(refusal.message).toContain('scope');
  });

  it('refuses agent-mismatch continuation in both directions', async () => {
    const pinned = makeAuthority({ release: releaseView() });
    const sealedAgentRun = bindingOf(
      await submit(pinned, {
        agent: { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId }
      })
    );
    // Different installation on the continuation.
    expect(
      refusalOf(
        await submit(pinned, {
          existing: sealedAgentRun,
          agent: { agentId: AGENT_IDS.agentId, installationId: 'ins_other00001' }
        })
      ).reason
    ).toBe('agent_pin_drift');
    // Continuation declares no agent at all.
    expect(refusalOf(await submit(pinned, { existing: sealedAgentRun })).reason).toBe(
      'agent_pin_drift'
    );

    // Sealed free run + agent-bearing continuation refuses too.
    const free = makeAuthority({ release: releaseView() });
    const sealedFreeRun = bindingOf(await submit(free));
    expect(
      refusalOf(
        await submit(free, {
          existing: sealedFreeRun,
          agent: { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId }
        })
      ).reason
    ).toBe('agent_pin_drift');
  });

  it('still revalidates inherited facts: a dead account refuses the continuation', async () => {
    const fixture = makeAuthority();
    const sealed = bindingOf(await submit(fixture));
    fixture.state.accounts.set(PRINCIPAL.subject.id, 'disabled');
    expect(refusalOf(await submit(fixture, { existing: sealed })).reason).toBe('account_disabled');
  });
});
