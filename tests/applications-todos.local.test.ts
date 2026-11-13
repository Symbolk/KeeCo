import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it.each(['desktop', 'mobile'] as const)(
  'prepares real todos on %s, shares application policy, preserves data and stopped state across restart',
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
      const owner = { kind: 'local-owner' as const, id: boot.owner.ownerId };
      const rows = (await get('/api/v1/applications')).json();
      const todos = rows.find((row: { app: { key: string } }) => row.app.key === 'keeco.todos');
      const permissions = `/api/v1/applications/${todos.app.id}/permissions`;
      const initial = await get(permissions);
      expect(initial.statusCode, initial.body).toBe(200);
      expect(
        initial
          .json()
          .capabilities.map((c: { id: string }) => c.id)
          .sort()
      ).toEqual(['todos.create', 'todos.delete', 'todos.read', 'todos.update']);
      await expect.poll(async () => (await get('/api/v1/personal-todos')).statusCode).toBe(200);
      const applications = host.runtime.context.appStore.applications;
      const admitted = (await applications.admitted(owner, 'keeco.todos'))!;
      const installed = admitted.installation;
      expect(installed.effective?.versionId).toBe(todos.version.id);
      expect(installed.target).toEqual({
        kind: 'local-device',
        host: hostProfile,
        hostId: boot.owner.deviceId
      });
      expect(host.runtime.context.appStore.todosHost).toBeUndefined();
      expect(admitted.revision.capabilities.map((capability) => capability.key).sort()).toEqual([
        'create',
        'list',
        'remove',
        'update'
      ]);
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

      await applications.controlInstallation(owner, installed.id, {
        action: 'disable',
        expectedRevision: installed.controlRevision
      });
      await host.close();
      host = await startPersonalLocal(config, options);
      expect((await get('/api/v1/personal-todos')).statusCode).toBe(409);
      const current = (await get(`/api/v1/applications/installations/${installed.id}`)).json();
      expect(current.desiredState).toBe('disabled');
      const enabled = await post(`/api/v1/applications/installations/${installed.id}/control`, {
        action: 'enable',
        expectedRevision: current.controlRevision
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
  'keeps the composed host available after todos %s and refuses withdrawn or revoked canonical versions',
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
      const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated' }),
        owner = { kind: 'local-owner' as const, id: boot.owner.ownerId };
      const headers = { host: '127.0.0.1', cookie: `isolated_todos_control=${boot.token}` };
      const applications = host.runtime.context.appStore.applications;
      const todos = (await applications.browse(owner)).find(
        (row) => row.app.key === 'keeco.todos'
      )!;
      expect(await applications.admitted(owner, 'keeco.todos')).toBeTruthy();
      if (control === 'withdraw')
        await applications.catalog.withdraw(owner, todos.app.id, todos.app.publication.revision);
      else
        await applications.catalog.revoke(
          owner,
          todos.app.id,
          todos.version.id,
          todos.app.publication.revision
        );
      await host.close();
      host = await startPersonalLocal(config, options);
      expect((await host.app.inject({ url: '/api/v1/personal-todos', headers })).statusCode).toBe(
        409
      );
      expect(
        (await host.runtime.context.appStore.applications.catalog.get(owner, todos.app.id))
          ?.publication.versionId
      ).toBeNull();
      expect(
        await host.runtime.context.appStore.applications.admitted(owner, 'keeco.todos')
      ).toBeNull();
      await expect
        .poll(
          async () => (await host.app.inject({ url: '/api/v1/meeting-agenda', headers })).statusCode
        )
        .toBe(200);
      expect(
        (
          await host.runtime.context.appStore.management.browse(owner, { category: 'external-app' })
        ).some((row) => row.item.name === '飞书')
      ).toBe(true);
    } finally {
      await host.close();
      await rm(root, { recursive: true, force: true });
    }
  },
  30000
);
