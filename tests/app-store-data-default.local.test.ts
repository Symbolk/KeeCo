import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it('prepares native data without a legacy install and retains its policy and scope after restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-data-store-'));
  const key = randomBytes(32);
  const config = configSchema.parse({
    identity: {
      mode: 'local-default',
      localOrigin: 'http://127.0.0.1',
      cookieName: 'isolated_data_store'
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
      cookie: `isolated_data_store=${boot.token}`
    };
    const get = (url: string) => host!.app.inject({ url, headers });
    await expect
      .poll(
        async () =>
          (await host!.runtime.context.appStore.dataHost?.admitted())?.installation.admissionOpen
      )
      .toBe(true);
    const rows = (await get('/api/v1/app-store/items?category=builtin-app')).json();
    const data = rows.find((entry: { item: { name: string } }) => entry.item.name === '数据');
    const path = `/api/v1/app-store/items/${data.item.id}/permissions`;
    const initial = await get(path);
    expect(initial.statusCode, initial.body).toBe(200);
    expect(initial.json().capabilities).toHaveLength(42);
    const originalPermission = initial
      .json()
      .capabilities.find((entry: { id: string }) => entry.id === 'data.sources');
    const forged = await host.app.inject({
      method: 'POST',
      url: `${path}/mode`,
      headers,
      payload: {
        capability: 'data.sources',
        mode: 'deny',
        revision: originalPermission.settingsRevision,
        definitionDigest: originalPermission.definitionDigest,
        accountId: newEntityId()
      }
    });
    expect(forged.statusCode, forged.body).toBe(400);
    expect((await get(path)).json().capabilities).toEqual(initial.json().capabilities);
    expect((await get('/api/v1/data/sources')).statusCode).toBe(200);
    const db = host.runtime.context.sqliteDatabase;
    const original = (await db.query('SELECT * FROM app_store_data_scope_bindings')).rows;
    expect(original).toHaveLength(1);
    expect(original[0]!.data_scope_installation_id).toBe(original[0]!.application_installation_id);
    expect(
      (
        await db.query(`SELECT i.value FROM standard_plugin_state s, json_each(s.state,'$.installations') i,
      json_each(s.state,'$.revisions') r WHERE json_extract(r.value,'$.packageId')=json_extract(i.value,'$.packageId')
      AND json_extract(r.value,'$.packageKey')='keeco-data'`)
      ).rows
    ).toEqual([]);
    const set = async (mode: 'deny' | 'allow') => {
      const permission = (await get(path))
        .json()
        .capabilities.find((value: { id: string }) => value.id === 'data.sources');
      const result = await host!.app.inject({
        method: 'POST',
        url: `${path}/mode`,
        headers,
        payload: {
          capability: 'data.sources',
          mode,
          revision: permission.settingsRevision,
          definitionDigest: permission.definitionDigest
        }
      });
      expect(result.statusCode, result.body).toBe(200);
    };
    await set('deny');
    expect((await get('/api/v1/data/sources')).statusCode).toBe(403);
    await host.close();
    host = await startPersonalLocal(config, options);
    await expect
      .poll(
        async () =>
          (await host!.runtime.context.appStore.dataHost?.admitted())?.installation.admissionOpen
      )
      .toBe(true);
    expect((await get('/api/v1/data/sources')).statusCode).toBe(403);
    await set('allow');
    expect((await get('/api/v1/data/sources')).statusCode).toBe(200);
    expect(
      (
        await host.runtime.context.sqliteDatabase.query(
          'SELECT * FROM app_store_data_scope_bindings'
        )
      ).rows
    ).toEqual(original);
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
}, 60000);
