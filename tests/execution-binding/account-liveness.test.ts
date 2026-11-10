import { type ExecutionPrincipal } from '@keeco/agent-runtime';
import { describe, expect, it } from 'vitest';
import { claimRun, makeAuthority, PRINCIPAL, refusalOf, submit } from './fixtures.js';

// ---------------------------------------------------------------------------
// Account liveness
// ---------------------------------------------------------------------------

describe('execution-binding authority: account liveness', () => {
  it('rechecks device transport authority after admission, even with an active user and unchanged model grant', async () => {
    let active = true;
    const principal: ExecutionPrincipal = {
      ...PRINCIPAL,
      source: 'http-device',
      accountAuthentication: {
        kind: 'device-resource',
        accountId: 'account',
        deviceId: 'device',
        generation: 1
      }
    };
    const fixture = makeAuthority({
      deps: () => ({
        account: {
          userById: async () => ({ status: 'active' }),
          resourceProofActive: async () => active
        }
      })
    });
    const claim = await claimRun(fixture, { principal });
    active = false;
    expect(await fixture.authority.revalidateForDispatch(claim)).toMatchObject({
      ok: false,
      reason: 'credential_revoked'
    });
    expect(fixture.state.modelCalls).toEqual([]);
    expect(refusalOf(await submit(makeAuthority(), { principal })).reason).toBe(
      'credential_revoked'
    );
    const { accountAuthentication: _proof, ...withoutProof } = principal;
    expect(refusalOf(await submit(fixture, { principal: withoutProof })).reason).toBe(
      'credential_revoked'
    );
  });
  it('refuses disabled and unknown accounts at submission', async () => {
    const fixture = makeAuthority();
    fixture.state.accounts.set(PRINCIPAL.subject.id, 'disabled');
    expect(refusalOf(await submit(fixture)).reason).toBe('account_disabled');
    fixture.state.accounts.delete(PRINCIPAL.subject.id);
    expect(refusalOf(await submit(fixture)).reason).toBe('account_disabled');
    expect(fixture.state.modelLog).toEqual([]);
  });

  it('refuses at dispatch when the account dies after sealing', async () => {
    const fixture = makeAuthority();
    const claim = await claimRun(fixture);
    fixture.state.accounts.set(PRINCIPAL.subject.id, 'disabled');
    const verdict = await fixture.authority.revalidateForDispatch(claim);
    expect(verdict).toMatchObject({ ok: false, reason: 'account_disabled' });
  });

  it('fails closed when the identity authority itself fails (both gates)', async () => {
    const fixture = makeAuthority();
    fixture.state.accountFailure = true;
    expect(refusalOf(await submit(fixture)).reason).toBe('missing_service');
    fixture.state.accountFailure = false;
    const claim = await claimRun(fixture);
    fixture.state.accountFailure = true;
    const verdict = await fixture.authority.revalidateForDispatch(claim);
    expect(verdict).toMatchObject({ ok: false, reason: 'missing_service' });
  });
});
