import { randomBytes } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { loadConfig } from '../../packages/config/dist/index.js';
import { createPool, migrate } from '../../packages/storage/dist/index.js';
import { migrateProductionIdentity } from '../../packages/identity/dist/production-migration.js';
import { importLegacyGatewayKeys } from '../../packages/model-gateway/dist/access/legacy-import.js';
import {
  GatewayKeyService,
  PgGatewayApiKeyStore
} from '../../packages/model-gateway/dist/index.js';
import { SecretsBox } from '../../packages/secrets/dist/index.js';
import { importLegacyMonthlyQuotas } from '../../packages/usage/dist/legacy-quota-import.js';
import { importProductionModelCatalog } from '../../packages/model-gateway/dist/catalog/production-import.js';
import { importProductionUsage } from '../../packages/usage/dist/production-import.js';

const [configPath, reportPath, keySecretsPath] = process.argv.slice(2);
if (!configPath || !reportPath) throw new Error('Required: CONFIG REPORT');
const config = await loadConfig(configPath);
const databaseName = new URL(config.database.connectionString).pathname.slice(1);
if (!/^keeco_prod_rehearsal_\d{8}$/.test(databaseName))
  throw new Error('Disposable rehearsal database required');
const schema = `identity_copy_${randomBytes(8).toString('hex')}`;
const pool = createPool({ ...config.database, schema, maxConnections: 2 }, () => {});
const report = { databaseName, sourceReadOnly: true, schema, cleanup: false };
try {
  await migrate(pool, resolve('migrations'), schema);
  report.dryRun = await migrateProductionIdentity(pool, { sourceSchema: 'public' });
  report.afterDryRun = (
    await pool.query('SELECT count(*)::int AS n FROM identity_users')
  ).rows[0].n;
  report.apply = await migrateProductionIdentity(pool, { sourceSchema: 'public', apply: true });
  report.repeat = await migrateProductionIdentity(pool, { sourceSchema: 'public', apply: true });
  report.modelDryRun = await importProductionModelCatalog(pool, { sourceSchema: 'public' });
  report.modelApply = await importProductionModelCatalog(pool, {
    sourceSchema: 'public',
    apply: true
  });
  report.modelRepeat = await importProductionModelCatalog(pool, {
    sourceSchema: 'public',
    apply: true
  });
  report.modelReconcile = (
    await pool.query(`SELECT
    (SELECT count(*)::int FROM models) AS models,
    (SELECT count(*)::int FROM model_providers) AS providers,
    (SELECT count(*)::int FROM model_routes) AS routes,
    (SELECT count(*)::int FROM model_grants) AS grants,
    (SELECT count(*)::int FROM public.models s
      JOIN model_catalog_migration_map m ON m.source_schema='public' AND m.source_table='models' AND m.source_id=s.id
      JOIN models t ON t.id=m.target_id
      JOIN identity_tenant_migration_map tm ON tm.source_schema='public' AND tm.legacy_tenant_id=s.tenant_id
      JOIN model_catalog_migration_map pm ON pm.source_schema='public' AND pm.source_table='model_providers' AND pm.source_id=s.provider_id
      WHERE t.tenant_id<>tm.identity_tenant_id OR t.provider_id<>pm.target_id OR t.model_id<>s.model_id
        OR t.parameter_policy IS DISTINCT FROM s.parameter_policy OR t.legacy_model_spec_id IS DISTINCT FROM s.model_spec_id
        OR (t.pricing->>'inputPer1k')::numeric IS DISTINCT FROM s.input_price_per_1k
        OR (t.pricing->>'outputPer1k')::numeric IS DISTINCT FROM s.output_price_per_1k) AS model_mismatches,
    (SELECT count(*)::int FROM public.model_providers s
      JOIN model_catalog_migration_map m ON m.source_schema='public' AND m.source_table='model_providers' AND m.source_id=s.id
      JOIN model_providers t ON t.id=m.target_id WHERE t.credential_ref<>s.credential_ref OR t.base_url<>s.base_url) AS provider_mismatches
  `)
  ).rows[0];
  report.quotaDryRun = await importLegacyMonthlyQuotas(pool, { sourceSchema: 'public' });
  report.quotaApply = await importLegacyMonthlyQuotas(pool, {
    sourceSchema: 'public',
    apply: true
  });
  report.quotaRepeat = await importLegacyMonthlyQuotas(pool, {
    sourceSchema: 'public',
    apply: true
  });
  report.quotaReconcile = (
    await pool.query(`SELECT
    (SELECT count(*)::int FROM monthly_quotas) AS monthly_balances,
    (SELECT count(*)::int FROM monthly_quota_policies) AS policies,
    (SELECT count(*)::int FROM public.monthly_quotas s
      JOIN monthly_billing_migration_map m ON m.source_id=s.id AND m.source_table='monthly_quotas' AND m.source_schema='public'
      JOIN monthly_quotas t ON t.id=m.target_id
      WHERE t.used_cost<>s.used_cost OR t.used_tokens<>s.used_tokens OR t.cost_limit<>s.cost_limit OR t.token_limit<>s.token_limit OR t.month<>s.month) AS balance_mismatches,
    (SELECT count(*)::int FROM public.quota_policies s
      JOIN monthly_billing_migration_map m ON m.source_id=s.id AND m.source_table='quota_policies' AND m.source_schema='public'
      JOIN monthly_quota_policies t ON t.id=m.target_id
      WHERE t.cost_limit<>s.cost_limit_yuan OR t.token_limit<>s.token_limit OR t.temporary_allowance_cost<>s.temporary_allowance_cost_yuan
      OR t.temporary_allowance_tokens<>s.temporary_allowance_tokens OR t.overage_policy<>s.overage_policy OR t.status<>s.status) AS policy_mismatches
  `)
  ).rows[0];
  report.usageDryRun = await importProductionUsage(pool, { sourceSchema: 'public' });
  report.usageApply = await importProductionUsage(pool, {
    sourceSchema: 'public',
    apply: true,
    planDigest: report.usageDryRun.planDigest
  });
  report.usageRepeat = await importProductionUsage(pool, {
    sourceSchema: 'public',
    apply: true,
    planDigest: report.usageDryRun.planDigest
  });
  if (keySecretsPath) {
    const secrets = JSON.parse(await readFile(keySecretsPath, 'utf8'));
    const legacyPepper = Buffer.from(secrets.legacyKeyPepper, 'utf8');
    const keyOptions = { sourceSchema: 'public', legacyPepper };
    report.keyDryRun = await importLegacyGatewayKeys(pool, keyOptions);
    report.keyApply = await importLegacyGatewayKeys(pool, { ...keyOptions, apply: true });
    report.keyRepeat = await importLegacyGatewayKeys(pool, { ...keyOptions, apply: true });
    report.keyMismatches = (
      await pool.query(`SELECT count(*)::int AS n FROM public.gateway_api_keys s
      JOIN gateway_key_migration_map m ON m.legacy_key_id=s.id AND m.source_schema='public'
      JOIN gateway_api_keys t ON t.id=m.gateway_key_id
      WHERE t.token_hash<>s.token_hash OR t.status<>s.status OR t.purpose<>s.purpose OR t.expires_at IS DISTINCT FROM s.expires_at`)
    ).rows[0].n;
    const box = new SecretsBox({ masterKey: secrets.masterKey });
    const keys = new GatewayKeyService(new PgGatewayApiKeyStore(pool), { legacyPepper });
    report.importedKeyAuthentication = {
      verifiedTwice: 0,
      revokedRejected: 0,
      withoutCiphertext: 0
    };
    const sourceKeys = (
      await pool.query(
        'SELECT token_ciphertext,status FROM public.gateway_api_keys WHERE NOT deleted'
      )
    ).rows;
    for (const row of sourceKeys) {
      if (!row.token_ciphertext) {
        report.importedKeyAuthentication.withoutCiphertext++;
        continue;
      }
      const token = box.decrypt(row.token_ciphertext);
      if (row.status === 'active') {
        await keys.verify(token);
        await keys.verify(token);
        report.importedKeyAuthentication.verifiedTwice++;
      } else {
        let rejected = false;
        try {
          await keys.verify(token);
        } catch (error) {
          rejected = error.code === 'gateway_key_revoked';
        }
        if (!rejected) throw new Error('Revoked imported key accepted');
        report.importedKeyAuthentication.revokedRejected++;
      }
    }
    keys.close();
    await keys.drain();
  }
  report.reconcile = (
    await pool.query(`SELECT
    (SELECT count(*)::int FROM identity_users) AS users,
    (SELECT count(*)::int FROM identity_tenants) AS tenants,
    (SELECT count(*)::int FROM identity_accounts) AS accounts,
    (SELECT count(*)::int FROM teams) AS teams,
    (SELECT count(*)::int FROM teams WHERE parent_team_id IS NOT NULL) AS child_teams,
    (SELECT count(*)::int FROM team_members) AS memberships,
    (SELECT count(*)::int FROM public.users s JOIN identity_migration_map m ON m.legacy_user_id=s.id JOIN identity_users t ON t.id=m.identity_user_id WHERE s.password_hash IS NOT NULL AND s.password_hash<>'' AND t.password_hash<>s.password_hash) AS password_mismatches,
    (SELECT count(*)::int FROM public.model_usage_events e LEFT JOIN identity_migration_map m ON m.legacy_user_id=e.user_id WHERE m.identity_user_id IS NULL) AS unmapped_usage,
    (SELECT count(*)::int FROM public.users s JOIN identity_migration_map m ON m.legacy_user_id=s.id JOIN identity_users t ON t.id=m.identity_user_id WHERE s.deleted AND t.status<>'archived') AS deleted_users_enabled,
    (SELECT count(*)::int FROM public.users s JOIN identity_migration_map m ON m.legacy_user_id=s.id JOIN identity_users t ON t.id=m.identity_user_id JOIN identity_tenant_migration_map tm ON tm.legacy_tenant_id=s.tenant_id AND tm.source_schema='public' WHERE t.tenant_id<>tm.identity_tenant_id) AS tenant_mismatches
  `)
  ).rows[0];
  report.passed =
    report.afterDryRun === 0 &&
    report.reconcile.users === 138 &&
    report.reconcile.tenants === 3 &&
    report.reconcile.teams === 39 &&
    report.reconcile.memberships === 119 &&
    report.modelReconcile.models === 36 &&
    report.modelReconcile.providers === 4 &&
    report.modelReconcile.routes === 36 &&
    report.modelReconcile.grants === 37 &&
    report.modelReconcile.model_mismatches === 0 &&
    report.modelReconcile.provider_mismatches === 0 &&
    report.quotaReconcile.monthly_balances === 553 &&
    report.quotaReconcile.policies === 84 &&
    report.quotaReconcile.balance_mismatches === 0 &&
    report.quotaReconcile.policy_mismatches === 0 &&
    report.usageApply.reconciled &&
    report.usageApply.scanned === 540348 &&
    report.usageRepeat.inserted === 0 &&
    report.usageRepeat.alreadyMapped === 540348 &&
    ['password_mismatches', 'unmapped_usage', 'deleted_users_enabled', 'tenant_mismatches'].every(
      (key) => report.reconcile[key] === 0
    ) &&
    (!keySecretsPath ||
      (report.keyApply.imported === 191 &&
        report.keyMismatches === 0 &&
        report.importedKeyAuthentication.verifiedTwice === 113));
} catch (error) {
  report.passed = false;
  // Never print PostgreSQL row detail (which can include credentials).
  report.error = {
    code: error.code ?? error.name,
    constraint: error.constraint,
    message: error.code ? 'Database migration failed' : error.message
  };
} finally {
  try {
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    report.cleanup = true;
  } finally {
    await pool.end();
    await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  }
}
console.log(JSON.stringify(report));
if (!report.passed) process.exitCode = 1;
