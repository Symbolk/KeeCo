// Repair a proven legacy tenant remap; never infer authorization from names.
// Preview: node SCRIPT CONFIG SOURCE TARGET OLD_TENANT NEW_TENANT RECEIPT
// Apply: append --apply EXPECTED_FINGERPRINT (use a fresh receipt path).
// A receipt contains exact before/after rows and is written before COMMIT.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { loadConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';

const identifier = /^[a-z_][a-z0-9_]{0,62}$/;

export async function repairModelTenantGrants(db, options, persist) {
  const { source, target, fromTenant, toTenant, apply = false, expectedFingerprint } = options;
  assert.ok(identifier.test(source) && identifier.test(target) && source !== target);
  assert.ok(fromTenant && toTenant && fromTenant !== toTenant);
  const table = (schema, name) => `"${schema}"."${name}"`;
  const grants = table(target, 'model_grants');
  await db.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
  try {
    // Freeze source evidence and targets, including absent/conflicting rows.
    for (const schema of [source, target]) {
      await db.query(
        `LOCK TABLE ${table(schema, 'model_grants')}, ${table(schema, 'models')} IN SHARE ROW EXCLUSIVE MODE`
      );
    }
    const tenant = (
      await db.query(
        `SELECT id FROM ${table(target, 'identity_tenants')} WHERE id=$1 AND kind IN ('organization','team') AND status='active' FOR SHARE`,
        [toTenant]
      )
    ).rows;
    assert.equal(tenant.length, 1, 'Active target enterprise required');
    const rows = (
      await db.query(
        `SELECT to_jsonb(g) AS before, to_jsonb(s) AS source_grant,
         to_jsonb(m) AS target_model, to_jsonb(sm) AS source_model,
         EXISTS (SELECT 1 FROM ${grants} other WHERE other.tenant_id=g.tenant_id
           AND other.model_catalog_id=g.model_catalog_id AND other.scope='tenant'
           AND other.subject_id=$2 AND NOT other.deleted AND other.id<>g.id) AS conflict
       FROM ${grants} g
       LEFT JOIN ${table(source, 'model_grants')} s ON s.id=g.id
       LEFT JOIN ${table(target, 'models')} m ON m.id=g.model_catalog_id AND m.tenant_id=g.tenant_id
       LEFT JOIN ${table(source, 'models')} sm ON sm.id=g.model_catalog_id
       WHERE g.tenant_id=$2 AND g.scope='tenant' AND g.subject_id=$1 AND NOT g.deleted
       ORDER BY g.id`,
        [fromTenant, toTenant]
      )
    ).rows;
    for (const {
      before,
      source_grant: original,
      target_model: model,
      source_model: oldModel,
      conflict
    } of rows) {
      assert.ok(!conflict, 'Target already has a tenant grant for this model');
      assert.ok(original && model && oldModel, 'Missing original grant or model evidence');
      assert.equal(before.status, 'active', 'Only active historical grants may be repaired');
      assert.equal(original.tenant_id, fromTenant);
      assert.equal(original.subject_id, fromTenant);
      assert.equal(original.scope, 'tenant');
      assert.ok(['active', 'enabled'].includes(original.status));
      assert.ok(original.deleted !== true);
      assert.equal(original.model_catalog_id, before.model_catalog_id);
      assert.equal(model.tenant_id, toTenant);
      assert.equal(oldModel.tenant_id, fromTenant);
      assert.equal(model.id, oldModel.id);
      assert.equal(model.provider_id, oldModel.provider_id);
      assert.equal(model.model_id, oldModel.model_id);
      assert.ok(!model.deleted && oldModel.deleted !== true);
    }
    const changes = rows.map(({ before }) => ({
      before,
      after: { ...before, subject_id: toTenant }
    }));
    const fingerprint = createHash('sha256')
      .update(JSON.stringify({ source, target, fromTenant, toTenant, changes }))
      .digest('hex');
    if (apply) {
      assert.ok(changes.length, 'No grants to repair');
      assert.equal(expectedFingerprint, fingerprint, 'Plan changed; preview and review again');
      for (const { before } of changes) {
        const result = await db.query(
          `UPDATE ${grants} SET subject_id=$1 WHERE id=$2 AND tenant_id=$3 AND subject_id=$4 AND scope='tenant' AND status='active' AND NOT deleted`,
          [toTenant, before.id, toTenant, fromTenant]
        );
        assert.equal(result.rowCount, 1);
      }
      await db.query(
        `INSERT INTO ${table(target, 'identity_audit_log')}
         (id,tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at)
         VALUES ($1,$2,NULL,'service','maintenance:model-tenant-grants','model.grants.tenant-remap','model_grants','',$3,now())`,
        [
          newEntityId(),
          toTenant,
          JSON.stringify({ source, target, fromTenant, toTenant, fingerprint, changes })
        ]
      );
    }
    const receipt = {
      mode: apply ? 'apply' : 'preview',
      at: new Date().toISOString(),
      source,
      target,
      fromTenant,
      toTenant,
      fingerprint,
      changes
    };
    // A failed receipt write rolls back the transaction. The database audit is
    // authoritative if the process stops between COMMIT and reporting success.
    await persist(receipt);
    await db.query(apply ? 'COMMIT' : 'ROLLBACK');
    return receipt;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [configPath, source, target, fromTenant, toTenant, receiptPath, mode, expectedFingerprint] =
    process.argv.slice(2);
  assert.ok(configPath && receiptPath && (!mode || mode === '--apply'));
  const config = await loadConfig(configPath);
  assert.ok(config.database);
  const pool = createPool({ ...config.database, maxConnections: 1 }, () => {});
  const db = await pool.connect();
  try {
    const receipt = await repairModelTenantGrants(
      db,
      { source, target, fromTenant, toTenant, apply: mode === '--apply', expectedFingerprint },
      (data) => writeFile(receiptPath, JSON.stringify(data, null, 2), { mode: 0o600, flag: 'wx' })
    );
    console.log(
      JSON.stringify({
        committed: mode === '--apply',
        count: receipt.changes.length,
        fingerprint: receipt.fingerprint,
        receiptPath
      })
    );
  } finally {
    db.release();
    await pool.end();
  }
}
