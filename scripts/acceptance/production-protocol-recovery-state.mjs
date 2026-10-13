// Read-only production verification; no test identities or inference calls.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { loadConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';
const [configPath, directory] = process.argv.slice(2);
const source = JSON.parse(await readFile(`${directory}/catalog.private.json`, 'utf8'));
const restored = JSON.parse(await readFile(`${directory}/restore-applied.json`, 'utf8'));
assert.ok(restored.applied && restored.routes.length === 5);
const config = await loadConfig(configPath),
  pool = createPool({ ...config.database, maxConnections: 1 }, () => {});
try {
  const db = await pool.connect();
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const models = (
      await db.query('SELECT * FROM models WHERE id=ANY($1::text[])', [
        source.models.map((m) => m.id)
      ])
    ).rows;
    const routes = (
      await db.query('SELECT * FROM model_routes WHERE id=ANY($1::text[])', [
        source.routes.map((r) => r.id)
      ])
    ).rows;
    for (const model of models)
      assert.deepEqual(
        JSON.parse(JSON.stringify(model)),
        source.models.find((m) => m.id === model.id)
      );
    for (const route of routes) {
      const expected =
        restored.routes.find((r) => r.after.id === route.id)?.after ??
        source.routes.find((r) => r.id === route.id);
      assert.deepEqual(JSON.parse(JSON.stringify(route)), expected);
    }
    const totals = (
      await db.query(
        "SELECT (SELECT count(*)::int FROM models WHERE NOT deleted AND status='enabled') models,(SELECT count(*)::int FROM model_routes r JOIN models m ON m.id=r.model_catalog_id WHERE NOT r.deleted AND NOT m.deleted AND r.status='enabled' AND m.status='enabled') routes"
      )
    ).rows[0];
    assert.deepEqual(totals, { models: 31, routes: 79 });
    const remaining = routes.filter((r) => r.status === 'disabled');
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].upstream_model_id, 'qwen3-coder-plus');
    await db.query('ROLLBACK');
    const result = {
      at: new Date().toISOString(),
      enabledModels: totals.models,
      enabledRoutes: totals.routes,
      restored: restored.routes.map((r) => ({
        id: r.after.id,
        model: r.after.upstream_model_id,
        protocol: r.after.protocol
      })),
      unresolved: remaining.map((r) => ({
        id: r.id,
        model: r.upstream_model_id,
        protocol: r.protocol
      })),
      exactRouteStateMatch: true,
      modelsAndPricingUnchanged: true
    };
    await writeFile(`${directory}/production-verified.json`, JSON.stringify(result, null, 2), {
      mode: 0o600
    });
    console.log(JSON.stringify(result));
  } finally {
    db.release();
  }
} finally {
  await pool.end();
}
