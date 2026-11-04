import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { credentialKey } from '@keeco/credentials';
import { credentialConsumptionFixture as fixture } from './helpers/app-store-credential-consumption.js';

it('provisions the original encrypted container without exposing the platform secret', async () => {
  const f = await fixture();
  try {
    const reads = vi.spyOn(f.credentials, 'readRecord');
    await f.data.provision(f.binding);
    expect(
      reads.mock.calls.some(
        ([, key]) => key === credentialKey('connection', f.connection.connectionId)
      )
    ).toBe(false);
    expect(await f.credentials.readRecord(f.binding.tenantId, f.key)).toMatchObject({
      state: 'active',
      binding: f.binding
    });
  } finally {
    await f.close();
  }
});

for (const change of [
  'reference',
  'connection',
  'revision',
  'app',
  'account',
  'owner',
  'device',
  'tenant',
  'version',
  'secret',
  'provider'
] as const)
  it(`rejects a container key when ${change} changes after metadata authorization`, async () => {
    const f = await fixture();
    let changed = false;
    try {
      f.beforeCommit(async () => {
        switch (change) {
          case 'reference':
            await f.references.revoke(f.owner, f.use.secretRef);
            break;
          case 'connection':
            await f.core.updateConnection(f.connection.connectionId, { status: 'revoked' });
            break;
          case 'revision':
            await f.core.updateConnection(f.connection.connectionId, { credentialRevision: 2 });
            break;
          case 'app':
            await f.db.query("UPDATE connection_provider_apps SET status='retired' WHERE id=?", [
              f.app.appId
            ]);
            break;
          case 'account':
            await f.db.query('UPDATE connection_external_accounts SET subject=? WHERE id=?', [
              'ou_retargeted',
              f.account.id
            ]);
            break;
          case 'owner':
            await f.db.query("UPDATE identity_users SET status='inactive' WHERE id=?", [
              f.local.userId
            ]);
            break;
          case 'device':
            await f.db.query('UPDATE host_device_keys SET key_hash=? WHERE device_id=?', [
              'revoked-device-proof',
              f.local.deviceId
            ]);
            break;
          case 'tenant':
            await f.db.query("UPDATE identity_tenants SET status='inactive' WHERE id=?", [
              f.local.tenantId
            ]);
            break;
          case 'version':
            await f.catalog.revokeVersion(
              f.owner,
              f.item.id,
              f.item.head.versionId!,
              f.item.head.revision
            );
            break;
          case 'secret':
            await f.credentials.deleteRecord(
              f.local.tenantId,
              credentialKey('connection', f.connection.connectionId)
            );
            break;
          case 'provider':
            f.withdraw();
            break;
        }
        changed = true;
      });
      await expect(f.data.provision(f.binding)).rejects.toThrow();
      expect(changed).toBe(true);
      expect(await f.credentials.readRecord(f.local.tenantId, f.key)).toBeUndefined();
    } finally {
      await f.close();
    }
  });

it('rejects detached work after the reference consumption scope closes', async () => {
  const f = await fixture();
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  let late!: Promise<unknown>;
  try {
    await f.consume(async () => {
      late = wait.then(() =>
        f.credentials.modifyRecord(f.local.tenantId, f.key, () => ({ late: true }))
      );
    });
    const refused = expect(late).rejects.toThrow();
    release();
    await refused;
    expect(await f.credentials.readRecord(f.local.tenantId, f.key)).toBeUndefined();
  } finally {
    release();
    await f.close();
  }
});

it('accepts a fresh consumption after normal credential rotation without reissuing its reference', async () => {
  const f = await fixture();
  try {
    await f.core.updateConnection(f.connection.connectionId, { credentialRevision: 2 });
    await f.credentials.modifyRecord(
      f.local.tenantId,
      credentialKey('connection', f.connection.connectionId),
      () => ({ token: 'isolated-rotated-credential' })
    );
    await f.data.provision(f.binding);
    expect(await f.credentials.readRecord(f.local.tenantId, f.key)).toMatchObject({
      state: 'active'
    });
    expect((await f.authority.resolve(f.owner, f.use)).id).toBe(f.use.secretRef);
  } finally {
    await f.close();
  }
});

it('refuses a foreign owner or mismatched audience before invoking the consumer', async () => {
  const f = await fixture();
  let invoked = false;
  const task = async () => {
    invoked = true;
  };
  try {
    await expect(
      f.authority.consume({ ...f.owner, id: newEntityId() }, f.use, task)
    ).rejects.toThrow();
    await expect(
      f.authority.consume(f.owner, { ...f.use, itemId: newEntityId() }, task)
    ).rejects.toThrow();
    await expect(
      f.authority.consume(f.owner, { ...f.use, configurationKey: 'another' }, task)
    ).rejects.toThrow();
    expect(invoked).toBe(false);
    expect(await f.credentials.readRecord(f.local.tenantId, f.key)).toBeUndefined();
  } finally {
    await f.close();
  }
});

it('rolls back a transaction whose credential expires inside the SQLite worker', async () => {
  const f = await fixture();
  try {
    const deadline = Date.now() + 1000;
    await f.core.updateConnection(f.connection.connectionId, {
      expiresAt: new Date(deadline).toISOString()
    });
    await f.db.query('CREATE TABLE credential_effects(value INTEGER)');
    await expect(
      f.consume(() =>
        f.db.transaction([
          { sql: 'INSERT INTO credential_effects VALUES(1)' },
          {
            sql: 'WITH RECURSIVE n(x) AS (VALUES(0) UNION ALL SELECT x+1 FROM n WHERE x<20000000) SELECT sum(x) FROM n'
          }
        ])
      )
    ).rejects.toThrow();
    expect(Date.now()).toBeGreaterThanOrEqual(deadline);
    expect((await f.db.query('SELECT * FROM credential_effects')).rows).toEqual([]);
  } finally {
    await f.close();
  }
});
