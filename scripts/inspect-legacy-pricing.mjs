// Read-only: pricing + parameter_policy structure of public.models (public
// catalog data, not secrets). Usage: node scripts/inspect-legacy-pricing.mjs
import pg from 'pg';
import { loadConfig } from '../packages/config/dist/index.js';
const config = await loadConfig('config/local.yaml');
const pool = new pg.Pool({ connectionString: config.database.connectionString, max: 1 });
const rows = await pool.query(`SELECT inference_pricing, parameter_policy,
  input_price_per_1k, price_currency FROM public.models WHERE NOT deleted LIMIT 2`);
for (const row of rows.rows) {
  console.log('inference_pricing:', JSON.stringify(row.inference_pricing));
  console.log(
    'parameter_policy keys:',
    JSON.stringify(row.parameter_policy === null ? null : Object.keys(row.parameter_policy))
  );
  console.log('input_price_per_1k:', row.input_price_per_1k, 'currency:', row.price_currency);
}
await pool.end();
