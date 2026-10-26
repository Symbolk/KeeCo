import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { createHostDelegationDirectory, startPersonalLocal } from '../apps/api/src/local-entry.js';
import { cloudCredentialWorld } from './helpers/cloud-credentials.js';

it('keeps two real cloud issuers and independent accounts separate through the original connection flow', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-multicloud-'));
  const clouds: Awaited<ReturnType<typeof cloudCredentialWorld>>[] = [];
  let local: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
  try {
    const key = randomBytes(32);
    local = await startPersonalLocal(
      configSchema.parse({
        personal: { dataRoot: join(root, 'data') },
        artifacts: { directory: join(root, 'attachments') },
        identity: {
          mode: 'local-default',
          localOrigin: 'http://127.0.0.1',
          cookieName: 'isolated_multicloud'
        },
        logging: { level: 'silent' }
      }),
      {
        hostKey: {
          id: 'isolated',
          state: async () => 'available',
          current: async () => ({ keyId: 'isolated', key }),
          historical: async () => null,
          close: async () => {}
        }
      }
    );
    const boot = await local.accounts.localDefault({
      ip: '127.0.0.1',
      userAgent: 'isolated-multicloud'
    });
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_multicloud=${boot.login.token}`
    };
    const instances: string[] = [],
      accounts: string[] = [];
    for (let i = 0; i < 2; i++) {
      const cloud = await cloudCredentialWorld();
      clouds.push(cloud);
      const origin = await cloud.app.listen({ host: '127.0.0.1', port: 0 });
      const registration = await cloud.app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: { email: 'same-name@example.test', password: 'isolated-multicloud-password-123' }
      });
      expect(registration.statusCode, registration.body).toBe(201);
      accounts.push(registration.json().accountId);
      const instance = await cloud.app.inject('/api/v1/connection-instance');
      expect(instance.statusCode, instance.body).toBe(200);
      instances.push(instance.json().instanceId);
      const invite = await cloud.app.inject({
        method: 'POST',
        url: '/api/v1/account/device-access',
        headers: { host: new URL(origin).host, origin, cookie: cloud.cookieOf(registration) },
        payload: {}
      });
      expect(invite.statusCode, invite.body).toBe(200);
      const connected = await local.app.inject({
        method: 'POST',
        url: '/api/v1/account/connection/connect',
        headers,
        payload: {
          authorizationCode: invite.json().authorizationCode,
          confirmAccountId: accounts[i]
        }
      });
      expect(connected.statusCode, connected.body).toBe(200);
    }
    expect(new Set(instances).size).toBe(2);
    expect(new Set(accounts).size).toBe(2);
    const list = await local.app.inject({ url: '/api/v1/account/connection', headers });
    expect(list.statusCode, list.body).toBe(200);
    expect(list.json().connections.map((c: { availability: string }) => c.availability)).toEqual([
      'available',
      'available'
    ]);
    const rows = await local.runtime.context.sqliteDatabase.query(
      'SELECT local_account_id,remote_account_id,instance_id,target_scope FROM identity_account_connections ORDER BY created_at'
    );
    expect(
      rows.rows.every((r) => r.local_account_id === boot.login.principal.authentication.accountId)
    ).toBe(true);
    expect(rows.rows.map((r) => r.instance_id)).toEqual(instances);
    const credentials = await local.runtime.context.sqliteDatabase.query(
      'SELECT target_scope,device_key FROM identity_outbound_target_credentials ORDER BY target_scope'
    );
    expect(credentials.rows).toHaveLength(2);
    expect(new Set(credentials.rows.map((r) => r.device_key)).size).toBe(2);
    expect(
      rows.rows.every((r) => String(r.target_scope).startsWith(`cloud:${r.instance_id}:`))
    ).toBe(true);
    // A changed issuer at the same URL is detected before sending the old key.
    await clouds[0]!.pool.query("UPDATE identity_system_instances SET id=$1 WHERE slot='local'", [
      newEntityId()
    ]);
    const changed = await local.app.inject({ url: '/api/v1/account/connection', headers });
    expect(changed.json().connections.map((c: { availability: string }) => c.availability)).toEqual(
      ['unavailable', 'available']
    );
    expect(
      (await local.accounts.localDefault({ ip: '127.0.0.1', userAgent: 'isolated-multicloud' }))
        .login.principal.authentication.accountId
    ).toBe(boot.login.principal.authentication.accountId);
  } finally {
    await local?.close();
    for (const cloud of clouds.reverse()) await cloud.close();
    await rm(root, { recursive: true, force: true });
  }
}, 120000);

it('qualifies identical legacy tenant text by issuer and never falls back to a different cloud', async () => {
  const a = newEntityId(),
    b = newEntityId();
  const read: string[] = [];
  const directory = createHostDelegationDirectory({
    endpoints: { endpointOf: async () => null },
    resolveTenant: async () => 'local',
    cloudOrigin: 'https://fallback.invalid',
    enrollmentEndpoints: {
      endpointFor: async (scope) =>
        scope === `cloud:${a}:same`
          ? { baseUrl: 'https://a.invalid', tenantId: 'same' }
          : scope === `cloud:${b}:same`
            ? { baseUrl: 'https://b.invalid', tenantId: 'same' }
            : null
    },
    credentials: {
      credentialFor: async (scope) => {
        read.push(scope);
        return { kind: 'ok', deviceKey: scope };
      }
    },
    fetchImpl: async (input) =>
      Response.json({
        protocolVersion: 1,
        instanceId: String(input).startsWith('https://a.') ? a : b
      })
  });
  const first = await directory.resolve(`cloud:${a}:same`),
    second = await directory.resolve(`cloud:${b}:same`);
  expect(first?.baseUrl).toBe('https://a.invalid');
  expect(second?.baseUrl).toBe('https://b.invalid');
  await first?.credential?.credential();
  await second?.credential?.credential();
  expect(read).toEqual([`cloud:${a}:same`, `cloud:${b}:same`]);
  expect(await directory.resolve(`cloud:${newEntityId()}:same`)).toBeNull();
});
