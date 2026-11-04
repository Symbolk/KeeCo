import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it.each([
  {
    key: 'projects',
    title: '项目与代码',
    endpoint: '/api/v1/projects',
    count: 7,
    hostKey: 'projectsHost' as const,
    extra: { description: '' }
  },
  {
    key: 'directory',
    title: '成员与通讯录',
    endpoint: '/api/v1/personal-contacts',
    count: 4,
    hostKey: 'directoryHost' as const,
    extra: {}
  }
])(
  'prepares $key and enforces saved application policy after restart',
  async ({ key: domain, title, endpoint, count, hostKey, extra }) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-projects-store-'));
    const key = randomBytes(32);
    const config = configSchema.parse({
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1',
        cookieName: 'isolated_projects_store'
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
        cookie: `isolated_projects_store=${boot.token}`
      };
      const get = (url: string) => host!.app.inject({ url, headers });
      const post = (url: string, payload: object) =>
        host!.app.inject({ method: 'POST', url, headers, payload });
      const rows = (await get('/api/v1/app-store/items?category=builtin-app')).json();
      const project = rows.find((entry: { item: { name: string } }) => entry.item.name === title);
      const path = `/api/v1/app-store/items/${project.item.id}/permissions`;
      const initial = await get(path);
      expect(initial.statusCode, initial.body).toBe(200);
      expect(initial.json().capabilities.map((value: { id: string }) => value.id)).toHaveLength(
        count
      );
      await expect
        .poll(
          async () =>
            (await host!.runtime.context.appStore[hostKey]?.admitted())?.installation.admissionOpen
        )
        .toBe(true);
      const created = await post(endpoint, {
        commandKey: 'first',
        name: 'Personal project',
        ...extra
      });
      expect(created.statusCode, created.body).toBe(200);
      const set = async (capability: string, mode: 'deny' | 'allow') => {
        const current = (await get(path))
          .json()
          .capabilities.find((value: { id: string }) => value.id === capability);
        const result = await post(`${path}/mode`, {
          capability,
          mode,
          revision: current.settingsRevision,
          definitionDigest: current.definitionDigest
        });
        expect(result.statusCode, result.body).toBe(200);
      };
      await set(`${domain}.create`, 'deny');
      expect(
        (await post(endpoint, { commandKey: 'denied', name: 'Denied', ...extra })).statusCode
      ).toBe(403);
      await set(`${domain}.read`, 'deny');
      const denied = await get(endpoint);
      expect(denied.statusCode, denied.body).toBe(403);
      expect(denied.body).not.toContain('Personal project');
      await host.close();
      host = await startPersonalLocal(config, options);
      await expect.poll(async () => (await get(endpoint)).statusCode).toBe(403);
      await set(`${domain}.read`, 'allow');
      await expect.poll(async () => (await get(endpoint)).statusCode).toBe(200);
      expect((await get(endpoint)).body).toContain('Personal project');
    } finally {
      await host?.close();
      await rm(root, { recursive: true, force: true });
    }
  },
  60000
);
