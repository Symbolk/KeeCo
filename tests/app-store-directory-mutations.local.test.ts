import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { isEntityId } from '@keeco/ids';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it('keeps independent contact mutation permissions and original revisions across restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-directory-mutations-'));
  const key = randomBytes(32);
  const config = configSchema.parse({
    identity: {
      mode: 'local-default',
      localOrigin: 'http://127.0.0.1',
      cookieName: 'isolated_directory_mutations'
    },
    personal: { dataRoot: join(root, 'data') },
    artifacts: { directory: join(root, 'attachments') },
    logging: { level: 'silent' }
  });
  const options = {
    admissionRuns: true,
    userTerminalHome: join(root, 'home'),
    hostKey: {
      id: 'isolated',
      state: async () => 'available' as const,
      current: async () => ({ keyId: 'isolated', key }),
      historical: async () => null,
      close: async () => {}
    }
  };
  let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
  try {
    host = await startPersonalLocal(config, options);
    const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated' });
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_directory_mutations=${boot.token}`
    };
    const get = (url: string) => host!.app.inject({ url, headers });
    const post = (url: string, payload: object) =>
      host!.app.inject({ method: 'POST', url, headers, payload });
    const ready = () =>
      expect
        .poll(
          async () =>
            (await host!.runtime.context.appStore.directoryHost?.admitted())?.installation
              .admissionOpen
        )
        .toBe(true);
    await ready();
    const rows = (await get('/api/v1/app-store/items?category=builtin-app')).json();
    const directory = rows.find(
      (entry: { item: { name: string } }) => entry.item.name === '成员与通讯录'
    );
    const permissions = `/api/v1/app-store/items/${directory.item.id}/permissions`;
    const set = async (capability: string, mode: 'deny' | 'allow') => {
      const current = (await get(permissions))
        .json()
        .capabilities.find((value: { id: string }) => value.id === capability);
      const result = await post(`${permissions}/mode`, {
        capability,
        mode,
        revision: current.settingsRevision,
        definitionDigest: current.definitionDigest
      });
      expect(result.statusCode, result.body).toBe(200);
    };
    const endpoint = '/api/v1/personal-contacts';
    const original = {
      commandKey: 'original-contact',
      name: '林一',
      email: 'lin@example.com',
      phone: '+86 10000',
      notes: '原始联系人'
    };
    const created = await post(endpoint, original);
    expect(created.statusCode, created.body).toBe(200);
    const contact = created.json().contact;
    expect(isEntityId(contact.id)).toBe(true);
    expect(contact).not.toHaveProperty('accountId');
    const path = `${endpoint}/${contact.id}`;
    const change = {
      name: '林二',
      email: 'new@example.com',
      phone: '+86 20000',
      notes: '已更新',
      expectedRevision: 1
    };
    const unchanged = async () => {
      const response = await get(endpoint);
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().contacts).toEqual([contact]);
    };
    await set('directory.update', 'deny');
    await set('directory.delete', 'deny');
    expect((await post(path, change)).statusCode).toBe(403);
    expect((await post(`${path}/remove`, { expectedRevision: 1 })).statusCode).toBe(403);
    await unchanged();

    await host.close();
    host = await startPersonalLocal(config, options);
    await ready();
    expect((await host.owners.current())?.ownerId).toBe(boot.owner.ownerId);
    expect((await post(path, change)).statusCode).toBe(403);
    expect((await post(`${path}/remove`, { expectedRevision: 1 })).statusCode).toBe(403);
    await unchanged();

    await set('directory.update', 'allow');
    const updated = await post(path, change);
    expect(updated.statusCode, updated.body).toBe(200);
    const current = updated.json().contact;
    expect(current).toMatchObject({
      id: contact.id,
      name: change.name,
      email: change.email,
      phone: change.phone,
      notes: change.notes,
      revision: 2,
      createdAt: contact.createdAt
    });
    expect((await post(path, change)).json().contact).toEqual(current);
    expect((await post(path, { ...change, name: '过期更改' })).statusCode).toBe(409);
    expect((await post(`${path}/remove`, { expectedRevision: 2 })).statusCode).toBe(403);
    expect((await get(endpoint)).json().contacts).toEqual([current]);

    await set('directory.update', 'deny');
    await set('directory.delete', 'allow');
    expect((await post(path, { ...change, expectedRevision: 2 })).statusCode).toBe(403);
    expect((await post(`${path}/remove`, { expectedRevision: 1 })).statusCode).toBe(409);
    expect((await get(endpoint)).json().contacts).toEqual([current]);
    const removed = await post(`${path}/remove`, { expectedRevision: 2 });
    expect(removed.statusCode, removed.body).toBe(200);
    expect(removed.json()).toEqual({ id: contact.id, deleted: true, revision: 3 });
    expect((await post(`${path}/remove`, { expectedRevision: 2 })).json()).toEqual(removed.json());
    expect((await get(endpoint)).json().contacts).toEqual([]);
    expect((await post(endpoint, original)).statusCode).toBe(409);

    await host.close();
    host = await startPersonalLocal(config, options);
    await ready();
    await set('directory.update', 'allow');
    expect((await get(endpoint)).json().contacts).toEqual([]);
    expect((await post(endpoint, original)).statusCode).toBe(409);
    expect((await post(path, { ...change, expectedRevision: 3 })).statusCode).toBe(404);
    expect((await post(`${path}/remove`, { expectedRevision: 2 })).json()).toEqual(removed.json());
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
}, 60000);
