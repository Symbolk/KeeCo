import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { NotificationService, SqliteNotificationStore } from '@keeco/notifications';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it.each(['desktop', 'mobile'] as const)(
  'prepares notifications on %s and applies the same policy to original and standard routes',
  async (hostProfile) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-notifications-app-'));
    const key = randomBytes(32);
    const config = configSchema.parse({
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1',
        cookieName: 'isolated_notifications'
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
        cookie: `isolated_notifications=${boot.token}`
      };
      const get = (url: string) => host.app.inject({ url, headers });
      const post = (url: string, payload = {}) =>
        host.app.inject({ method: 'POST', url, headers, payload });
      const item = (await get('/api/v1/app-store/items?category=builtin-app'))
        .json()
        .find((row: { item: { name: string } }) => row.item.name === '通知');
      const permissionPath = `/api/v1/app-store/items/${item.item.id}/permissions`;
      const response = await get(permissionPath);
      expect(response.statusCode, response.body).toBe(200);
      expect(
        response
          .json()
          .capabilities.map((c: { id: string }) => c.id)
          .sort()
      ).toEqual(['notifications.markRead', 'notifications.read']);
      await expect.poll(async () => (await get('/api/v1/notifications')).statusCode).toBe(200);
      const db = host.runtime.context.sqliteDatabase;
      const beforeReads = await db.query('SELECT * FROM store_legacy_migration_events ORDER BY id');
      await get('/api/v1/notifications');
      await get('/api/self/v1/notifications');
      expect(
        (await db.query('SELECT * FROM store_legacy_migration_events ORDER BY id')).rows
      ).toEqual(beforeReads.rows);
      const seed = new NotificationService(await SqliteNotificationStore.open(db));
      const notification = await seed.create({
        tenantId: boot.owner.tenantId,
        userId: boot.owner.userId,
        sourceKey: 'retained-event',
        title: 'private title',
        body: 'private body',
        level: 'info',
        actionLabel: 'open',
        actionRoute: '/notifications'
      });
      await expect(
        host.runtime.context.notifications.create({
          tenantId: boot.owner.tenantId,
          userId: boot.owner.userId,
          title: 'forbidden raw',
          body: '',
          level: 'info',
          actionLabel: '',
          actionRoute: ''
        })
      ).rejects.toThrow();
      await expect(
        host.runtime.context.notifications.list(boot.owner.tenantId, boot.owner.userId, 20)
      ).rejects.toThrow();
      await expect(
        host.runtime.context.notifications.markRead(
          boot.owner.tenantId,
          boot.owner.userId,
          notification.id
        )
      ).rejects.toThrow();
      const owner = { kind: 'local-owner' as const, id: boot.owner.ownerId };
      const installed = (await host.runtime.context.appStore.installations.list(owner)).find(
        (i) => i.itemId === item.item.id
      )!;
      const admitted = (await host.runtime.context.appStore.notificationsHost!.admitted())!;
      expect(admitted.revision.evidence.preparation?.target).toEqual({
        kind: 'local-device',
        host: hostProfile,
        hostId: boot.owner.deviceId
      });
      const foreignHost = hostProfile === 'mobile' ? 'desktop' : 'mobile';
      await expect(
        host.runtime.context.appStore.notificationsHost!.requireSupported(
          owner,
          { ...admitted.plan, host: foreignHost },
          { kind: 'local-device', host: foreignHost, hostId: boot.owner.deviceId }
        )
      ).rejects.toThrow('app_store_host_unavailable');
      expect(await host.runtime.context.appStore.management.open(owner, installed.id)).toEqual({
        path: '/notifications'
      });
      const set = async (capability: string, mode: string) => {
        const c = (await get(permissionPath))
          .json()
          .capabilities.find((c: { id: string }) => c.id === capability);
        const result = await post(`${permissionPath}/mode`, {
          capability,
          mode,
          revision: c.settingsRevision,
          definitionDigest: c.definitionDigest
        });
        expect(result.statusCode, result.body).toBe(200);
      };
      await set('notifications.read', 'deny');
      expect((await get('/api/v1/notifications')).statusCode).toBe(403);
      expect((await get('/api/self/v1/notifications')).statusCode).toBe(403);
      const marked = await post(`/api/v1/notifications/${notification.id}/read`);
      expect(marked.statusCode, marked.body).toBe(200);
      expect(Object.keys(marked.json()).sort()).toEqual(['id', 'readAt', 'updatedAt']);
      const repeated = await post(`/api/self/v1/notifications/read/update?id=${notification.id}`);
      expect(repeated.json().readAt).toBe(marked.json().readAt);
      expect(Object.keys(repeated.json()).sort()).toEqual(['id', 'readAt', 'updatedAt']);
      await set('notifications.markRead', 'deny');
      expect((await post('/api/self/v1/notifications/read/update?id=unknown')).statusCode).toBe(
        403
      );
      await host.close();
      host = await startPersonalLocal(config, options);
      expect((await get('/api/v1/notifications')).statusCode).toBe(403);
      await set('notifications.read', 'allow');
      const reopened = await get('/api/v1/notifications');
      expect(reopened.statusCode).toBe(200);
      expect(reopened.json().data).toEqual([
        expect.objectContaining({
          id: notification.id,
          body: 'private body',
          readAt: marked.json().readAt
        })
      ]);
      const current = (await host.runtime.context.appStore.installations.get(owner, installed.id))!;
      await host.runtime.context.appStore.installations.control(owner, installed.id, {
        action: 'disable',
        expectedRevision: current.controlRevision,
        idempotencyKey: 'stop-notifications'
      });
      expect((await get('/api/v1/notifications')).statusCode).toBe(409);
      await host.close();
      host = await startPersonalLocal(config, options);
      expect((await get('/api/v1/notifications')).statusCode).toBe(409);
      await expect
        .poll(
          async () =>
            (await host.runtime.context.appStore.management.installation(owner, installed.id))
              .operation.phase
        )
        .toBe('succeeded');
      expect((await post(`${permissionPath}/recover`)).statusCode).toBe(200);
      await expect.poll(async () => (await get('/api/v1/notifications')).statusCode).toBe(200);
      expect((await get('/api/v1/notifications')).json().data[0].id).toBe(notification.id);
    } finally {
      await host.close();
      await rm(root, { recursive: true, force: true });
    }
  },
  30000
);
