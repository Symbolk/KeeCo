// Read-only inspection of the legacy public.model_* tables in the shared
// database configured by config/local.yaml (schema-isolated keeco side
// never touches these). Prints column names, types and row counts only —
// never row values, never the connection string.
//
// Usage: node scripts/inspect-legacy-model-tables.mjs
import pg from 'pg';
import { loadConfig } from '../packages/config/dist/index.js';

const config = await loadConfig('config/local.yaml');
if (!config.database) throw new Error('database not configured');
const pool = new pg.Pool({ connectionString: config.database.connectionString, max: 2 });

const tables = [
  'model_providers',
  'models',
  'model_routes',
  'model_grants',
  'model_preferences',
  'model_specs',
  'model_protocol_specs'
];
for (const table of tables) {
  const cols = await pool.query(
    `SELECT column_name, data_type FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`,
    [table]
  );
  if (cols.rows.length === 0) {
    console.log(`${table}: ABSENT`);
    continue;
  }
  console.log(`${table}:`);
  for (const col of cols.rows) console.log(`  ${col.column_name} ${col.data_type}`);
  const count = await pool.query(`SELECT count(*)::int AS n FROM public."${table}"`);
  console.log(`  rows=${count.rows[0].n}`);
}

// Non-secret aggregate context: tenants with providers/models and status mix.
const providerMix = await pool.query(
  `SELECT tenant_id, status, count(*)::int AS n FROM public.model_providers
   WHERE NOT deleted GROUP BY tenant_id, status ORDER BY tenant_id`
);
console.log('provider mix (tenant/status/count):', JSON.stringify(providerMix.rows));
const modelMix = await pool.query(
  `SELECT provider_id, status, count(*)::int AS n FROM public.models
   GROUP BY provider_id, status ORDER BY provider_id`
);
console.log('model mix (provider/status/count):', JSON.stringify(modelMix.rows));
const routes = await pool.query(
  `SELECT route_kind, count(*)::int AS n FROM public.model_routes GROUP BY route_kind`
);
console.log('route kinds:', JSON.stringify(routes.rows));

// Non-secret structural detail: which protocol ids appear inside the
// capabilities jsonb (keys only, never values), and base_url shapes.
const modelProtocols = await pool.query(
  `SELECT DISTINCT k AS protocol FROM public.models, jsonb_object_keys(
     COALESCE(public.models.protocol_capabilities, '{}'::jsonb)) AS k ORDER BY 1`
);
console.log('models protocol keys:', JSON.stringify(modelProtocols.rows.map((r) => r.protocol)));
const routeProtocols = await pool.query(
  `SELECT DISTINCT k AS protocol FROM public.model_routes, jsonb_object_keys(
     COALESCE(public.model_routes.protocol_capabilities, '{}'::jsonb)) AS k ORDER BY 1`
);
console.log('routes protocol keys:', JSON.stringify(routeProtocols.rows.map((r) => r.protocol)));
const providerShape = await pool.query(
  `SELECT provider_key, status, owner_user_id IS NOT NULL AS owned, base_url
   FROM public.model_providers WHERE NOT deleted ORDER BY provider_key`
);
console.log('providers (key/status/owned/base_url):', JSON.stringify(providerShape.rows));
const grantMix = await pool.query(
  `SELECT scope, status, count(*)::int AS n FROM public.model_grants GROUP BY scope, status`
);
console.log('grant mix:', JSON.stringify(grantMix.rows));
const modelStatus = await pool.query(
  `SELECT status, count(*)::int AS n FROM public.models GROUP BY status`
);
console.log('model status mix:', JSON.stringify(modelStatus.rows));
const tenants = await pool.query(
  `SELECT DISTINCT tenant_id FROM public.model_providers WHERE NOT deleted`
);
console.log('provider tenants:', JSON.stringify(tenants.rows.map((r) => r.tenant_id)));

await pool.end();
