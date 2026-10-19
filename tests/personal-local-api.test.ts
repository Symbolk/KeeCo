import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SqliteDatabase } from '@keeco/storage/local';
import { SqliteSessionAdmission, SqliteSessionStore } from '@keeco/session';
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
const TOKEN = 'tok-live-0123456789abcdef';
const TENANT = 'tenant-local';

const principalOf = (accountId: string) => ({
  authentication: {
    kind: 'account-session' as const,
    accountId,
    sessionId: `ses-${accountId}`
  },
  email: 'local@example.test',
  displayName: 'Local',
  session: {
    id: `ses-${accountId}`,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    rememberMe: false,
    ip: null,
    userAgent: null
  }
});

describe('personal-local HTTP base', () => {
  let directory: string;
  let database: SqliteDatabase;
  let app: FastifyInstance;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'keeco-local-api-'));
    database = await SqliteDatabase.open(join(directory, 'data', 'keeco.sqlite3'));
    // The production A1 wiring: honest no-ledger ports over the real SQLite
    // adapters, so the refusal under test is the one users will see.
    const runPorts = unavailableSessionRunPorts();
    const store = new SqliteSessionStore(database, runPorts.binding);
    await store.initialize();
    const admission = new SqliteSessionAdmission(database, runPorts.admission);

    const accounts = {
      localDefault: async () => ({
        login: { token: TOKEN, principal: principalOf('acc-1') },
        tenantId: TENANT
      }),
      resolve: async (token: string) => (token === TOKEN ? principalOf('acc-1') : null)
    };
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
      loggingLevel: 'silent',
      host: HOST,
      origin: ORIGIN,
      cookie: { name: COOKIE, secure: false },
      status,
      accounts,
      resolveActor: async () => ({ tenantId: TENANT, userId: 'user-1' })
    });
    mountLocalSessionRoutes(app, { store, admission, workspaceId: 'ws-1' });
    await app.ready();
  });

  afterAll(async () => {
    await app?.close().catch(() => undefined);
    await database?.close().catch(() => undefined);
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it('publishes the auth mode and the honest capability projection', async () => {
    const mode = await app.inject({
      method: 'GET',
      url: '/api/public/v1/auth-mode',
      headers: { host: HOST }
    });
    expect(mode.statusCode).toBe(200);
    expect(mode.json()).toEqual({ mode: 'local-default' });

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

  it('bootstraps the default account, sets the cookie, and gates business routes on it', async () => {
    const bootstrap = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/local-default',
      headers: { host: HOST, origin: ORIGIN, 'x-keeco-local-bootstrap': '1' }
    });
    expect(bootstrap.statusCode).toBe(200);
    expect(bootstrap.json()).toEqual({ accountId: 'acc-1' });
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
