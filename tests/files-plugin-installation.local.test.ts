import { setHostPluginEnabled } from './helpers/host-plugin.js';
import type { InjectOptions } from 'fastify';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it.each(['desktop', 'mobile'] as const)(
  'prepares original files on %s with trusted operation availability and plugin policy',
  async (hostProfile) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-files-plugin-'));
    const key = randomBytes(32);
    const start = () =>
      startPersonalLocal(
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
    let host = await start();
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
      const item = (await get('/api/v1/standard-plugins/installations'))
        .json()
        .find(
          (r: { revision: { packageKey: string } }) =>
            r.revision.packageKey === '@keeco/plugins/files'
        );
      const permissionPath = `/api/v1/plugins/installations/${item.installation.id}/permissions`;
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
      const legacy = await post(`${permissionPath}/mode`, {
        capability: 'files.read',
        mode: 'deny'
      });
      expect(legacy.statusCode).toBe(410);
      const original = '/api/v1/artifacts/' + knownId + '/content';
      expect((await get(original)).body).toBe('known private bytes');
      if (hostProfile === 'desktop') {
        await setHostPluginEnabled(host, item.installation.id, false);
        const owner = (await get('/api/v1/me')).json().ownerId;
        const scope = { kind: 'personal', id: owner };
        const preview = () =>
          post('/api/v1/memory/recall-preview', { query: 'reading', scopes: [scope] });
        const writeMemory = async (enabled: boolean, revision: number) => {
          const saved = await post('/api/v1/memory/document', {
            scope,
            commandId: 'memory-' + revision,
            expectedRevision: revision,
            memory: { text: 'Private reading preference' },
            enabled,
            private: true
          });
          expect(saved.statusCode, saved.body).toBe(200);
          return saved.json().revision as number;
        };
        const active = await writeMemory(true, 0);
        expect((await preview()).body).toContain('Private reading preference');
        const disabled = await writeMemory(false, active);
        expect((await preview()).body).not.toContain('Private reading preference');
        await host.close();
        host = await start();
        expect((await get(original)).statusCode).toBe(409);
        const recalled = await preview();
        expect(recalled.statusCode, recalled.body).toBe(200);
        expect(recalled.body).not.toContain('Private reading preference');
        await setHostPluginEnabled(host, item.installation.id, true);
        expect((await get(original)).body).toBe('known private bytes');
        await writeMemory(true, disabled);
        expect((await preview()).body).toContain('Private reading preference');
      }
      const installationPath = `/api/v1/standard-plugins/installations/${item.installation.id}`;
      const ready = (await get(installationPath)).json();
      expect(ready.installation.observedState).toBe('active');
      expect(ready.installation.owner).toEqual({ kind: 'local-owner', id: boot.owner.ownerId });
      const resourceId = ready.control.acquisitions.find(
        (row: { componentId: string }) => row.componentId === 'host'
      ).resourceId;
      const control = (action: string, expectedControlVersion: number) =>
        host.app.inject({
          method: 'POST',
          url: `${installationPath}/${action}`,
          headers,
          payload: { expectedControlVersion }
        });
      const stopped = await control('disable', ready.installation.controlVersion);
      expect(stopped.statusCode, stopped.body).toBe(200);
      expect((await get('/api/v1/files')).statusCode).toBe(409);
      await host.close();
      host = await start();
      expect((await get(installationPath)).json().installation.desiredState).toBe('disabled');
      expect((await get('/api/v1/files')).statusCode).toBe(409);
      expect((await control('enable', ready.installation.controlVersion)).statusCode).toBe(409);
      const enabled = await control('enable', stopped.json().controlVersion);
      expect(enabled.statusCode, enabled.body).toBe(200);
      expect(enabled.json().observedState).toBe('active');
      expect(
        (await get(installationPath))
          .json()
          .control.acquisitions.find(
            (row: { componentId: string; released: boolean }) =>
              row.componentId === 'host' && !row.released
          ).resourceId
      ).not.toBe(resourceId);
      expect((await get('/api/v1/files')).statusCode).toBe(200);
    } finally {
      await host.close();
      await rm(root, { recursive: true, force: true });
    }
  },
  120000
);
