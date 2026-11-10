import { existsSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { accountCookie, accountWorld } from './helpers/account-world.js';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const databaseConfig = process.env.KEECO_TEST_DATABASE_CONFIG ?? '.local/test-database.yaml';
describe.skipIf(!existsSync(databaseConfig))('host password session policy', () => {
  it('checks the current exact host before either password endpoint can mint a session', async () => {
    const { app, pool } = await accountWorld(cleanup, 'password_host');
    const known = 'signin.example.test';
    const unknown = 'other.example.test';
    const payload = { email: 'registered@example.test', password: 'fresh-password-1' };
    const submit = (action: 'register' | 'login', host: string, email = payload.email) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/' + action,
        headers: { host },
        payload: { ...payload, email }
      });
    const config = (host: string) =>
      app.inject({ url: '/api/public/v1/login-config', headers: { host } });
    const counts = async () =>
      (
        await pool.query(
          'SELECT (SELECT count(*) FROM identity_accounts)::int AS accounts, (SELECT count(*) FROM identity_account_sessions)::int AS sessions'
        )
      ).rows[0];

    const hostId = newEntityId();
    await pool.query(
      'INSERT INTO platform_login_hosts(id,hostname,password_enabled) VALUES ($1,$2,true)',
      [hostId, known]
    );
    expect((await config(known)).json()).toMatchObject({ hostId, passwordEnabled: true });
    const registered = await submit('register', known);
    expect(registered.statusCode, registered.body).toBe(201);
    expect(accountCookie(registered)).toBeTruthy();
    const login = await submit('login', known);
    expect(login.statusCode, login.body).toBe(200);
    expect(accountCookie(login)).toBeTruthy();

    const before = await counts();
    await pool.query('UPDATE platform_login_hosts SET password_enabled=false WHERE id=$1', [
      hostId
    ]);
    expect((await config(known)).json()).toMatchObject({ hostId, passwordEnabled: false });
    for (const [action, email] of [
      ['login', payload.email],
      ['register', 'blocked@example.test']
    ] as const) {
      const denied = await submit(action, known.toUpperCase() + ':8443', email);
      expect(denied.statusCode, denied.body).toBe(403);
      expect(denied.json().code).toBe('password_login_disabled');
      expect(denied.headers['set-cookie']).toBeUndefined();
    }
    expect(await counts()).toEqual(before);

    // An unregistered host retains the existing public configuration's identity fallback.
    expect((await config(unknown)).json()).toMatchObject({
      hostId: 'local',
      passwordEnabled: true
    });
    expect((await submit('login', unknown)).statusCode).toBe(200);
    const preFailure = await counts();
    await pool.query('ALTER TABLE platform_login_hosts RENAME TO login_hosts_test_unavailable');
    try {
      const advertised = await config(known);
      expect(advertised.statusCode, advertised.body).toBe(503);
      expect(advertised.json().code).toBe('login_config_unavailable');
      for (const [action, email] of [
        ['login', payload.email],
        ['register', 'offline@example.test']
      ] as const) {
        const refused = await submit(action, known, email);
        expect(refused.statusCode, refused.body).toBe(503);
        expect(refused.json().code).toBe('login_config_unavailable');
        expect(refused.headers['set-cookie']).toBeUndefined();
      }
      expect(await counts()).toEqual(preFailure);
    } finally {
      await pool.query('ALTER TABLE login_hosts_test_unavailable RENAME TO platform_login_hosts');
    }
    await pool.query('UPDATE platform_login_hosts SET password_enabled=true WHERE id=$1', [hostId]);
    expect((await submit('login', known)).statusCode).toBe(200);
    expect((await submit('register', known, 'blocked@example.test')).statusCode).toBe(201);
  }, 90_000);
});
