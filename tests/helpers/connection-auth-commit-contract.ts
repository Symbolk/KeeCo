import { expect } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { credentialKey, type CredentialStore } from '@keeco/credentials';
import type { ConnectionCoreStore, ConnectionIndexRecord } from '@keeco/connections';

/** One atomic publication contract, run against real isolated SQLite and PG. */
export async function assertAuthCommitContract(
  core: ConnectionCoreStore,
  credentials: CredentialStore
) {
  const tenantId = newEntityId();
  const userId = newEntityId();
  const app = await core.saveApp({
    providerId: 'github',
    appType: 'product',
    clientType: 'public',
    clientId: newEntityId(),
    tenantId: null,
    redirectUris: []
  });
  const external = await core.upsertExternalAccount({
    providerId: 'github',
    providerAppId: app.appId,
    subject: newEntityId(),
    tenantKey: null,
    label: 'Isolated'
  });
  const now = new Date().toISOString();
  const createAttempt = async (
    connectionId: string | null,
    authMethod = 'device-code',
    expiresAt = new Date(Date.now() + 60_000).toISOString()
  ) => {
    const attemptId = newEntityId();
    const bound = connectionId ? await core.connectionOf(connectionId) : null;
    await core.insertAttempt({
      attemptId,
      tenantId,
      userId,
      providerId: 'github',
      providerAppId: app.appId,
      authMethod,
      initiatorKind: 'account',
      connectionId,
      connectionSnapshot: bound
        ? { revision: bound.credentialRevision, status: bound.status }
        : null,
      requestedScopes: ['repo'],
      stateHash: null,
      returnTo: null,
      status: 'pending',
      failureCode: null,
      lastStep: null,
      leaseOwner: null,
      leaseUntil: null,
      expiresAt
    });
    return attemptId;
  };
  const id = newEntityId();
  const expiredAttempt = await createAttempt(null, 'device-code', '2000-01-01T00:00:00.000Z');
  expect(
    await core.tryAcquireAttemptLease(
      expiredAttempt,
      'late-worker',
      new Date(Date.now() + 60_000).toISOString()
    )
  ).toBe(false);
  const staleLease = await createAttempt(null);
  expect(
    await core.tryAcquireAttemptLease(staleLease, 'late-worker', '2000-01-01T00:00:00.000Z')
  ).toBe(false);
  const connection: Omit<ConnectionIndexRecord, 'createdAt' | 'updatedAt'> = {
    connectionId: id,
    tenantId,
    userId,
    providerId: 'github',
    providerAppId: app.appId,
    externalAccountId: external.id,
    authMethod: 'device-code',
    grantedScopes: ['repo'],
    enabledOperations: [],
    status: 'active',
    credentialRevision: 1,
    displayLabel: 'Original account',
    expiresAt: null
  };
  const key = credentialKey('connection', id);
  const firstId = await createAttempt(null);
  const attemptKey = credentialKey('connection-attempt', firstId);
  await credentials.modifyRecord(tenantId, attemptKey, () => ({
    device_code: 'isolated-pending-code'
  }));
  const prepared = await credentials.prepareRecord(tenantId, key, { token: 'first' });
  expect(await credentials.readRecord(tenantId, key)).toBeUndefined();
  const first = {
    attemptId: firstId,
    leaseOwner: null,
    connection,
    expected: null,
    credential: prepared,
    now
  };
  expect(await core.commitAuthorization(first)).toMatchObject({
    connectionId: id,
    status: 'active',
    displayLabel: 'Original account'
  });
  expect(await credentials.readRecord(tenantId, key)).toEqual({ token: 'first' });
  expect((await core.attemptOf(firstId))?.status).toBe('completed');
  expect(await credentials.readRecord(tenantId, attemptKey)).toBeUndefined();

  // An app-valid external account still cannot replace this connection's bound account.
  const anotherExternal = await core.upsertExternalAccount({
    providerId: 'github',
    providerAppId: app.appId,
    subject: newEntityId(),
    tenantKey: null,
    label: 'Another account'
  });
  const swapAttempt = await createAttempt(id);
  await expect(
    core.commitAuthorization({
      ...first,
      attemptId: swapAttempt,
      expected: { revision: 1, status: 'active' },
      connection: { ...connection, externalAccountId: anotherExternal.id, credentialRevision: 2 },
      credential: await credentials.prepareRecord(tenantId, key, { token: 'wrong-account' })
    })
  ).rejects.toMatchObject({ code: 'connection_core_conflict' });
  expect(await credentials.readRecord(tenantId, key)).toEqual({ token: 'first' });
  expect(await core.connectionOf(id)).toMatchObject({
    externalAccountId: external.id,
    credentialRevision: 1,
    displayLabel: 'Original account'
  });
  expect((await core.attemptOf(swapAttempt))?.status).toBe('pending');
  await core.updateAttempt(firstId, { status: 'cancelled' });
  expect((await core.attemptOf(firstId))?.status).toBe('completed');
  await expect(core.commitAuthorization(first)).rejects.toMatchObject({
    code: 'connection_core_conflict'
  });

  // A cancelled attempt cannot overwrite the active credential or index.
  const cancelledId = await createAttempt(id);
  await core.updateAttempt(cancelledId, { status: 'cancelled' });
  const replacement = await credentials.prepareRecord(tenantId, key, { token: 'replacement' });
  const update = {
    attemptId: cancelledId,
    leaseOwner: null,
    connection: { ...connection, credentialRevision: 2, displayLabel: 'Replacement account' },
    expected: { revision: 1, status: 'active' as const },
    credential: replacement,
    now
  };
  await expect(core.commitAuthorization(update)).rejects.toMatchObject({
    code: 'connection_core_conflict'
  });
  expect(await credentials.readRecord(tenantId, key)).toEqual({ token: 'first' });

  expect((await core.connectionOf(id))?.displayLabel).toBe('Original account');

  const leasedId = await createAttempt(id);
  await core.updateAttempt(leasedId, {
    leaseOwner: 'old-worker',
    leaseUntil: '2000-01-01T00:00:00.000Z'
  });
  await core.updateAttempt(leasedId, { status: 'failed' }, 'other-worker');
  expect((await core.attemptOf(leasedId))?.status).toBe('pending');
  await core.updateAttempt(leasedId, { status: 'failed' }, 'old-worker');
  expect((await core.attemptOf(leasedId))?.status).toBe('pending');
  await expect(
    core.commitAuthorization({ ...update, attemptId: leasedId, leaseOwner: 'old-worker' })
  ).rejects.toMatchObject({ code: 'connection_core_conflict' });
  expect((await core.attemptOf(leasedId))?.status).toBe('pending');
  // Passing an earlier preparation time cannot revive a lease already expired at execution.
  await expect(
    core.commitAuthorization({
      ...update,
      attemptId: leasedId,
      leaseOwner: 'old-worker',
      now: '1999-01-01T00:00:00.000Z'
    })
  ).rejects.toMatchObject({ code: 'connection_core_conflict' });

  const staleId = await createAttempt(id);
  await expect(
    core.commitAuthorization({
      ...update,
      attemptId: staleId,
      connection: { ...connection, credentialRevision: 3 },
      expected: { revision: 2, status: 'active' }
    })
  ).rejects.toMatchObject({ code: 'connection_core_conflict' });
  expect((await core.connectionOf(id))?.credentialRevision).toBe(1);

  const pendingId = await createAttempt(id);
  await core.beginRevocation(id);
  await expect(core.commitAuthorization({ ...update, attemptId: pendingId })).rejects.toMatchObject(
    { code: 'connection_core_conflict' }
  );
  expect((await core.attemptOf(pendingId))?.status).toBe('pending');
  expect((await core.connectionOf(id))?.status).toBe('revoke_pending');
  expect(await credentials.readRecord(tenantId, key)).toEqual({ token: 'first' });

  const raceId = newEntityId();
  const raceAttempt = await createAttempt(null);
  const race = {
    ...first,
    attemptId: raceAttempt,
    connection: { ...connection, connectionId: raceId },
    credential: await credentials.prepareRecord(tenantId, credentialKey('connection', raceId), {
      token: 'winner'
    })
  };
  const raced = await Promise.allSettled([
    core.commitAuthorization(race),
    core.commitAuthorization(race)
  ]);
  expect(raced.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
  expect(raced.filter((result) => result.status === 'rejected')).toHaveLength(1);
  expect(await credentials.readRecord(tenantId, credentialKey('connection', raceId))).toEqual({
    token: 'winner'
  });
  expect(
    await core.claimRefresh(
      raceId,
      tenantId,
      1,
      'pre-reauth',
      new Date(Date.now() + 60_000).toISOString()
    )
  ).not.toBeNull();
  const switched = await core.commitAuthorization({
    ...race,
    attemptId: await createAttempt(raceId, 'secret-input'),
    connection: {
      ...race.connection,
      authMethod: 'secret-input',
      credentialRevision: 2,
      displayLabel: 'Updated account'
    },
    expected: { revision: 1, status: 'active' }
  });
  expect(switched).toMatchObject({
    authMethod: 'secret-input',
    credentialRevision: 2,
    displayLabel: 'Updated account'
  });
  expect((await core.connectionOf(raceId))?.displayLabel).toBe('Updated account');
  expect((await core.connectionOf(raceId))?.authMethod).toBe('secret-input');
  expect(
    await core.claimRefresh(
      raceId,
      tenantId,
      2,
      'post-reauth',
      new Date(Date.now() + 60_000).toISOString()
    )
  ).not.toBeNull();

  // SQL constraint failure rolls back all three writes, including the attempt.
  const invalidId = newEntityId();
  const invalidAttempt = await createAttempt(null);
  const invalidKey = credentialKey('connection', invalidId);
  await expect(
    core.commitAuthorization({
      ...first,
      attemptId: invalidAttempt,
      connection: { ...connection, connectionId: invalidId },
      credential: await credentials.prepareRecord(tenantId, invalidKey, { token: 'invalid' })
    })
  ).rejects.toThrow();
  expect((await core.attemptOf(invalidAttempt))?.status).toBe('pending');
  expect(await core.connectionOf(invalidId)).toBeNull();
  expect(await credentials.readRecord(tenantId, invalidKey)).toBeUndefined();
}

/** No invented application/account: null bindings still participate in the transaction fence. */
export async function assertAppLessAuthCommitContract(
  core: ConnectionCoreStore,
  credentials: CredentialStore
) {
  const tenantId = newEntityId();
  const userId = newEntityId();
  const now = new Date().toISOString();
  const app = await core.saveApp({
    providerId: 'http-request',
    appType: 'product',
    clientType: 'public',
    clientId: newEntityId(),
    tenantId: null,
    redirectUris: []
  });
  const external = await core.upsertExternalAccount({
    providerId: 'http-request',
    providerAppId: app.appId,
    subject: newEntityId(),
    tenantKey: null,
    label: 'Isolated'
  });
  const attempt = async (
    connectionId: string | null = null,
    providerAppId: string | null = null,
    authMethod = 'secret-input'
  ) => {
    const attemptId = newEntityId();
    const current = connectionId ? await core.connectionOf(connectionId) : null;
    await core.insertAttempt({
      attemptId,
      tenantId,
      userId,
      providerId: 'http-request',
      providerAppId,
      authMethod,
      initiatorKind: 'local-owner',
      connectionId,
      connectionSnapshot: current
        ? { revision: current.credentialRevision, status: current.status }
        : null,
      requestedScopes: ['http.request'],
      stateHash: null,
      returnTo: null,
      status: 'pending',
      failureCode: null,
      lastStep: null,
      leaseOwner: null,
      leaseUntil: null,
      expiresAt: new Date(Date.now() + 60_000).toISOString()
    });
    return attemptId;
  };
  const id = newEntityId();
  const key = credentialKey('connection', id);
  const connection: Omit<ConnectionIndexRecord, 'createdAt' | 'updatedAt'> = {
    connectionId: id,
    tenantId,
    userId,
    providerId: 'http-request',
    providerAppId: null,
    externalAccountId: null,
    authMethod: 'secret-input',
    grantedScopes: ['http.request'],
    enabledOperations: [],
    status: 'active',
    credentialRevision: 1,
    expiresAt: null
  };
  const first = {
    attemptId: await attempt(),
    leaseOwner: null,
    connection,
    expected: null,
    credential: await credentials.prepareRecord(tenantId, key, { token: 'first' }),
    now
  };
  expect(await core.commitAuthorization(first)).toMatchObject({
    connectionId: id,
    providerAppId: null,
    externalAccountId: null,
    credentialRevision: 1
  });
  const renewal = {
    ...first,
    attemptId: await attempt(id),
    connection: { ...connection, credentialRevision: 2 },
    expected: { revision: 1, status: 'active' as const },
    credential: await credentials.prepareRecord(tenantId, key, { token: 'renewed' })
  };
  const race = await Promise.allSettled([
    core.commitAuthorization(renewal),
    core.commitAuthorization(renewal)
  ]);
  expect(race.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(race.filter((r) => r.status === 'rejected')).toHaveLength(1);
  expect(await credentials.readRecord(tenantId, key)).toEqual({ token: 'renewed' });

  // Null is an exact binding: an application-bound attempt cannot publish app-less, or vice versa.
  for (const fromApp of [true, false]) {
    const mismatchId = newEntityId();
    const mismatchKey = credentialKey('connection', mismatchId);
    const attemptId = await attempt(null, fromApp ? app.appId : null);
    await expect(
      core.commitAuthorization({
        ...first,
        attemptId,
        connection: {
          ...connection,
          connectionId: mismatchId,
          providerAppId: fromApp ? null : app.appId,
          externalAccountId: fromApp ? null : external.id
        },
        credential: await credentials.prepareRecord(tenantId, mismatchKey, { token: 'mismatch' })
      })
    ).rejects.toMatchObject({ code: 'connection_core_conflict' });
    expect((await core.attemptOf(attemptId))?.status).toBe('pending');
    expect(await core.connectionOf(mismatchId)).toBeNull();
    expect(await credentials.readRecord(tenantId, mismatchKey)).toBeUndefined();
  }
  for (const invalid of [
    { providerAppId: app.appId },
    { externalAccountId: external.id },
    { authMethod: 'device-code' }
  ]) {
    const attemptId = await attempt(null, null, invalid.authMethod ?? 'secret-input');
    await expect(
      core.commitAuthorization({ ...first, attemptId, connection: { ...connection, ...invalid } })
    ).rejects.toThrow();
    expect((await core.attemptOf(attemptId))?.status).toBe('pending');
    expect(await credentials.readRecord(tenantId, key)).toEqual({ token: 'renewed' });
  }
  const update = {
    ...renewal,
    connection: { ...connection, credentialRevision: 3 },
    expected: { revision: 2, status: 'active' as const }
  };
  const cancelled = await attempt(id);
  await core.updateAttempt(cancelled, { status: 'cancelled' });
  await expect(core.commitAuthorization({ ...update, attemptId: cancelled })).rejects.toMatchObject(
    { code: 'connection_core_conflict' }
  );
  const leased = await attempt(id);
  await core.updateAttempt(leased, {
    leaseOwner: 'old-owner',
    leaseUntil: '2000-01-01T00:00:00.000Z'
  });
  await expect(
    core.commitAuthorization({ ...update, attemptId: leased, leaseOwner: 'old-owner' })
  ).rejects.toMatchObject({ code: 'connection_core_conflict' });
  const revoked = await attempt(id);
  await core.beginRevocation(id);
  await expect(core.commitAuthorization({ ...update, attemptId: revoked })).rejects.toMatchObject({
    code: 'connection_core_conflict'
  });
  expect(await core.connectionOf(id)).toMatchObject({
    status: 'revoke_pending',
    credentialRevision: 2
  });
  expect(await credentials.readRecord(tenantId, key)).toEqual({ token: 'renewed' });
}
