import { afterEach, describe, expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';

/**
 * Legacy /api/self/v1 collaboration read models, US11 slice (a) no-database
 * profile: the surface resolves through the session-backed compat layer, and
 * without a database there is no compat — so every route degrades honestly
 * with the bounded 503 (never a fabricated translation, never an in-memory
 * collaboration aggregate). With identity active the session gate still runs
 * FIRST: anonymous stays 401, and an authenticated session gets the honest
 * 503. The view-shape fidelity lives in the PG suite
 * (api-collaboration-legacy.pg.test.ts) where the compat can be composed.
 *
 * WRITTEN, NOT RUN — executed in the unified verification phase (US14).
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const SURFACE_PATHS = [
  '/api/self/v1/collaborations',
  '/api/self/v1/collaborators',
  '/api/self/v1/collaboration-threads',
  '/api/self/v1/collaboration-messages',
  '/api/self/v1/collaboration-events',
  '/api/self/v1/collaboration-runs',
  '/api/self/v1/collaboration-state',
  '/api/self/v1/collaboration-run'
];

const WRITE_PATHS = [
  { method: 'POST' as const, url: '/api/self/v1/collaborations/rename' },
  { method: 'POST' as const, url: '/api/self/v1/collaborators' },
  { method: 'POST' as const, url: '/api/self/v1/collaborators/join' },
  { method: 'POST' as const, url: '/api/self/v1/collaborators/remove' }
];

describe('legacy collaboration REST (no database): honest bounded degradation', () => {
  it('serves the bounded 503 on every read path — never a fabricated view', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    for (const path of SURFACE_PATHS) {
      const response = await built.app.inject({
        url: path,
        ...(path === '/api/self/v1/collaborations' ? {} : { query: { collaborationId: 'x' } })
      });
      // Paths that require collaborationId still reach the handler because
      // the compat check precedes request-shape validation (surface first).
      expect(response.statusCode, path).toBe(503);
      expect(response.json().error.code, path).toBe('collaboration_surface_unavailable');
    }
  });

  it('refuses the membership writes with the same bounded 503', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    for (const write of WRITE_PATHS) {
      const response = await built.app.inject({
        method: write.method,
        url: write.url,
        payload: { collaborationId: 'x' }
      });
      expect(response.statusCode, write.url).toBe(503);
      expect(response.json().error.code, write.url).toBe('collaboration_surface_unavailable');
    }
  });

  it('keeps the session gate first once identity is active', async () => {
    const identity = new IdentityService({
      store: new InMemoryIdentityStore(),
      tenantId: 'local',
      sessionTtlMs: 8 * 3_600_000,
      rememberMeTtlMs: 30 * 86_400_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
    });
    await identity.createUser({
      email: 'legacy@example.com',
      displayName: 'Legacy User',
      password: 'legacy-password-1'
    });
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }), {
      identity
    });
    cleanup.push(() => built.app.close());

    // Anonymous: the guard's 401 precedes the surface refusal.
    const anonymous = await built.app.inject({ url: '/api/self/v1/collaborations' });
    expect(anonymous.statusCode).toBe(401);

    // Authenticated but no database: the honest 503 (the request passed the
    // gate and reached the handler — the compat itself is what is missing).
    const login = await built.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'legacy@example.com', password: 'legacy-password-1' }
    });
    expect(login.statusCode).toBe(200);
    const header = login.headers['set-cookie'];
    const cookie = (Array.isArray(header) ? header[0]! : (header as string)).split(';')[0]!;
    const authenticated = await built.app.inject({
      url: '/api/self/v1/collaborations',
      headers: { cookie }
    });
    expect(authenticated.statusCode).toBe(503);
    expect(authenticated.json().error.code).toBe('collaboration_surface_unavailable');
  });
});
