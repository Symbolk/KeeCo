import { expect } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { credentialKey, type CredentialStore } from '@keeco/credentials';
import type { ConnectionCoreStore } from '@keeco/connections';

export async function assertRefreshContract(
  core: ConnectionCoreStore,
  credentials: CredentialStore
) {
  const tenantId = newEntityId();
  const id = newEntityId();
  const key = credentialKey('connection', id);
  await core.insertConnection({
    connectionId: id,
    tenantId,
    userId: newEntityId(),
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
  await credentials.modifyRecord(tenantId, key, () => ({
    accessToken: 'old',
    refreshToken: 'first-refresh'
  }));
  const until = new Date(Date.now() + 60_000).toISOString();
  expect(await core.claimRefresh(id, tenantId, 1, 'old', '2000-01-01T00:00:00.000Z')).toBeNull();
  expect(await core.claimRefresh(id, newEntityId(), 1, 'foreign', until)).toBeNull();
  expect(await core.claimRefresh(id, tenantId, 1, 'a', until)).toMatchObject({
    credentialRevision: 1
  });
  expect(await core.claimRefresh(id, tenantId, 1, 'b', until)).toBeNull();
  const refreshed = await credentials.prepareRecord(tenantId, key, {
    accessToken: 'new',
    refreshToken: 'rotated'
  });
  const commit = {
    connectionId: id,
    tenantId,
    owner: 'a',
    expectedRevision: 1,
    credential: refreshed,
    grantedScopes: ['repo'],
    expiresAt: '2030-01-01T00:00:00.000Z'
  };
  await expect(core.commitRefresh({ ...commit, owner: 'b' })).rejects.toMatchObject({
    code: 'connection_core_conflict'
  });
  expect(await credentials.readRecord(tenantId, key)).toMatchObject({ accessToken: 'old' });
  expect(await core.commitRefresh(commit)).toMatchObject({
    credentialRevision: 2,
    status: 'active'
  });
  expect(await credentials.readRecord(tenantId, key)).toMatchObject({ accessToken: 'new' });
  await expect(core.commitRefresh(commit)).rejects.toMatchObject({
    code: 'connection_core_conflict'
  });
  expect(await core.claimRefresh(id, tenantId, 1, 'stale', until)).toBeNull();

  await core.claimRefresh(id, tenantId, 2, 'next', until);
  await core.beginRevocation(id);
  await expect(
    core.commitRefresh({ ...commit, owner: 'next', expectedRevision: 2 })
  ).rejects.toMatchObject({ code: 'connection_core_conflict' });
  expect((await core.connectionOf(id))?.status).toBe('revoke_pending');
  expect(await credentials.readRecord(tenantId, key)).toMatchObject({ accessToken: 'new' });

  const failedId = newEntityId();
  await core.insertConnection({
    connectionId: failedId,
    tenantId,
    userId: newEntityId(),
    providerId: 'github',
    providerAppId: null,
    externalAccountId: null,
    authMethod: 'device-code',
    grantedScopes: [],
    enabledOperations: [],
    status: 'active',
    credentialRevision: 1,
    expiresAt: null
  });
  await core.claimRefresh(failedId, tenantId, 1, 'failing', until);
  expect(await core.failRefresh(failedId, 'foreign', 1, true)).toBe(false);
  expect(await core.failRefresh(failedId, 'failing', 1, false)).toBe(true);
  // Transient failure has a durable cooldown; a waiting host cannot immediately stampede.
  expect(await core.claimRefresh(failedId, tenantId, 1, 'retry', until)).toBeNull();
  expect((await core.connectionOf(failedId))?.status).toBe('active');
}
