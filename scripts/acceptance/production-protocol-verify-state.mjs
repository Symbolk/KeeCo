import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { loadConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';

const [configPath, directory] = process.argv.slice(2);
const original = JSON.parse(await readFile(`${directory}/catalog.private.json`, 'utf8'));
const quarantine = JSON.parse(await readFile(`${directory}/quarantine-applied.json`, 'utf8'));
const attempts = await Promise.all(
  ['fixed', 'kimi-final', 'doubao-final'].map(async (s) =>
    JSON.parse(await readFile(`${directory}/results-${s}.json`, 'utf8'))
  )
);
const results = new Map(attempts.flatMap((a) => a.results).map((r) => [r.sourceRouteId, r]));
assert.ok(attempts.every((a) => a.cleanup && a.ledgerReconciled));
const config = await loadConfig(configPath),
  pool = createPool({ ...config.database, maxConnections: 1 }, () => {});
let proof;
try {
  const db = await pool.connect();
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const models = (
      await db.query(
        "SELECT * FROM models WHERE NOT deleted AND status='enabled' ORDER BY model_id"
      )
    ).rows;
    const routes = (
      await db.query(
        "SELECT r.* FROM model_routes r JOIN models m ON m.id=r.model_catalog_id WHERE NOT m.deleted AND m.status='enabled' AND NOT r.deleted AND r.status='enabled' ORDER BY m.model_id,r.protocol"
      )
    ).rows;
    for (const model of models) {
      const tested = original.models.find((m) => m.id === model.id);
      assert.ok(tested);
      for (const field of [
        'pricing',
        'parameter_policy',
        'provider_id',
        'upstream_model_id',
        'protocol_capabilities'
      ])
        assert.deepEqual(
          model[field],
          tested[field],
          `Model ${model.model_id} ${field} changed since acceptance`
        );
    }
    for (const route of routes) {
      assert.ok(
        results.get(route.id)?.passed,
        `Enabled route has no passing evidence: ${route.id}`
      );
      const tested = original.routes.find((r) => r.id === route.id);
      for (const field of [
        'protocol',
        'parameter_policy',
        'provider_id',
        'upstream_model_id',
        'priority',
        'weight',
        'protocol_capabilities'
      ])
        assert.deepEqual(route[field], tested[field]);
    }
    assert.equal(routes.length, 74);
    assert.equal(models.length, 31);
    for (const q of quarantine.routes)
      assert.equal(
        (await db.query('SELECT status FROM model_routes WHERE id=$1', [q.before.id])).rows[0]
          .status,
        'disabled'
      );
    for (const q of quarantine.models)
      assert.equal(
        (await db.query('SELECT status FROM models WHERE id=$1', [q.before.id])).rows[0].status,
        'disabled'
      );
    assert.equal(
      Number((await db.query('SELECT count(*) FROM gateway_security_policies')).rows[0].count),
      0
    );
    proof = {
      at: new Date().toISOString(),
      passed: true,
      models: models.length,
      routes: routes.length,
      exactCatalogAndPricingMatch: true,
      everyEnabledRouteHasFullPassingEvidence: true,
      disabledRoutes: quarantine.routes.length,
      disabledModels: quarantine.models.length,
      matrix: original.models.map((m) => ({
        model: m.model_id,
        status: models.some((n) => n.id === m.id) ? 'enabled' : 'disabled',
        protocols: original.routes
          .filter((r) => r.model_catalog_id === m.id)
          .map((r) => ({
            protocol: r.protocol,
            routeId: r.id,
            status: routes.some((n) => n.id === r.id) ? 'passed' : 'disabled_after_failure',
            evidence: results.get(r.id)
          }))
      }))
    };
    await db.query('ROLLBACK');
  } finally {
    db.release();
  }
} finally {
  await pool.end();
}
await writeFile(`${directory}/production-verified.json`, JSON.stringify(proof, null, 2), {
  mode: 0o600
});
console.log(
  JSON.stringify({
    passed: proof.passed,
    models: proof.models,
    routes: proof.routes,
    exactCatalogAndPricingMatch: true,
    everyEnabledRouteHasFullPassingEvidence: true
  })
);
