import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { startPersonalLocal, type PersonalLocalRuntime } from '../apps/api/src/local-entry.js';

it('retires local account-claim writers without changing the host owner or its data across restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-retired-claim-'));
  const key = randomBytes(32);
  const config = configSchema.parse({
    logging: { level: 'silent' },
    personal: { dataRoot: join(root, 'data') },
    artifacts: { directory: join(root, 'attachments') },
    identity: {
      mode: 'local-default',
      localOrigin: 'http://127.0.0.1',
      cookieName: 'isolated_retired_claim'
    }
  });
  let host: PersonalLocalRuntime | undefined;
  const boot = () =>
    startPersonalLocal(config, {
      hostKey: {
        id: 'isolated-retired-claim',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated', key }),
        historical: async () => null,
        close: async () => {}
      }
    });
  try {
    host = await boot();
    const original = await host.owners.bootstrap({ ip: null, userAgent: 'retired-claim' });
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_retired_claim=${original.token}`
    };
    const created = await host.app.inject({
      method: 'POST',
      url: '/api/v1/projects',
      headers,
      payload: { name: 'Preserved local project', commandKey: 'retired-claim-project' }
    });
    expect(created.statusCode, created.body).toBeLessThan(300);
    const project = created.json().project;
    const body = {
      materialId: newEntityId(),
      accountId: newEntityId(),
      tenantId: newEntityId(),
      token: randomBytes(32).toString('base64url')
    };
    for (const path of ['/api/v1/account-claims/remote', '/api/v1/account-claims/execute']) {
      const result = await host.app.inject({ method: 'POST', url: path, headers, payload: body });
      expect(result.statusCode, result.body).toBe(404);
    }
    expect(await host.owners.current()).toEqual(original.owner);
    expect(
      (await host.runtime.context.sqliteDatabase.query('SELECT id FROM identity_accounts')).rows
    ).toEqual([]);
    await host.close();
    host = await boot();
    const reopened = await host.owners.bootstrap({ ip: null, userAgent: 'retired-claim-restart' });
    expect(reopened.owner).toEqual(original.owner);
    const response = await host.app.inject({
      url: `/api/v1/projects/${project.id}`,
      headers: { ...headers, cookie: `isolated_retired_claim=${reopened.token}` }
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().project).toEqual(project);
    const me = await host.app.inject({
      url: '/api/v1/me',
      headers: { ...headers, cookie: `isolated_retired_claim=${reopened.token}` }
    });
    expect(me.json()).toMatchObject({ kind: 'local-owner', ownerId: original.owner.ownerId });
    expect(me.json()).not.toHaveProperty('accountId');
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
});
