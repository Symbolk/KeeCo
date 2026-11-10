import { existsSync } from 'node:fs';
import { afterEach, expect, it } from 'vitest';
import { PgNotificationStore } from '@keeco/notifications';
import { findNativeNotificationsApplication } from '@keeco/plugins/composition';
import { accountWorld, accountCookie } from './helpers/account-world.js';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

it.skipIf(!existsSync('.local/test-database.yaml'))(
  'enforces persisted notification application denial on the real Web root and both URL families',
  async () => {
    const world = await accountWorld(cleanup, 'notification_application');
    const register = async (email: string) => {
      const response = await world.app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: { email, password: 'isolated-notification-password-123' }
      });
      expect(response.statusCode, response.body).toBe(201);
      const cookie = accountCookie(response);
      const session = await world.accounts.resolve(
        decodeURIComponent(cookie.split('=').slice(1).join('='))
      );
      expect(session).toBeTruthy();
      const accountId = session!.authentication.accountId;
      const owner = (
        await world.pool.query<{ id: string; tenant_id: string }>(
          'SELECT u.id,u.tenant_id FROM identity_accounts a JOIN identity_users u ON u.id=a.owner_user_id WHERE a.id=$1',
          [accountId]
        )
      ).rows[0]!;
      return { cookie, accountId, owner };
    };
    const first = await register('first-notification@example.test');
    const second = await register('second-notification@example.test');
    const actor = { kind: 'account' as const, id: first.accountId };
    const applications = world.built.runtime.context.appStore;
    // Publish the actual shipped description; this neither prepares a host nor
    // invents an installation or an authorization receipt.
    await applications.nativeSource.initializeKey(actor, 'notifications');
    const native = await findNativeNotificationsApplication(applications.catalog, actor);
    expect(native).toBeTruthy();
    const executorKey = `application:${native!.item.id}`;
    const store = new PgNotificationStore(world.pool);
    const notification = await store.create({
      tenantId: first.owner.tenant_id,
      userId: first.owner.id,
      title: 'Original private notification',
      body: 'PRIVATE_NOTIFICATION_BODY',
      level: 'info',
      actionLabel: '',
      actionRoute: ''
    });
    // Original authoritative policy rows, in this test's private schema. The
    // test targets consumption by buildApp, not the settings command handler.
    for (const capability of ['notifications.read', 'notifications.markRead'])
      await world.pool.query(
        `INSERT INTO account_capability_settings
        (account_id,executor_key,capability,enabled,revision,mode)
        VALUES($1,$2,$3,false,1,'deny')`,
        [first.accountId, executorKey, capability]
      );
    const get = (url: string, cookie = first.cookie) =>
      world.app.inject({ url, headers: { cookie } });
    const post = (url: string, cookie = first.cookie) =>
      world.app.inject({
        method: 'POST',
        url,
        headers: { cookie, origin: 'http://localhost' },
        payload: {}
      });
    const search = () =>
      world.app.inject({
        method: 'POST',
        url: '/api/v1/search/query',
        headers: { cookie: first.cookie },
        payload: { query: 'PRIVATE_NOTIFICATION_BODY', category: 'other' }
      });
    const hidden = await search();
    expect(hidden.statusCode).toBe(200);
    expect(hidden.body).not.toContain(notification.id);
    expect(hidden.body).not.toContain('PRIVATE_NOTIFICATION_BODY');
    for (const url of ['/api/v1/notifications', '/api/self/v1/notifications']) {
      expect((await world.app.inject({ url })).statusCode).toBe(401);
      const foreign = await get(url, second.cookie);
      expect(foreign.body).not.toContain(notification.id);
      const denied = await get(url);
      expect.soft(denied.statusCode, denied.body).toBe(403);
      expect.soft(denied.body).not.toContain('PRIVATE_NOTIFICATION_BODY');
    }
    for (const url of [
      `/api/v1/notifications/${notification.id}/read`,
      `/api/self/v1/notifications/read/update?id=${notification.id}`
    ]) {
      expect((await post(url, second.cookie)).statusCode).toBe(404);
      const denied = await post(url);
      expect.soft(denied.statusCode, denied.body).toBe(403);
    }
    expect
      .soft((await store.list(first.owner.tenant_id, first.owner.id, 10)).data[0]!.readAt)
      .toBeNull();
    await world.pool.query(
      `UPDATE account_capability_settings SET enabled=true,mode='allow',revision=revision+1
       WHERE account_id=$1 AND executor_key=$2`,
      [first.accountId, executorKey]
    );
    expect((await search()).json().items).toContainEqual(
      expect.objectContaining({ id: notification.id })
    );
    const restored = await get('/api/v1/notifications');
    expect(restored.statusCode, restored.body).toBe(200);
    expect(restored.json().data).toEqual([
      expect.objectContaining({ id: notification.id, body: 'PRIVATE_NOTIFICATION_BODY' })
    ]);
  },
  60_000
);
