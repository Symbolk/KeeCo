// Runs only against a disposable production-data copy. Never a cutover command.
// node scripts/migrate-data/production-readiness-rehearsal.mjs --config FILE --report FILE
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { loadConfig } from '../../packages/config/dist/index.js';
import { createPool, migrate } from '../../packages/storage/dist/index.js';
import { newEntityId } from '../../packages/ids/dist/index.js';
import {
  migrateLegacyIdentity,
  restoreLegacyPasswordHashes
} from '../../packages/identity/dist/index.js';
import { importLegacyModelCatalog } from '../../packages/model-gateway/dist/index.js';

const args = process.argv.slice(2);
if (args.length !== 4 || args[0] !== '--config' || args[2] !== '--report') {
  throw new Error('Required: --config FILE --report FILE');
}
const config = await loadConfig(args[1]);
if (!config.database) throw new Error('Database required');
const databaseName = decodeURIComponent(
  new URL(config.database.connectionString).pathname.slice(1)
);
if (!/^keeco_prod_rehearsal_[0-9]{8}$/.test(databaseName)) {
  throw new Error(
    'Refusing any database except an explicitly named disposable production rehearsal copy'
  );
}
const schema = `cutover_${randomBytes(8).toString('hex')}`;
const pool = createPool({ ...config.database, schema, maxConnections: 2 }, () => {});
const report = {
  databaseName,
  schema,
  startedAt: new Date().toISOString(),
  productionChanged: false,
  steps: {},
  cleanup: false
};
const save = () => writeFile(args[3], JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
const summarizeIdentity = ({ rows, ...summary }) => summary;
async function step(name, work) {
  try {
    report.steps[name] = { completed: true, result: await work() };
  } catch (error) {
    // No query parameters, row contents, credentials, or pg error details.
    report.steps[name] = {
      completed: false,
      error: { code: error.code ?? error.name, message: error.message }
    };
  }
  await save();
  console.log(`${name}: ${report.steps[name].completed ? 'completed' : 'failed'}`);
}
try {
  const actual = await pool.query('SELECT current_database() AS name');
  if (actual.rows[0].name !== databaseName) throw new Error('Database identity mismatch');
  await step('source', async () => {
    const counts = {};
    for (const table of [
      'users',
      'tenants',
      'teams',
      'team_members',
      'gateway_api_keys',
      'quota_policies',
      'monthly_quotas',
      'model_usage_events'
    ]) {
      counts[table] = (
        await pool.query(`SELECT count(*)::int AS n FROM public.${table}`)
      ).rows[0].n;
    }
    return {
      counts,
      users: (
        await pool.query(
          'SELECT count(*) FILTER (WHERE NOT deleted)::int AS live, count(DISTINCT tenant_id)::int AS tenants FROM public.users'
        )
      ).rows[0],
      keys: (
        await pool.query(
          "SELECT status,count(*)::int AS n,count(*) FILTER (WHERE token_hash LIKE 'v2:%')::int AS legacy_v2, count(*) FILTER (WHERE coalesce(token_ciphertext,'')<>'')::int AS recoverable_ciphertext FROM public.gateway_api_keys WHERE NOT deleted GROUP BY status ORDER BY status"
        )
      ).rows,
      quotas: (
        await pool.query(
          'SELECT month,subject_type,count(*)::int AS n,sum(used_tokens)::text AS used_tokens,sum(used_cost)::text AS used_cost,sum(cost_limit)::text AS cost_limit FROM public.monthly_quotas GROUP BY month,subject_type ORDER BY month,subject_type'
        )
      ).rows,
      usage: (
        await pool.query(
          'SELECT count(*)::int AS n,sum(total_tokens)::text AS total_tokens,sum(cost)::text AS cost,sum(cost_cents)::text AS cost_cents FROM public.model_usage_events'
        )
      ).rows[0]
    };
  });
  await step('schemaUpgrade', async () => {
    const applied = await migrate(pool, resolve('migrations'), schema);
    return {
      count: applied.length,
      last: applied.at(-1),
      secondRun: await migrate(pool, resolve('migrations'), schema)
    };
  });
  if (!report.steps.schemaUpgrade.completed) throw new Error('Target migration failed');
  // The existing importer accepts one target tenant. This deliberately tests
  // that existing behavior; it is NOT an approved multi-tenant mapping.
  const tenantId = newEntityId();
  await step('identityDryRun', async () =>
    summarizeIdentity(await migrateLegacyIdentity(pool, { tenantId, sourceSchema: 'public' }))
  );
  await step('identityApply', async () =>
    summarizeIdentity(
      await migrateLegacyIdentity(pool, { tenantId, sourceSchema: 'public', apply: true })
    )
  );
  await step('identityIdempotency', async () =>
    summarizeIdentity(
      await migrateLegacyIdentity(pool, { tenantId, sourceSchema: 'public', apply: true })
    )
  );
  await step('legacyPasswordRestore', async () => {
    const { rows, ...summary } = await restoreLegacyPasswordHashes(pool, {
      sourceSchema: 'public',
      apply: true
    });
    return summary;
  });
  let modelPlan;
  await step('modelCatalogDryRun', async () => {
    const result = await importLegacyModelCatalog(pool, {
      sourceSchema: 'public',
      targetSchema: schema
    });
    modelPlan = result;
    return {
      counts: result.counts,
      applyBlocked: result.applyBlocked,
      mappedReconcile: result.mappedReconcile,
      fullReconcile: result.fullReconcile,
      unmappedSourceFields: result.unmappedSourceFields,
      rules: result.rules.map(({ code, table, ids }) => ({ code, table, count: ids.length }))
    };
  });
  if (modelPlan && !modelPlan.applyBlocked) {
    await step('modelCatalogApply', async () => {
      const result = await importLegacyModelCatalog(pool, {
        sourceSchema: 'public',
        targetSchema: schema,
        mode: 'apply',
        planDigest: modelPlan.planDigest
      });
      return { counts: result.counts, fullReconcile: result.fullReconcile };
    });
  }
  await step(
    'usageCoveragePlan',
    async () =>
      (
        await pool.query(`SELECT count(*)::int AS total,
      count(*) FILTER (WHERE m.identity_user_id IS NULL)::int AS unmapped_users,
      count(*) FILTER (WHERE u.cost IS DISTINCT FROM u.cost_cents::numeric/100)::int AS decimal_cost_differs_from_cents
      FROM public.model_usage_events u
      LEFT JOIN identity_migration_map m ON m.legacy_user_id=u.user_id`)
      ).rows[0]
  );
  await step('targetCoverage', async () => {
    const counts = {};
    for (const table of [
      'identity_users',
      'identity_accounts',
      'identity_account_memberships',
      'identity_tenants',
      'teams',
      'team_members',
      'gateway_api_keys',
      'quota_policies',
      'usage_events'
    ]) {
      counts[table] = (
        await pool.query(`SELECT count(*)::int AS n FROM "${schema}".${table}`)
      ).rows[0].n;
    }
    const monthlyQuotaTable = (
      await pool.query('SELECT to_regclass($1)::text AS name', [`${schema}.monthly_quotas`])
    ).rows[0].name;
    return { counts, monthlyQuotaTable };
  });
  report.productionReady = false; // Coverage and provider/client acceptance must be evaluated separately.
} finally {
  try {
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    report.cleanup = true;
  } finally {
    await pool.end();
    report.finishedAt = new Date().toISOString();
    await save();
  }
}
