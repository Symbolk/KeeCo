import {
  PeerGrantViewSchema,
  PeerSessionDirectoryInputSchema,
  PeerSessionScopeSchema,
  readStoredPeerSessionScope
} from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';
import { expect, it } from 'vitest';
import {
  peerSessionOperation,
  type PeerSessionRequest
} from '../packages/connections/src/peer-sessions.js';

const sessionId = () => newEntityId();

it('drops retired Kee fields when reading a stored grant and rejects them on a new grant', () => {
  const ids = [sessionId()];
  const stored = {
    sessionIds: ids,
    actions: ['read', 'input.submit', 'kee.read', 'kee.contribute', 'kee.guide', 'kee.sync'],
    keeIdentity: 'subject.signature',
    kee: true
  };
  expect(readStoredPeerSessionScope(stored)).toEqual({
    sessionIds: ids,
    actions: ['read', 'input.submit']
  });
  expect(PeerSessionScopeSchema.safeParse(stored).success).toBe(false);
  expect(PeerSessionScopeSchema.safeParse({ ...stored, keeIdentity: undefined }).success).toBe(
    false
  );
  const view = PeerGrantViewSchema.parse({
    id: newEntityId(),
    pairingId: newEntityId(),
    resourceId: newEntityId(),
    action: 'session.access',
    session: stored,
    purpose: '会话访问',
    expiresAt: new Date().toISOString(),
    revision: 1,
    revoked: false
  });
  expect(view.session).toEqual({ sessionIds: ids, actions: ['read', 'input.submit'] });
  expect(PeerSessionDirectoryInputSchema.safeParse({ kee: true, devicesOnly: true }).success).toBe(
    false
  );
});

it('refuses a retired Kee operation from an older peer', () => {
  const id = sessionId();
  const request = (path: string, method: 'GET' | 'POST' = 'GET'): PeerSessionRequest => ({
    version: 1,
    pairingId: newEntityId(),
    grantId: newEntityId(),
    targetDeviceId: newEntityId(),
    sessionId: id,
    method,
    path,
    query: {},
    body: method === 'POST' ? { record: {} } : undefined
  });
  for (const path of [
    `/api/v1/sessions/${id}/kee`,
    `/api/v1/sessions/${id}/kee/sync`,
    `/api/v1/sessions/${id}/kee/guidance`,
    `/api/v1/sessions/${id}/kee/contributions`,
    `/api/v1/sessions/${id}/kee/snapshot`
  ]) {
    expect(() =>
      peerSessionOperation(request(path, path.endsWith('/kee') ? 'GET' : 'POST'))
    ).toThrow(expect.objectContaining({ code: 'peer_resource_denied', statusCode: 403 }));
  }
  expect(
    peerSessionOperation({
      ...request(`/api/v1/sessions/${id}`),
      method: 'GET',
      query: {},
      body: undefined
    })
  ).toBe('read');
});
