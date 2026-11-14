import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it.each(['desktop', 'mobile'] as const)(
  'prepares real todos on %s, shares plugin policy, preserves data and stopped state across restart',
  async (hostProfile) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-todos-default-')),
      key = randomBytes(32);
    const config = configSchema.parse({
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1',
        cookieName: 'isolated_default_todos'
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' }
    });
    const options = {
      hostProfile,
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
    let host = await startPersonalLocal(config, options);
    try {
      const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated' });
      const headers = {
        host: '127.0.0.1',
        origin: 'http://127.0.0.1',
        cookie: `isolated_default_todos=${boot.token}`
      };
      const get = (url: string) => host.app.inject({ url, headers });
      const post = (url: string, payload: object) =>
        host.app.inject({ method: 'POST', url, headers, payload });
      const rows = (await get('/api/v1/standard-plugins/installations')).json();
      const todos = rows.find(
        (row: { revision: { packageKey: string } }) =>
          row.revision.packageKey === '@keeco/bundle-todos'
      );
      const permissions = `/api/v1/plugins/installations/${todos.installation.id}/permissions`;
      const initial = await get(permissions);
      expect(initial.statusCode, initial.body).toBe(200);
      expect(
        initial
          .json()
          .capabilities.map((c: { id: string }) => c.id)
          .sort()
      ).toEqual(['todos.create', 'todos.delete', 'todos.read', 'todos.update']);
      await expect.poll(async () => (await get('/api/v1/personal-todos')).statusCode).toBe(200);
      const installed = todos.installation;
      expect(installed.owner).toEqual({ kind: 'local-owner', id: boot.owner.ownerId });
      expect(installed.observedState).toBe('active');
      expect(host.runtime.composition.healthIssues(['keeco-personal-todos'])).toEqual([]);
      const body = { title: '准备周会', commandKey: 'todos-create' };
      const first = await post('/api/v1/personal-todos', body);
      expect(first.statusCode, first.body).toBe(200);
      const todo = first.json().todo;
      expect((await post('/api/v1/personal-todos', body)).json().todo.id).toBe(todo.id);
      expect(
        (await post('/api/v1/personal-todos', { ...body, title: '变更意图' })).statusCode
      ).toBe(409);
      const update = (completed: boolean, revision: number) =>
        post(`/api/v1/personal-todos/${todo.id}`, {
          title: '修改标题',
          completed,
          expectedRevision: revision
        });
      expect((await update(true, 1)).json().todo.revision).toBe(2);
      const set = async (capability: string, mode: string) => {
        const current = (await get(permissions))
          .json()
          .capabilities.find((c: { id: string }) => c.id === capability);
        const response = await post(`${permissions}/mode`, {
          capability,
          revision: current.settingsRevision,
          definitionDigest: current.definitionDigest,
          mode
        });
        expect(response.statusCode, response.body).toBe(200);
      };
      await set('todos.update', 'deny');
      expect((await update(false, 2)).statusCode).toBe(403);
      await set('todos.read', 'deny');
      expect((await get('/api/v1/personal-todos')).statusCode).toBe(403);
      await set('todos.create', 'deny');
      expect(
        (await post('/api/v1/personal-todos', { title: '拒绝新增', commandKey: 'denied-create' }))
          .statusCode
      ).toBe(403);
      if (hostProfile === 'desktop')
        expect((await get('/api/v1/meeting-agenda')).statusCode).toBe(200);
      const snapshot = (await get(permissions)).json();
      expect(
        (
          await post(`${permissions}/batch`, {
            enabled: true,
            items: snapshot.capabilities.map(
              (c: { id: string; settingsRevision: number; definitionDigest: string }) => ({
                capability: c.id,
                revision: c.settingsRevision,
                definitionDigest: c.definitionDigest
              })
            )
          })
        ).statusCode
      ).toBe(200);
      expect((await update(false, 2)).json().todo.revision).toBe(3);
      const disposable = (
        await post('/api/v1/personal-todos', {
          title: '删除验证',
          commandKey: 'delete-verification'
        })
      ).json().todo;
      await set('todos.delete', 'deny');
      expect(
        (await post(`/api/v1/personal-todos/${disposable.id}/delete`, { expectedRevision: 1 }))
          .statusCode
      ).toBe(403);
      await set('todos.delete', 'allow');
      expect(
        (await post(`/api/v1/personal-todos/${disposable.id}/delete`, { expectedRevision: 2 }))
          .statusCode
      ).toBe(409);
      expect(
        (await post(`/api/v1/personal-todos/${disposable.id}/delete`, { expectedRevision: 1 }))
          .statusCode
      ).toBe(200);

      const disabled = await post(
        `/api/v1/standard-plugins/installations/${installed.id}/disable`,
        {
          expectedControlVersion: installed.controlVersion
        }
      );
      expect(disabled.statusCode, disabled.body).toBe(200);
      await host.close();
      host = await startPersonalLocal(config, options);
      expect((await get('/api/v1/personal-todos')).statusCode).toBe(409);
      const current = (await get(`/api/v1/standard-plugins/installations/${installed.id}`)).json()
        .installation;
      expect(current.desiredState).toBe('disabled');
      const enabled = await post(`/api/v1/standard-plugins/installations/${installed.id}/enable`, {
        expectedControlVersion: current.controlVersion
      });
      expect(enabled.statusCode, enabled.body).toBe(200);
      await expect.poll(async () => (await get('/api/v1/personal-todos')).statusCode).toBe(200);
      expect((await get('/api/v1/personal-todos')).json().todos).toEqual([
        expect.objectContaining({ id: todo.id, title: '修改标题', completed: false, revision: 3 })
      ]);
      expect(
        (await get(permissions))
          .json()
          .capabilities.every((c: { mode: string }) => c.mode === 'allow')
      ).toBe(true);
    } finally {
      await host.close();
      await rm(root, { recursive: true, force: true });
    }
  },
  30_000
);

it.each(['withdraw', 'revoke'] as const)(
  'keeps the composed host available after todos %s and refuses withdrawn or revoked plugin packages',
  async (control) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-todos-control-')),
      key = randomBytes(32);
    const config = configSchema.parse({
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1',
        cookieName: 'isolated_todos_control'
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
    let host = await startPersonalLocal(config, options);
    try {
      const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated' });
      const actor = {
        tenantId: boot.owner.tenantId,
        subjectId: boot.owner.userId,
        subjectKind: 'user' as const
      };
      const headers = { host: '127.0.0.1', cookie: `isolated_todos_control=${boot.token}` };
      const service = host.pluginPlatform!.service;
      const todos = (await service.listInstallations(actor)).find(
        (row) => row.revision.packageKey === '@keeco/bundle-todos'
      )!;
      expect(todos.installation.observedState).toBe('active');
      if (control === 'withdraw')
        await service.setCodeApproval(
          actor,
          todos.revision.packageId,
          todos.revision.digest,
          false
        );
      else
        await service.revoke(
          actor,
          todos.installation.id,
          todos.installation.controlVersion,
          'test revocation'
        );
      await host.close();
      host = await startPersonalLocal(config, options);
      expect((await host.app.inject({ url: '/api/v1/personal-todos', headers })).statusCode).toBe(
        409
      );
      const restored = await host.pluginPlatform!.service.inspect(actor, todos.installation.id);
      expect(restored.installation.desiredState).toBe(
        control === 'withdraw' ? 'disabled' : 'uninstalled'
      );
      await expect
        .poll(
          async () => (await host.app.inject({ url: '/api/v1/meeting-agenda', headers })).statusCode
        )
        .toBe(200);
    } finally {
      await host.close();
      await rm(root, { recursive: true, force: true });
    }
  },
  30000
);
