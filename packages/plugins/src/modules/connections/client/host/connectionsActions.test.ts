import { describe, expect, it } from 'vitest';

import {
  parseCredentialStatus,
  parseIssuedInvitation,
  parseRotatedCredential
} from './connectionsActions';

describe('connection action receipts', () => {
  it('accepts the frozen invitation receipt', () => {
    const issued = parseIssuedInvitation({
      invitationId: 'inv-1',
      code: 'one-time-code',
      purpose: 'device-connect',
      expiresAt: '2026-10-18T10:10:00.000Z',
      maxAttempts: 5
    });
    expect(issued.code).toBe('one-time-code');
  });

  it('rejects an invitation receipt with an unknown purpose or missing code', () => {
    expect(() =>
      parseIssuedInvitation({ invitationId: 'inv-1', purpose: 'device-connect' })
    ).toThrow('pairing_invitation_invalid');
    expect(() =>
      parseIssuedInvitation({
        invitationId: 'inv-1',
        code: 'x',
        purpose: 'collaboration-invite',
        expiresAt: '2026-10-18T10:10:00.000Z',
        maxAttempts: 5
      })
    ).toThrow('pairing_invitation_invalid');
  });

  it('accepts a rotation receipt and refuses a drifted one', () => {
    expect(
      parseRotatedCredential({
        deviceId: 'dev-1',
        generation: 3,
        retiredGeneration: 2,
        expiresAt: null
      })
    ).toMatchObject({ generation: 3, retiredGeneration: 2 });
    expect(() => parseRotatedCredential({ deviceId: 'dev-1', generation: 3 })).toThrow(
      'device_credential_rotate_invalid'
    );
  });

  it('treats a null status as the route answer, not an error', () => {
    expect(parseCredentialStatus(null)).toBeNull();
  });

  it('parses each credential state and refuses an invented one', () => {
    expect(
      parseCredentialStatus({
        state: 'eligible',
        deviceId: 'dev-1',
        accountId: 'acc-1',
        generation: 2,
        expiresAt: null
      })
    ).toMatchObject({ state: 'eligible' });
    expect(
      parseCredentialStatus({ state: 'blocked', deviceId: 'dev-1', accountId: 'acc-1' })
    ).toMatchObject({ state: 'blocked' });
    expect(() =>
      parseCredentialStatus({ state: 'unknown', deviceId: 'dev-1', accountId: 'acc-1' })
    ).toThrow('device_credential_status_invalid');
  });
});
