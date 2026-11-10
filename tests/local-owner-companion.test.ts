import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { SqliteAccountIdentityStore } from '@keeco/identity';
import { SqliteSessionStore, SqlitePersonalCompanion } from '@keeco/session';
import { CompanionExecution, companionPolicyReader } from '@keeco/h2h';
import { defaultCompanionSettings } from '@keeco/contracts';
import { ensureTestLocalOwner } from './helpers/local-owner.js';

it('migrates companion goals once, preserves input evidence and resolves only verified local policy aliases', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-owner-companion-'));
  let db = await SqliteDatabase.open(join(root, 'state.sqlite'));
  try {
    const legacy = await SqliteAccountIdentityStore.open(db, {
      sessionTtlMs: 60000,
      rememberMeTtlMs: 60000
    });
    const login = await legacy.localDefault({ ip: null, userAgent: null });
    const accountId = login.login.principal.authentication.accountId;
    const user = (await legacy.ownerUser(accountId))!;
    const sessions = new SqliteSessionStore(db, {
      bindSessionRun: async () => {
        throw Error('no execution in migration test');
      }
    });
    await sessions.initialize();
    const sessionId = newEntityId(),
      goalId = newEntityId();
    await sessions.createSession({
      sessionId,
      tenantId: login.tenantId,
      workspaceId: newEntityId(),
      ownerType: 'human',
      ownerId: user.userId,
      title: '考拉',
      now: new Date(),
      aliases: [{ sourceKind: 'personal-companion', sourceId: accountId }]
    });
    const stamp = { accountId, revision: 3, continuous: true as const };
    const authorization = JSON.stringify({
      principalId: user.userId,
      companionPolicy: stamp,
      creationDigest: 'original-evidence'
    });
    const ceiling = JSON.stringify({ companionPolicy: stamp, otherEvidence: 'unchanged' });
    await db.query(
      `INSERT INTO session_goals(id,session_id,tenant_id,revision,objective,authorization,created_at,updated_at) VALUES(?,?,?,7,'继续原任务',?,0,0)`,
      [goalId, sessionId, login.tenantId, authorization]
    );
    await db.query(
      `INSERT INTO session_inputs(id,session_id,tenant_id,input_seq,actor_type,actor_id,authority_ceiling,kind,content,created_at,updated_at) VALUES(?,?,?,1,'human',?,?,'message','{}',0,0)`,
      [newEntityId(), sessionId, login.tenantId, user.userId, ceiling]
    );
    const owner = await ensureTestLocalOwner(db);
    const secondAccount = newEntityId();
    await db.query('INSERT INTO identity_accounts(id,owner_user_id,created_at) VALUES(?,?,?)', [
      secondAccount,
      user.userId,
      new Date().toISOString()
    ]);
    await db.query(
      'INSERT INTO host_owner_legacy_accounts(account_id,owner_id,migrated_at) VALUES(?,?,?)',
      [secondAccount, owner.ownerId, new Date().toISOString()]
    );
    await db.query(
      "INSERT INTO session_aliases(tenant_id,source_kind,source_id,session_id,created_at) VALUES(?,'personal-companion',?,?,1)",
      [owner.tenantId, secondAccount, sessionId]
    );
    const companion = new SqlitePersonalCompanion(db, sessions, newEntityId());
    const conflictingSession = newEntityId();
    await sessions.createSession({
      sessionId: conflictingSession,
      tenantId: owner.tenantId,
      workspaceId: newEntityId(),
      ownerType: 'human',
      ownerId: owner.userId,
      title: '已有会话',
      now: new Date(),
      aliases: [{ sourceKind: 'personal-companion', sourceId: owner.ownerId }]
    });
    await expect(companion.read(owner)).rejects.toThrow(/UNIQUE/);
    expect(
      (await db.query('SELECT revision,authorization FROM session_goals WHERE id=?', [goalId])).rows
    ).toEqual([{ revision: 7, authorization }]);
    expect(
      (
        await db.query(
          "SELECT session_id FROM session_aliases WHERE source_kind='personal-companion' AND source_id=?",
          [owner.ownerId]
        )
      ).rows
    ).toEqual([{ session_id: conflictingSession }]);
    await db.query(
      "DELETE FROM session_aliases WHERE source_kind='personal-companion' AND source_id=? AND session_id=?",
      [owner.ownerId, conflictingSession]
    );
    expect(await companion.read(owner)).toEqual({ sessionId });
    const aliases = await db.query(
      "SELECT source_id FROM session_aliases WHERE tenant_id=? AND source_kind='personal-companion' AND session_id=?",
      [owner.tenantId, sessionId]
    );
    expect(aliases.rows.map((row) => row.source_id).sort()).toEqual(
      [accountId, secondAccount, owner.ownerId].sort()
    );
    const goal = (await db.query('SELECT * FROM session_goals WHERE id=?', [goalId])).rows[0]!;
    expect(JSON.parse(String(goal.authorization))).toEqual({
      principalId: owner.userId,
      companionPolicy: { ownerId: owner.ownerId, revision: 3, continuous: true },
      creationDigest: 'original-evidence'
    });
    expect(goal.revision).toBe(8);
    expect((await db.query('SELECT * FROM companion_goal_owner_backup')).rows).toEqual([
      { goal_id: goalId, authorization, revision: 7 }
    ]);
    expect((await db.query('SELECT authority_ceiling FROM session_inputs')).rows).toEqual([
      { authority_ceiling: ceiling }
    ]);
    const settings = { ...defaultCompanionSettings(), enabled: true, continuous: true };
    await db.query(
      'CREATE TABLE companion_settings(owner_id TEXT PRIMARY KEY,revision INTEGER,execution_revision INTEGER,settings TEXT,updated_at TEXT)'
    );
    await db.query('INSERT INTO companion_settings VALUES(?,5,3,?,?)', [
      owner.ownerId,
      JSON.stringify(settings),
      new Date().toISOString()
    ]);
    const reader = companionPolicyReader(
      async (sql, values) => (await db.query(sql, values)).rows,
      'local-owner'
    );
    const execution = new CompanionExecution(companion, reader);
    const principal = {
      tenantId: owner.tenantId,
      workspaceId: '',
      subject: { kind: 'user' as const, id: owner.userId },
      source: 'http-session' as const,
      delegatedBy: null
    };
    expect(
      (await execution.validate(principal, sessionId, await reader.inputPolicy(sessionId, 1))).stamp
    ).toEqual({ ownerId: owner.ownerId, revision: 3, continuous: true });
    await expect(
      execution.validate(principal, sessionId, { ...stamp, accountId: newEntityId() })
    ).rejects.toThrow('companion_policy_changed');
    await expect(
      execution.validate(principal, sessionId, { ...stamp, ownerId: owner.ownerId })
    ).rejects.toThrow('companion_policy_changed');
    await expect(
      execution.validate(principal, sessionId, { ...stamp, revision: 2 })
    ).rejects.toThrow('companion_policy_changed');
    const cloud = companionPolicyReader(async () => {
      throw Error('must not query local mappings');
    });
    expect(await cloud.resolveLegacyPolicy!(sessionId, stamp)).toEqual(stamp);
    await db.close();
    db = await SqliteDatabase.open(join(root, 'state.sqlite'));
    const reopened = new SqlitePersonalCompanion(
      db,
      new SqliteSessionStore(db, {
        bindSessionRun: async () => {
          throw Error('no execution in migration test');
        }
      }),
      newEntityId()
    );
    expect(await reopened.read(owner)).toEqual({ sessionId });
    expect((await db.query('SELECT revision FROM session_goals')).rows).toEqual([{ revision: 8 }]);
    expect((await db.query('SELECT authorization FROM companion_goal_owner_backup')).rows).toEqual([
      { authorization }
    ]);
    expect((await db.query('SELECT authority_ceiling FROM session_inputs')).rows).toEqual([
      { authority_ceiling: ceiling }
    ]);
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
