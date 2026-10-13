import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import {
  IdentityService,
  InMemoryIdentityStore,
  LoginThrottle,
  PgIdentityStore,
  PgRoleDirectoryStore,
  REGISTRATION_ERRORS
} from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';

/**
 * D8 self-service registration (target design): the default ToC posture.
 * Endpoint-level coverage runs on the in-memory store (no-database profile);
 * the atomicity, directory-sync and login-resolution invariants run against
 * real PostgreSQL.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

function makeIdentity(store: InMemoryIdentityStore | PgIdentityStore): IdentityService {
  return new IdentityService({
    store,
    tenantId: 'local',
    sessionTtlMs: 8 * 3_600_000,
    rememberMeTtlMs: 30 * 86_400_000,
    throttle: new LoginThrottle({ maxAttempts: 3, lockoutMs: 900_000 })
  });
}

async function appWithIdentity(identity: IdentityService): Promise<FastifyInstance> {
  const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }), { identity });
  cleanup.push(() => built.app.close());
  return built.app;
}

function sessionCookie(response: { headers: Record<string, unknown> }): string {
  const header = response.headers['set-cookie'];
  const value = Array.isArray(header) ? header[0] : header;
  expect(typeof value).toBe('string');
  return value as string;
}

describe('self-service registration endpoint (in-memory)', () => {
  it('registers and lands directly: 201, session cookie, tenant_admin candidate', async () => {
    const server = await appWithIdentity(makeIdentity(new InMemoryIdentityStore()));
    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'New@Example.com', password: 'register-password-1' }
    });
    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body.activeSurface).toBe('app');
    expect(body.requiresSelection).toBe(false);
    expect(body.tenantId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect(body.candidates).toEqual([
      { tenantId: body.tenantId, tenantName: body.tenantId, role: 'tenant_admin', surface: 'app' }
    ]);
    // The session must be live immediately — register and land.
    const cookie = sessionCookie(response);
    expect(cookie).toContain('HttpOnly');
    const me = await server.inject({ url: '/api/v1/me', headers: { cookie } });
    expect(me.statusCode).toBe(200);
    expect(me.json().email).toBe('new@example.com');
    expect(me.json().roles).toEqual(['tenant_admin']);
  });

  it('answers 409 for a duplicate personal email and 400 for invalid shapes', async () => {
    const server = await appWithIdentity(makeIdentity(new InMemoryIdentityStore()));
    const first = await server.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'dup@example.com', password: 'register-password-1' }
    });
    expect(first.statusCode).toBe(201);
    const duplicate = await server.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'DUP@example.com', password: 'register-password-2' }
    });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().code).toBe(REGISTRATION_ERRORS.emailAlreadyRegistered);

    const missingPassword = await server.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'x@example.com' }
    });
    expect(missingPassword.statusCode).toBe(400);
    const badEmail = await server.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'not-an-email', password: 'register-password-1' }
    });
    expect(badEmail.statusCode).toBe(400);
  });

  it('resolves a personal account at login through the email fallback', async () => {
    const identity = makeIdentity(new InMemoryIdentityStore());
    const server = await appWithIdentity(identity);
    const registered = await server.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'persona@example.com', password: 'register-password-1' }
    });
    expect(registered.statusCode).toBe(201);
    const personalTenantId = registered.json().tenantId as string;

    const login = await server.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'persona@example.com', password: 'register-password-1' }
    });
    expect(login.statusCode).toBe(200);
    expect(login.json().tenantId).toBe(personalTenantId);
    expect(login.json().candidates[0].role).toBe('tenant_admin');
  });
});

describePg('self-service registration (PostgreSQL)', () => {
  async function makePgWorld(): Promise<{ pool: Pool; store: PgIdentityStore }> {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const schema = `identity_register_${randomBytes(8).toString('hex')}`;
    const pool = createPool({ ...fileConfig.database, schema }, () => {});
    cleanup.push(async () => {
      try {
        await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      } finally {
        await pool.end();
      }
    });
    await migrate(pool, resolve('migrations'), schema);
    return { pool, store: new PgIdentityStore(pool) };
  }

  it('lands the atomic unit: personal tenant + tenant_admin binding + projection', async () => {
    const { pool, store } = await makePgWorld();
    const identity = makeIdentity(store);
    const runId = randomBytes(4).toString('hex');
    const email = `reg-${runId}@d8.example`;

    const result = await identity.registerPersonalAccount({
      email,
      password: 'register-password-1',
      ip: null,
      userAgent: null
    });
    if (!result.ok) throw new Error(`registration failed: ${result.code}`);
    expect(result.user.tenantId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect(result.user.roles).toEqual(['tenant_admin']);

    const tenant = await pool.query<{ kind: string; status: string }>(
      'SELECT kind, status FROM identity_tenants WHERE id = $1',
      [result.user.tenantId]
    );
    expect(tenant.rows[0]).toMatchObject({ kind: 'personal', status: 'active' });

    const bindings = await pool.query<{ code: string }>(
      `SELECT r.code FROM identity_user_roles ur
       JOIN identity_roles r ON r.id = ur.role_id
       WHERE ur.user_id = $1`,
      [result.user.id]
    );
    expect(bindings.rows.map((row) => row.code)).toEqual(['tenant_admin']);

    // Round-23 directory sync: the very first authorize on the personal
    // tenant is decidable (anchor exists), never deny(unknown_tenant).
    const directory = new PgRoleDirectoryStore(pool);
    expect(await directory.getTenantStatus(result.user.tenantId)).toBe('active');
    const permissions = await directory.effectivePermissions(result.user.tenantId, result.user.id);
    expect(permissions.length).toBeGreaterThan(0);

    // The minted session resolves — register and land.
    const principal = await identity.resolveSession(result.sessionToken);
    expect(principal?.user.id).toBe(result.user.id);
  });

  it('enforces one personal account per email, including concurrent attempts', async () => {
    const { store } = await makePgWorld();
    const identity = makeIdentity(store);
    const runId = randomBytes(4).toString('hex');
    const email = `race-${runId}@d8.example`;

    const [a, b] = await Promise.all([
      identity.registerPersonalAccount({
        email,
        password: 'register-password-1',
        ip: null,
        userAgent: null
      }),
      identity.registerPersonalAccount({
        email,
        password: 'register-password-1',
        ip: null,
        userAgent: null
      })
    ]);
    const outcomes = [a, b].map((result) => (result.ok ? 'ok' : result.code)).sort();
    expect(outcomes).toEqual(['ok', REGISTRATION_ERRORS.emailAlreadyRegistered].sort());
  });

  it('does not block on the same email in the configured tenant (D10), and each password resolves its own account', async () => {
    const { store } = await makePgWorld();
    const identity = makeIdentity(store);
    const runId = randomBytes(4).toString('hex');
    const email = `dual-${runId}@d8.example`;

    // The organization/configured-tenant account with the same email exists first.
    await identity.createUser({
      email,
      displayName: 'Org User',
      password: 'org-password-1',
      roles: ['member']
    });
    const registered = await identity.registerPersonalAccount({
      email,
      password: 'personal-password-1',
      ip: null,
      userAgent: null
    });
    expect(registered.ok).toBe(true);

    // Each credential resolves its own account; an organization row with the
    // same email must not suppress the personal password.
    const login = await identity.login({
      email,
      password: 'org-password-1',
      ip: null,
      userAgent: null
    });
    expect(login.ok).toBe(true);
    if (login.ok) expect(login.user.tenantId).toBe('local');
    const personalLogin = await identity.login({
      email,
      password: 'personal-password-1',
      ip: null,
      userAgent: null
    });
    expect(personalLogin.ok).toBe(true);
  });
});
