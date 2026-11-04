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
      const rows = (await get('/api/v1/app-store/items?category=builtin-app')).json();
      const todos = rows.find((row: { item: { name: string } }) => row.item.name === '待办');
      const permissions = `/api/v1/app-store/items/${todos.item.id}/permissions`;
      const initial = await get(permissions);
      expect(initial.statusCode, initial.body).toBe(200);
      expect(
        initial
          .json()
          .capabilities.map((c: { id: string }) => c.id)
          .sort()
      ).toEqual(['todos.create', 'todos.read', 'todos.update']);
      await expect.poll(async () => (await get('/api/v1/personal-todos')).statusCode).toBe(200);
      const installed = (await host.runtime.context.appStore.installations.list(owner)).find(
        (i) => i.itemId === todos.item.id
      )!;
      expect(installed.admissionOpen).toBe(true);
      const admitted = (await host.runtime.context.appStore.todosHost!.admitted())!;
      expect(admitted.plan.versionId).toBe(todos.version.id);
      expect(admitted.revision.evidence.preparation?.target).toEqual({
        kind: 'local-device',
        host: hostProfile,
        hostId: boot.owner.deviceId
      });
      const target = admitted.scope.target;
      if (target.kind !== 'local-device')
        throw new Error('Expected a local-device preparation target');
      const otherHost = hostProfile === 'mobile' ? 'desktop' : 'mobile';
      await expect(
        host.runtime.context.appStore.todosHost!.requireSupported(
          owner,
          { ...admitted.plan, host: otherHost },
          { ...target, host: otherHost }
        )
      ).rejects.toThrow('app_store_host_unavailable');
      if (hostProfile === 'mobile') {
        expect(host.runtime.context.appStore.agendaHost).toBeUndefined();
        const agenda = rows.find((row: { item: { name: string } }) => row.item.name === '日程');
        await expect(
          host.runtime.context.appStore.todosHost!.requireSupported(
            owner,
            { itemId: agenda.item.id, versionId: agenda.version.id, host: 'mobile' },
            admitted.scope.target
          )
        ).rejects.toThrow('app_store_host_unavailable');
      }

      expect(await host.runtime.context.appStore.management.open(owner, installed.id)).toEqual({
        path: '/?homeView=todos'
      });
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
      await host.runtime.context.appStore.installations.control(owner, installed.id, {
        action: 'disable',
        expectedRevision: installed.controlRevision,
        idempotencyKey: 'historical-todo-stop'
      });
      await host.close();
      host = await startPersonalLocal(config, options);
      expect((await get('/api/v1/personal-todos')).statusCode).toBe(409);
      await expect
        .poll(
          async () =>
            (await host.runtime.context.appStore.management.installation(owner, installed.id))
              .operation.phase
        )
        .toBe('succeeded');
      expect((await post(`${permissions}/recover`, {})).statusCode).toBe(200);
      await expect.poll(async () => (await get('/api/v1/personal-todos')).statusCode).toBe(200);
      expect((await get('/api/v1/personal-todos')).json().todos).toEqual([
        expect.objectContaining({ id: todo.id, title: '修改标题', completed: false, revision: 3 })
      ]);
      expect(
        (await get(permissions))
          .json()
          .capabilities.every((c: { mode: string }) => c.mode === 'allow')
      ).toBe(true);
      await host.runtime.context.appStore.agendaHost?.dispose();
      expect(await host.runtime.context.appStore.management.open(owner, installed.id)).toEqual({
        path: '/?homeView=todos'
      });
    } finally {
      await host.close();
      await rm(root, { recursive: true, force: true });
    }
  },
  30_000
);

it.each(['withdraw', 'revoke'] as const)(
  'keeps the composed host available after todos %s and preserves distinct withdrawal/revocation semantics',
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
      const todos = (
        await host.runtime.context.appStore.management.browse(owner, { category: 'builtin-app' })
      ).find((row) => row.item.name === '待办')!;
      await expect
        .poll(async () => !!(await host.runtime.context.appStore.todosHost!.admitted()))
        .toBe(true);
      if (control === 'withdraw')
        await host.runtime.context.appStore.catalog.withdraw(
          owner,
          todos.item.id,
          todos.item.head.revision
        );
      else
        await host.runtime.context.appStore.catalog.revokeVersion(
          owner,
          todos.item.id,
          todos.version.id,
          todos.item.head.revision
        );
      await host.close();
      host = await startPersonalLocal(config, options);
      expect((await host.app.inject({ url: '/api/v1/personal-todos', headers })).statusCode).toBe(
        control === 'withdraw' ? 200 : 409
      );
      expect(
        (await host.runtime.context.appStore.catalog.getItem(owner, todos.item.id))?.head.versionId
      ).toBeNull();
      if (control === 'withdraw')
        expect((await host.runtime.context.appStore.todosHost!.admitted())?.plan.versionId).toBe(
          todos.version.id
        );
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
