// Restore only exact disabled routes backed by complete isolated acceptance receipts.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { loadConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
const [configPath, planPath, receiptPath, mode = '--preview'] = process.argv.slice(2);
assert.ok(['--preview', '--apply'].includes(mode));
const plan = JSON.parse(await readFile(planPath, 'utf8'));
assert.ok(plan.routes.length > 0 && plan.routes.length <= 20);
assert.equal(new Set(plan.routes.map((r) => r.expected.id)).size, plan.routes.length);
for (const target of plan.routes) {
  for (const evidence of target.evidence) {
    const raw = await readFile(evidence.path);
    assert.equal(createHash('sha256').update(raw).digest('hex'), evidence.sha256);
    const report = JSON.parse(raw);
    assert.ok(report.cleanup && report.ledgerReconciled);
    assert.match(report.database, /^keeco_protocol_test_/);
    assert.equal(report.image, plan.image);
    const result = report.results.find((r) => r.sourceRouteId === target.expected.id);
    assert.ok(result?.passed && result.semanticPassed);
    assert.equal(result.rounds.length, 3);
  }
  assert.ok(target.evidence.length >= 2, 'Streaming and non-streaming evidence required');
  const reports = await Promise.all(
    target.evidence.map(async (e) => JSON.parse(await readFile(e.path, 'utf8')))
  );
  assert.ok(
    reports.some((r) => r.nonStreaming === true) && reports.some((r) => r.nonStreaming === false)
  );
}
const config = await loadConfig(configPath),
  pool = createPool(config.database, () => {});
const receipt = {
  applied: false,
  mode,
  at: new Date().toISOString(),
  image: plan.image,
  routes: []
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
        'Route changed after diagnosis'
      );
      assert.equal(route.status, 'disabled');
      assert.equal(route.deleted, false);
      const model = (
        await db.query('SELECT * FROM models WHERE id=$1 FOR UPDATE', [route.model_catalog_id])
      ).rows[0];
      assert.deepEqual(
        JSON.parse(JSON.stringify(model)),
        target.expectedModel,
        'Model changed after diagnosis'
      );
      assert.equal(model.status, 'enabled');
      assert.equal(model.deleted, false);
      const capabilities = {
        ...route.protocol_capabilities,
        [route.protocol]: {
          ...route.protocol_capabilities?.[route.protocol],
          tools: true,
          streaming: true,
          nonStreaming: true,
          evidence: 'isolated-protocol-recovery-20261013'
        }
      };
      const after = (
        await db.query(
          "UPDATE model_routes SET status='enabled',protocol_capabilities=$2,updated_at=now() WHERE id=$1 RETURNING *",
          [route.id, JSON.stringify(capabilities)]
        )
      ).rows[0];
      receipt.routes.push({ before: route, after, evidence: target.evidence });
    }
    for (const tenantId of new Set(receipt.routes.map((r) => r.before.tenant_id)))
      await db.query(
        "INSERT INTO identity_audit_log(id,tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES($1,$2,NULL,'service','maintenance:protocol-recovery-20261013','model.protocol.restore','model_routes','',$3,now())",
        [newEntityId(), tenantId, JSON.stringify({ ...receipt, applied: mode === '--apply' })]
      );
    await writeFile(receiptPath, JSON.stringify(receipt, null, 2), { mode: 0o600 });
    await db.query(mode === '--apply' ? 'COMMIT' : 'ROLLBACK');
    receipt.applied = mode === '--apply';
    await writeFile(receiptPath, JSON.stringify(receipt, null, 2), { mode: 0o600 });
    console.log(JSON.stringify({ applied: receipt.applied, routes: receipt.routes.length }));
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }
} finally {
  await pool.end();
}
