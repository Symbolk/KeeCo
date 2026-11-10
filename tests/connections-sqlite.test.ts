import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SqliteDatabase } from '@keeco/storage/local';
import { SqliteCredentialStore, credentialKey } from '@keeco/credentials';
import { ConnectionsService, createInMemoryTestConnector } from '@keeco/connections';
import { SecretsBox, generateMasterKey } from '@keeco/secrets';
import { newEntityId } from '@keeco/ids';

describe('local connections use the host encrypted credential store', () => {
  it('persists across restart, serializes refresh, binds ciphertext to its row and preserves revocation', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'keeco-connections-sqlite-'));
    const filename = join(directory, 'connections.sqlite3');
    let db: SqliteDatabase | undefined;
    const box = new SecretsBox({ masterKey: generateMasterKey() });
    const tenant = newEntityId(),
      accountId = newEntityId();
    const handle = createInMemoryTestConnector();
    try {
      db = await SqliteDatabase.open(filename);
      const store = await SqliteCredentialStore.open(db, box);
      const service = new ConnectionsService({
        store,
        adapters: [handle.adapter],
        resolveAccountId: async () => accountId
      });
      const connection = await service.connect({
        tenantId: tenant,
        userId: accountId,
        connectorId: 'test-service',
        visibility: 'personal',
        authorizationMethod: 'oauth',
        account: {}
      });
      expect(connection.authorizationMethod).toBe('oauth');
      const sealed = (await db.query('SELECT sealed_payload FROM credential_records', [])).rows[0]![
        'sealed_payload'
      ];
      expect(String(sealed)).not.toContain('test-token');
      expect(String(sealed)).not.toContain(accountId);
      service.close();
      await db.close();
      db = await SqliteDatabase.open(filename);
      const reopened = await SqliteCredentialStore.open(db, box);
      const first = new ConnectionsService({
        store: reopened,
        adapters: [handle.adapter],
        resolveAccountId: async () => accountId
      });
      const second = new ConnectionsService({
        store: await SqliteCredentialStore.open(db, box),
        adapters: [handle.adapter],
        resolveAccountId: async () => accountId
      });
      expect(await first.list(tenant, accountId)).toEqual([connection]);
      const binding = {
        connectionId: connection.connectionId,
        connectorId: 'test-service',
        operations: ['echo']
      };
      handle.controller.rotateTokens();
      await Promise.all(
        [first, second].map((service) =>
          service.invoke(tenant, accountId, binding, 'echo', { message: 'hello' })
        )
      );
      expect(handle.controller.refreshCount()).toBe(1);
      await first.disconnect(tenant, accountId, connection.connectionId);
      await expect(second.invoke(tenant, accountId, binding, 'echo', {})).rejects.toMatchObject({
        code: 'connector_revoked'
      });
      const transplanted = newEntityId();
      await db.transaction([
        {
          sql: 'INSERT INTO credential_records VALUES (?,?,?,?,?)',
          params: [tenant, 'connection', transplanted, String(sealed), new Date().toISOString()]
        }
      ]);
      await expect(
        reopened.readRecord(tenant, credentialKey('connection', transplanted))
      ).rejects.toMatchObject({ code: 'credential_unreadable' });
      first.close();
      second.close();
    } finally {
      await db?.close();
      await rm(directory, { recursive: true, force: true });
    }
  });
});
