import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

/** Operator repair of an explicitly verified pair, never an email-based login rule.
 * Keeps both user IDs, personal ownership, team/role rows and authored resources.
 * The old legacy account is retained; it must have no other members/credentials.
 */
export async function linkFeishuMember(pool, input, apply = false) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const binding = (
      await db.query(
        `SELECT e.account_id,a.owner_user_id FROM identity_account_external_identities e
       JOIN identity_accounts a ON a.id=e.account_id AND a.status='active' AND a.authentication_mode='account'
       WHERE e.account_id=$1 AND e.provider='feishu' AND e.client_id=$2 AND e.open_id=$3 AND e.external_org_id=$4
       FOR UPDATE OF a,e`,
        [input.accountId, input.clientId, input.openId, input.externalOrg]
      )
    ).rows[0];
    assert.ok(binding?.owner_user_id, 'Verified Feishu account/subject does not match');
    const member = (
      await db.query(
        `SELECT m.account_id,m.tenant_id FROM identity_account_memberships m
       JOIN identity_users u ON u.id=m.user_id AND u.tenant_id=m.tenant_id AND u.status='active'
       JOIN identity_tenants t ON t.id=m.tenant_id AND t.kind='organization' AND t.status='active'
       WHERE m.user_id=$1 AND m.tenant_id=$2 AND m.status='linked' FOR UPDATE OF m,u,t`,
        [input.memberId, input.tenantId]
      )
    ).rows[0];
    assert.ok(member, 'Active enterprise membership does not match');
    if (member.account_id === input.accountId) {
      await db.query('ROLLBACK');
      return { alreadyLinked: true, applied: false };
    }
    const old = (
      await db.query(
        `SELECT id FROM identity_accounts a WHERE id=$1 AND status='active' AND authentication_mode='legacy'
       AND (owner_user_id=$2 OR owner_user_id IS NULL) AND personal_enrolled_at IS NULL
       AND NOT EXISTS(SELECT 1 FROM identity_account_credentials c WHERE c.account_id=a.id)
       AND NOT EXISTS(SELECT 1 FROM identity_account_memberships m WHERE m.account_id=a.id AND m.user_id<>$2)
       AND NOT EXISTS(SELECT 1 FROM identity_account_external_identities e WHERE e.account_id=a.id)
       FOR UPDATE`,
        [member.account_id, input.memberId]
      )
    ).rows[0];
    assert.ok(old, 'Refusing to move an independent account or multiple memberships');
    assert.equal(
      (
        await db.query(
          'SELECT 1 FROM identity_account_memberships WHERE account_id=$1 AND tenant_id=$2',
          [input.accountId, input.tenantId]
        )
      ).rowCount,
      0,
      'Target already has membership history in this organization'
    );
    assert.equal(
      (
        await db.query('SELECT 1 FROM identity_external_identities WHERE identity_user_id=$1', [
          input.memberId
        ])
      ).rowCount,
      0,
      'Legacy external binding requires a separate verified migration'
    );
    const teams = (
      await db.query('SELECT team_id FROM team_members WHERE user_id=$1 ORDER BY team_id', [
        input.memberId
      ])
    ).rows.map((row) => row.team_id);
    const receipt = {
      accountId: input.accountId,
      memberId: input.memberId,
      tenantId: input.tenantId,
      previousAccountId: member.account_id,
      teams,
      applied: apply
    };
    if (apply) {
      await db.query('UPDATE identity_accounts SET owner_user_id=NULL WHERE id=$1', [
        member.account_id
      ]);
      await db.query('UPDATE identity_account_memberships SET account_id=$1 WHERE user_id=$2', [
        input.accountId,
        input.memberId
      ]);
      await db.query(
        `INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at)
         VALUES ($1,NULL,'account',$2,'account.feishu.member.repair','identity_user',$3,$4,now())`,
        [
          input.tenantId,
          input.accountId,
          input.memberId,
          JSON.stringify({ ...receipt, reason: input.reason })
        ]
      );
      await db.query('COMMIT');
    } else await db.query('ROLLBACK');
    return receipt;
  } catch (error) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    db.release();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { loadConfig } = await import('@keeco/config');
  const { createPool } = await import('@keeco/storage');
  const { readFile } = await import('node:fs/promises');
  const [configPath, repairPath, mode] = process.argv.slice(2);
  assert.ok(configPath && repairPath, 'Usage: link-feishu-member.mjs CONFIG REPAIR_JSON [--apply]');
  assert.ok(!mode || mode === '--apply');
  const input = JSON.parse(await readFile(repairPath, 'utf8'));
  assert.ok(input.reason, 'Operator verification reason is required');
  const config = await loadConfig(configPath);
  const pool = createPool(config.database, () => {});
  try {
    console.log(JSON.stringify(await linkFeishuMember(pool, input, mode === '--apply')));
  } finally {
    await pool.end();
  }
}
