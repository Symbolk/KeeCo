// Read-only, ID-based reconciliation of the legacy and KeeCo model catalogs.
// Unlike importLegacyModelCatalog's apply plan, this diagnostic permits a
// reviewed tenant remap and reports field drift without treating it as safe to
// overwrite. It prints tenant mappings, but no row IDs, row values or credentials.
//
// node scripts/migrate-data/reconcile-model-catalog.mjs \
//   --config config/local.yaml --source public --target keeco
import { pathToFileURL } from 'node:url';
import { loadConfig } from '../../packages/config/dist/index.js';
import { createPool } from '../../packages/storage/dist/index.js';

const TABLES = ['model_providers', 'models', 'model_routes', 'model_grants'];
const IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/;

export function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    const value = argv[i + 1];
    if (!['--config', '--source', '--target'].includes(key) || !value || args[key]) {
      throw new Error('Usage: --config FILE --source SCHEMA --target SCHEMA');
    }
    args[key] = value;
  }
  if (!args['--config'] || !args['--source'] || !args['--target']) {
    throw new Error('Usage: --config FILE --source SCHEMA --target SCHEMA');
  }
  for (const key of ['--source', '--target']) {
    if (!IDENTIFIER.test(args[key])) throw new Error(`Invalid ${key} schema`);
  }
  if (args['--source'] === args['--target']) throw new Error('Source and target must differ');
  return { config: args['--config'], source: args['--source'], target: args['--target'] };
}

function tableName(schema, table) {
  return `"${schema}"."${table}"`;
}

export async function reconcileModelCatalog(client, source, target) {
  if (!IDENTIFIER.test(source) || !IDENTIFIER.test(target) || source === target) {
    throw new Error('Invalid or identical schemas');
  }
  const report = { mode: 'read-only', source, target, tables: {} };
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    for (const table of TABLES) {
      const columns = await client.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = ANY($1::text[]) AND table_name=$2
         GROUP BY column_name HAVING count(DISTINCT table_schema)=2
         ORDER BY column_name`,
        [[source, target], table]
      );
      const common = columns.rows.map((row) => row.column_name);
      if (!common.includes('id') || !common.includes('tenant_id')) {
        throw new Error(`Missing required columns for ${table}`);
      }
      if (common.some((column) => !IDENTIFIER.test(column))) {
        throw new Error(`Unexpected column in ${table}`);
      }
      const sourceTable = tableName(source, table);
      const targetTable = tableName(target, table);
      const fields = common.filter((column) => column !== 'id' && column !== 'tenant_id');
      const differences = fields.map(
        (field) =>
          `count(*) FILTER (WHERE d.id IS NOT NULL AND s."${field}" IS DISTINCT FROM d."${field}")::int AS "${field}"`
      );
      const joined = await client.query(
        `SELECT count(*)::int AS source_count,
                count(d.id)::int AS matched_by_id,
                count(*) FILTER (WHERE d.id IS NULL)::int AS missing_by_id,
                count(*) FILTER (WHERE d.id IS NOT NULL AND s.tenant_id IS DISTINCT FROM d.tenant_id)::int AS tenant_remapped,
                ${differences.join(', ')}
         FROM ${sourceTable} s LEFT JOIN ${targetTable} d ON d.id=s.id`
      );
      const row = joined.rows[0];
      const { source_count, matched_by_id, missing_by_id, tenant_remapped, ...fieldCounts } = row;
      const targetCount = await client.query(`SELECT count(*)::int AS count FROM ${targetTable}`);
      const tenantPairs = await client.query(
        `SELECT s.tenant_id AS source_tenant, d.tenant_id AS target_tenant, count(*)::int AS count
         FROM ${sourceTable} s JOIN ${targetTable} d ON d.id=s.id
         GROUP BY s.tenant_id, d.tenant_id ORDER BY s.tenant_id, d.tenant_id`
      );
      report.tables[table] = {
        sourceCount: source_count,
        targetCount: targetCount.rows[0].count,
        matchedById: matched_by_id,
        missingById: missing_by_id,
        tenantRemapped: tenant_remapped,
        tenantPairs: tenantPairs.rows,
        differingCommonFields: Object.fromEntries(
          Object.entries(fieldCounts).filter(([, count]) => count > 0)
        )
      };
    }
    const grants = await client.query(
      `SELECT count(*)::int AS count FROM ${tableName(target, 'model_grants')}
       WHERE scope='tenant' AND subject_id IS DISTINCT FROM tenant_id AND NOT deleted`
    );
    report.tenantGrantSubjectMismatch = grants.rows[0].count;
    await client.query('ROLLBACK');
    return report;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const config = await loadConfig(args.config);
    if (!config.database) throw new Error('Database configuration is required');
    const pool = createPool({ ...config.database, maxConnections: 1 }, () => undefined);
    try {
      const client = await pool.connect();
      try {
        console.log(
          JSON.stringify(await reconcileModelCatalog(client, args.source, args.target), null, 2)
        );
      } finally {
        client.release();
      }
    } finally {
      await pool.end();
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Reconciliation failed');
    process.exitCode = 1;
  }
}
