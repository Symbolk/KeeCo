import { allowedSessionApplication } from './helpers/session-application.js';
import { LocalBootstrapProofs } from '../apps/api/src/local-host-auth.js';
import { Context } from '@keeco/cordis';
import { openTestLocalOwner } from './helpers/local-owner.js';
import { ArtifactService, InMemoryArtifactMetaStore, InMemoryBlobStore } from '@keeco/artifacts';
import { SqliteStandardPluginStore, StandardPluginService } from '@keeco/plugin-platform';
import { SessionCommandPlugins } from '../apps/api/src/session-command-plugins.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SqliteDatabase } from '@keeco/storage/local';
import { newEntityId } from '@keeco/ids';
import { SessionContextService, SqliteSessionAdmission, SqliteSessionStore } from '@keeco/session';
import { unavailableSessionRunPorts } from '@keeco/plugins';
import type { LocalRuntimeStatus } from '@keeco/contracts';
import { createLocalHttpApp, mountLocalSessionRoutes } from '../apps/api/src/app-core.js';
import type { FastifyInstance } from 'fastify';

/**
 * Personal-local HTTP base (app-core, interfaces.md §7) — sources only, never
 * executed during development (write-only until A05's unified isolated
 * verification). Fastify inject against a fresh OS-temp SQLite database with
 * the A1 honest run ports: the local-default boundary, the capability
 * projection, the session-cookie gate, and the invariant that a host without
 * a run ledger NEVER reports an accepted submission.
 */

const HOST = '127.0.0.1';
const ORIGIN = `http://${HOST}`;
const COOKIE = 'keeco_session';
let TOKEN: string;
let TENANT: string;
let USER: string;
let OWNER: string;

describe('personal-local HTTP base', () => {
  let directory: string;
  let database: SqliteDatabase;
  let app: FastifyInstance;
  let store: SqliteSessionStore;
  const automaticRequests: Array<{ modelId: string; userId: string; sessionId: string }> = [];

  const bootstrapProofs = new LocalBootstrapProofs();
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'keeco-local-api-'));
    database = await SqliteDatabase.open(join(directory, 'data', 'keeco.sqlite3'));
    // The production A1 wiring: honest no-ledger ports over the real SQLite
    // adapters, so the refusal under test is the one users will see.
    const runPorts = unavailableSessionRunPorts();
    store = new SqliteSessionStore(database, runPorts.binding);
    await store.initialize();
    const admission = new SqliteSessionAdmission(database, runPorts.admission);

    const owners = await openTestLocalOwner(database);
    const boot = await owners.bootstrap({ ip: null, userAgent: null });
    TOKEN = boot.token;
    TENANT = boot.owner.tenantId;
    USER = boot.owner.userId;
    OWNER = boot.owner.ownerId;
    const status = (): LocalRuntimeStatus => ({
      mode: 'personal-local',
      stage: 'data',
      capabilities: [
        { domain: 'identity', state: 'available' },
        { domain: 'sessions', state: 'available' },
        { domain: 'execution', state: 'unavailable', reason: 'execution_service_conflict' }
      ]
    });

    app = createLocalHttpApp({
      bootstrapProofs,
      loggingLevel: 'silent',
      host: HOST,
      origin: ORIGIN,
      cookie: { name: COOKIE, secure: false },
      status,
      owners,
      resolveActor: () => owners.current()
    });
    const context = new SessionContextService({
      store,
      admission,
      runs: { getRun: async () => null }
    });
    const commandRoot = new Context();
    const commandPlugins = new SessionCommandPlugins(commandRoot);
    commandPlugins.setService(
      new StandardPluginService(await SqliteStandardPluginStore.open(database), {
        artifacts: new ArtifactService(new InMemoryArtifactMetaStore(), new InMemoryBlobStore()),
        authority: { authorize: async () => true },
        owners: { 'session-command': commandPlugins }
      })
    );
    app.addHook('onClose', () => commandRoot.fiber.dispose());
    mountLocalSessionRoutes(app, {
      application: allowedSessionApplication,
      commandPlugins,
      store,
      admission,
      context,
      workspaceId: 'ws-1',
      compactAutomatically: async (input) => {
        automaticRequests.push(input);
        return { status: 'unchanged' };
      }
    });
    await app.ready();
  });

  afterAll(async () => {
    await app?.close().catch(() => undefined);
    await database?.close().catch(() => undefined);
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it('authorizes the browser on the host origin and still requires its proof', async () => {
    // Use actual sockets: revocation closes authenticated browser connections.
    const address = await app.listen({ host: HOST, port: 0 });
    const request = (options: { method: string; url: string; headers: Record<string, string> }) =>
      new Promise<{
        statusCode: number;
        headers: IncomingHttpHeaders;
        body: string;
        json: () => Record<string, string>;
      }>((resolve, reject) => {
        const req = httpRequest(
          new URL(options.url, address),
          { method: options.method, headers: options.headers, agent: false },
          (response) => {
            let body = '';
            response.setEncoding('utf8');
            response.on('data', (chunk) => {
              body += chunk;
            });
            response.on('end', () =>
              resolve({
                statusCode: response.statusCode!,
                headers: response.headers,
                body,
                json: () => JSON.parse(body)
              })
            );
          }
        );
        req.on('error', reject);
        req.end();
      });
    const authorization = await request({
      method: 'POST',
      url: '/api/v1/auth/browser/authorize',
      headers: {
        host: HOST,
        origin: ORIGIN,
        'x-keeco-local-proof': bootstrapProofs.issue('authorize-browser')
      }
    });
    expect(authorization.statusCode).toBe(200);
    const exchange = await request({
      method: 'POST',
      url: '/api/v1/auth/browser/exchange',
      headers: {
        host: HOST,
        origin: ORIGIN,
        'x-keeco-browser-ticket': authorization.json().ticket!
      }
    });
    expect(exchange.statusCode).toBe(200);
    const cookie = String(exchange.headers['set-cookie']).split(';')[0]!;
    const headers = { host: HOST, origin: ORIGIN, cookie };
    const sessions = (proof?: string) =>
      request({
        method: 'GET',
        url: '/api/v1/sessions',
        headers: { ...headers, ...(proof ? { 'x-keeco-browser-proof': proof } : {}) }
      });
    expect((await sessions()).statusCode).toBe(401);
    const proof = exchange.json().proof as string;
    const authorized = await sessions(proof);
    expect(authorized.statusCode).toBe(200);
    const revoke = await request({
      method: 'POST',
      url: '/api/v1/auth/browser/revoke',
      headers: {
        host: HOST,
        origin: ORIGIN,
        'x-keeco-local-proof': bootstrapProofs.issue('revoke-browser')
      }
    });
    expect(revoke.statusCode, revoke.body).toBe(204);
    expect((await sessions(proof)).statusCode).toBe(401);
    const desktop = await request({
      method: 'GET',
      url: '/api/v1/sessions',
      headers: { host: HOST, cookie: `${COOKIE}=${TOKEN}` }
    });
    expect(desktop.statusCode).toBe(200);
  });

  it('replaces unspent browser tickets and denies expired tickets without setting a cookie', async () => {
    const authorize = async () => {
      const result = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/browser/authorize',
        headers: {
          host: HOST,
          origin: ORIGIN,
          'x-keeco-local-proof': bootstrapProofs.issue('authorize-browser')
        }
      });
      expect(result.statusCode).toBe(200);
      return result.json().ticket as string;
    };
    const exchange = (ticket: string) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/browser/exchange',
        headers: {
          host: HOST,
          origin: ORIGIN,
          'x-keeco-browser-ticket': ticket
        }
      });
    for (const purpose of ['desktop-session', 'revoke-browser'] as const) {
      const denied = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/browser/authorize',
        headers: {
          host: HOST,
          origin: ORIGIN,
          'x-keeco-local-proof': bootstrapProofs.issue(purpose)
        }
      });
      expect(denied.statusCode).toBe(403);
    }
    const first = await authorize();
    const second = await authorize();
    const replaced = await exchange(first);
    expect(replaced.statusCode).toBe(403);
    expect(replaced.headers['set-cookie']).toBeUndefined();
    const later = Date.now() + 90_001;
    const now = vi.spyOn(Date, 'now').mockReturnValue(later);
    try {
      const expired = await exchange(second);
      expect(expired.statusCode).toBe(403);
      expect(expired.headers['set-cookie']).toBeUndefined();
    } finally {
      now.mockRestore();
    }
  });

  it('mounts context compaction over SQLite, retains history and rejects unauthorized or stale ranges', async () => {
    const scope = { tenantId: TENANT };
    const sessionId = newEntityId();
    await store.createSession({
      ...scope,
      sessionId,
      workspaceId: 'ws-1',
      ownerType: 'human',
      ownerId: USER,
      title: '临时会话',
      now: new Date()
    });
    const sourceId = newEntityId();
    await store.appendEvents(scope, sessionId, [
      {
        eventId: sourceId,
        type: 'agent.message.committed',
        actor: { type: 'service', id: 'test' },
        source: { kind: 'test', id: sourceId, eventId: sourceId },
        payload: { text: '需要保留的原始消息' },
        occurredAt: new Date()
      }
    ]);
    const throughSeq = await store.eventHead(scope, sessionId);
    const headers = { host: HOST, origin: ORIGIN, cookie: `${COOKIE}=${TOKEN}` };
    const response = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/context/compact`,
      headers,
      payload: { throughSeq, summaryText: '已确认的要点' }
    });
    expect(response.statusCode).toBe(200);
    const events = (await store.listEvents(scope, sessionId, { afterSeq: -1, limit: 100 })).events;
    expect(events.some((event) => event.eventId === sourceId)).toBe(true);
    expect(events.find((event) => event.type === 'context.compacted')?.payload).toMatchObject({
      summary: '已确认的要点',
      throughSeq
    });
    const stale = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/context/compact`,
      headers,
      payload: { throughSeq: throughSeq + 100, summaryText: '无效范围' }
    });
    expect(stale.statusCode).toBe(400);
    const otherSession = newEntityId();
    await store.createSession({
      ...scope,
      sessionId: otherSession,
      workspaceId: 'ws-1',
      ownerType: 'human',
      ownerId: 'another-owner',
      title: '另一会话',
      now: new Date()
    });
    const forbidden = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${otherSession}/context/compact`,
      headers,
      payload: { throughSeq: 0, summaryText: '不应写入' }
    });
    expect([403, 404]).toContain(forbidden.statusCode);
  });

  it('exposes the mounted standard command catalog only to authenticated callers', async () => {
    const url = '/api/v1/session-commands/standard';
    expect((await app.inject({ method: 'GET', url, headers: { host: HOST } })).statusCode).toBe(
      401
    );
    const response = await app.inject({
      method: 'GET',
      url,
      headers: { host: HOST, cookie: `${COOKIE}=${TOKEN}` }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().commands.map((command: { command: string }) => command.command)).toEqual(
      ['/ask', '/plan', '/execute', '/goal', '/compact', '/permission']
    );
    expect(response.json().commands[0].action).toEqual({ type: 'task-mode', mode: 'ask' });
  });

  it('routes authenticated automatic compaction by selected model and refuses client-supplied summaries', async () => {
    const sessionId = newEntityId();
    await store.createSession({
      tenantId: TENANT,
      sessionId,
      workspaceId: 'ws-1',
      ownerType: 'human',
      ownerId: USER,
      title: '摘要验收',
      now: new Date()
    });
    const headers = { host: HOST, origin: ORIGIN, cookie: `${COOKIE}=${TOKEN}` };
    const result = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/context/compact/automatic`,
      headers,
      payload: { modelId: 'selected' }
    });
    expect(result.statusCode).toBe(200);
    expect(result.json()).toEqual({ status: 'unchanged' });
    expect(automaticRequests).toEqual([
      expect.objectContaining({ modelId: 'selected', userId: USER, sessionId })
    ]);
    const rejected = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/context/compact/automatic`,
      headers,
      payload: { modelId: 'selected', summaryText: '不接受客户端摘要' }
    });
    expect(rejected.statusCode).toBe(400);
    expect(automaticRequests).toHaveLength(1);
  });

  it('publishes the auth mode and the honest capability projection', async () => {
    const mode = await app.inject({
      method: 'GET',
      url: '/api/public/v1/auth-mode',
      headers: { host: HOST }
    });
    expect(mode.statusCode).toBe(200);
    expect(mode.json()).toEqual({ mode: 'local-host' });

    const status = await app.inject({
      method: 'GET',
      url: '/api/v1/system/local-runtime',
      headers: { host: HOST }
    });
    expect(status.statusCode).toBe(200);
    const body = status.json() as LocalRuntimeStatus;
    expect(body.mode).toBe('personal-local');
    const execution = body.capabilities.find((capability) => capability.domain === 'execution');
    expect(execution?.state).toBe('unavailable');
    expect(execution?.reason).toBe('execution_service_conflict');
  });

  it('rejects the local-default bootstrap outside its origin contract', async () => {
    const forged = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/local-default',
      headers: { host: HOST, origin: 'https://evil.example' }
    });
    expect(forged.statusCode).toBe(403);
  });

  it('bootstraps the host owner, sets the cookie, and gates business routes on it', async () => {
    const bootstrap = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/local-default',
      headers: {
        host: HOST,
        origin: ORIGIN,
        'x-keeco-local-bootstrap': '1',
        'x-keeco-local-proof': bootstrapProofs.issue()
      }
    });
    expect(bootstrap.statusCode).toBe(200);
    expect(bootstrap.json()).toMatchObject({ kind: 'local-owner', ownerId: OWNER });
    expect(bootstrap.json()).not.toHaveProperty('accountId');
    expect(String(bootstrap.headers['set-cookie'])).toContain(COOKIE);

    const anonymous = await app.inject({
      method: 'GET',
      url: '/api/v1/sessions',
      headers: { host: HOST }
    });
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.json().error.code).toBe('AUTHENTICATION_REQUIRED');

    const dead = await app.inject({
      method: 'GET',
      url: '/api/v1/sessions',
      headers: { host: HOST, cookie: `${COOKIE}=tok-dead-0000000000000000` }
    });
    expect(dead.statusCode).toBe(401);

    const listed = await app.inject({
      method: 'GET',
      url: '/api/v1/sessions',
      headers: { host: HOST, cookie: `${COOKIE}=${TOKEN}` }
    });
    expect(listed.statusCode).toBe(200);
  });

  it('persists drafts but never accepts a submission without an execution service', async () => {
    const draft = await app.inject({
      method: 'POST',
      url: '/api/v1/session-drafts',
      headers: { host: HOST, cookie: `${COOKIE}=${TOKEN}` }
    });
    expect(draft.statusCode).toBe(201);
    const { submissionToken } = draft.json() as { submissionToken: string };
    expect(submissionToken.length).toBeGreaterThanOrEqual(16);

    const submission = await app.inject({
      method: 'POST',
      url: '/api/v1/session-inputs',
      headers: { host: HOST, cookie: `${COOKIE}=${TOKEN}` },
      payload: { submissionToken, kind: 'advance', text: 'hello local host' }
    });
    // The frozen A1 invariant: a host with no run ledger may draft, but must
    // never answer status:'accepted' — the refusal is structured, not faked.
    const acceptedShape = submission.statusCode === 200 || submission.statusCode === 202;
    expect(acceptedShape || submission.json().status === 'accepted').toBe(false);

    // The draft survives the refusal: the token still resolves afterwards.
    const status = await app.inject({
      method: 'GET',
      url: `/api/v1/session-submissions/${submissionToken}`,
      headers: { host: HOST, cookie: `${COOKIE}=${TOKEN}` }
    });
    expect(status.statusCode).toBe(200);
    expect(status.json().status).not.toBe('not_found');
  });
});
