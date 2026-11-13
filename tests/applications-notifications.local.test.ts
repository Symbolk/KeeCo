import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { NotificationService, SqliteNotificationStore } from '@keeco/notifications';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it.each(['desktop', 'mobile'] as const)(
  'loads notifications from app.yaml on %s and guards real notification routes with the new installation',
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
      const detail = (await get('/api/v1/applications'))
        .json()
        .find((row: { app: { key: string } }) => row.app.key === 'keeco.notifications');
      expect(detail.version.appYaml).toContain('key: keeco.notifications');
      const permissionPath = `/api/v1/applications/${detail.app.id}/permissions`;
      expect((await get(`/api/v1/app-store/items/${detail.app.id}/permissions`)).statusCode).toBe(
        404
      );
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
      await get('/api/v1/notifications');
      await get('/api/self/v1/notifications');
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
      const applications = host.runtime.context.appStore.applications;
      const admitted = (await applications.admitted(owner, 'keeco.notifications'))!;
      const installed = admitted.installation;
      expect(installed.target).toEqual({
        kind: 'local-device',
        host: hostProfile,
        hostId: boot.owner.deviceId
      });
      expect(admitted.revision.capabilities.map((capability) => capability.key).sort()).toEqual([
        'list',
        'markRead'
      ]);
      expect(
        admitted.revision.capabilities.every(
          (capability) => capability.availability.state === 'authorization-required'
        )
      ).toBe(true);
      expect(host.runtime.context.appStore.notificationsHost).toBeUndefined();
      const forged = await post('/api/v1/applications/installations', {
        requestKey: 'forged-host',
        appId: detail.app.id,
        versionId: detail.version.id,
        configuration: {},
        target: { kind: 'local-device', host: 'desktop', hostId: boot.owner.deviceId }
      });
      expect(forged.statusCode).toBe(400);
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
      const current = (await host.runtime.context.appStore.applications.installations.get(
        owner,
        installed.id
      ))!;
      const disabled = await post(`/api/v1/applications/installations/${installed.id}/control`, {
        action: 'disable',
        expectedRevision: current.controlRevision
      });
      expect(disabled.statusCode, disabled.body).toBe(200);
      expect(disabled.json().effective).toBeNull();
      expect((await get('/api/v1/notifications')).statusCode).toBe(409);
      await host.close();
      host = await startPersonalLocal(config, options);
      expect((await get('/api/v1/notifications')).statusCode).toBe(409);
      const persisted = (await get(`/api/v1/applications/installations/${installed.id}`)).json();
      expect(persisted.desiredState).toBe('disabled');
      const enabled = await post(`/api/v1/applications/installations/${installed.id}/control`, {
        action: 'enable',
        expectedRevision: persisted.controlRevision
      });
      expect(enabled.statusCode, enabled.body).toBe(200);
      expect(enabled.json().observedState).toBe('ready');
      expect((await get('/api/v1/notifications')).statusCode).toBe(200);
      expect((await get('/api/v1/notifications')).json().data[0].id).toBe(notification.id);
    } finally {
      await host.close();
      await rm(root, { recursive: true, force: true });
    }
  },
  30000
);
