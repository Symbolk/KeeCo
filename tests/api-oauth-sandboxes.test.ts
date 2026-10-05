import { createServer, type Server } from 'node:http';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, LoginThrottle, PgIdentityStore } from '@keeco/identity';
import { registerOAuthAuthRoutes } from '../apps/api/src/oauth-auth.js';
import { registerSandboxRoutes } from '../apps/api/src/sandboxes.js';

/**
 * OAuth login flows against real PostgreSQL and a locally spun mock IdP: the
 * authorize redirect carries the configured client, the callback exchanges
 * the code against the mock token endpoint, resolves the seeded
 * external-identity binding and mints a session through the identity service
 * (proven by resolving it back), and the honest boundaries (unbound identity,
 * missing identity, failed exchange, disabled providers, SMTP-dependent
 * routes) keep their codes. Sandbox fleet answers its honest empty/503
 * projections. Live-stack verification of the same contract lives in
 * scripts/acceptance/p19-live-batch11-oauth-sandboxes.mjs.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

interface Harness {
  app: FastifyInstance;
  pool: Pool;
  mock: Server;
  mockTokenUrl: string;
  mockAuthorizeUrl: string;
  boundOpenId: string;
  boundUserId: string;
}

async function harness(email: string): Promise<Harness> {
  const fileConfig = await loadConfig(databaseConfig);
  if (!fileConfig.database) throw new Error('Integration database is not configured');
  const pool: Pool = createPool(fileConfig.database, () => {});
  cleanup.push(() => pool.end());
  await migrate(pool, resolve('migrations'), fileConfig.database.schema);

  const identity = new IdentityService({
    store: new PgIdentityStore(pool),
    tenantId: 'local',
    sessionTtlMs: 60_000,
    rememberMeTtlMs: 120_000,
    throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 1000 })
  });
  const created = await identity.createUser({
    email,
    displayName: 'OAuth IT',
    password: 'it-password-123'
  });

  const boundOpenId = `it-bound-${randomBytes(4).toString('hex')}`;
  const mock = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      const code = String(JSON.parse(body || '{}').code ?? '');
      if (code === 'fail') {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end('{"error":"server_error"}');
        return;
      }
      const openId =
        code === 'other' ? 'it-unbound-open-id' : code === 'none' ? undefined : boundOpenId;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(openId === undefined ? { foo: 'bar' } : { open_id: openId }));
    });
  });
  await new Promise<void>((resolveListen) => mock.listen(0, '127.0.0.1', resolveListen));
  cleanup.push(() => new Promise<void>((r) => mock.close(() => r())));
  const port = (mock.address() as { port: number }).port;

  const app = Fastify({ logger: false });
  registerOAuthAuthRoutes(app, { pool, identity });
  registerSandboxRoutes(app, {
    authorize: async () => true,
    resolveActor: () => ({ tenantId: 'local', userId: created.id })
  });
  cleanup.push(() => app.close());
  await app.ready();

  await pool.query(
    `INSERT INTO platform_oauth_settings
     (host_id, provider, enabled, client_id, auth_url, token_url, extra_config)
     VALUES ('local', 'feishu', true, 'it_cli', $1, $2, '{}')
     ON CONFLICT (host_id, provider) DO UPDATE SET enabled = true, client_id = 'it_cli',
       auth_url = $1, token_url = $2`,
    [`http://127.0.0.1:${port}/authorize`, `http://127.0.0.1:${port}/token`]
  );
  await pool.query(
    `INSERT INTO identity_external_identities
     (id, identity_user_id, legacy_user_id, provider, open_id, union_id, email_snapshot,
      display_name_snapshot, external_org_id, bound_at)
     VALUES ($1, $2, $2, 'feishu', $3, '', $4, 'IT Binding', 'org_it', now())
     ON CONFLICT (provider, open_id) DO UPDATE SET identity_user_id = EXCLUDED.identity_user_id`,
    [`ext_it_${randomBytes(4).toString('hex')}`, created.id, boundOpenId, email]
  );

  return {
    app,
    pool,
    mock,
    mockTokenUrl: `http://127.0.0.1:${port}/token`,
    mockAuthorizeUrl: `http://127.0.0.1:${port}/authorize`,
    boundOpenId,
    boundUserId: created.id
  };
}

describePg('oauth login flows + sandbox projections (PostgreSQL)', () => {
  it('exchanges the code, mints a real session for the bound user, and keeps honest boundaries', async () => {
    const runId = randomBytes(4).toString('hex');
    const h = await harness(`it-oauth-${runId}@keeco.local`);

    const config = await h.app.inject({ url: '/api/center/v1/auth/feishu/config' });
    expect(config.statusCode).toBe(200);
    expect(config.json()).toMatchObject({ enabled: true });

    const authorize = await h.app.inject({
      url: '/api/center/v1/auth/feishu/authorize?state=it-state'
    });
    expect(authorize.statusCode).toBe(302);
    const location = authorize.headers.location as string;
    expect(location.startsWith(h.mockAuthorizeUrl)).toBe(true);
    expect(location.includes('client_id=it_cli')).toBe(true);
    expect(location.includes('state=it-state')).toBe(true);

    const happy = await h.app.inject({
      method: 'POST',
      url: '/api/center/v1/auth/feishu/callback',
      payload: { authCode: 'ok' }
    });
    expect(happy.statusCode).toBe(200);
    expect(happy.json()).toMatchObject({ tenantId: 'local', activeSurface: 'app' });
    const setCookie = happy.headers['set-cookie'] as string;
    expect(setCookie.startsWith('keeco_session=')).toBe(true);
    // The minted token resolves back to the bound user — a real session row.
    const token = setCookie.split(';')[0]!.split('=')[1]!;
    const resolved = await resolveSession(h, token);
    expect(resolved?.user.id).toBe(h.boundUserId);

    const unbound = await h.app.inject({
      method: 'POST',
      url: '/api/center/v1/auth/feishu/callback',
      payload: { authCode: 'other' }
    });
    expect(unbound.statusCode).toBe(403);
    expect(unbound.json().error.code).toBe('external_identity_unbound');

    const noIdentity = await h.app.inject({
      method: 'POST',
      url: '/api/center/v1/auth/feishu/callback',
      payload: { authCode: 'none' }
    });
    expect(noIdentity.statusCode).toBe(502);
    expect(noIdentity.json().error.code).toBe('feishu_identity_missing');

    const failed = await h.app.inject({
      method: 'POST',
      url: '/api/center/v1/auth/feishu/callback',
      payload: { authCode: 'fail' }
    });
    expect(failed.statusCode).toBe(502);
    expect(failed.json().error.code).toBe('feishu_exchange_failed');

    expect(
      (
        await h.app.inject({
          method: 'POST',
          url: '/api/center/v1/auth/feishu/callback',
          payload: {}
        })
      ).statusCode
    ).toBe(400);

    const dingConfig = await h.app.inject({ url: '/api/center/v1/auth/dingtalk/config' });
    expect(dingConfig.json()).toMatchObject({ enabled: false });
    for (const url of [
      '/api/center/v1/auth/dingtalk/authorize',
      '/api/center/v1/auth/wecom/authorize'
    ]) {
      const disabled = await h.app.inject({ url });
      expect(disabled.statusCode, url).toBe(503);
    }
    for (const url of [
      '/api/center/v1/auth/dingtalk/callback',
      '/api/center/v1/auth/wecom/callback'
    ]) {
      const disabled = await h.app.inject({ method: 'POST', url, payload: { authCode: 'ok' } });
      expect(disabled.statusCode, url).toBe(503);
    }
    for (const [url, code] of [
      ['/api/center/v1/auth/email-otp/send', 'email_otp_unavailable'],
      ['/api/center/v1/auth/email-otp/verify', 'email_otp_unavailable'],
      ['/api/center/v1/auth/forgot-password', 'password_reset_unavailable']
    ] as const) {
      const unavailable = await h.app.inject({ method: 'POST', url, payload: {} });
      expect(unavailable.statusCode, url).toBe(503);
      expect(unavailable.json().error.code, url).toBe(code);
    }
  });

  it('serves the honest sandbox fleet projections', async () => {
    const runId = randomBytes(4).toString('hex');
    const h = await harness(`it-oauth-sb-${runId}@keeco.local`);

    const fleet = await h.app.inject({ url: '/api/center/v1/sandboxes' });
    expect(fleet.statusCode).toBe(200);
    expect(fleet.json()).toMatchObject({ scope: 'platform', sandboxes: [], nextCursor: null });

    const detail = await h.app.inject({ url: '/api/center/v1/sandboxes/detail?sandboxId=sbx_it' });
    expect(detail.statusCode).toBe(404);
    expect(detail.json().error.code).toBe('sandbox_not_found');

    for (const url of [
      '/api/center/v1/sandboxes/diagnose',
      '/api/center/v1/sandboxes/fleet/dry-run',
      '/api/center/v1/sandboxes/repair/preview'
    ]) {
      const unavailable = await h.app.inject({ method: 'POST', url, payload: {} });
      expect(unavailable.statusCode, url).toBe(503);
      expect(unavailable.json().error.code, url).toBe('sandbox_fleet_unavailable');
    }
  });
});

// Resolves a minted token through a fresh IdentityService view of the same
// pool — proves the row the guard would read.
async function resolveSession(h: Harness, token: string): Promise<{ user: { id: string } } | null> {
  const identity = new IdentityService({
    store: new PgIdentityStore(h.pool),
    tenantId: 'local',
    sessionTtlMs: 60_000,
    rememberMeTtlMs: 120_000,
    throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 1000 })
  });
  return identity.resolveSession(token);
}
