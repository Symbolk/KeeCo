import { afterEach, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { createECDH, randomBytes } from 'node:crypto';
import { accountWorld, accountCookie } from './helpers/account-world.js';
import { SecretsBox } from '@keeco/secrets';
import { newEntityId } from '@keeco/ids';
import {
  NotificationService,
  NotificationWebPush,
  PgNotificationStore,
  type WebPushTransport
} from '@keeco/plugins/notifications';
import { registerNotificationRoutes } from '../apps/api/src/notifications.js';
import Fastify from 'fastify';
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
const run = it.skipIf(!existsSync('.local/test-database.yaml'));
const subscription = () => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${newEntityId()}`,
  keys: {
    p256dh: createECDH('prime256v1').generateKeys().toString('base64url'),
    auth: randomBytes(16).toString('base64url')
  }
});
async function fixture() {
  const world = await accountWorld(cleanup, 'push_delivery');
  const registered = await world.app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: { email: 'push@example.test', password: 'isolated-push-password-123' }
  });
  expect(registered.statusCode, registered.body).toBe(201);
  const resolved = await world.accounts.resolve(
    decodeURIComponent(accountCookie(registered).split('=').slice(1).join('='))
  );
  expect(resolved).toBeTruthy();
  const accountId = resolved!.authentication.accountId,
    sessionId = resolved!.authentication.sessionId;
  const owner = (
    await world.pool.query(
      'SELECT u.id,u.tenant_id FROM identity_accounts a JOIN identity_users u ON u.id=a.owner_user_id WHERE a.id=$1',
      [accountId]
    )
  ).rows[0];
  await world.app.close();
  const send = vi.fn<WebPushTransport['send']>(async () => {}),
    eligible = vi.fn(async () => true);
  const cipher = new SecretsBox({ masterKey: randomBytes(32).toString('base64') });
  const push = new NotificationWebPush({
    pool: world.pool,
    cipher,
    transport: { publicKey: 'B' + 'a'.repeat(86), send },
    eligible
  });
  const service = new NotificationService(new PgNotificationStore(world.pool));
  const notification = () =>
    service.create({
      tenantId: owner.tenant_id,
      userId: owner.id,
      title: 'private objective',
      body: 'private body',
      level: 'warning',
      actionLabel: '查看',
      actionRoute: `/session/${newEntityId()}?panel=goals`,
      sourceKey: `companion:goal:${newEntityId()}:1`
    });
  return { ...world, push, send, eligible, actor: { accountId, sessionId }, service, notification };
}
run(
  'seals subscriptions, fences parallel consumers and reports provider acceptance without a display claim',
  async () => {
    const f = await fixture();
    const sub = subscription();
    const saved = await f.push.subscribe(f.actor, sub);
    const raw = (
      await f.pool.query('SELECT subscription_sealed FROM notification_push_subscriptions')
    ).rows[0].subscription_sealed;
    expect(raw).not.toContain(sub.endpoint);
    await f.notification();
    await Promise.all([f.push.pump(), f.push.pump()]);
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(f.send.mock.calls)).not.toContain('private body');
    expect(JSON.stringify(f.send.mock.calls)).not.toContain('private objective');
    expect((await f.push.status(f.actor)).subscriptions).toEqual([
      { id: saved.id, lastStatus: 'accepted' }
    ]);
    await f.push.pump();
    expect(f.send).toHaveBeenCalledTimes(1);
  },
  60000
);
run(
  'retries transient failures after lease recovery and removes expired endpoints',
  async () => {
    const f = await fixture();
    await f.push.subscribe(f.actor, subscription());
    await f.notification();
    f.send.mockRejectedValueOnce(Object.assign(new Error('throttled'), { statusCode: 429 }));
    await f.push.pump();
    await f.push.pump();
    expect(f.send).toHaveBeenCalledTimes(1);
    await f.pool.query(
      "UPDATE notification_push_deliveries SET next_attempt_at=now(),lease_until=now()-interval '1 second',lease_token=$1",
      [newEntityId()]
    );
    f.send.mockRejectedValueOnce(Object.assign(new Error('gone'), { statusCode: 410 }));
    await f.push.pump();
    expect(f.send).toHaveBeenCalledTimes(2);
    expect((await f.push.status(f.actor)).subscriptions).toHaveLength(0);
    expect((await f.pool.query('SELECT id FROM notification_push_deliveries')).rows).toHaveLength(
      0
    );
  },
  60000
);
run(
  'rechecks policy, skips read notifications, and stops after logout or credential revocation',
  async () => {
    const f = await fixture();
    await f.push.subscribe(f.actor, subscription());
    await f.notification();
    f.eligible.mockResolvedValue(false);
    await f.push.pump();
    expect(f.send).not.toHaveBeenCalled();
    await f.pool.query('UPDATE notification_push_deliveries SET next_attempt_at=now()');
    f.eligible.mockResolvedValue(true);
    await f.pool.query('UPDATE app_notifications SET read_at=now()');
    await f.push.pump();
    expect(f.send).not.toHaveBeenCalled();
    expect(
      (await f.pool.query('SELECT last_error FROM notification_push_deliveries')).rows[0]
        ?.last_error
    ).toBe('notification_obsolete');
    await f.notification();
    await f.pool.query('UPDATE identity_account_sessions SET revoked_at=now() WHERE id=$1', [
      f.actor.sessionId
    ]);
    await f.push.pump();
    expect(f.send).not.toHaveBeenCalled();
    expect((await f.push.status(f.actor)).subscriptions).toHaveLength(0);
  },
  60000
);
run(
  'requires same origin and authenticated owner; rejects arbitrary push destinations',
  async () => {
    const f = await fixture();
    const app = Fastify();
    cleanup.push(() => app.close());
    registerNotificationRoutes(app, {
      service: f.service,
      resolveActor: () => ({ tenantId: 'owned', userId: 'owned' }),
      push: f.push,
      pushActor: () => f.actor
    });
    const payload = { subscription: subscription() };
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/self/v1/notifications/push/subscribe',
          payload
        })
      ).statusCode
    ).toBe(403);
    const headers = { origin: 'http://localhost' };
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/self/v1/notifications/push/subscribe',
          headers,
          payload: {
            subscription: { ...payload.subscription, endpoint: 'https://127.0.0.1/private' }
          }
        })
      ).statusCode
    ).toBe(400);
    const staleAccount = await app.inject({
      method: 'POST',
      url: '/api/self/v1/notifications/push/subscribe',
      headers,
      payload: { ...payload, accountId: newEntityId() }
    });
    expect(staleAccount.statusCode).toBe(409);
    expect((await f.push.status(f.actor)).subscriptions).toHaveLength(0);
    const saved = await app.inject({
      method: 'POST',
      url: '/api/self/v1/notifications/push/subscribe',
      headers,
      payload
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const canonical = await f.push.subscribe(f.actor, {
      ...payload.subscription,
      endpoint: payload.subscription.endpoint.replace(
        'fcm.googleapis.com/',
        'fcm.googleapis.com:443/'
      )
    });
    expect(canonical.id).toBe(saved.json().id);
    const other = await f.accounts.register({
      email: 'other-push@example.test',
      password: 'isolated-other-password-123',
      ip: null,
      userAgent: 'isolated'
    });
    await expect(
      f.push.subscribe(
        {
          accountId: other.login.principal.authentication.accountId,
          sessionId: other.login.principal.authentication.sessionId
        },
        payload.subscription
      )
    ).rejects.toMatchObject({ code: 'push_subscription_conflict' });
    await f.push.unsubscribe(
      { accountId: newEntityId(), sessionId: newEntityId() },
      saved.json().id
    );
    expect((await f.push.status(f.actor)).subscriptions).toHaveLength(1);
    await f.push.unsubscribe(f.actor, saved.json().id);
    expect((await f.push.status(f.actor)).subscriptions).toHaveLength(0);
  },
  60000
);
run.each(['logout', 'read', 'unsubscribe', 'replace', 'lease'] as const)(
  'does not send stale notification data after %s during awaited eligibility',
  async (change) => {
    const f = await fixture();
    const original = subscription();
    const saved = await f.push.subscribe(f.actor, original);
    await f.notification();
    f.eligible.mockImplementationOnce(async () => {
      if (change === 'logout')
        await f.pool.query('UPDATE identity_account_sessions SET revoked_at=now() WHERE id=$1', [
          f.actor.sessionId
        ]);
      else if (change === 'read') await f.pool.query('UPDATE app_notifications SET read_at=now()');
      else if (change === 'unsubscribe') await f.push.unsubscribe(f.actor, saved.id);
      else if (change === 'replace')
        await f.push.subscribe(f.actor, { ...subscription(), endpoint: original.endpoint });
      else
        await f.pool.query('UPDATE notification_push_deliveries SET lease_token=$1', [
          newEntityId()
        ]);
      return true;
    });
    await f.push.pump();
    expect(f.eligible).toHaveBeenCalledTimes(1);
    expect(f.send).not.toHaveBeenCalled();
    const deliveries = (
      await f.pool.query('SELECT attempts,status FROM notification_push_deliveries')
    ).rows;
    expect(deliveries.every((row) => row.attempts === 0 && row.status !== 'accepted')).toBe(true);
    if (change === 'replace') {
      await f.pool.query('UPDATE notification_push_deliveries SET next_attempt_at=now()');
      await f.push.pump();
      expect(f.send).toHaveBeenCalledTimes(1);
      expect(f.send.mock.calls[0]?.[0]).not.toEqual(original);
      expect((await f.push.status(f.actor)).subscriptions).toEqual([
        { id: saved.id, lastStatus: 'accepted' }
      ]);
    }
  },
  60000
);
run.each([404, 410])(
  'preserves a renewed subscription when the previous send later returns %s',
  async (statusCode) => {
    const f = await fixture();
    const original = subscription();
    const saved = await f.push.subscribe(f.actor, original);
    await f.notification();
    const renewed = { ...subscription(), endpoint: original.endpoint };
    f.send.mockImplementationOnce(async () => {
      expect((await f.push.subscribe(f.actor, renewed)).id).toBe(saved.id);
      throw Object.assign(new Error('old endpoint expired'), { statusCode });
    });
    await f.push.pump();
    expect(f.send).toHaveBeenCalledTimes(1);
    expect((await f.push.status(f.actor)).subscriptions).toHaveLength(1);
    expect(
      (await f.pool.query('SELECT attempts,status FROM notification_push_deliveries')).rows
    ).toEqual([{ attempts: 1, status: 'pending' }]);
    await f.pool.query('UPDATE notification_push_deliveries SET next_attempt_at=now()');
    await f.push.pump();
    expect(f.send).toHaveBeenCalledTimes(2);
    expect(f.send.mock.calls[1]?.[0]).toEqual(renewed);
    expect((await f.push.status(f.actor)).subscriptions).toEqual([
      { id: saved.id, lastStatus: 'accepted' }
    ]);
  },
  60000
);
run.each([404, 503])(
  'preserves subscriptions and send accounting when eligibility fails with %s before transport',
  async (statusCode) => {
    const f = await fixture();
    const saved = await f.push.subscribe(f.actor, subscription());
    await f.notification();
    f.eligible.mockRejectedValueOnce(
      Object.assign(new Error('authority unavailable'), { statusCode })
    );
    await f.push.pump();
    expect(f.send).not.toHaveBeenCalled();
    expect((await f.push.status(f.actor)).subscriptions).toEqual([
      { id: saved.id, lastStatus: 'pending' }
    ]);
    expect(
      (await f.pool.query('SELECT attempts,status,lease_token FROM notification_push_deliveries'))
        .rows
    ).toEqual([{ attempts: 0, status: 'pending', lease_token: null }]);
    await f.pool.query('UPDATE notification_push_deliveries SET next_attempt_at=now()');
    await f.push.pump();
    expect(f.send).toHaveBeenCalledTimes(1);
    expect((await f.push.status(f.actor)).subscriptions).toEqual([
      { id: saved.id, lastStatus: 'accepted' }
    ]);
    expect((await f.pool.query('SELECT attempts FROM notification_push_deliveries')).rows).toEqual([
      { attempts: 1 }
    ]);
  },
  60000
);
run.each(['credential', 'device', 'account'] as const)(
  'removes subscriptions and pending delivery after %s revocation',
  async (kind) => {
    const f = await fixture();
    if (kind === 'device') {
      const id = newEntityId();
      await f.pool.query('INSERT INTO identity_login_devices(id,account_id) VALUES($1,$2)', [
        id,
        f.actor.accountId
      ]);
      await f.pool.query('UPDATE identity_account_sessions SET device_id=$1 WHERE id=$2', [
        id,
        f.actor.sessionId
      ]);
    }
    await f.push.subscribe(f.actor, subscription());
    await f.notification();
    if (kind === 'credential')
      await f.pool.query(
        'UPDATE identity_account_credentials SET version=version+1 WHERE account_id=$1',
        [f.actor.accountId]
      );
    else if (kind === 'device') {
      const devices = await f.pool.query(
        'UPDATE identity_login_devices SET blocked_at=now() WHERE id=(SELECT device_id FROM identity_account_sessions WHERE id=$1) RETURNING id',
        [f.actor.sessionId]
      );
      expect(devices.rowCount).toBe(1);
    } else
      await f.pool.query("UPDATE identity_accounts SET status='disabled' WHERE id=$1", [
        f.actor.accountId
      ]);
    expect((await f.push.status(f.actor)).subscriptions).toHaveLength(0);
    await expect(f.push.subscribe(f.actor, subscription())).rejects.toMatchObject({
      code: 'authentication_required'
    });
    await f.push.pump();
    expect(f.send).not.toHaveBeenCalled();
    expect(
      (await f.pool.query('SELECT id FROM notification_push_subscriptions')).rows
    ).toHaveLength(0);
  },
  60000
);
