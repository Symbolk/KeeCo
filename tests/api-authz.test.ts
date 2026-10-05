import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import WebSocket from 'ws';
import { configSchema, loadConfig } from '@keeco/config';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { createPool, migrate } from '@keeco/storage';
import { buildApp } from '../apps/api/src/app.js';
import { CHANNEL_PROTOCOL, RUNTIME_PROTOCOL } from '../apps/api/src/collaboration-ws.js';

/**
 * Session enforcement for business surfaces (S2): once identity is active,
 * collaboration/run/import/model/monitor APIs and both legacy WebSocket
 * endpoints require a valid session cookie, and WS upgrades additionally
 * require a same-origin Origin header when one is sent. Without identity
 * (no database) the foundation stays in its documented trusted-local profile.
 *
 * US11 slice (a): the v1 collaboration family resolves through the
 * session-backed compat layer, so the actor-binding pins (ownerId/authorId/
 * actorId must equal the session user) and the REST participant role matrix
 * (NOT_PARTICIPANT / ROLE_FORBIDDEN / withdraw-retired) are only reachable
 * with the surface present — they moved to the PG twin
 * tests/api-collaborations.pg.test.ts (identity-backed lane). The WS
 * role-matrix cases re-pin in the database-backed describe below (slice b):
 * the runtime channel runs every command through the same membership gate
 * the REST face does, which only exists when the compat layer is wired.
 */

const RUNTIME_PATH = '/api/self/v1/collaboration-runtime-channel';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function appWithIdentity(): Promise<FastifyInstance> {
  const identity = new IdentityService({
    store: new InMemoryIdentityStore(),
    tenantId: 'local',
    sessionTtlMs: 8 * 3_600_000,
    rememberMeTtlMs: 30 * 86_400_000,
    throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
  });
  await identity.createUser({
    email: 'guard@example.com',
    displayName: 'Guard User',
    password: 'guard-password-1'
  });
  const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }), {
    identity
  });
  cleanup.push(() => built.app.close());
  return built.app;
}

async function loginCookie(
  server: FastifyInstance,
  email = 'guard@example.com',
  password = 'guard-password-1'
): Promise<string> {
  const login = await server.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email, password }
  });
  expect(login.statusCode).toBe(200);
  const header = login.headers['set-cookie'];
  const value = Array.isArray(header) ? header[0]! : (header as string);
  return value.split(';')[0]!;
}

function connect(
  url: string,
  headers: Record<string, string>,
  protocol = RUNTIME_PROTOCOL
): Promise<{ socket: WebSocket; opened: boolean; status?: number | undefined }> {
  return new Promise((resolvePromise) => {
    const socket = new WebSocket(url, [protocol], { headers });
    socket.on('open', () => resolvePromise({ socket, opened: true }));
    socket.on('unexpected-response', (_request, response) => {
      resolvePromise({ socket, opened: false, status: response.statusCode });
    });
    socket.on('error', () => resolvePromise({ socket, opened: false }));
  });
}

describe('session guard (business surfaces)', () => {
  it('rejects business REST without a session and accepts it with one', async () => {
    const server = await appWithIdentity();
    const denied = await server.inject({ url: '/api/v1/collaborations' });
    expect(denied.statusCode).toBe(401);
    expect(denied.json().error.code).toBe('E100002');

    // US11 slice (a): this identity fixture has NO database, so the
    // collaboration compat layer (the unified session surface) degrades
    // honestly — a 503 with its own code still proves the request passed the
    // session gate and reached the handler (401 would mean it did not).
    const cookie = await loginCookie(server);
    const allowed = await server.inject({ url: '/api/v1/collaborations', headers: { cookie } });
    expect(allowed.statusCode).toBe(503);
    expect(allowed.json().error.code).toBe('COLLABORATION_SURFACE_UNAVAILABLE');

    const me = await server.inject({ url: '/api/center/v1/me', headers: { cookie } });
    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/collaborations',
      headers: { cookie },
      payload: { kind: 'task', purpose: 'general', title: 'Guarded', ownerId: me.json().id }
    });
    expect(created.statusCode).toBe(503);
    expect(created.json().error.code).toBe('COLLABORATION_SURFACE_UNAVAILABLE');
  });

  it('guards runs, imports, model and monitor prefixes alike', async () => {
    const server = await appWithIdentity();
    for (const path of [
      '/api/v1/runs',
      '/api/v1/imports',
      '/api/v1/models',
      '/api/v1/model-providers',
      '/api/v1/monitor/events'
    ]) {
      const denied = await server.inject({ url: path });
      expect(denied.statusCode, path).toBe(401);
    }
    const cookie = await loginCookie(server);
    for (const path of ['/api/v1/runs', '/api/v1/imports']) {
      const allowed = await server.inject({ url: path, headers: { cookie } });
      expect(allowed.statusCode, path).toBe(200);
    }
    // Model-catalog routes are not wired into buildApp yet (P03/P00
    // integration pending); the gate must still precede the 404 handler.
    const gated = await server.inject({ url: '/api/v1/models', headers: { cookie } });
    expect(gated.statusCode).toBe(404);
  });

  it('keeps public surfaces open: health, system, login-config, auth login', async () => {
    const server = await appWithIdentity();
    for (const path of ['/health/live', '/api/v1/system', '/api/public/v1/login-config']) {
      const response = await server.inject({ url: path });
      expect(response.statusCode, path).toBe(200);
    }
  });

  it('does not collide with lookalike prefixes', async () => {
    const server = await appWithIdentity();
    // Unknown routes outside the guarded prefixes must reach the 404 handler,
    // not the session gate.
    const response = await server.inject({ url: '/api/v1/collaborationsx' });
    expect(response.statusCode).toBe(404);
  });

  it('stays in trusted-local profile when identity is unavailable', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    // US11 slice (a): without a database the compat surface degrades honestly
    // (bounded 503, channel-entry discipline) — the route still exists and
    // executes; nothing pretends to serve collaboration data.
    const response = await built.app.inject({ url: '/api/v1/collaborations' });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('COLLABORATION_SURFACE_UNAVAILABLE');
  });

  it('rejects WS upgrades without a session, with a foreign Origin, and accepts same-origin sessions', async () => {
    const server = await appWithIdentity();
    await server.listen({ port: 0, host: '127.0.0.1' });
    const address = server.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const base = `127.0.0.1:${port}`;
    const cookie = await loginCookie(server);

    const anonymous = await connect(`ws://${base}${RUNTIME_PATH}`, { origin: `http://${base}` });
    expect(anonymous.opened).toBe(false);
    expect(anonymous.status).toBe(401);

    const foreign = await connect(`ws://${base}${RUNTIME_PATH}`, {
      cookie,
      origin: 'https://evil.example.com'
    });
    expect(foreign.opened).toBe(false);
    expect(foreign.status).toBe(403);

    const loggedIn = await connect(`ws://${base}${RUNTIME_PATH}`, {
      cookie,
      origin: `http://${base}`
    });
    expect(loggedIn.opened).toBe(true);
    loggedIn.socket.close();

    // Origin-less non-browser clients authenticate with the cookie alone.
    const tool = await connect(`ws://${base}${RUNTIME_PATH}`, { cookie });
    expect(tool.opened).toBe(true);
    tool.socket.close();
  });

  it('closes the application promptly with an established browser socket', async () => {
    const server = await appWithIdentity();
    await server.listen({ port: 0, host: '127.0.0.1' });
    const address = server.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const base = `127.0.0.1:${port}`;
    const cookie = await loginCookie(server);
    const connected = await connect(`ws://${base}${RUNTIME_PATH}`, {
      cookie,
      origin: `http://${base}`
    });
    expect(connected.opened).toBe(true);
    const socketClosed = new Promise<void>((resolvePromise) => {
      connected.socket.once('close', () => resolvePromise());
    });

    await new Promise<void>((resolvePromise, reject) => {
      const timeout = setTimeout(() => reject(new Error('application close timed out')), 2_000);
      void server.close().then(
        () => {
          clearTimeout(timeout);
          resolvePromise();
        },
        (error: unknown) => {
          clearTimeout(timeout);
          reject(error);
        }
      );
    });
    await socketClosed;
  });
});

// ---------------------------------------------------------------------------
// Database-backed lane (US11 slice b): the legacy WS endpoints register only
// when the unified session layer is pool-gated on, so the runtime channel's
// membership gate and connection-lifetime revocation need a real database.
// The identity service stays injected (fixed tenant) so several users share
// ONE tenant — exactly what the role matrix needs.
// ---------------------------------------------------------------------------

const configPath = resolve('.local/test-database.yaml');
const describePg = existsSync(configPath) ? describe : describe.skip;
const AUTHZ_PASSWORD = 'authz-password-1';

interface PgAuthzHarness {
  server: FastifyInstance;
  identity: IdentityService;
  pool: ReturnType<typeof createPool>;
}

async function appWithIdentityAndDatabase(): Promise<PgAuthzHarness> {
  const loaded = await loadConfig(configPath);
  if (!loaded.database) throw new Error('Integration database required');
  const schema = `authz_${randomBytes(8).toString('hex')}`;
  const pool = createPool({ ...loaded.database, schema }, () => {});
  // Reverse-order teardown: the app releases its own pool first, then the
  // maintenance pool drops the throwaway schema.
  cleanup.push(async () => {
    try {
      await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await pool.end();
    }
  });
  await migrate(pool, resolve('migrations'), schema);
  // The work-context plane is pool-backed even though the identity service is
  // injected: every authenticated request resolves its context from PG
  // identity rows. Seed the shared tenant once; each user seeds one directory
  // row (the provisioning trigger mints the account + membership), while the
  // login/session facts stay in the injected identity store.
  await pool.query(
    `INSERT INTO identity_tenants (id, name, kind, status)
     VALUES ('local', 'local', 'organization', 'active')
     ON CONFLICT (id) DO NOTHING`
  );
  const identity = new IdentityService({
    store: new InMemoryIdentityStore(),
    tenantId: 'local',
    sessionTtlMs: 8 * 3_600_000,
    rememberMeTtlMs: 30 * 86_400_000,
    throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
  });
  const built = await buildApp(
    configSchema.parse({
      database: { ...loaded.database, schema },
      logging: { level: 'silent' },
      secrets: { masterKey: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=' }
    }),
    { identity }
  );
  cleanup.push(() => built.app.close());
  return { server: built.app, identity, pool };
}

async function pgUser(
  h: PgAuthzHarness,
  name: string
): Promise<{ cookie: string; id: string; email: string }> {
  const email = `${name}@authz.test`;
  const created = await h.identity.createUser({
    email,
    displayName: name,
    password: AUTHZ_PASSWORD
  });
  await h.pool.query(
    `INSERT INTO identity_users (id, tenant_id, email, display_name, status, roles, password_hash, created_at, updated_at)
     VALUES ($1, 'local', $2, $3, 'active', '[]'::jsonb, 'seeded:not-a-login-record', now(), now())`,
    [created.id, email, name]
  );
  return { cookie: await loginCookie(h.server, email, AUTHZ_PASSWORD), id: created.id, email };
}

/** Sends a scoped run.start and resolves its command.rejected payload. */
async function commandError(
  socket: WebSocket,
  id: string,
  collaborationId: string
): Promise<{ code: string; message: string }> {
  const frame = await new Promise<Record<string, unknown>>((resolveFrame, rejectFrame) => {
    const timer = setTimeout(() => rejectFrame(new Error(`no rejection arrived for ${id}`)), 5_000);
    const onMessage = (raw: unknown): void => {
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(String(raw)) as Record<string, unknown>;
      } catch {
        return;
      }
      if (parsed['kind'] === 'error' && parsed['correlationId'] === id) {
        clearTimeout(timer);
        socket.off('message', onMessage);
        resolveFrame(parsed);
      }
    };
    socket.on('message', onMessage);
    socket.send(
      JSON.stringify({
        version: 1,
        kind: 'command',
        type: 'run.start',
        id,
        scope: 'collaboration',
        collaborationId,
        sentAt: new Date().toISOString(),
        payload: { input: { text: 'probe' } }
      })
    );
  });
  const payload = (frame['payload'] ?? {}) as { code?: unknown; message?: unknown };
  return { code: String(payload['code']), message: String(payload['message']) };
}

/** Listens on an ephemeral port and returns the ws:// base for that app. */
async function listenBase(server: FastifyInstance): Promise<string> {
  await server.listen({ port: 0, host: '127.0.0.1' });
  const address = server.server.address();
  if (!address || typeof address === 'string') throw new Error('expected TCP listener');
  return `127.0.0.1:${address.port}`;
}

describePg('session guard on the database-backed WS surfaces (slice b)', () => {
  it('gates runtime commands by the unified roster role', { timeout: 60_000 }, async () => {
    const h = await appWithIdentityAndDatabase();
    const owner = await pgUser(h, 'owner');
    const observer = await pgUser(h, 'observer');
    const stranger = await pgUser(h, 'stranger');
    const created = await h.server.inject({
      method: 'POST',
      url: '/api/v1/collaborations',
      headers: { cookie: owner.cookie },
      payload: { kind: 'task', purpose: 'general', title: 'Matrix probe', ownerId: owner.id }
    });
    expect(created.statusCode, created.body).toBe(201);
    const collaborationId = created.json().collaboration.collaborationId as string;
    // The owner grants the observer role through the REST participants face;
    // the stranger is never added.
    const added = await h.server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/participants`,
      headers: { cookie: owner.cookie },
      payload: {
        principalType: 'human',
        principalId: observer.id,
        role: 'observer',
        scope: 'collaboration',
        actorType: 'human',
        actorId: owner.id
      }
    });
    expect(added.statusCode, added.body).toBe(201);

    const base = await listenBase(h.server);
    const observerSocket = await connect(`ws://${base}${RUNTIME_PATH}`, {
      cookie: observer.cookie,
      origin: `http://${base}`
    });
    cleanup.push(async () => observerSocket.socket.terminate());
    expect(observerSocket.opened).toBe(true);
    // The observer is an ACTIVE member — the gate is the ROLE, not the
    // membership: run.submit is not in the observer action set.
    const observerDenied = await commandError(
      observerSocket.socket,
      'observer-run',
      collaborationId
    );
    expect(observerDenied.code).toBe('forbidden');
    expect(observerDenied.message).toContain('role observer may not perform run.submit');

    const strangerSocket = await connect(`ws://${base}${RUNTIME_PATH}`, {
      cookie: stranger.cookie,
      origin: `http://${base}`
    });
    cleanup.push(async () => strangerSocket.socket.terminate());
    expect(strangerSocket.opened).toBe(true);
    const strangerDenied = await commandError(
      strangerSocket.socket,
      'stranger-run',
      collaborationId
    );
    expect(strangerDenied.code).toBe('forbidden');
    expect(strangerDenied.message).toContain('not a participant of this collaboration');
  });

  it(
    'revokes both established sockets through the actual HTTP logout and app wiring',
    { timeout: 60_000 },
    async () => {
      const h = await appWithIdentityAndDatabase();
      const owner = await pgUser(h, 'guard');
      const created = await h.server.inject({
        method: 'POST',
        url: '/api/v1/collaborations',
        headers: { cookie: owner.cookie },
        payload: { kind: 'task', purpose: 'general', title: 'Revocation probe', ownerId: owner.id }
      });
      expect(created.statusCode, created.body).toBe(201);
      const collaborationId = created.json().collaboration.collaborationId as string;

      const base = await listenBase(h.server);
      const connected = await connect(`ws://${base}${RUNTIME_PATH}`, {
        cookie: owner.cookie,
        origin: `http://${base}`
      });
      cleanup.push(async () => connected.socket.terminate());
      expect(connected.opened).toBe(true);
      const idle = await connect(
        `ws://${base}/api/self/v1/collaboration-channel?collaborationId=${collaborationId}`,
        { cookie: owner.cookie, origin: `http://${base}` },
        CHANNEL_PROTOCOL
      );
      cleanup.push(async () => idle.socket.terminate());
      expect(idle.opened).toBe(true);
      // Leave the read-only channel idle to exercise the default production
      // polling interval, independently of the runtime command gate below.
      const idleClosed = new Promise<number>((resolve) => {
        idle.socket.once('close', (code) => resolve(code));
      });
      const frames: string[] = [];
      connected.socket.on('message', (data) => frames.push(String(data)));
      const logout = await h.server.inject({
        method: 'POST',
        url: '/api/center/v1/auth/logout',
        headers: { cookie: owner.cookie }
      });
      expect(logout.statusCode).toBe(200);
      const closed = new Promise<number>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('revoked command was not closed')), 5_000);
        connected.socket.once('close', (code) => {
          clearTimeout(timer);
          resolve(code);
        });
      });
      connected.socket.send(
        JSON.stringify({
          version: 1,
          kind: 'command',
          type: 'run.start',
          id: 'after-http-logout',
          scope: 'collaboration',
          collaborationId,
          sentAt: new Date().toISOString(),
          payload: { input: { text: 'must not execute' } }
        })
      );
      expect(await closed).toBe(1008);
      // The idle channel observes the same revocation through its background
      // re-check (interval 5s + check budget 5s, worst case).
      expect(await idleClosed).toBe(1008);
      expect(frames.some((frame) => frame.includes('after-http-logout'))).toBe(false);
      // Slice (b): the handle is no longer an opaque foreign id — it is the
      // owner's own translated Session, so a fresh session of the SAME owner
      // resolves it honestly: an empty run list. The revoked command never
      // became a run, so there is nothing else the list could show.
      const newCookie = await loginCookie(h.server, owner.email, AUTHZ_PASSWORD);
      const runs = await h.server.inject({
        url: `/api/v1/collaborations/${collaborationId}/runs`,
        headers: { cookie: newCookie }
      });
      expect(runs.statusCode, runs.body).toBe(200);
      expect(runs.json().runs).toEqual([]);
    }
  );
});

// US11 slice (a) retired the REST participant-matrix cases from the no-DB
// lane: the v1 collaboration family resolves through the session-backed
// compat layer, which needs the database. The REST matrix pins live in
// tests/api-collaborations.pg.test.ts (identity-backed lane); the WS runtime
// channel re-pins its slice of the matrix (NOT_PARTICIPANT, ROLE_FORBIDDEN)
// and the logout-revocation wiring in the database-backed describe above.
