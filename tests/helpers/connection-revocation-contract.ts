import { expect } from 'vitest';
import { newEntityId } from '@keeco/ids';
import type { ConnectionCoreStore } from '@keeco/connections';

/** Same durable revocation/fencing contract for isolated SQLite and PostgreSQL. */
export async function assertRevocationContract(store: ConnectionCoreStore): Promise<void> {
  const id = newEntityId();
  await store.insertConnection({
    connectionId: id,
    tenantId: 'revocation-tenant',
    userId: 'revocation-owner',
    providerId: 'github',
    providerAppId: null,
    externalAccountId: null,
    authMethod: 'device-code',
    grantedScopes: ['repo'],
    enabledOperations: [],
    status: 'active',
    credentialRevision: 1,
    expiresAt: null
  });
  expect(await store.beginRevocation(id)).toMatchObject({ status: 'revoke_pending' });
  const now = '2030-01-01T00:00:00.000Z';
  const until = '2030-01-01T00:01:00.000Z';
  expect((await store.pendingRevocations(now)).map((row) => row.connectionId)).toContain(id);
  expect(await store.claimRevocation(id, 'worker-a', now, until)).toMatchObject({
    providerRevoked: false
  });
  expect(await store.claimRevocation(id, 'worker-b', now, until)).toBeNull();
  expect(await store.acknowledgeRevocation(id, 'worker-b', now)).toBe(false);
  expect(await store.finishRevocation(id, 'worker-a', now)).toBe(false);
  // An HTTP retry must not reset another worker's lease or the provider receipt.
  await store.beginRevocation(id);
  expect(await store.claimRevocation(id, 'worker-b', now, until)).toBeNull();
  expect(await store.acknowledgeRevocation(id, 'worker-a', now)).toBe(true);
  await store.releaseRevocation(id, 'worker-a', until);
  expect((await store.pendingRevocations(now)).map((row) => row.connectionId)).not.toContain(id);
  const after = '2030-01-01T00:02:00.000Z';
  const later = '2030-01-01T00:03:00.000Z';
  expect(await store.claimRevocation(id, 'worker-b', after, later)).toMatchObject({
    providerRevoked: true
  });
  expect(await store.finishRevocation(id, 'worker-a', after)).toBe(false);
  expect(await store.finishRevocation(id, 'worker-b', after)).toBe(true);
  expect(await store.connectionOf(id)).toMatchObject({ status: 'revoked', credentialRevision: 1 });
  expect(await store.beginRevocation(id)).toMatchObject({ status: 'revoked' });
  expect(await store.claimRevocation(id, 'worker-c', after, later)).toBeNull();
}
