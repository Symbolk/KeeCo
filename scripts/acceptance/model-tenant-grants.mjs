// Isolated TEST-database rehearsal. No daily data, credentials or model calls.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { loadConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { repairModelTenantGrants } from '../maintenance/repair-model-tenant-grants.mjs';

const loaded = await loadConfig('.local/test-database.yaml');
assert.ok(loaded.database, 'Independent TEST database required');
const suffix = randomBytes(8).toString('hex');
const source = 'grant_source_' + suffix,
  target = 'grant_target_' + suffix;
const pool = createPool(loaded.database, () => {}),
  db = await pool.connect();
const modelId = newEntityId(),
  providerId = newEntityId(),
  grantId = newEntityId();
const fromTenant = newEntityId(),
  toTenant = newEntityId();
const options = { source, target, fromTenant, toTenant };
const checks = [];
try {
  for (const schema of [source, target]) {
    await db.query(`CREATE SCHEMA "${schema}"`);
    await db.query(
      `CREATE TABLE "${schema}".models (id text PRIMARY KEY,tenant_id text,provider_id text,model_id text,deleted boolean DEFAULT false)`
    );
    await db.query(
      `CREATE TABLE "${schema}".model_grants (id text PRIMARY KEY,tenant_id text,model_catalog_id text,scope text,subject_id text,status text,deleted boolean DEFAULT false)`
    );
    const tenantId = schema === source ? fromTenant : toTenant;
    await db.query(`INSERT INTO "${schema}".models VALUES ($1,$2,$3,'same-upstream',false)`, [
      modelId,
      tenantId,
      providerId
    ]);
    await db.query(`INSERT INTO "${schema}".model_grants VALUES ($1,$2,$3,'tenant',$4,$5,false)`, [
      grantId,
      tenantId,
      modelId,
      fromTenant,
      schema === source ? 'enabled' : 'active'
    ]);
  }
  await db.query(
    `CREATE TABLE "${target}".identity_tenants (id text PRIMARY KEY,kind text,status text)`
  );
  await db.query(`INSERT INTO "${target}".identity_tenants VALUES ($1,'organization','active')`, [
    toTenant
  ]);
  await db.query(
    `CREATE TABLE "${target}".identity_audit_log (id text PRIMARY KEY,tenant_id text,actor_user_id text,actor_kind text,actor_subject_id text,action text,resource_type text,resource_id text,payload jsonb,created_at timestamptz)`
  );
  const current = async () =>
    (await db.query(`SELECT * FROM "${target}".model_grants ORDER BY id`)).rows;
  const before = await current();
  const persist = async () => {};
  const preview = await repairModelTenantGrants(db, options, persist);
  assert.equal(preview.changes.length, 1);
  assert.deepEqual(await current(), before);
  checks.push('preview_preserves_rows');
  await assert.rejects(
    repairModelTenantGrants(db, { ...options, apply: true, expectedFingerprint: 'stale' }, persist),
    /Plan changed/
  );
  assert.deepEqual(await current(), before);
  checks.push('stale_plan_refused');
  await db.query(`UPDATE "${source}".model_grants SET status='revoked'`);
  await assert.rejects(repairModelTenantGrants(db, options, persist));
  assert.deepEqual(await current(), before);
  await db.query(`UPDATE "${source}".model_grants SET status='enabled'`);
  checks.push('revoked_original_refused');
  await db.query(`UPDATE "${source}".models SET provider_id=$1`, [newEntityId()]);
  await assert.rejects(repairModelTenantGrants(db, options, persist));
  await db.query(`UPDATE "${source}".models SET provider_id=$1`, [providerId]);
  checks.push('unproven_model_remap_refused');
  const conflictId = newEntityId();
  await db.query(
    `INSERT INTO "${target}".model_grants VALUES ($1,$2,$3,'tenant',$2,'active',false)`,
    [conflictId, toTenant, modelId]
  );
  await assert.rejects(repairModelTenantGrants(db, options, persist), /already has/);
  await db.query(`DELETE FROM "${target}".model_grants WHERE id=$1`, [conflictId]);
  checks.push('conflicting_grant_refused');
  await assert.rejects(
    repairModelTenantGrants(
      db,
      { ...options, apply: true, expectedFingerprint: preview.fingerprint },
      async () => {
        throw Error('receipt unavailable');
      }
    ),
    /receipt unavailable/
  );
  assert.deepEqual(await current(), before);
  assert.equal(
    (await db.query(`SELECT count(*) FROM "${target}".identity_audit_log`)).rows[0].count,
    '0'
  );
  checks.push('receipt_failure_rolls_back_update_and_audit');
  let persisted;
  const applied = await repairModelTenantGrants(
    db,
    { ...options, apply: true, expectedFingerprint: preview.fingerprint },
    async (receipt) => {
      persisted = receipt;
    }
  );
  assert.deepEqual(persisted, applied);
  assert.deepEqual(
    await current(),
    before.map((row) => ({ ...row, subject_id: toTenant }))
  );
  assert.equal(
    (await db.query(`SELECT count(*) FROM "${target}".identity_audit_log`)).rows[0].count,
    '1'
  );
  assert.equal(
    (
      await db.query(
        `SELECT count(*) FROM "${target}".model_grants WHERE subject_id=tenant_id AND status='active'`
      )
    ).rows[0].count,
    '1'
  );
  checks.push('exact_grant_restored_with_audit_and_original_id');
  assert.equal((await repairModelTenantGrants(db, options, persist)).changes.length, 0);
  checks.push('repeat_preview_has_no_work');
  // Demonstrate the receipt can restore the exact original without changing IDs.
  await db.query(
    `UPDATE "${target}".model_grants SET subject_id=$1 WHERE id=$2 AND subject_id=$3`,
    [applied.changes[0].before.subject_id, grantId, toTenant]
  );
  assert.deepEqual(await current(), before);
  checks.push('receipt_restores_original');
} finally {
  for (const schema of [source, target])
    await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  db.release();
  await pool.end();
}
console.log(JSON.stringify({ passed: true, isolated: true, cleaned: true, checks }));
