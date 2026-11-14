import { existsSync } from 'node:fs';
import { hashSessionToken } from '@keeco/identity';
import { expect, it } from 'vitest';
import { cloudCredentialWorld } from './helpers/cloud-credentials.js';

it.skipIf(!existsSync(process.env.KEECO_TEST_DATABASE_CONFIG ?? '.local/test-database.yaml'))(
  'applies account Session settings to operations, commits and open subscriptions',
  async () => {
    const world = await cloudCredentialWorld();
    const controller = new AbortController();
    try {
      const email = 'session@example.test',
        password = 'Session-isolated-example-123';
      const call = (method: 'POST' | 'GET' | 'PATCH', url: string, cookie = '', payload?: object) =>
        world.app.inject({
          method,
          url,
          headers: { cookie, host: 'localhost', origin: 'http://localhost' },
          ...(payload ? { payload } : {})
        });
      const register = await call('POST', '/api/v1/auth/register', '', { email, password });
      expect(register.statusCode, register.body).toBe(201);
      const owner = world.cookieOf(register);
      const session = await call('POST', '/api/v1/sessions', owner, {
        commandKey: 'policy-create',
        title: 'Initial'
      });
      expect(session.statusCode, session.body).toBe(201);
      const sessionId: string = session.json().sessionId,
        path = '/api/v1/sessions/' + sessionId;
      const installations = await call('GET', '/api/v1/standard-plugins/installations', owner);
      expect(installations.statusCode, installations.body).toBe(200);
      const installed = installations
        .json()
        .find(
          (entry: { revision: { packageKey: string } }) =>
            entry.revision.packageKey === '@keeco/bundle-sessions'
        );
      expect(installed).toBeDefined();
      const settings = `/api/v1/plugins/installations/${installed.installation.id}/permissions`;
      const set = async (capability: string, mode: 'deny' | 'allow') => {
        const response = await call('GET', settings, owner);
        expect(response.statusCode, response.body).toBe(200);
        const row = response
          .json()
          .capabilities.find((entry: { id: string }) => entry.id === capability);
        const changed = await call('POST', settings + '/mode', owner, {
          mode,
          capability,
          revision: row.settingsRevision,
          definitionDigest: row.definitionDigest
        });
        expect(changed.statusCode, changed.body).toBe(200);
      };
      const denied = (response: { statusCode: number; json(): unknown }) => {
        expect(response.statusCode).toBe(403);
        expect(response.json()).toMatchObject({ error: { code: 'session_application_denied' } });
      };
      await set('sessions.create', 'deny');
      denied(
        await call('POST', '/api/v1/sessions', owner, {
          commandKey: 'denied-create',
          title: 'Forbidden'
        })
      );
      await set('sessions.send', 'deny');
      const token = (await call('POST', '/api/v1/session-drafts', owner, {})).json()
        .submissionToken;
      denied(
        await call('POST', '/api/v1/session-inputs', owner, {
          sessionId,
          submissionToken: token,
          kind: 'advance',
          text: 'Forbidden'
        })
      );
      const revision = (await call('GET', path, owner)).json().session.revision;
      const blocker = await world.pool.connect();
      try {
        await blocker.query('BEGIN');
        await blocker.query('SELECT 1 FROM sessions WHERE id=$1 FOR UPDATE', [sessionId]);
        const patch = call('PATCH', path, owner, {
          title: 'Forbidden',
          expectedRevision: revision
        }).then((r) => r);
        await expect
          .poll(
            async () =>
              Number(
                (
                  await world.pool.query(
                    "SELECT count(*) AS count FROM pg_stat_activity WHERE pid<>pg_backend_pid() AND cardinality(pg_blocking_pids(pid))>0 AND query LIKE '%FROM sessions WHERE id = $1 AND tenant_id = $2 FOR UPDATE%'"
                  )
                ).rows[0].count
              ),
            { timeout: 5000 }
          )
          .toBeGreaterThan(0);
        await set('sessions.manage', 'deny');
        await blocker.query('COMMIT');
        denied(await patch);
      } finally {
        await blocker.query('ROLLBACK');
        blocker.release();
      }
      expect((await call('GET', path, owner)).json().session.title).toBe('Initial');
      await set('sessions.manage', 'allow');
      const origin = await world.app.listen({ host: '127.0.0.1', port: 0 });
      const stream = (cookie: string) =>
        fetch(origin + path + '/events?stream=1&from=head', {
          headers: { cookie },
          signal: controller.signal
        });
      const sub = await stream(owner);
      expect(sub.status).toBe(200);
      const reader = sub.body!.getReader();
      await set('sessions.read', 'deny');
      for (const url of [
        path,
        path + '/events',
        path + '/items',
        '/api/v1/sessions',
        '/api/v1/session-attention'
      ])
        denied(await call('GET', url, owner));
      expect(
        (await call('PATCH', path, owner, { title: 'Read-denied', expectedRevision: revision }))
          .statusCode
      ).toBe(200);
      const control = new TextDecoder().decode((await reader.read()).value);
      expect(control).toContain('resync_required');
      expect(control).not.toContain('Read-denied');
      await reader.cancel();
      await set('sessions.read', 'allow');
      const stranger = await call('POST', '/api/v1/auth/register', '', {
        email: 'stranger@example.test',
        password
      });
      expect([403, 404]).toContain((await call('GET', path, world.cookieOf(stranger))).statusCode);
      expect((await call('GET', settings, world.cookieOf(stranger))).statusCode).toBe(403);

      for (const reason of ['logout', 'expiry', 'device']) {
        const login = await call('POST', '/api/v1/auth/login', '', { email, password });
        const cookie = world.cookieOf(login);
        const sse = await stream(cookie);
        expect(sse.status).toBe(200);
        const deadline = setTimeout(() => controller.abort(), 7000);
        try {
          const hash = hashSessionToken(cookie.slice(cookie.indexOf('=') + 1));
          if (reason === 'logout')
            expect((await call('POST', '/api/v1/auth/logout', cookie, {})).statusCode).toBe(200);
          if (reason === 'expiry')
            expect(
              (
                await world.pool.query(
                  'UPDATE identity_account_sessions SET expires_at=now() WHERE token_hash=$1',
                  [hash]
                )
              ).rowCount
            ).toBe(1);
          if (reason === 'device') {
            const device = (
              await world.pool.query(
                'SELECT device_id FROM identity_account_sessions WHERE token_hash=$1',
                [hash]
              )
            ).rows[0].device_id;
            const blocked = await call('POST', '/api/v1/account/devices/' + device, owner, {
              action: 'block'
            });
            expect(blocked.statusCode, blocked.body).toBe(200);
          }
          expect((await call('GET', path, cookie)).statusCode).toBe(401);
          expect((await stream(cookie)).status).toBe(401);
          const current = await call('GET', path, owner);
          expect(current.statusCode, current.body).toBe(200);
          const canary = 'After-' + reason;
          const rename = await call('PATCH', path, owner, {
            title: canary,
            expectedRevision: current.json().session.revision
          });
          expect(rename.statusCode, rename.body).toBe(200);
          expect(await sse.text()).not.toContain(canary);
        } finally {
          clearTimeout(deadline);
        }
      }
    } finally {
      controller.abort();
      await world.close();
    }
  },
  120_000
);
