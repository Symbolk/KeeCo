// Run only on the production host. No production writes, no user records exported.
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { loadConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';
import { SecretsBox } from '@keeco/secrets';

const [configPath, outputDirectory, includeRoutes = ''] = process.argv.slice(2);
if (!configPath || !outputDirectory) throw Error('CONFIG OUTPUT_DIRECTORY required');
// Explicit disabled routes may be diagnosed without enabling them in production.
const included = includeRoutes ? includeRoutes.split(',') : [];
if (
  included.length > 20 ||
  included.some(
    (id) => !/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)
  )
)
  throw Error('At most 20 exact UUID v7 route IDs required');
const config = await loadConfig(configPath);
const pool = createPool({ ...config.database, maxConnections: 1 }, () => {});
const original = new SecretsBox(config.secrets);
const testMasterKey = randomBytes(32).toString('base64');
const isolated = new SecretsBox({ masterKey: testMasterKey });
try {
  const db = await pool.connect();
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const models = (
      await db.query(
        "SELECT * FROM models WHERE NOT deleted AND (status='enabled' OR id IN (SELECT model_catalog_id FROM model_routes WHERE id=ANY($1::text[]) AND NOT deleted)) ORDER BY model_id",
        [included]
      )
    ).rows;
    const routes = (
      await db.query(
        "SELECT r.* FROM model_routes r JOIN models m ON m.id=r.model_catalog_id WHERE NOT r.deleted AND NOT m.deleted AND ((r.status='enabled' AND m.status='enabled') OR r.id=ANY($1::text[])) ORDER BY m.model_id,r.protocol,r.id",
        [included]
      )
    ).rows;
    if (included.some((id) => !routes.some((r) => r.id === id)))
      throw Error('Requested route missing');
    const providerIds = [
      ...new Set([...models.map((m) => m.provider_id), ...routes.map((r) => r.provider_id)])
    ];
    const providers = (
      await db.query('SELECT * FROM model_providers WHERE id=ANY($1::text[])', [providerIds])
    ).rows;
    for (const p of providers) {
      if (p.deleted || p.status !== 'active')
        throw Error(`Enabled model has inactive provider ${p.id}`);
      // Rewrap only provider credentials with an ephemeral test key on this host.
      p.credential_ref = isolated.encrypt(original.decrypt(p.credential_ref));
    }
    const rates = (await db.query('SELECT * FROM billing_currency_rates')).rows;
    await db.query('ROLLBACK');
    await writeFile(
      `${outputDirectory}/catalog.private.json`,
      JSON.stringify({ capturedAt: new Date().toISOString(), models, routes, providers, rates }),
      { mode: 0o600 }
    );
    await writeFile(
      `${outputDirectory}/test-master.private.json`,
      JSON.stringify({ masterKey: testMasterKey }),
      { mode: 0o600 }
    );
    const inventory = {
      capturedAt: new Date().toISOString(),
      models: models.map((m) => ({
        id: m.id,
        modelId: m.model_id,
        pricing: m.pricing,
        parameterPolicy: m.parameter_policy
      })),
      routes: routes.map((r) => ({
        id: r.id,
        modelId: models.find((m) => m.id === r.model_catalog_id).model_id,
        protocol: r.protocol,
        upstreamModelId: r.upstream_model_id,
        parameterPolicy: r.parameter_policy
      })),
      providers: providers.map((p) => ({ id: p.id, key: p.provider_key, status: p.status }))
    };
    await writeFile(`${outputDirectory}/inventory.json`, JSON.stringify(inventory, null, 2), {
      mode: 0o600
    });
    console.log(
      JSON.stringify({
        models: models.length,
        routes: routes.length,
        providers: providers.length,
        readOnly: true
      })
    );
  } finally {
    db.release();
  }
} finally {
  await pool.end();
}
