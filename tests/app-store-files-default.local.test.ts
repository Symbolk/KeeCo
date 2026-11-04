import type { InjectOptions } from 'fastify';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it.each(['desktop', 'mobile'] as const)(
  'prepares original files on %s with trusted operation availability and app policy',
  async (hostProfile) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-files-app-'));
    const key = randomBytes(32);
    const host = await startPersonalLocal(
      configSchema.parse({
        identity: {
          mode: 'local-default',
          localOrigin: 'http://127.0.0.1',
          cookieName: 'isolated_files'
        },
        personal: { dataRoot: join(root, 'data') },
        artifacts: { directory: join(root, 'attachments') },
        logging: { level: 'silent' }
      }),
      {
        hostProfile,
        admissionRuns: true,
        userTerminalHome: join(root, 'home'),
        hostKey: {
          id: 'isolated',
          state: async () => 'available',
          current: async () => ({ keyId: 'isolated', key }),
          historical: async () => null,
          close: async () => {}
        }
      }
    );
    try {
      const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated' });
      const headers = {
        host: '127.0.0.1',
        origin: 'http://127.0.0.1',
        cookie: `isolated_files=${boot.token}`
      };
      const get = (url: string) => host.app.inject({ url, headers });
      const post = (url: string, payload: NonNullable<InjectOptions['payload']>) =>
        host.app.inject({ method: 'POST', url, headers, payload });
      const item = (await get('/api/v1/app-store/items?category=builtin-app'))
        .json()
        .find((r: { item: { name: string } }) => r.item.name === '文件');
      const permissionPath = `/api/v1/app-store/items/${item.item.id}/permissions`;
      const permissions = await get(permissionPath);
      expect(permissions.statusCode, permissions.body).toBe(200);
      expect(
        permissions
          .json()
          .capabilities.map((c: { id: string }) => c.id)
          .sort()
      ).toEqual(['files.import', 'files.list', 'files.manage', 'files.read']);
      await expect.poll(async () => (await get('/api/v1/files')).statusCode).toBe(200);
      expect((await get('/api/v1/files')).json().access.manage).toBe(hostProfile === 'desktop');
      const created = await post('/api/v1/files/operations', {
        action: 'create-file',
        parentId: null,
        name: 'notes.md'
      });
      expect(created.statusCode, created.body).toBe(hostProfile === 'desktop' ? 200 : 403);
      if (hostProfile === 'desktop') {
        const id = created.json().id;
        expect((await get(`/api/v1/files/entry?kind=document&id=${id}`)).json().preview).toBe('\n');
        const version = await get('/api/v1/files/version');
        expect(version.statusCode, version.body).toBe(200);
        const command = {
          commandId: 'stable-create',
          expectedVersion: version.json().version,
          operation: { action: 'create-file', parentId: null, name: 'stable.md' }
        };
        const first = await post('/api/v1/files/commands', command);
        expect(first.statusCode, first.body).toBe(200);
        expect((await post('/api/v1/files/commands', command)).json()).toEqual(first.json());
        expect((await get('/api/v1/files/commands/stable-create')).json()).toEqual(first.json());
        expect(
          (await post('/api/v1/files/commands', { ...command, commandId: 'stale-command' }))
            .statusCode
        ).toBe(409);
        expect((await get('/api/v1/files')).json().data).toHaveLength(2);
      }
      const imported = await host.app.inject({
        method: 'POST',
        url: '/api/v1/artifacts',
        headers: {
          ...headers,
          'content-type': 'application/octet-stream',
          'x-artifact-name': 'known.txt'
        },
        payload: Buffer.from('known private bytes')
      });
      expect(imported.statusCode, imported.body).toBe(201);
      const knownId = imported.json().artifactId;
      const listSetting = permissions
        .json()
        .capabilities.find((c: { id: string }) => c.id === 'files.list');
      const listDenied = await post(`${permissionPath}/mode`, {
        capability: 'files.list',
        mode: 'deny',
        revision: listSetting.settingsRevision,
        definitionDigest: listSetting.definitionDigest
      });
      expect(listDenied.statusCode, listDenied.body).toBe(200);
      expect((await get('/api/v1/files')).statusCode).toBe(403);
      expect((await get('/api/v1/artifacts')).statusCode).toBe(403);
      expect((await get(`/api/v1/artifacts/${knownId}`)).statusCode).toBe(200);
      const knownContent = await get(`/api/v1/artifacts/${knownId}/content`);
      expect(knownContent.statusCode, knownContent.body).toBe(200);
      expect(knownContent.body).toBe('known private bytes');
      const read = permissions
        .json()
        .capabilities.find((c: { id: string }) => c.id === 'files.read');
      const denied = await post(`${permissionPath}/mode`, {
        capability: 'files.read',
        mode: 'deny',
        revision: read.settingsRevision,
        definitionDigest: read.definitionDigest
      });
      expect(denied.statusCode, denied.body).toBe(200);
      expect((await get('/api/v1/files')).statusCode).toBe(403);
      expect((await get('/api/v1/artifacts')).statusCode).toBe(403);
      expect(
        (
          await get(
            '/api/v1/agent-attachments/download?attachmentId=01900000-0000-7000-8000-000000000001'
          )
        ).statusCode
      ).toBe(403);
    } finally {
      await host.close();
      await rm(root, { recursive: true, force: true });
    }
  },
  120000
);
