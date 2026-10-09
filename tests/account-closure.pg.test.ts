import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { hashPassword, PgIdentityStore } from '@keeco/identity';
import { InMemoryBlobStore } from '@keeco/artifacts';
import { createWorkingCheckpoint, PgWorkingCheckpointStore } from '@keeco/agent-runtime';
import { workingCheckpointFixture } from './fixtures/working-checkpoint.js';
import { PersonalSpaceCleanup } from '../apps/api/src/personal-space-cleanup.js';
import { buildApp } from '../apps/api/src/app.js';

const configPath = resolve('.local/test-database.yaml');
const describePg = existsSync(configPath) ? describe : describe.skip;
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
function cookieOf(response: { headers: Record<string, unknown> }): string {
  const value = response.headers['set-cookie'];
  // One authoritative session cookie, not both legacy and account cookies.
  if (Array.isArray(value)) expect(value).toHaveLength(1);
  const cookie = (Array.isArray(value) ? value[0] : value) as string | undefined;
  if (!cookie) throw new Error('Expected authenticated session');
  return cookie.split(';')[0]!;
}
async function world(beforeClosureMigration = false) {
  const config = await loadConfig(configPath);
  if (!config.database) throw new Error('Missing test database');
  const schema = `account_closure_${randomBytes(8).toString('hex')}`;
  const database = { ...config.database, schema };
  const pool = createPool(database, () => {});
  cleanup.push(async () => {
    try {
      await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await pool.end();
    }
  });
  if (beforeClosureMigration) {
    const directory = await mkdtemp(join(tmpdir(), 'keeco-closure-upgrade-'));
    try {
      for (const name of await readdir('migrations'))
        if (/^\d{4}_.*\.sql$/.test(name) && name.slice(0, 4) <= '0086')
          await cp(resolve('migrations', name), join(directory, name));
      await migrate(pool, directory, schema);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  } else {
    await migrate(pool, resolve('migrations'), schema);
  }
  const { app } = await buildApp(
    configSchema.parse({
      database,
      logging: { level: 'silent' },
      secrets: { masterKey: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=' }
    })
  );
  cleanup.push(() => app.close());
  const login = (password = 'personal-password-123') =>
    app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'person@example.test', password }
    });
  const register = async (email = 'person@example.test') => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email, password: 'personal-password-123' }
    });
    expect(response.statusCode, response.body).toBe(201);
    return cookieOf(response);
  };
  return { pool, app, register, login, schema, store: new PgIdentityStore(pool) };
}

const confirmation = { currentPassword: 'personal-password-123', confirmation: 'close-account' };
type World = Awaited<ReturnType<typeof world>>;
async function profile(app: World['app'], cookie: string) {
  return (await app.inject({ url: '/api/v1/account/contexts', headers: { cookie } })).json();
}
async function close(app: World['app'], cookie: string) {
  return app.inject({
    method: 'POST',
    url: '/api/v1/account/close',
    headers: { cookie },
    payload: confirmation
  });
}
async function teamWithTwoOwners(app: World['app'], alice: string, bob: string) {
  const created = await app.inject({
    method: 'POST',
    url: '/api/v1/team-spaces',
    headers: { cookie: alice },
    payload: { name: 'Shared' }
  });
  expect(created.statusCode, created.body).toBe(201);
  const team = created.json();
  const invite = await app.inject({
    method: 'POST',
    url: `/api/v1/team-spaces/${team.id}/invitations`,
    headers: { cookie: alice },
    payload: {}
  });
  const accepted = await app.inject({
    method: 'POST',
    url: '/api/v1/team-spaces/invitations/accept',
    headers: { cookie: bob },
    payload: { token: invite.json().token }
  });
  expect(accepted.statusCode, accepted.body).toBe(200);
  const promoted = await app.inject({
    method: 'POST',
    url: `/api/v1/team-spaces/${team.id}/members/${accepted.json().contextId}/role`,
    headers: { cookie: alice },
    payload: { role: 'owner' }
  });
  expect(promoted.statusCode, promoted.body).toBe(200);
  return { ...team, bobContext: accepted.json().contextId };
}

describePg('whole account closure', () => {
  it('upgrades existing credentials unchanged and only backfills deletion ownership with unambiguous identity evidence', async () => {
    const { app, pool, register, schema } = await world(true);
    const aliceCookie = await register();
    const alice = await profile(app, aliceCookie);
    const bob = await profile(app, await register('bob@example.test'));
    const credentials = (
      await pool.query('SELECT * FROM identity_account_credentials ORDER BY account_id')
    ).rows;
    const sessions = (await pool.query('SELECT * FROM identity_account_sessions ORDER BY id')).rows;
    await pool.query(
      "INSERT INTO personal_space_deletions(id,target_tenant_id,status) VALUES ('proven','deleted-proven','pending_bytes'),('unknown','deleted-unknown','pending_bytes'),('ambiguous','deleted-ambiguous','pending_bytes')"
    );
    await pool.query(
      `INSERT INTO identity_audit_log(tenant_id,actor_user_id,action,resource_type,resource_id,payload,created_at)
      VALUES ('','proven-user','account.credentials.activate','account',$1,'{}',now()-interval '1 minute'),
      ('','proven-user','personal_space.purged','tenant','deleted-proven','{}',now()),
      ('','reused-user','account.credentials.activate','account',$1,'{}',now()-interval '1 minute'),
      ('','reused-user','account.credentials.activate','account',$2,'{}',now()-interval '1 minute'),
      ('','reused-user','personal_space.purged','tenant','deleted-ambiguous','{}',now())`,
      [alice.accountId, bob.accountId]
    );
    await migrate(pool, resolve('migrations'), schema, {
      allowUuidV7DataRewrite: true,
      allowRuntimeIdentityRename: true
    });
    expect(
      (await pool.query('SELECT * FROM identity_account_credentials ORDER BY account_id')).rows
    ).toEqual(credentials);
    expect((await pool.query('SELECT * FROM identity_account_sessions ORDER BY id')).rows).toEqual(
      sessions
    );
    expect(
      (await pool.query('SELECT id,target_account_id FROM personal_space_deletions ORDER BY id'))
        .rows
    ).toEqual([
      { id: 'ambiguous', target_account_id: null },
      { id: 'proven', target_account_id: alice.accountId },
      { id: 'unknown', target_account_id: null }
    ]);
    expect(
      (await app.inject({ url: '/api/v1/account/profile', headers: { cookie: aliceCookie } }))
        .statusCode
    ).toBe(200);
  });
  it('requires fresh account proof and preserves shared resources and historical authors after handover', async () => {
    const { app, pool, register, login } = await world();
    const alice = await register();
    const before = await profile(app, alice);
    const personalTenant = before.contexts[0].tenantId;
    await pool.query(
      `INSERT INTO agent_runs(id,tenant_id,workspace_id,authority,idempotency_key,idempotency_digest,status,input,budget,usage,lease_generation,barrier,driver_state,created_at,updated_at,execution_kind)
      VALUES('closure-checkpoint-run',$1,'workspace','fixture','closure-checkpoint-run','closure-checkpoint-run','succeeded','{}','{}','{}',1,'null','null',now(),now(),'legacy')`,
      [personalTenant]
    );
    await new PgWorkingCheckpointStore(pool).save(
      { tenantId: personalTenant, workspaceId: 'workspace' },
      createWorkingCheckpoint(workingCheckpointFixture('closure-checkpoint-run', personalTenant)),
      0
    );
    const savedMemory = await app.inject({
      method: 'POST',
      url: '/api/v1/memory/records',
      headers: { cookie: alice },
      payload: {
        commandId: 'personal-memory',
        expectedRevision: 0,
        scope: { kind: 'personal', id: before.accountId },
        title: '个人记忆',
        body: 'personal memory must be erased on account closure',
        enabled: true,
        private: false
      }
    });
    expect(savedMemory.statusCode, savedMemory.body).toBe(200);
    const again = cookieOf(await login());
    const incorrect = await app.inject({
      method: 'POST',
      url: '/api/v1/account/close',
      headers: { cookie: alice },
      payload: { ...confirmation, currentPassword: 'wrong' }
    });
    expect(incorrect.statusCode).toBe(401);
    const forged = await app.inject({
      method: 'POST',
      url: '/api/v1/account/close',
      headers: { cookie: alice },
      payload: { ...confirmation, accountId: 'other' }
    });
    expect(forged.statusCode).toBe(400);
    expect(await profile(app, alice)).toEqual(before);
    const bob = await register('bob@example.test');
    const team = await teamWithTwoOwners(app, alice, bob);
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/model-providers?scope=platform',
      headers: { cookie: alice, 'x-keeco-context': team.contextId },
      payload: { providerKey: 'shared', name: 'Shared', baseUrl: 'https://example.invalid/v1' }
    });
    expect(created.statusCode).toBe(201);
    await pool.query(
      "INSERT INTO artifacts(id,tenant_id,name,media_type,status,created_by) VALUES ('shared-history',$1,'Shared history','text/plain','available',$2)",
      [team.id, team.contextId]
    );
    const preview = await app.inject({
      url: '/api/v1/account/closure-preview',
      headers: { cookie: alice }
    });
    expect(preview.json()).toMatchObject({ blockers: [], sharedHistoryRetained: true });
    const closed = await close(app, alice);
    expect(closed.statusCode, closed.body).toBe(200);
    expect(
      (
        await pool.query('SELECT 1 FROM agent_working_checkpoints WHERE tenant_id=$1', [
          personalTenant
        ])
      ).rowCount
    ).toBe(0);
    expect(
      (
        await pool.query('SELECT 1 FROM memory_records WHERE owner_account_id=$1', [
          before.accountId
        ])
      ).rowCount
    ).toBe(0);
    for (const table of ['memory_versions', 'memory_commands'])
      expect(
        (await pool.query(`SELECT 1 FROM ${table} WHERE record_id=$1`, [savedMemory.json().id]))
          .rowCount
      ).toBe(0);
    expect(closed.headers['set-cookie']).toContain('Max-Age=0');
    const receipt = closed.json().closure;
    expect(
      (await app.inject({ url: `/api/v1/account/closure-status?id=${receipt.id}` })).json()
    ).toEqual({ closure: receipt });
    for (const cookie of [alice, again])
      expect(
        (await app.inject({ url: '/api/v1/account/profile', headers: { cookie } })).statusCode
      ).toBe(401);
    expect((await login()).statusCode).toBe(401);
    for (const table of ['identity_account_credentials', 'identity_account_sessions'])
      expect(
        (await pool.query(`SELECT 1 FROM ${table} WHERE account_id=$1`, [before.accountId]))
          .rowCount
      ).toBe(0);
    expect(
      (await pool.query('SELECT status FROM identity_accounts WHERE id=$1', [before.accountId]))
        .rows[0].status
    ).toBe('disabled');
    expect(
      (await pool.query('SELECT id FROM identity_users WHERE id=$1', [before.contexts[0].id]))
        .rowCount
    ).toBe(0);
    expect(
      (await pool.query('SELECT status FROM identity_users WHERE id=$1', [team.contextId])).rows[0]
        .status
    ).toBe('archived');
    expect(
      (await pool.query("SELECT created_by FROM artifacts WHERE id='shared-history'")).rows[0]
        .created_by
    ).toBe(team.contextId);
    const models = await app.inject({
      url: '/api/v1/model-providers?scope=platform',
      headers: { cookie: bob, 'x-keeco-context': team.bobContext }
    });
    expect(models.json().data).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: created.json().data.id })])
    );
    const newCookie = await register();
    const newProfile = await profile(app, newCookie);
    expect(newProfile.accountId).not.toBe(before.accountId);
    expect(newProfile.contexts).toHaveLength(1);
    expect(
      (
        await app.inject({
          url: '/api/v1/models/available',
          headers: { cookie: newCookie, 'x-keeco-context': team.contextId }
        })
      ).statusCode
    ).toBe(403);
  });

  it('rechecks ownership under shared tenant locks when two owners close concurrently', async () => {
    const { app, pool, register } = await world();
    const alice = await register();
    const bob = await register('bob@example.test');
    const team = await teamWithTwoOwners(app, alice, bob);
    const results = await Promise.all([close(app, alice), close(app, bob)]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const blocked = results.find((r) => r.statusCode === 409)!;
    expect(blocked.json().blockers).toContainEqual(
      expect.objectContaining({ code: 'last_administrator', tenantId: team.id })
    );
    const remaining = await pool.query(
      "SELECT m.user_id FROM identity_account_memberships m JOIN identity_accounts a ON a.id=m.account_id AND a.status='active' WHERE m.tenant_id=$1 AND m.status='linked'",
      [team.id]
    );
    expect(remaining.rowCount).toBe(1);
    const survivor = results[0]!.statusCode === 409 ? alice : bob;
    expect(
      (await app.inject({ url: '/api/v1/account/profile', headers: { cookie: survivor } }))
        .statusCode
    ).toBe(200);
    expect((await pool.query('SELECT 1 FROM identity_account_closures')).rowCount).toBe(1);
  });

  it('rolls back personal deletion, membership changes and credentials when the final write fails', async () => {
    const { app, pool, register } = await world();
    const alice = await register();
    const before = await profile(app, alice);
    const bob = await register('bob@example.test');
    const team = await teamWithTwoOwners(app, alice, bob);
    await pool.query(
      "CREATE FUNCTION reject_closure_fixture() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture closure failure'; END $$"
    );
    await pool.query(
      'CREATE TRIGGER reject_closure_fixture BEFORE INSERT ON identity_account_closures FOR EACH ROW EXECUTE FUNCTION reject_closure_fixture()'
    );
    const failed = await close(app, alice);
    expect(failed.statusCode).toBe(500);
    const after = await profile(app, alice);
    expect(after.contexts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: before.contexts[0].id }),
        expect.objectContaining({ id: team.contextId, state: 'active' })
      ])
    );
    expect((await pool.query('SELECT 1 FROM personal_space_deletions')).rowCount).toBe(0);
    expect(
      (
        await pool.query('SELECT 1 FROM identity_account_credentials WHERE account_id=$1', [
          before.accountId
        ])
      ).rowCount
    ).toBe(1);
    await pool.query('DROP TRIGGER reject_closure_fixture ON identity_account_closures');
    expect((await close(app, alice)).statusCode).toBe(200);
  });

  it('tracks earlier personal-space bytes after recreation and completes only after the cleanup owner succeeds', async () => {
    const { app, pool, register } = await world();
    const cookie = await register();
    const before = await profile(app, cookie);
    await pool.query(
      "INSERT INTO artifacts(id,tenant_id,name,media_type,status,blob_key,created_by) VALUES ('old-private-artifact',$1,'Private','text/plain','available','private/old',$2)",
      [before.contexts[0].tenantId, before.contexts[0].id]
    );
    const deleted = await app.inject({
      method: 'POST',
      url: '/api/v1/account/personal-space/delete',
      headers: { cookie }
    });
    expect(deleted.statusCode, deleted.body).toBe(202);
    const oldReceipt = deleted.json().deletion;
    expect(
      (await app.inject({ url: `/api/v1/account/deletion-status?id=${oldReceipt.id}` })).json()
    ).toEqual({ deletion: oldReceipt });
    expect(
      (
        await pool.query('SELECT target_account_id FROM personal_space_deletions WHERE id=$1', [
          oldReceipt.id
        ])
      ).rows[0].target_account_id
    ).toBe(before.accountId);
    const recreated = await app.inject({
      method: 'POST',
      url: '/api/v1/account/personal-space',
      headers: { cookie },
      payload: {}
    });
    expect(recreated.statusCode).toBe(201);
    const closed = await close(app, cookie);
    expect(closed.statusCode, closed.body).toBe(202);
    const receipt = closed.json().closure;
    expect(receipt.status).toBe('pending_bytes');
    expect(
      (
        await pool.query('SELECT 1 FROM identity_account_closure_deletions WHERE closure_id=$1', [
          receipt.id
        ])
      ).rowCount
    ).toBe(2);
    const unavailable = new PersonalSpaceCleanup(pool, null, null);
    await expect(unavailable.runOnce()).rejects.toThrow('remains pending');
    const blobs = new InMemoryBlobStore();
    blobs.blobs.set('private/old', Buffer.from('private data'));
    blobs.staging.set('old-private-artifact', Buffer.from('staging'));
    const restarted = new PersonalSpaceCleanup(pool, blobs, null);
    await restarted.runOnce();
    expect(blobs.blobs.size).toBe(0);
    expect(blobs.staging.size).toBe(0);
    expect(
      (await app.inject({ url: `/api/v1/account/closure-status?id=${receipt.id}` })).json()
    ).toEqual({ closure: { id: receipt.id, status: 'completed' } });
    expect((await app.inject({ url: '/api/v1/account/closure-preview' })).statusCode).toBe(401);
    expect(
      (await app.inject({ url: '/api/v1/account/closure-status?id=not-a-receipt' })).statusCode
    ).toBe(404);
  });

  it('does not guess ownership of pending historical deletions and supports accounts without personal spaces', async () => {
    const { app, pool, register } = await world();
    const cookie = await register();
    await app.inject({
      method: 'POST',
      url: '/api/v1/account/personal-space/delete',
      headers: { cookie }
    });
    await pool.query(
      "INSERT INTO personal_space_deletions(id,target_tenant_id,status) VALUES ('unmapped-history','old-deleted-space','pending_bytes')"
    );
    const refused = await close(app, cookie);
    expect(refused.statusCode).toBe(409);
    expect(refused.json().blockers).toEqual([{ code: 'historical_cleanup_unresolved' }]);
    expect(
      (await app.inject({ url: '/api/v1/account/profile', headers: { cookie } })).statusCode
    ).toBe(200);
    await new PersonalSpaceCleanup(pool, null, null).runOnce();
    expect((await close(app, cookie)).statusCode).toBe(200);
  });

  it('requires enterprise administrator handover without allowing managed credentials to close the account', async () => {
    const { app, pool, register, store } = await world();
    const cookie = await register();
    const owner = await profile(app, cookie);
    const enterpriseId = configSchema.parse({}).runtime.tenantId;
    const user = await store.createUser({
      id: 'enterprise-owner',
      tenantId: enterpriseId,
      email: 'managed@example.test',
      displayName: 'Managed',
      roles: ['tenant_admin'],
      passwordHash: await hashPassword('managed-password-123')
    });
    // Fixture represents an already-proven enterprise invitation association.
    await pool.query('UPDATE identity_account_memberships SET account_id=$1 WHERE user_id=$2', [
      owner.accountId,
      user.id
    ]);
    const managedLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: user.email, password: 'managed-password-123' }
    });
    expect(managedLogin.statusCode, managedLogin.body).toBe(200);
    const managedCookie = cookieOf(managedLogin);
    expect((await close(app, managedCookie)).statusCode).toBe(401);
    const refused = await close(app, cookie);
    expect(refused.statusCode).toBe(409);
    expect(refused.json().blockers).toContainEqual({
      code: 'last_administrator',
      contextId: user.id,
      tenantId: user.tenantId
    });
    await store.createUser({
      id: 'successor',
      tenantId: enterpriseId,
      email: 'successor@example.test',
      displayName: 'Successor',
      roles: ['tenant_admin'],
      passwordHash: 'unusable:test'
    });
    const competing = await pool.connect();
    let racingClosure: ReturnType<typeof close> | undefined;
    try {
      await competing.query('BEGIN');
      const pid = (await competing.query<{ pid: number }>('SELECT pg_backend_pid() AS pid'))
        .rows[0]!.pid;
      await competing.query("SELECT id FROM identity_users WHERE id='successor' FOR UPDATE");
      racingClosure = close(app, cookie);
      await expect
        .poll(
          async () =>
            (
              await pool.query(
                'SELECT 1 FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid))',
                [pid]
              )
            ).rowCount,
          { timeout: 5000 }
        )
        .toBeGreaterThan(0);
      await competing.query("UPDATE identity_users SET status='suspended' WHERE id='successor'");
      await competing.query('COMMIT');
      const result = await racingClosure;
      expect(result.statusCode, result.body).toBe(409);
      expect(result.json().blockers).toContainEqual(
        expect.objectContaining({ code: 'last_administrator' })
      );
    } finally {
      await competing.query('ROLLBACK');
      competing.release();
      await racingClosure;
    }
    await store.setUserStatus('successor', 'active', new Date().toISOString());
    expect((await close(app, cookie)).statusCode).toBe(200);
    expect((await store.getUser(user.id))?.status).toBe('archived');
    expect((await store.getUser('successor'))?.status).toBe('active');
    expect(
      (await app.inject({ url: '/api/v1/me', headers: { cookie: managedCookie } })).statusCode
    ).toBe(401);
  });

  it('refuses active personal uploads without cancelling work or revoking the account', async () => {
    const { app, pool, register } = await world();
    const cookie = await register();
    const before = await profile(app, cookie);
    await pool.query(
      "INSERT INTO artifacts(id,tenant_id,name,media_type,status,created_by) VALUES ('upload-in-flight',$1,'Active','text/plain','uploading',$2)",
      [before.contexts[0].tenantId, before.contexts[0].id]
    );
    const response = await close(app, cookie);
    expect(response.statusCode, response.body).toBe(409);
    expect(response.json().code).toBe('personal_space_busy');
    expect(await profile(app, cookie)).toEqual(before);
    expect(
      (await pool.query("SELECT status FROM artifacts WHERE id='upload-in-flight'")).rows[0].status
    ).toBe('uploading');
    expect((await pool.query('SELECT 1 FROM identity_account_closures')).rowCount).toBe(0);
  });
});
