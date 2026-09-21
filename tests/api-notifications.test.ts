import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';

/**
 * P15 batch 1 wiring: the notification REST surface behind the session guard
 * — GET /api/self/v1/notifications (legacy page + total unread count) and
 * POST /api/self/v1/notifications/read/update?id= (idempotent mark-read).
 * Store semantics live in tests/notifications.test.ts; this file proves the
 * HTTP wiring and the legacy wire shape. Rows use per-run unique ids so the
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
    cookie: () => Promise<string>;
    userId: string;
  }> {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const setup = createPool(fileConfig.database, () => {});
    try {
      await migrate(setup, resolve('migrations'), fileConfig.database.schema);
    } finally {
      await setup.end();
    }
    const identity = new IdentityService({
      store: new InMemoryIdentityStore(),
      tenantId: 'local',
      sessionTtlMs: 8 * 3_600_000,
      rememberMeTtlMs: 30 * 86_400_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
    });
    const created = await identity.createUser({
      email,
      displayName: 'Member',
      password: 'member-password-1'
    });
    const config = configSchema.parse({
      logging: { level: 'silent' },
      database: fileConfig.database
    });
    const built = await buildApp(config, { identity });
    cleanup.push(() => built.app.close());
    return {
      server: built.app,
      cookie: async () => {
        const login = await identity.login({
          email,
          password: 'member-password-1',
          ip: null,
          userAgent: null
        });
        if (!login.ok) throw new Error('test login failed');
        return `${config.identity.cookieName}=${login.sessionToken}`;
      },
      userId: created.id
    };
  }

  it('rejects anonymous callers with 401', async () => {
    const { server } = await appWithNotifications();
    expect((await server.inject({ url: '/api/self/v1/notifications' })).statusCode).toBe(401);
    expect(
      (await server.inject({ method: 'POST', url: '/api/self/v1/notifications/read/update?id=x' }))
        .statusCode
    ).toBe(401);
  });

  it('lists and marks read with the legacy wire shape', async () => {
    const { server, cookie, userId } = await appWithNotifications();
    const session = await cookie();
    const empty = await server.inject({
      url: '/api/self/v1/notifications',
      headers: { cookie: session }
    });
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toEqual({ data: [], unreadCount: 0 });

    // Seed rows for the logged-in owner (the FK requires a PG user row with
    // the session principal's id).
    const seed = createPool((await loadConfig(databaseConfig)).database!, () => {});
    cleanup.push(() => seed.end());
    await seed.query(
      `INSERT INTO identity_users
         (id, tenant_id, email, display_name, status, roles, password_hash, created_at, updated_at)
       VALUES ($1, 'local', $2, 'Member', 'active', '[]', 'x', now(), now())`,
      [userId, email]
    );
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

    const marked = await server.inject({
      method: 'POST',
      url: `/api/self/v1/notifications/read/update?id=${firstId}`,
      headers: { cookie: session }
    });
    expect(marked.statusCode).toBe(200);
    const read = marked.json() as { id: string; readAt?: string };
    expect(read.id).toBe(firstId);
    expect(typeof read.readAt).toBe('string');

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
