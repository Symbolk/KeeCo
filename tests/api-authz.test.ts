import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import WebSocket from 'ws';
import { configSchema } from '@keeco/config';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';
import { CHANNEL_PROTOCOL, RUNTIME_PROTOCOL } from '../apps/api/src/collaboration-ws.js';

/**
 * Session enforcement for business surfaces (S2): once identity is active,
 * collaboration/run/import/model/monitor APIs and both legacy WebSocket
 * endpoints require a valid session cookie, and WS upgrades additionally
 * require a same-origin Origin header when one is sent. Without identity
 * (no database) the foundation stays in its documented trusted-local profile.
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

async function loginCookie(server: FastifyInstance): Promise<string> {
  const login = await server.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'guard@example.com', password: 'guard-password-1' }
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

    const cookie = await loginCookie(server);
    const allowed = await server.inject({ url: '/api/v1/collaborations', headers: { cookie } });
    expect(allowed.statusCode).toBe(200);

    const me = await server.inject({ url: '/api/center/v1/me', headers: { cookie } });
    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/collaborations',
      headers: { cookie },
      payload: { kind: 'task', purpose: 'general', title: 'Guarded', ownerId: me.json().id }
    });
    expect(created.statusCode).toBe(201);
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
    const response = await built.app.inject({ url: '/api/v1/collaborations' });
    expect(response.statusCode).toBe(200);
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

  it('revokes both established sockets through the actual HTTP logout and app wiring', async () => {
    const server = await appWithIdentity();
    const cookie = await loginCookie(server);
    const me = await server.inject({ url: '/api/center/v1/me', headers: { cookie } });
    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/collaborations',
      headers: { cookie },
      payload: { kind: 'task', purpose: 'general', title: 'Live revocation', ownerId: me.json().id }
    });
    expect(created.statusCode).toBe(201);
    const collaborationId = created.json().collaboration.collaborationId as string;
    await server.listen({ port: 0, host: '127.0.0.1' });
    const address = server.server.address();
    if (!address || typeof address === 'string') throw new Error('expected TCP listener');
    const base = `127.0.0.1:${address.port}`;
    const connected = await connect(`ws://${base}${RUNTIME_PATH}`, {
      cookie,
      origin: `http://${base}`
    });
    cleanup.push(async () => connected.socket.terminate());
    expect(connected.opened).toBe(true);
    const idle = await connect(
      `ws://${base}/api/self/v1/collaboration-channel?collaborationId=${collaborationId}`,
      { cookie, origin: `http://${base}` },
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
    const logout = await server.inject({
      method: 'POST',
      url: '/api/center/v1/auth/logout',
      headers: { cookie }
    });
    expect(logout.statusCode).toBe(200);
    const closed = new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('revoked command was not closed')), 2_000);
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
    expect(await idleClosed).toBe(1008);
    expect(frames.some((frame) => frame.includes('after-http-logout'))).toBe(false);
    const newCookie = await loginCookie(server);
    const runs = await server.inject({
      url: `/api/v1/collaborations/${collaborationId}/runs`,
      headers: { cookie: newCookie }
    });
    expect(runs.statusCode).toBe(200);
    expect(runs.json()).toEqual({ runs: [] });
  });

  it('binds declared human actors to the session user (actor binding)', async () => {
    const server = await appWithIdentity();
    const cookie = await loginCookie(server);
    const me = await server.inject({ url: '/api/center/v1/me', headers: { cookie } });
    const userId = me.json().id as string;

    // Create: ownerId must be the session user.
    const foreignCreate = await server.inject({
      method: 'POST',
      url: '/api/v1/collaborations',
      headers: { cookie },
      payload: { kind: 'task', purpose: 'general', title: 'Nope', ownerId: 'someone-else' }
    });
    expect(foreignCreate.statusCode).toBe(403);
    expect(foreignCreate.json().error.code).toBe('ACTOR_MISMATCH');

    const own = await server.inject({
      method: 'POST',
      url: '/api/v1/collaborations',
      headers: { cookie },
      payload: { kind: 'task', purpose: 'general', title: 'Mine', ownerId: userId }
    });
    expect(own.statusCode).toBe(201);
    const collaborationId = own.json().collaboration.collaborationId as string;

    // Messages: a session may only speak as itself (human), never as another
    // user and never as an agent/service principal.
    const asOther = await server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/messages`,
      headers: { cookie },
      payload: { type: 'text', authorType: 'human', authorId: 'someone-else', content: 'hi' }
    });
    expect(asOther.statusCode).toBe(403);
    const asAgent = await server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/messages`,
      headers: { cookie },
      payload: { type: 'text', authorType: 'agent', authorId: userId, content: 'hi' }
    });
    expect(asAgent.statusCode).toBe(403);
    const asSelf = await server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/messages`,
      headers: { cookie },
      payload: { type: 'text', authorType: 'human', authorId: userId, content: 'hello' }
    });
    expect(asSelf.statusCode, JSON.stringify(asSelf.json())).toBe(201);

    // Participant add: the actor must be the session user.
    const addByOther = await server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/participants`,
      headers: { cookie },
      payload: {
        principalType: 'agent',
        principalId: 'agent-1',
        role: 'contributor',
        scope: 'collaboration',
        actorType: 'human',
        actorId: 'someone-else'
      }
    });
    expect(addByOther.statusCode).toBe(403);
    const addBySelf = await server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/participants`,
      headers: { cookie },
      payload: {
        principalType: 'agent',
        principalId: 'agent-1',
        role: 'contributor',
        scope: 'collaboration',
        actorType: 'human',
        actorId: userId
      }
    });
    expect(addBySelf.statusCode, JSON.stringify(addBySelf.json())).toBe(201);

    // Unguarded (trusted-local, no identity) requests keep passing through.
    const open = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => open.app.close());
    const unguarded = await open.app.inject({
      method: 'POST',
      url: '/api/v1/collaborations',
      payload: { kind: 'task', purpose: 'general', title: 'Local', ownerId: 'whoever' }
    });
    expect(unguarded.statusCode).toBe(201);
  });
});

describe('role authorization (participant matrix)', () => {
  async function twoUserApp() {
    const identity = new IdentityService({
      store: new InMemoryIdentityStore(),
      tenantId: 'local',
      sessionTtlMs: 8 * 3_600_000,
      rememberMeTtlMs: 30 * 86_400_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
    });
    const owner = await identity.createUser({
      email: 'owner@example.com',
      displayName: 'Owner',
      password: 'owner-password-1'
    });
    const member = await identity.createUser({
      email: 'member@example.com',
      displayName: 'Member',
      password: 'member-password-1'
    });
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }), {
      identity
    });
    cleanup.push(() => built.app.close());
    const login = async (email: string, password: string) => {
      const response = await built.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email, password }
      });
      const header = response.headers['set-cookie'];
      return (Array.isArray(header) ? header[0]! : (header as string)).split(';')[0]!;
    };
    return {
      app: built.app,
      ownerId: owner.id,
      memberId: member.id,
      ownerCookie: await login('owner@example.com', 'owner-password-1'),
      memberCookie: await login('member@example.com', 'member-password-1')
    };
  }

  it('gates mutations by participant role; reads stay member-wide', async () => {
    const { app, ownerId, memberId, ownerCookie, memberCookie } = await twoUserApp();
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/collaborations',
      headers: { cookie: ownerCookie },
      payload: { kind: 'group', purpose: 'general', title: 'Roles', ownerId }
    });
    expect(created.statusCode).toBe(201);
    const cid = created.json().collaboration.collaborationId as string;

    // Non-participant: write denied, and the denial precedes any existence probe.
    const stranger = await app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${cid}/messages`,
      headers: { cookie: memberCookie },
      payload: { type: 'text', authorType: 'human', authorId: memberId, content: 'hi' }
    });
    expect(stranger.statusCode).toBe(403);
    expect(stranger.json().error.code).toBe('NOT_PARTICIPANT');

    // Owner adds member as observer (invited counts as membership until an
    // acceptance flow exists).
    const add = await app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${cid}/participants`,
      headers: { cookie: ownerCookie },
      payload: {
        principalType: 'human',
        principalId: memberId,
        role: 'observer',
        scope: 'collaboration',
        actorType: 'human',
        actorId: ownerId
      }
    });
    expect(add.statusCode, JSON.stringify(add.json())).toBe(201);

    // Observer may read but not write.
    const reads = await app.inject({
      url: `/api/v1/collaborations/${cid}/messages`,
      headers: { cookie: memberCookie }
    });
    expect(reads.statusCode).toBe(200);
    const observerPost = await app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${cid}/messages`,
      headers: { cookie: memberCookie },
      payload: { type: 'text', authorType: 'human', authorId: memberId, content: 'hi' }
    });
    expect(observerPost.statusCode).toBe(403);
    expect(observerPost.json().error.code).toBe('ROLE_FORBIDDEN');
    const observerRun = await app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${cid}/runs`,
      headers: { cookie: memberCookie },
      payload: { requestKey: 'observer-key-1', prompt: 'do something' }
    });
    expect(observerRun.statusCode).toBe(403);

    // Observer may not add participants either.
    const observerAdd = await app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${cid}/participants`,
      headers: { cookie: memberCookie },
      payload: {
        principalType: 'agent',
        principalId: 'agent-x',
        role: 'contributor',
        scope: 'task',
        actorType: 'human',
        actorId: memberId,
        reason: 'try'
      }
    });
    expect(observerAdd.statusCode).toBe(403);
  });

  it('contributor posts and runs but cannot withdraw or add participants', async () => {
    const { app, ownerId, memberId, ownerCookie, memberCookie } = await twoUserApp();
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/collaborations',
      headers: { cookie: ownerCookie },
      payload: { kind: 'group', purpose: 'general', title: 'Contributor', ownerId }
    });
    const cid = created.json().collaboration.collaborationId as string;
    await app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${cid}/participants`,
      headers: { cookie: ownerCookie },
      payload: {
        principalType: 'human',
        principalId: memberId,
        role: 'contributor',
        scope: 'collaboration',
        actorType: 'human',
        actorId: ownerId
      }
    });

    const post = await app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${cid}/messages`,
      headers: { cookie: memberCookie },
      payload: { type: 'text', authorType: 'human', authorId: memberId, content: 'working on it' }
    });
    expect(post.statusCode, JSON.stringify(post.json())).toBe(201);
    const messageId = post.json().message.messageId as string;

    const run = await app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${cid}/runs`,
      headers: { cookie: memberCookie },
      payload: { requestKey: 'contributor-key-1', prompt: 'run this' }
    });
    expect(run.statusCode, JSON.stringify(run.json())).toBe(202);

    // Withdraw is owner/coordinator only — even for one's own message.
    const withdraw = await app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${cid}/messages/${messageId}/withdraw`,
      headers: { cookie: memberCookie }
    });
    expect(withdraw.statusCode).toBe(403);
    expect(withdraw.json().error.code).toBe('ROLE_FORBIDDEN');
    const ownerWithdraw = await app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${cid}/messages/${messageId}/withdraw`,
      headers: { cookie: ownerCookie }
    });
    expect(ownerWithdraw.statusCode, JSON.stringify(ownerWithdraw.json())).toBe(200);
  });

  it('gates legacy WS runtime commands by the same matrix', async () => {
    const { app, ownerId, memberId, ownerCookie, memberCookie } = await twoUserApp();
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/collaborations',
      headers: { cookie: ownerCookie },
      payload: { kind: 'group', purpose: 'general', title: 'WS roles', ownerId }
    });
    const cid = created.json().collaboration.collaborationId as string;
    await app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${cid}/participants`,
      headers: { cookie: ownerCookie },
      payload: {
        principalType: 'human',
        principalId: memberId,
        role: 'observer',
        scope: 'collaboration',
        actorType: 'human',
        actorId: ownerId
      }
    });

    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const base = `127.0.0.1:${port}`;

    const sendRunStart = (cookie: string) =>
      new Promise<Record<string, unknown>>((resolvePromise, reject) => {
        const socket = new WebSocket(`ws://${base}${RUNTIME_PATH}`, [RUNTIME_PROTOCOL], {
          headers: { cookie, origin: `http://${base}` }
        });
        socket.on('open', () => {
          socket.send(
            JSON.stringify({
              version: 1,
              kind: 'command',
              type: 'run.start',
              id: 'cmd_role_1',
              scope: 'collaboration',
              collaborationId: cid,
              sentAt: new Date().toISOString(),
              payload: { input: { text: 'hello run' }, requestKey: `ws-${Date.now()}` }
            })
          );
        });
        socket.on('message', (raw) => {
          const frame = JSON.parse(String(raw)) as Record<string, unknown>;
          if (frame['kind'] === 'event' && frame['type'] === 'connection.ready') return;
          if (
            (frame['kind'] === 'ack' || frame['kind'] === 'error') &&
            frame['correlationId'] === 'cmd_role_1'
          ) {
            socket.close();
            resolvePromise(frame);
          }
        });
        socket.on('error', reject);
        setTimeout(() => reject(new Error('timeout')), 5000);
      });

    // Observer over WS: run.start rejected with forbidden.
    const denied = await sendRunStart(memberCookie);
    expect(denied['kind']).toBe('error');
    expect((denied['payload'] as { code: string }).code).toBe('forbidden');

    // Owner over WS: accepted.
    const allowed = await sendRunStart(ownerCookie);
    expect(allowed['kind']).toBe('ack');
  });
});
