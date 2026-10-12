import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { SecretsBox, generateMasterKey } from '@keeco/secrets';
import { IdentityService, LoginThrottle, PgIdentityStore } from '@keeco/identity';
import { registerFeishuOAuthRoutes } from '../apps/api/src/feishu-oauth.js';

const run = existsSync('.local/test-database.yaml') ? describe : describe.skip;
run('Feishu authorization bound to a browser and original subject', () => {
  it('uses the sealed secret and user-info endpoint, rejects replay/config drift/inactive tenants, and honors cookie configuration', async () => {
    const loaded = await loadConfig('.local/test-database.yaml');
    if (!loaded.database) throw new Error('Test database required');
    const schema = `feishu_oauth_${randomBytes(8).toString('hex')}`;
    const pool = createPool({ ...loaded.database, schema }, () => {});
    const app = Fastify();
    try {
      await migrate(pool, resolve('migrations'), schema);
      const tenantId = newEntityId();
      const identity = new IdentityService({
        store: new PgIdentityStore(pool),
        tenantId,
        sessionTtlMs: 60000,
        rememberMeTtlMs: 120000,
        throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 1000 })
      });
      const user = await identity.createUser({
        email: 'oauth@example.test',
        displayName: 'OAuth',
        password: 'Isolated-OAuth-123'
      });
      await pool.query('UPDATE identity_users SET password_change_required=true WHERE id=$1', [
        user.id
      ]);
      const hostId = newEntityId();
      await pool.query(
        "INSERT INTO platform_login_hosts(id,hostname,feishu_enabled) VALUES ($1,'login.example.test',true)",
        [hostId]
      );
      const box = new SecretsBox({ masterKey: generateMasterKey() });
      await pool.query(
        `INSERT INTO platform_oauth_settings(host_id,provider,enabled,client_id,client_secret_sealed,redirect_uri)
        VALUES ($1,'feishu',true,'test-app',$2,'https://login.example.test/auth/callback/feishu')`,
        [
          hostId,
          box.encrypt('test-client-secret', new TextEncoder().encode('platform-oauth-secret'))
        ]
      );
      await pool.query(
        `INSERT INTO identity_external_identities(id,identity_user_id,legacy_user_id,provider,open_id,union_id,email_snapshot,display_name_snapshot,external_org_id,bound_at)
        VALUES ($1,$2,'original-user','feishu','original-open-id','','oauth@example.test','OAuth','original-org',now())`,
        [newEntityId(), user.id]
      );
      let network = 0;
      let wrongOrg = false;
      let failedExchange = false;
      let unbound = false;
      const fetchImpl: typeof fetch = async (url, init) => {
        network++;
        if (failedExchange) return Response.json({ code: 1 }, { status: 502 });
        if (String(url).endsWith('/token')) {
          expect(JSON.parse(String(init?.body))).toMatchObject({
            client_secret: 'test-client-secret',
            client_id: 'test-app',
            grant_type: 'authorization_code'
          });
          return Response.json({ code: 0, access_token: 'test-access-token' });
        }
        expect(new Headers(init?.headers).get('authorization')).toBe('Bearer test-access-token');
        return Response.json({
          code: 0,
          data: {
            open_id: unbound ? 'unbound-open-id' : 'original-open-id',
            tenant_key: wrongOrg ? 'other-org' : 'original-org'
          }
        });
      };
      const cookieName = `session_${schema}`;
      registerFeishuOAuthRoutes(app, {
        pool,
        identity,
        secrets: box,
        cookie: { name: cookieName, secure: true },
        sessionTtlMs: 60000,
        rememberMeTtlMs: 120000,
        fetchImpl
      });
      const start = async () => {
        const state = randomBytes(32).toString('hex');
        const response = await app.inject({
          url: `/api/center/v1/auth/feishu/authorize?state=${state}`,
          headers: { host: 'login.example.test' }
        });
        expect(response.statusCode, response.body).toBe(302);
        const header = response.headers['set-cookie'];
        const cookie = (Array.isArray(header) ? header[0] : header)!.split(';')[0]!;
        expect(new URL(String(response.headers.location)).searchParams.get('state')).toBe(state);
        return { state, cookie };
      };
      const callback = (attempt: { state: string; cookie: string }, cookie = attempt.cookie) =>
        app.inject({
          method: 'POST',
          url: '/api/center/v1/auth/feishu/callback',
          headers: { host: 'login.example.test', origin: 'https://login.example.test', cookie },
          payload: { authCode: 'test-code', state: attempt.state, rememberMe: true }
        });
      const first = await start();
      expect((await callback(first, '')).statusCode).toBe(400);
      expect(network).toBe(0);
      const success = await callback(first);
      expect(success.statusCode, success.body).toBe(200);
      expect(success.json().tenantId).toBe(tenantId);
      const cookies = success.headers['set-cookie'] as string[];
      const sessionCookie = cookies.find((value) => value.startsWith(`${cookieName}=`))!;
      expect(sessionCookie).toContain('Secure');
      expect(sessionCookie).toContain('Max-Age=120');
      const token = sessionCookie.split(';')[0]!.slice(cookieName.length + 1);
      const principal = await identity.resolveSession(token);
      expect(principal?.user.id).toBe(user.id);
      expect(principal?.user.passwordChangeRequired).toBe(false);
      expect(
        (
          await pool.query('SELECT password_change_required FROM identity_users WHERE id=$1', [
            user.id
          ])
        ).rows[0].password_change_required
      ).toBe(false);
      expect((await callback(first)).statusCode).toBe(400);
      expect(network).toBe(2);
      const changed = await start();
      await pool.query("UPDATE platform_oauth_settings SET client_id='changed' WHERE host_id=$1", [
        hostId
      ]);
      expect((await callback(changed)).statusCode).toBe(400);
      expect(network).toBe(2);
      await pool.query("UPDATE platform_oauth_settings SET client_id='test-app' WHERE host_id=$1", [
        hostId
      ]);
      wrongOrg = true;
      expect((await callback(await start())).statusCode).toBe(403);
      wrongOrg = false;
      failedExchange = true;
      expect((await callback(await start())).statusCode).toBe(502);
      failedExchange = false;
      unbound = true;
      expect((await callback(await start())).statusCode).toBe(403);
      unbound = false;
      await pool.query("UPDATE identity_tenants SET status='suspended' WHERE id=$1", [tenantId]);
      expect((await callback(await start())).statusCode).toBe(403);
      expect((await pool.query('SELECT count(*)::int n FROM identity_sessions')).rows[0].n).toBe(1);
    } finally {
      await app.close();
      try {
        await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      } finally {
        await pool.end();
      }
    }
  }, 30000);
});
