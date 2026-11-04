import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { SecretsBox, generateMasterKey } from '@keeco/secrets';
import { SqliteAccountIdentityStore, SqliteLocalOwnerStore } from '@keeco/identity';
import { SqliteCredentialStore, credentialKey } from '@keeco/credentials';
import { ConnectionsService, type ConnectorAdapter } from '@keeco/connections';
import { newEntityId } from '@keeco/ids';
import { migrateLocalConnectorCredentials } from '../apps/api/src/local-connector-migration.js';

let root: string;
let db: SqliteDatabase;
const adapter: ConnectorAdapter = {
  id: 'protocol-test',
  title: 'Protocol test',
  operations: [{ id: 'read', title: 'Read', effect: 'none' }],
  connect: async (input) => ({ token: input.token, accountId: 'provider-owned-id' }),
  refresh: async () => ({ kind: 'expired' }),
  invoke: async (_op, _credential, _input, context) => {
    await context.authority!.revalidate();
    return {
      ownerId: context.authority!.ownerId ?? null,
      accountId: context.authority!.accountId ?? null
    };
  }
};
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'keeco-owner-connections-'));
  db = await SqliteDatabase.open(join(root, 'isolated.sqlite'));
});
afterEach(async () => {
  await db.close();
  await rm(root, { recursive: true, force: true });
});

async function setup() {
  const box = new SecretsBox({ masterKey: generateMasterKey() });
  const accounts = await SqliteAccountIdentityStore.open(db, {
    sessionTtlMs: 60_000,
    rememberMeTtlMs: 60_000
  });
  const old = await accounts.localDefault({ ip: null, userAgent: null });
  const accountId = old.login.principal.authentication.accountId;
  const user = (await accounts.ownerUser(accountId))!;
  const store = await SqliteCredentialStore.open(db, box);
  const owner = await (
    await SqliteLocalOwnerStore.open(db, {
      sessionTtlMs: 60_000,
      deviceName: 'isolated',
      sealer: {
        activeKeyId: async () => 'isolated',
        seal: async (text, aad) => box.encrypt(text, Buffer.from(aad ?? [])),
        unseal: async (text, aad) => box.decrypt(text, Buffer.from(aad ?? []))
      }
    })
  ).ensure();
  return { store, box, accountId, user, owner, aliases: new Map([[accountId, owner.ownerId]]) };
}

it('rekeys encrypted local credentials, preserves provider identity, and refuses cloud use of owner grants', async () => {
  const { store, box, accountId, user, owner, aliases } = await setup();
  // An old persisted grant, created through the actual shared protocol service.
  const web = new ConnectionsService({
    store,
    resolveAccountId: async () => accountId,
    adapters: [adapter]
  });
  const connection = await web.connect({
    ...user,
    connectorId: adapter.id,
    visibility: 'personal',
    account: { token: 'preserved-secret', accountLabel: 'Provider' }
  });
  const oldKey = credentialKey('meeting-agenda-feishu', accountId);
  await store.modifyRecord(user.tenantId, oldKey, () => ({
    app: { appId: 'external-app', appSecret: 'preserved-app-secret' }
  }));
  const before = (await db.query('SELECT sealed_payload FROM credential_records ORDER BY scope'))
    .rows;
  await migrateLocalConnectorCredentials(store, owner.ownerId, aliases);
  expect(
    (await db.query('SELECT sealed_payload FROM credential_owner_backup ORDER BY scope')).rows
  ).toEqual(before);
  expect(await store.readRecord(user.tenantId, oldKey)).toBeUndefined();
  expect(
    await store.readRecord(user.tenantId, credentialKey('meeting-agenda-feishu', owner.ownerId))
  ).toEqual({ app: { appId: 'external-app', appSecret: 'preserved-app-secret' } });
  const reopened = await SqliteCredentialStore.open(db, box);
  await migrateLocalConnectorCredentials(reopened, owner.ownerId, aliases);
  const native = new ConnectionsService({
    store: reopened,
    resolveOwnerId: async () => owner.ownerId,
    legacyOwner: (id) => aliases.get(id) ?? null,
    adapters: [adapter]
  });
  expect(await native.listServices(user.tenantId, user.userId)).toEqual([
    { ...connection, ownerId: owner.ownerId, ownerAccountId: undefined }
  ]);
  const raw = await reopened.readRecord(
    user.tenantId,
    credentialKey('connection', connection.connectionId)
  );
  expect(raw).toMatchObject({
    ownerId: owner.ownerId,
    credential: { token: 'preserved-secret', accountId: 'provider-owned-id' }
  });
  expect(raw).not.toHaveProperty('ownerAccountId');
  expect(
    await native.invoke(
      user.tenantId,
      user.userId,
      { connectorId: adapter.id, connectionId: connection.connectionId, operations: ['read'] },
      'read',
      {}
    )
  ).toEqual({ ownerId: owner.ownerId, accountId: null });
  await expect(web.listServices(user.tenantId, user.userId)).rejects.toThrow('Local owner');
});

it('rolls back every credential change when any legacy owner is unmapped', async () => {
  const { store, user, owner, aliases, accountId } = await setup();
  await store.modifyRecord(
    user.tenantId,
    credentialKey('meeting-agenda-feishu', accountId),
    () => ({ app: { appSecret: 'retained' } })
  );
  await store.modifyRecord(user.tenantId, credentialKey('connection', newEntityId()), () => ({
    ownerAccountId: newEntityId(),
    connectorId: 'protocol-test'
  }));
  const before = (await db.query('SELECT * FROM credential_records ORDER BY scope')).rows;
  await expect(migrateLocalConnectorCredentials(store, owner.ownerId, aliases)).rejects.toThrow(
    'connector_legacy_owner_unresolved'
  );
  expect((await db.query('SELECT * FROM credential_records ORDER BY scope')).rows).toEqual(before);
  expect((await db.query('SELECT * FROM credential_owner_migration')).rows).toEqual([]);
});
