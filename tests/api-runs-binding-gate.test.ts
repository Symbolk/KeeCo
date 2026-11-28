import { PgRunStore } from '@keeco/agent-runtime';
import { newEntityId } from '@keeco/ids';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { configSchema } from '@keeco/config';
import { existsSync } from 'node:fs';
import { accountWorld } from './helpers/account-world.js';
import { buildApp } from '../apps/api/src/app.js';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function appWithIdentityNoCatalog(): Promise<FastifyInstance> {
  const { app } = await accountWorld(cleanup, 'run_gate');
  const registered = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: { email: 'gate@example.com', password: 'gate-password-1' }
  });
  expect(registered.statusCode, registered.body).toBe(201);
  return app;
}

async function loginCookie(server: FastifyInstance): Promise<string> {
  const login = await server.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'gate@example.com', password: 'gate-password-1' }
  });
  expect(login.statusCode).toBe(200);
  const header = login.headers['set-cookie'];
  if (!header) throw new Error('login set no session cookie');
  const value = Array.isArray(header) ? header[0]! : header;
  return value.split(';')[0]!;
}

describe('authenticated runs refuse without a model authority (account authentication)', () => {
  it.skipIf(!existsSync('.local/test-database.yaml'))(
    'POST /api/v1/runs → 503 RUN_REFUSED (missing_service); nothing reaches the ledger',
    async () => {
      const server = await appWithIdentityNoCatalog();
      try {
        const cookie = await loginCookie(server);
        const refused = await server.inject({
          method: 'POST',
          url: '/api/v1/runs',
          headers: { cookie },
          payload: { idempotencyKey: 'gate-refused-0001', prompt: 'hello' }
        });
        expect(refused.statusCode).toBe(503);
        const body = refused.json();
        expect(body.error.code).toBe('RUN_REFUSED');
        expect(body.error.message).toContain('missing_service');
        expect(body.error.message).toContain('model authority unavailable');
        // Zero runs persisted: the refusal precedes any ledger write.
        const listed = await server.inject({ url: '/api/v1/runs', headers: { cookie } });
        expect(listed.statusCode, listed.body).toBe(200);
        expect(listed.json().runs).toEqual([]);
      } finally {
        await server.close();
      }
    },
    60_000
  );

  it.skipIf(!existsSync('.local/test-database.yaml'))(
    'lists only the authenticated owner across cursor pagination',
    async () => {
      const { app, pool, config } = await accountWorld(cleanup, 'run_list_owner');
      const registration = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: { email: 'gate@example.com', password: 'gate-password-1' }
      });
      expect(registration.statusCode, registration.body).toBe(201);
      const cookie = await loginCookie(app);
      const me = (await app.inject({ url: '/api/v1/me', headers: { cookie } })).json();
      const store = new PgRunStore(pool);
      const own: string[] = [];
      const start = Date.now();
      for (let index = 0; index < 3; index++) {
        const owner = index === 1 ? newEntityId() : me.id;
        const runId = newEntityId();
        const submitted = await store.submitRun({
          tenantId: me.tenantId,
          workspaceId: config.runtime.workspaceId,
          runId,
          taskId: newEntityId(),
          authority: config.runtime.authority,
          idempotencyKey: `owner-page-${index}`,
          idempotencyDigest: `digest-${index}`,
          prompt: 'Owned execution',
          tools: [],
          budget: { maxCalls: 4, maxAttemptsPerCall: 2, runDeadlineMs: 300000 },
          binding: null,
          history: null,
          principal: {
            tenantId: me.tenantId,
            workspaceId: config.runtime.workspaceId,
            subject: { kind: 'user', id: owner },
            source: 'http-session',
            delegatedBy: null
          },
          now: new Date(start + index)
        });
        expect(submitted.outcome).toBe('created');
        if (index !== 1) own.push(runId);
      }
      const listed = await app.inject({ url: '/api/v1/runs', headers: { cookie } });
      expect(listed.statusCode, listed.body).toBe(200);
      expect(listed.json().runs.map((run: { runId: string }) => run.runId)).toEqual(own);
      const first = await app.inject({ url: '/api/v1/runs?limit=1', headers: { cookie } });
      const row = first.json().runs[0];
      const next = await app.inject({
        url: `/api/v1/runs?limit=1&afterRunId=${row.runId}&afterCreatedAt=${encodeURIComponent(row.createdAt)}`,
        headers: { cookie }
      });
      expect(next.statusCode, next.body).toBe(200);
      expect(next.json().runs.map((run: { runId: string }) => run.runId)).toEqual([own[1]]);
    },
    60_000
  );

  it('keeps the trusted-local profile binding-free without identity (documented, not a downgrade path)', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    try {
      const submitted = await built.app.inject({
        method: 'POST',
        url: '/api/v1/runs',
        payload: { idempotencyKey: 'gate-local-0001', prompt: 'hello' }
      });
      // Trusted-local: no identity → no execution binding gate; the run is
      // accepted and executes on the local echo/dev profile.
      expect([202, 200]).toContain(submitted.statusCode);
      expect(submitted.json().outcome).toBe('created');
    } finally {
      await built.app.close();
    }
  });
});
