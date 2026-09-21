import { describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { configSchema } from '@keeco/config';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';

/**
 * E01 round-4 defect 1 at the API edge: an authenticated deployment without a
 * model authority (no database catalog) REFUSES every run submission — the
 * echo adapter stays the trusted-local stand-in and never degrades into the
 * authenticated execution path. In-memory identity store, no PG; the refusal
 * must leave zero ledger rows.
 */

async function appWithIdentityNoCatalog(): Promise<FastifyInstance> {
  const identity = new IdentityService({
    store: new InMemoryIdentityStore(),
    tenantId: 'local',
    sessionTtlMs: 8 * 3_600_000,
    rememberMeTtlMs: 30 * 86_400_000,
    throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
  });
  await identity.createUser({
    email: 'gate@example.com',
    displayName: 'Gate User',
    password: 'gate-password-1'
  });
  const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }), {
    identity
  });
  return built.app;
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

describe('authenticated runs refuse without a model authority (round-4 defect 1, in-memory identity)', () => {
  it('POST /api/v1/runs → 503 RUN_REFUSED (missing_service); nothing reaches the ledger', async () => {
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
      expect(listed.statusCode).toBe(200);
      expect(listed.json().runs).toEqual([]);
    } finally {
      await server.close();
    }
  });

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
