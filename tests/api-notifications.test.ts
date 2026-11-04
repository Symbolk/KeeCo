import { accountWorld } from './helpers/account-world.js';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { configSchema } from '@keeco/config';
import { buildApp } from '../apps/api/src/app.js';

/**
 * P15 batch 1 wiring: the notification REST surface behind the session guard
 * — GET /api/self/v1/notifications (legacy page + total unread count) and
 * POST /api/self/v1/notifications/read/update?id= (idempotent mark-read).
 * Store semantics live in tests/notifications.test.ts; this file proves the
 * HTTP wiring, compatible legacy URLs and intentionally minimal read receipts. Rows use per-run unique ids so the
 * shared test database never collides with other suites.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

describe('notification wiring without a database', () => {
  it('leaves routes unregistered', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    expect((await built.app.inject({ url: '/api/self/v1/notifications' })).statusCode).toBe(404);
    expect(
      (await built.app.inject({ method: 'POST', url: '/api/self/v1/notifications/read/update' }))
        .statusCode
    ).toBe(404);
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('notification wiring (PostgreSQL + session identity)', () => {
  const runId = randomBytes(4).toString('hex');
  const email = `member-${runId}@example.com`;

  async function appWithNotifications(): Promise<{
    server: FastifyInstance;
    pool: import('pg').Pool;
    cookie: () => Promise<string>;
    userId: string;
  }> {
    const { app, identity, accounts, config, pool } = await accountWorld(cleanup, 'api_contract');
    const built = { app };
    const created = await identity.createUser({
      email,
      displayName: 'Member',
      password: 'member-password-1'
    });

    return {
      pool,
      server: built.app,
      cookie: async () => {
        const login = await accounts.login({
          email,
          password: 'member-password-1',
          ip: null,
          userAgent: null
        });
        if (!login) throw new Error('test login failed');
        return `${config.identity.cookieName}=${login.token}`;
      },
      userId: created.id
    };
  }

  it('rejects anonymous callers with 401', async () => {
    const { server } = await appWithNotifications();
    expect((await server.inject({ url: '/api/self/v1/notifications' })).statusCode).toBe(401);
    expect((await server.inject({ url: '/api/v1/notifications' })).statusCode).toBe(401);
    expect(
      (await server.inject({ method: 'POST', url: '/api/self/v1/notifications/read/update?id=x' }))
        .statusCode
    ).toBe(401);
  });

  it('shares account ownership between standard and legacy URLs with minimal read receipts', async () => {
    const { server, cookie, userId, pool: seed } = await appWithNotifications();
    const session = await cookie();
    const empty = await server.inject({
      url: '/api/self/v1/notifications',
      headers: { cookie: session }
    });
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toEqual({ data: [], unreadCount: 0 });

    // The authentication fixture already mirrors the owner and account link.
    // Seed only the notifications belonging to that persisted subject.
    const firstId = `n${randomBytes(5).toString('hex')}1`.slice(0, 12);
    const secondId = `n${randomBytes(5).toString('hex')}2`.slice(0, 12);
    await seed.query(
      `INSERT INTO app_notifications
         (id, tenant_id, user_id, title, body, level, action_label, action_route, created_at)
       VALUES ($2, 'local', $1, 'Run finished', '', 'success', '查看', '/runs', now() - interval '1 minute'),
              ($3, 'local', $1, 'Older', '', 'info', '', '', now())`,
      [userId, firstId, secondId]
    );

    const listed = await server.inject({
      url: '/api/self/v1/notifications?limit=1',
      headers: { cookie: session }
    });
    expect(listed.statusCode).toBe(200);
    const page = listed.json() as {
      data: { id: string; title: string; level: string; actionLabel: string; readAt?: string }[];
      unreadCount: number;
    };
    expect(page.unreadCount).toBe(2);
    expect(page.data).toHaveLength(1);
    expect(page.data[0]!.id).toBe(secondId);
    expect(page.data[0]!.actionLabel).toBe('');
    expect('readAt' in page.data[0]!).toBe(false);
    const standardList = await server.inject({
      url: '/api/v1/notifications?limit=1',
      headers: { cookie: session }
    });
    expect(standardList.statusCode).toBe(200);
    expect(standardList.json()).toEqual(listed.json());

    const marked = await server.inject({
      method: 'POST',
      url: `/api/self/v1/notifications/read/update?id=${firstId}`,
      headers: { cookie: session }
    });
    expect(marked.statusCode).toBe(200);
    const read = marked.json() as { id: string; readAt?: string };
    expect(read.id).toBe(firstId);
    expect(typeof read.readAt).toBe('string');
    expect(Object.keys(marked.json()).sort()).toEqual(['id', 'readAt', 'updatedAt']);
    const standardMark = await server.inject({
      method: 'POST',
      url: `/api/v1/notifications/${firstId}/read`,
      headers: { cookie: session },
      payload: {}
    });
    expect(standardMark.statusCode).toBe(200);
    expect(standardMark.json().readAt).toBe(read.readAt);
    expect(Object.keys(standardMark.json()).sort()).toEqual(['id', 'readAt', 'updatedAt']);

    const after = await server.inject({
      url: '/api/self/v1/notifications',
      headers: { cookie: session }
    });
    expect(after.json()).toMatchObject({ unreadCount: 1 });

    // Unknown ids miss the owner-scoped UPDATE.
    const missing = await server.inject({
      method: 'POST',
      url: '/api/self/v1/notifications/read/update?id=zzzzzzzzzz99',
      headers: { cookie: session }
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ error: { code: 'notification_not_found' } });
  });
});
