import { type ExecutionPrincipal } from '@keeco/agent-runtime';
import { describe, expect, it } from 'vitest';
import { bindingOf, makeAuthority, MODEL_A, PRINCIPAL, refusalOf, submit } from './fixtures.js';

// ---------------------------------------------------------------------------
// Round-5 item 6: service subjects and the P25b profile
// ---------------------------------------------------------------------------

describe('execution-binding authority: service subjects fail closed (round-5 item 6)', () => {
  const SERVICE_PRINCIPAL: ExecutionPrincipal = {
    ...PRINCIPAL,
    subject: { kind: 'service', id: 'svc_bootstrap01' }
  };

  it('refuses service subjects without the P25b authority — never bootstrap-minted users', async () => {
    const fixture = makeAuthority(); // services: null
    const refusal = refusalOf(await submit(fixture, { principal: SERVICE_PRINCIPAL }));
    expect(refusal.reason).toBe('missing_service');
    expect(refusal.message).toContain('P25b');
    expect(fixture.state.modelLog).toEqual([]);
  });

  it('an ACTIVE service subject passes through a real services port', async () => {
    const fixture = makeAuthority({ withServices: true });
    fixture.state.serviceSubjects.set('svc_bootstrap01', 'active');
    const binding = bindingOf(await submit(fixture, { principal: SERVICE_PRINCIPAL }));
    expect(binding.model?.identifier).toBe(MODEL_A);
  });

  it('a disabled or unknown service subject refuses (account_disabled), registry failure fails closed', async () => {
    const fixture = makeAuthority({ withServices: true });
    fixture.state.serviceSubjects.set('svc_bootstrap01', 'disabled');
    expect(refusalOf(await submit(fixture, { principal: SERVICE_PRINCIPAL })).reason).toBe(
      'account_disabled'
    );
    fixture.state.serviceSubjects.clear();
    expect(refusalOf(await submit(fixture, { principal: SERVICE_PRINCIPAL })).reason).toBe(
      'account_disabled'
    );
    fixture.state.serviceSubjects.set('svc_bootstrap01', 'active');
    fixture.state.servicesFailure = true;
    expect(refusalOf(await submit(fixture, { principal: SERVICE_PRINCIPAL })).reason).toBe(
      'missing_service'
    );
    expect(fixture.state.modelLog).toEqual([]);
  });
});
