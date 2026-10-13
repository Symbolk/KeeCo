// Exact, reversible production route quarantine after isolated end-to-end evidence.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { loadConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';

const [configPath, planPath, receiptPath, mode = '--preview'] = process.argv.slice(2);
assert.ok(['--preview', '--apply'].includes(mode));
const plan = JSON.parse(await readFile(planPath, 'utf8'));
assert.ok(plan.routes.length > 0 && plan.routes.length <= 20);
const config = await loadConfig(configPath);
const pool = createPool(config.database, () => {});
const receipt = {
  applied: mode === '--apply',
  at: new Date().toISOString(),
  routes: [],
  models: []
};
try {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query("SELECT pg_advisory_xact_lock(hashtext('model-protocol-repair'))");
    for (const target of plan.routes) {
      const route = (
        await db.query('SELECT * FROM model_routes WHERE id=$1 FOR UPDATE', [target.expected.id])
      ).rows[0];
      assert.deepEqual(
        JSON.parse(JSON.stringify(route)),
        target.expected,
        'Production route changed since the captured inventory'
      );
      assert.equal(route.status, 'enabled');
      assert.ok(target.reason && target.evidence);
      receipt.routes.push({
        before: route,
        afterStatus: 'disabled',
        reason: target.reason,
        evidence: target.evidence
      });
      await db.query("UPDATE model_routes SET status='disabled',updated_at=now() WHERE id=$1", [
        route.id
      ]);
    }
    for (const catalogId of new Set(receipt.routes.map((r) => r.before.model_catalog_id))) {
      const model = (await db.query('SELECT * FROM models WHERE id=$1 FOR UPDATE', [catalogId]))
        .rows[0];
      assert.equal(model.status, 'enabled');
      const remaining = Number(
        (
          await db.query(
            "SELECT count(*) FROM model_routes WHERE model_catalog_id=$1 AND NOT deleted AND status='enabled'",
            [catalogId]
          )
        ).rows[0].count
      );
      if (remaining === 0) {
        receipt.models.push({
          before: model,
          afterStatus: 'disabled',
          reason: 'No protocol route passed end-to-end acceptance'
        });
        await db.query("UPDATE models SET status='disabled',updated_at=now() WHERE id=$1", [
          catalogId
        ]);
      } else
        assert.ok(
          plan.passedModelIds.includes(catalogId),
          'Remaining route requires successful model-specific evidence'
        );
    }
    for (const tenantId of new Set(receipt.routes.map((r) => r.before.tenant_id))) {
      await db.query(
        `INSERT INTO identity_audit_log(id,tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES ($1,$2,NULL,'service','maintenance:protocol-e2e-20261013','model.protocol.quarantine','model_routes','',$3,now())`,
        [newEntityId(), tenantId, JSON.stringify(receipt)]
      );
    }
    // Preserve the concrete recovery record before committing any changes.
    await writeFile(receiptPath, JSON.stringify(receipt, null, 2), { mode: 0o600 });
    await db.query(mode === '--apply' ? 'COMMIT' : 'ROLLBACK');
    console.log(
      JSON.stringify({
        applied: receipt.applied,
        routes: receipt.routes.length,
        models: receipt.models.length
      })
    );
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }
} finally {
  await pool.end();
}
