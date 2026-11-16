import { existsSync } from 'node:fs';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { newSessionToken } from '@keeco/identity';
import { InternalTodos } from '@keeco/plugins/builtin/personal-todos';
import { pgTransaction } from '@keeco/storage';
import { cloudCredentialWorld } from './helpers/cloud-credentials.js';

it.skipIf(!existsSync(process.env['KEECO_TEST_DATABASE_CONFIG'] ?? '.local/test-database.yaml'))(
  'fences the acting account on ordinary and shared Web todos',
  async () => {
    const world = await cloudCredentialWorld();
    try {
      const base = '/api/v1/personal-todos';
      const call = (method: 'GET' | 'POST', url: string, cookie: string, payload?: object) =>
        world.app.inject({
          method,
          url,
          headers: { cookie, host: 'localhost', origin: 'http://localhost' },
          ...(payload ? { payload } : {})
        });
      const user = async (name: string) => {
        const email = name + '@policy.example.test';
        const register = await call('POST', '/api/v1/auth/register', '', {
          email,
          password: 'Isolated-todo-password-2026'
        });
        expect(register.statusCode, register.body).toBe(201);
        const cookie = world.cookieOf(register);
        const first = await call('GET', base, cookie);
        expect(first.statusCode, first.body).toBe(200);
        const { account_id: id, item_id: item } = (
          await world.pool.query(
            `SELECT c.account_id,i.id item_id FROM identity_account_credentials c
         JOIN identity_accounts a ON a.id=c.account_id JOIN identity_users u ON u.id=a.owner_user_id
         JOIN plugin_installations i ON i.tenant_id=u.tenant_id
         JOIN plugin_packages p ON p.id=i.package_id AND p.package_key='@keeco/bundle-todos' WHERE c.email=$1`,
            [email]
          )
        ).rows[0];
        const settings = '/api/v1/plugins/installations/' + item + '/permissions';
        const toggle = async (action: 'enable' | 'disable') => {
          const revision = (
            await world.pool.query('SELECT control_version FROM plugin_installations WHERE id=$1', [
              item
            ])
          ).rows[0].control_version;
          const changed = await call(
            'POST',
            '/api/v1/standard-plugins/installations/' + item + '/' + action,
            cookie,
            { expectedControlVersion: Number(revision) }
          );
          expect(changed.statusCode, changed.body).toBe(200);
        };
        return { cookie, id, toggle, settings };
      };
      const owner = await user('owner'),
        assignee = await user('assignee');
      const seed = { title: 'Owned', commandKey: 'first-todo' };
      const made = await call('POST', base, owner.cookie, seed);
      expect(made.statusCode, made.body).toBe(200);
      const invitation = await call('POST', '/api/v1/account/device-access', owner.cookie);
      expect(invitation.statusCode, invitation.body).toBe(200);
      const invitationCode = JSON.parse(
        Buffer.from(
          invitation.json().authorizationCode.slice('keeco-connect:'.length),
          'base64url'
        ).toString()
      ).code;
      const deviceKey = newSessionToken();
      const paired = await call('POST', '/api/v1/connectors/devices/pairing/consume', '', {
        code: invitationCode,
        deviceKey,
        metadata: { ip: null, userAgent: 'Isolated Todo client' }
      });
      expect(paired.statusCode, paired.body).toBe(200);
      const deviceList = () =>
        world.app.inject({
          method: 'POST',
          url: '/api/v1/device-resources/todos',
          headers: { authorization: 'Bearer ' + deviceKey },
          payload: { action: 'list' }
        });
      expect((await deviceList()).statusCode).toBe(200);
      const originalSettings = (await call('GET', assignee.settings, assignee.cookie)).json();
      const saved = originalSettings.capabilities.find(
        (c: { id: string }) => c.id === 'todos.update'
      );
      const organization = newEntityId(),
        member = newEntityId();
      await world.pool.query(
        "INSERT INTO identity_tenants(id,name,kind,status) VALUES($1,'权限验收','organization','active')",
        [organization]
      );
      await world.pool.query(
        "INSERT INTO identity_users(id,tenant_id,email,display_name,status,roles,password_hash,created_at,updated_at) VALUES($1,$2,$3,'协作成员','active','[]','!',now(),now())",
        [member, organization, member + '@example.test']
      );
      await world.pool.query(
        "INSERT INTO identity_account_memberships(user_id,account_id,tenant_id,status) VALUES($1,$2,$3,'linked')",
        [member, assignee.id, organization]
      );
      const joined = (await call('GET', assignee.settings, assignee.cookie))
        .json()
        .capabilities.find((c: { id: string }) => c.id === 'todos.update');
      expect(joined.definitionDigest).toBe(saved.definitionDigest);
      const across = await call('POST', assignee.settings + '/mode', assignee.cookie, {
        capability: 'todos.update',
        mode: 'allow',
        revision: saved.settingsRevision,
        definitionDigest: saved.definitionDigest
      });
      expect(across.statusCode, across.body).toBe(410);
      const todo = made.json().todo,
        path = base + '/' + todo.id;
      expect((await call('GET', path, assignee.cookie)).statusCode).toBe(404);
      const share = await call('POST', path + '/share', owner.cookie, {
        commandKey: 'share-first',
        expectedRevision: todo.revision,
        members: [{ accountId: assignee.id, role: 'assignee' }]
      });
      expect(share.statusCode, share.body).toBe(200);
      const update = {
        title: 'Shared',
        completed: false,
        expectedRevision: share.json().todo.revision
      };
      await assignee.toggle('disable');
      expect((await call('POST', path, assignee.cookie, update)).statusCode).toBe(503);
      expect((await call('GET', path, owner.cookie)).json().todo.title).toBe('Owned');
      await assignee.toggle('enable');
      await owner.toggle('disable');
      const changed = await call('POST', path, assignee.cookie, update);
      expect(changed.statusCode, changed.body).toBe(200);
      expect(changed.json().todo.sharing.ownerAccountId).toBe(owner.id);
      // Owner policy is independent; explicit sharing remains a prerequisite for a different account.
      const revoke = {
        members: [],
        expectedRevision: changed.json().todo.revision,
        commandKey: 'revoke-share'
      };
      expect((await call('POST', path + '/share', owner.cookie, revoke)).statusCode).toBe(503);
      expect((await call('POST', path + '/share', assignee.cookie, revoke)).statusCode).toBe(403);
      expect(
        (
          await call('POST', base, owner.cookie, {
            ...seed,
            commandKey: 'deny-inline-share',
            members: [{ accountId: assignee.id, role: 'participant' }]
          })
        ).statusCode
      ).toBe(503);
      await owner.toggle('enable');
      const sharing = new InternalTodos(world.pool);
      let pendingRead: Promise<number> | undefined;
      await pgTransaction(world.pool, async (client) => {
        await sharing.share(owner.id, todo.id, revoke);
        pendingRead = call('GET', path, assignee.cookie).then((r) => r.statusCode);
        await expect
          .poll(
            async () =>
              (
                await client.query(
                  'SELECT EXISTS(SELECT FROM pg_stat_activity WHERE pg_backend_pid()=ANY(pg_blocking_pids(pid))) AS waiting'
                )
              ).rows[0].waiting
          )
          .toBe(true);
      });
      expect(await pendingRead).toBe(404);
      // Retry the same share command through the ordinary HTTP endpoint.
      expect((await call('POST', path + '/share', owner.cookie, revoke)).statusCode).toBe(200);
      expect((await call('GET', path, assignee.cookie)).statusCode).toBe(404);
      await owner.toggle('disable');
      expect((await deviceList()).statusCode).toBe(503);
      for (const url of [base, path, base + '/capabilities', base + '/people'])
        expect((await call('GET', url, owner.cookie)).statusCode).toBe(503);
      expect(
        (await call('POST', base, owner.cookie, { ...seed, commandKey: 'must-not-exist' }))
          .statusCode
      ).toBe(503);
      expect(
        (
          await call('POST', path + '/delete', owner.cookie, {
            expectedRevision: changed.json().todo.revision + 1
          })
        ).statusCode
      ).toBe(503);
      expect(
        (await world.pool.query('SELECT count(*) AS count FROM personal_todos WHERE deleted=0'))
          .rows[0].count
      ).toBe('1');
      expect((await call('GET', owner.settings, assignee.cookie)).statusCode).toBe(403);
    } finally {
      await world.close();
    }
  },
  120_000
);
