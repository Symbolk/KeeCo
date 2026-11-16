import { existsSync } from 'node:fs';
import { expect, it } from 'vitest';
import { ConnectionsService, createHttpRequestConnector } from '@keeco/connections';
import { PgCredentialStore, credentialKey } from '@keeco/credentials';
import { readResourceUserAccount } from '@keeco/identity';
import { SecretsBox, generateMasterKey } from '@keeco/secrets';
import { accountCookie, accountWorld } from './helpers/account-world.js';

it.skipIf(!existsSync(process.env.KEECO_TEST_DATABASE_CONFIG ?? '.local/test-database.yaml'))(
  'actual Web composition migrates only the authenticated account historical HTTP grant and can reauthorize it under the same ID',
  async () => {
    const cleanup: (() => Promise<unknown>)[] = [];
    const masterKey = generateMasterKey();
    try {
      const { app, pool, accounts, store } = await accountWorld(cleanup, 'connection_migrate_api', {
        secrets: { masterKey }
      });
      const registration = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: { email: 'connection-owner@example.test', password: 'Connection-password-123!' }
      });
      expect(registration.statusCode).toBe(201);
      const headers = { cookie: accountCookie(registration) };
      const account = await accounts.login({
        email: 'connection-owner@example.test',
        password: 'Connection-password-123!',
        ip: null,
        userAgent: null
      });
      if (!account) throw new Error('Expected registered account');
      const userId = await accounts.ensureOwnerContext(account.principal.authentication);
      const user = await store.getUser(userId);
      if (!user) throw new Error('Expected personal resource owner');
      const scope = { tenantId: user.tenantId, userId };
      const credentials = new PgCredentialStore(pool, new SecretsBox({ masterKey }));
      const legacy = new ConnectionsService({
        store: credentials,
        adapters: [createHttpRequestConnector()],
        resolveAccountId: async (tenantId, id, reader) =>
          (await readResourceUserAccount(reader ?? pool, { tenantId, id }))?.accountId ?? null
      });
      const original = await legacy.connect({
        ...scope,
        connectorId: 'http-request',
        visibility: 'personal',
        account: {
          operations: ['get'],
          audience: 'https://service.example',
          accessToken: 'isolated-api-legacy-token',
          accountLabel: 'Historical service'
        }
      });
      legacy.close();
      const key = credentialKey('connection', original.connectionId);
      const sealedRecord = await credentials.readRecord(scope.tenantId, key);
      const url = `/api/v1/connections/${original.connectionId}/migrate`;
      expect((await app.inject({ method: 'POST', url })).statusCode).toBe(401);
      const otherRegistration = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: {
          email: 'other-connection-owner@example.test',
          password: 'Connection-password-123!'
        }
      });
      expect(otherRegistration.statusCode).toBe(201);
      expect(
        (
          await app.inject({
            method: 'POST',
            url,
            headers: { cookie: accountCookie(otherRegistration) }
          })
        ).statusCode
      ).not.toBe(200);
      const migration = await app.inject({ method: 'POST', url, headers });
      expect(migration.statusCode, migration.body).toBe(200);
      expect(migration.json()).toEqual({
        connection: { connectionId: original.connectionId, status: 'reauth_required' }
      });
      expect(await credentials.readRecord(scope.tenantId, key)).toEqual(sealedRecord);
      const attempt = await app.inject({
        method: 'POST',
        url: '/api/v1/connections/attempts',
        headers,
        payload: {
          providerId: 'http-request',
          connectionId: original.connectionId,
          requestedScopes: ['http.request']
        }
      });
      expect(attempt.statusCode, attempt.body).toBe(200);
      const completed = await app.inject({
        method: 'POST',
        url: `/api/v1/connections/attempts/${attempt.json().attemptId}/continue`,
        headers,
        payload: {
          kind: 'secrets',
          values: { audience: 'https://service.example', token: 'isolated-api-renewed-token' }
        }
      });
      expect(completed.statusCode, completed.body).toBe(200);
      expect(completed.json()).toMatchObject({
        completed: true,
        connection: {
          connectionId: original.connectionId,
          status: 'active',
          enabledOperations: ['get'],
          credentialRevision: 2
        }
      });
      expect(completed.body).not.toContain('isolated-api-renewed-token');
      expect(
        (await pool.query('SELECT connection_id FROM connection_legacy_migrations')).rows
      ).toEqual([{ connection_id: original.connectionId }]);
    } finally {
      for (const close of cleanup.reverse()) await close();
    }
  }
);
