// Explicit, audited data cutover. Runtime authentication never calls this module.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { newEntityId } from '@keeco/ids';
import { loadConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';
const qi = (s) => '"' + s.replaceAll('"', '""') + '"';
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const retainedPassword = (row) =>
  row.tenant_kind === 'personal' &&
  /^\$pbkdf2-sha256\$(?:600000|[6-9]\d{5}|[1-4]\d{6}|5000000)\$[A-Za-z0-9_-]{22,}\$[A-Za-z0-9_-]{43,}$/.test(
    row.password_hash
  );
async function inventory(db) {
  const { rows } =
    await db.query(`SELECT a.id,a.status,a.owner_user_id,u.tenant_id,t.kind AS tenant_kind,u.email,u.display_name,u.password_hash,
 EXISTS(SELECT 1 FROM identity_account_memberships m WHERE m.account_id=a.id AND m.user_id=u.id AND m.status='linked') AS owner_linked
 FROM identity_accounts a LEFT JOIN identity_users u ON u.id=a.owner_user_id LEFT JOIN identity_tenants t ON t.id=u.tenant_id
 WHERE a.authentication_mode='legacy' ORDER BY a.id`);
  const { rows: conflicts } =
    await db.query(`SELECT lower(btrim(u.email)) AS email FROM identity_accounts a JOIN identity_users u ON u.id=a.owner_user_id
 WHERE a.authentication_mode='legacy' GROUP BY lower(btrim(u.email)) HAVING count(*)>1
 UNION SELECT u.email FROM identity_accounts a JOIN identity_users u ON u.id=a.owner_user_id JOIN identity_account_credentials c ON c.email=lower(btrim(u.email)) AND c.account_id<>a.id WHERE a.authentication_mode='legacy'`);
  const invalid = rows.filter(
    (r) => !r.owner_user_id || !r.owner_linked || !r.email || !/^\S+@\S+\.\S+$/.test(r.email)
  );
  const { rows: sessions } = await db.query(
    `SELECT s.id,s.user_id FROM identity_sessions s WHERE s.revoked_at IS NULL ORDER BY s.id`
  );
  const plan = {
    accounts: rows.map((r) => ({
      accountId: r.id,
      ownerUserId: r.owner_user_id,
      tenantId: r.tenant_id,
      status: r.status,
      password: retainedPassword(r) ? 'preserve-personal-adaptive' : 'require-fresh-account-proof'
    })),
    retiredSessionIds: sessions.map((s) => s.id),
    conflictingEmails: conflicts.map((r) => r.email),
    invalidAccountIds: invalid.map((r) => r.id)
  };
  return { rows, plan, digest: digest(plan) };
}
async function references(db, accountIds, userIds) {
  const { rows: columns } =
    await db.query(`SELECT c.table_name,c.column_name FROM information_schema.columns c JOIN information_schema.tables t USING(table_schema,table_name)
 WHERE c.table_schema=current_schema() AND t.table_type='BASE TABLE' AND c.data_type IN ('text','character varying')
 AND c.column_name IN ('account_id','owner_account_id','user_id','identity_user_id','owner_user_id','created_by','created_by_user_id')
 AND c.table_name NOT IN ('identity_account_credentials','identity_account_sessions','identity_auth_cutovers') ORDER BY 1,2`);
  const counts = {};
  for (const c of columns) {
    const ids = c.column_name.includes('account') ? accountIds : userIds;
    counts[c.table_name + '.' + c.column_name] = (
      await db.query(
        `SELECT count(*)::int AS n FROM ${qi(c.table_name)} WHERE ${qi(c.column_name)}=ANY($1::text[])`,
        [ids]
      )
    ).rows[0].n;
  }
  return counts;
}
export async function planAccountAuthCutover(pool) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const i = await inventory(c);
    const refs = await references(
      c,
      i.rows.map((r) => r.id),
      i.rows.map((r) => r.owner_user_id)
    );
    await c.query('COMMIT');
    return { ...i.plan, digest: i.digest, references: refs };
  } finally {
    await c.query('ROLLBACK').catch(() => {});
    c.release();
  }
}
export async function applyAccountAuthCutover(pool, expectedDigest) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(
      'LOCK TABLE identity_accounts,identity_users,identity_account_memberships,identity_account_credentials,identity_sessions IN SHARE ROW EXCLUSIVE MODE'
    );
    const i = await inventory(c);
    if (i.digest !== expectedDigest)
      throw Error('Cutover inventory changed; regenerate and review the plan');
    if (i.plan.conflictingEmails.length || i.plan.invalidAccountIds.length)
      throw Error('Unresolved identity ownership/email conflicts; no data changed');
    const accountIds = i.rows.map((r) => r.id),
      userIds = i.rows.map((r) => r.owner_user_id);
    const before = await references(c, accountIds, userIds);
    for (const r of i.rows) {
      await c.query(
        `INSERT INTO identity_account_credentials(account_id,email,display_name,password_hash) VALUES($1,$2,$3,$4)`,
        [
          r.id,
          r.email.trim().toLowerCase(),
          r.display_name,
          retainedPassword(r) ? r.password_hash : 'unusable:retired-credential'
        ]
      );
      await c.query("UPDATE identity_accounts SET authentication_mode='account' WHERE id=$1", [
        r.id
      ]);
    }
    // Old proofs do not carry independent account assurance. Never turn them into personal authority.
    await c.query('UPDATE identity_sessions SET revoked_at=now() WHERE revoked_at IS NULL');
    if (
      !(
        await c.query(
          "SELECT 1 FROM pg_constraint WHERE conrelid='identity_sessions'::regclass AND conname='identity_sessions_retired'"
        )
      ).rowCount
    )
      await c.query(
        'ALTER TABLE identity_sessions ADD CONSTRAINT identity_sessions_retired CHECK(revoked_at IS NOT NULL)'
      );
    await c.query(
      "ALTER TABLE identity_accounts ALTER COLUMN authentication_mode SET DEFAULT 'account'"
    );
    await c.query('DROP TRIGGER IF EXISTS account_initial_subject ON identity_account_memberships');
    await c.query('DROP FUNCTION IF EXISTS account_initial_subject()');
    if (
      !(
        await c.query(
          "SELECT 1 FROM pg_constraint WHERE conrelid='identity_accounts'::regclass AND conname='identity_accounts_account_auth_only'"
        )
      ).rowCount
    )
      await c.query(
        "ALTER TABLE identity_accounts ADD CONSTRAINT identity_accounts_account_auth_only CHECK(authentication_mode='account')"
      );
    const after = await references(c, accountIds, userIds);
    if (JSON.stringify(before) !== JSON.stringify(after))
      throw Error('Business reference counts changed; cutover rolled back');
    await c.query(
      `CREATE TABLE IF NOT EXISTS identity_auth_cutovers(id text PRIMARY KEY CHECK(keeco_is_uuid_v7(id)),plan_digest text NOT NULL,report jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now())`
    );
    const report = {
      id: newEntityId(),
      at: new Date().toISOString(),
      ...i.plan,
      digest: i.digest,
      references: after,
      accountIdsUnchanged: true,
      ownerReferencesUnchanged: true,
      historicalCredentialsRetained: true,
      legacySessionsRevoked: true
    };
    await c.query('INSERT INTO identity_auth_cutovers(id,plan_digest,report) VALUES($1,$2,$3)', [
      report.id,
      i.digest,
      report
    ]);
    await c.query('COMMIT');
    return report;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2),
    arg = (name) => args[args.indexOf(name) + 1];
  const config = await loadConfig(
    args.includes('--config') ? arg('--config') : 'config/local.yaml'
  );
  const pool = createPool(config.database, () => {});
  try {
    const result = args.includes('--apply')
      ? await applyAccountAuthCutover(pool, arg('--expect-plan'))
      : await planAccountAuthCutover(pool);
    const output = args.includes('--output')
      ? arg('--output')
      : '.local/account-auth-cutover-plan.json';
    writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { mode: 0o600 });
    console.log(
      JSON.stringify({
        output,
        digest: result.digest,
        accounts: result.accounts.length,
        conflicts: result.conflictingEmails.length,
        invalid: result.invalidAccountIds.length,
        applied: args.includes('--apply')
      })
    );
  } finally {
    await pool.end();
  }
}
