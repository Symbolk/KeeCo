import Fastify from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { expect, it } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { SqliteAccountIdentityStore, SqliteDeviceAuthorizationStore } from '@keeco/identity';
import { newEntityId } from '@keeco/ids';
import { registerLocalDefaultAuth } from '../apps/api/src/local-default-auth.js';

it.each(['expiry', 'revoked', 'blocked-device', 'changed-credentials', 'foreign-account'])(
  'recovers only ordinary local session expiry: %s',
  async (scenario) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-session-recovery-'));
    const db = await SqliteDatabase.open(join(root, 'owner.sqlite'));
    const app = Fastify();
    let now = new Date();
    try {
      const accounts = await SqliteAccountIdentityStore.open(db, {
        sessionTtlMs: 60_000,
        rememberMeTtlMs: 60_000,
        now: () => now
      });
      const deviceKey = randomBytes(32).toString('hex');
      const original = await accounts.localDefault({
        ip: '127.0.0.1',
        userAgent: 'isolated',
        deviceKey
      });
      const accountId = original.login.principal.authentication.accountId;
      const sessionId = original.login.principal.session.id;
      now = new Date(now.getTime() + 61_000);
      if (scenario === 'revoked') await accounts.logout(original.login.token);
      if (scenario === 'blocked-device')
        await db.transaction([
          {
            sql: 'UPDATE identity_login_devices SET blocked_at=? WHERE account_id=?',
            params: [now.toISOString(), accountId]
          }
        ]);
      if (scenario === 'changed-credentials')
        await db.transaction([
          {
            sql: 'UPDATE identity_account_credentials SET version=version+1 WHERE account_id=?',
            params: [accountId]
          }
        ]);
      if (scenario === 'foreign-account') {
        const other = newEntityId();
        await db.transaction([
          {
            sql: "INSERT INTO identity_accounts(id,authentication_mode,status,created_at) VALUES (?,'account','active',?)",
            params: [other, now.toISOString()]
          },
          {
            sql: 'UPDATE identity_local_defaults SET account_id=? WHERE singleton=1',
            params: [other]
          }
        ]);
      }
      expect(await accounts.resolve(original.login.token)).toBeNull();
      if (scenario === 'expiry') {
        const devices = await SqliteDeviceAuthorizationStore.open(db, { now: () => now });
        expect(await devices.resolveDevicePrincipal({ deviceKey })).toMatchObject({
          accountId,
          expiresAt: null
        });
      }
      registerLocalDefaultAuth(app, {
        mode: 'local-default',
        host: '127.0.0.1',
        origin: 'http://127.0.0.1:4310',
        accounts,
        cookie: { name: 'isolated_recovery', secure: false }
      });
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/local-default',
        headers: {
          host: '127.0.0.1:4310',
          origin: 'http://127.0.0.1:4310',
          'x-keeco-local-bootstrap': '1',
          cookie: `isolated_recovery=${original.login.token}`
        },
        payload: {}
      });
      if (scenario === 'expiry') {
        expect(response.statusCode, response.body).toBe(200);
        expect(response.json()).toEqual({ accountId });
        const header = response.headers['set-cookie'];
        const token = (Array.isArray(header) ? header[0]! : header!).split(';')[0]!.split('=')[1]!;
        expect(token).not.toBe(original.login.token);
        expect((await accounts.resolve(token))?.authentication.accountId).toBe(accountId);
        expect(await accounts.resolve(original.login.token)).toBeNull();
        expect((await db.query('SELECT COUNT(*) AS n FROM identity_accounts')).rows[0]?.n).toBe(1);
      } else {
        expect(response.statusCode, response.body).toBe(401);
        expect(response.headers['set-cookie']).toBeUndefined();
      }
      expect(
        (await db.query('SELECT expires_at FROM identity_account_sessions WHERE id=?', [sessionId]))
          .rows[0]?.expires_at
      ).toBe(original.login.principal.session.expiresAt);
    } finally {
      await app.close();
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  }
);
