import { randomBytes } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { TextEncoder } from 'node:util';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parse, stringify } from 'yaml';
import { loadConfig } from '../../packages/config/dist/index.js';
import { createPool, migrate } from '../../packages/storage/dist/index.js';
import { SecretsBox } from '../../packages/secrets/dist/index.js';
import { migrateProductionIdentity } from '../../packages/identity/dist/production-migration.js';
import { importProductionLoginHosts } from '../../packages/identity/dist/production-login-import.js';
import { importProductionModelCatalog } from '../../packages/model-gateway/dist/catalog/production-import.js';
import { importLegacyGatewayKeys } from '../../packages/model-gateway/dist/access/legacy-import.js';
import { importLegacyMonthlyQuotas } from '../../packages/usage/dist/legacy-quota-import.js';
import { importProductionUsage } from '../../packages/usage/dist/production-import.js';

const [mode, directory] = process.argv.slice(2);
if (!['prepare', 'verify', 'cleanup'].includes(mode) || !directory)
  throw Error('MODE DIRECTORY required');
const base = await loadConfig(resolve(directory, 'repair.yaml'));
if (!/^keeco_prod_rehearsal_\d{8}$/.test(new URL(base.database.connectionString).pathname.slice(1)))
  throw Error('Disposable database required');
const save = (name, value) =>
  writeFile(resolve(directory, name), JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
const report =
  mode === 'prepare'
    ? { schema: `release_copy_${randomBytes(8).toString('hex')}`, passed: false, cleanup: false }
    : JSON.parse(await readFile(resolve(directory, 'release-proof.json'), 'utf8'));
if (!/^release_copy_[0-9a-f]{16}$/.test(report.schema)) throw Error('Invalid rehearsal schema');
const pool = createPool({ ...base.database, schema: report.schema, maxConnections: 4 }, () => {});
try {
  if (mode === 'prepare') {
    const api = parse(await readFile(resolve(directory, 'api-security.yaml'), 'utf8'));
    const gateway = parse(await readFile(resolve(directory, 'gateway-security.yaml'), 'utf8'));
    const box = new SecretsBox({ masterKey: api.encryption_key });
    const legacyPepper = Buffer.from(gateway.gateway_key, 'utf8');
    await migrate(pool, resolve('migrations'), report.schema);
    report.identity = await migrateProductionIdentity(pool, {
      sourceSchema: 'public',
      apply: true
    });
    report.models = await importProductionModelCatalog(pool, {
      sourceSchema: 'public',
      apply: true
    });
    report.quotas = await importLegacyMonthlyQuotas(pool, { sourceSchema: 'public', apply: true });
    report.keys = await importLegacyGatewayKeys(pool, {
      sourceSchema: 'public',
      legacyPepper,
      apply: true
    });
    report.login = await importProductionLoginHosts(pool, {
      sourceSchema: 'public',
      apply: true,
      rewrapSecret: (cipher, kind) =>
        box.encrypt(
          box.decrypt(cipher),
          new TextEncoder().encode(
            kind === 'oauth' ? 'platform-oauth-secret' : 'login-host-smtp-password'
          )
        )
    });
    const historyPlan = await importProductionUsage(pool, { sourceSchema: 'public' });
    report.history = await importProductionUsage(pool, {
      sourceSchema: 'public',
      apply: true,
      planDigest: historyPlan.planDigest
    });
    const original = (
      await pool.query(`SELECT s.token_ciphertext FROM public.gateway_api_keys s JOIN gateway_key_migration_map m ON m.source_schema='public' AND m.legacy_key_id=s.id
      JOIN gateway_api_keys k ON k.id=m.gateway_key_id JOIN identity_users u ON u.id=k.user_id
      JOIN monthly_quotas q ON q.tenant_id=k.tenant_id AND q.subject_type='user' AND q.subject_id=k.user_id
      WHERE NOT s.deleted AND s.status='active' AND s.purpose='coding_agent' AND s.token_ciphertext IS NOT NULL AND s.token_ciphertext<>''
      AND u.status='active' AND (k.expires_at IS NULL OR k.expires_at>now())
      AND q.month=to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM')
      AND (q.cost_limit=0 OR q.cost_limit-q.used_cost-q.reserved_cost>=100)
      AND (q.token_limit=0 OR q.token_limit-q.used_tokens-q.reserved_tokens>=1000000)
      AND EXISTS (SELECT 1 FROM models WHERE tenant_id=k.tenant_id AND model_id='sophnet/gpt-5.3-codex')
      ORDER BY q.cost_limit-q.used_cost-q.reserved_cost DESC,s.id LIMIT 1`)
    ).rows[0];
    if (!original) throw Error('No eligible original Coding key');
    await save('cli-credentials.json', { token: box.decrypt(original.token_ciphertext) });
    await save('release-runtime-secrets', {
      masterKey: api.encryption_key,
      legacyKeyPepper: gateway.gateway_key,
      legacyPasswordPepper: 'tongminglaic-v1'
    });
    const artifacts = resolve(directory, 'release-artifacts');
    await mkdir(artifacts, { recursive: true, mode: 0o700 });
    await writeFile(
      resolve(directory, 'release-config.yaml'),
      stringify({
        server: { host: '0.0.0.0', port: 4310 },
        database: { ...base.database, schema: report.schema, maxConnections: 10 },
        logging: { level: 'warn' },
        monitor: { capacity: 100 },
        runtime: {
          deploymentMode: 'standard',
          authority: 'keeco-production-rehearsal-20261011',
          maxConcurrentAttempts: 1
        },
        identity: { cookieName: `rehearsal_${report.schema}`, cookieSecure: false },
        credentialsFile: resolve(directory, 'release-runtime-secrets'),
        artifacts: { directory: artifacts }
      }),
      { mode: 0o600 }
    );
    report.initialUsageCount = (
      await pool.query('SELECT count(*)::int n FROM usage_events')
    ).rows[0].n;
    report.release = JSON.parse(await readFile('release-manifest.json', 'utf8')).release;
    report.prepared = true;
  } else if (mode === 'verify') {
    report.calls = (
      await pool.query(
        `SELECT count(*)::int total,count(*) FILTER (WHERE cost_decimal IS NOT NULL)::int priced FROM usage_events WHERE legacy_event_id IS NULL`
      )
    ).rows[0];
    report.reservations = (
      await pool.query(
        `SELECT state,count(*)::int n FROM monthly_quota_reservations GROUP BY state ORDER BY state`
      )
    ).rows;
    report.passed =
      report.calls.total >= 2 &&
      report.calls.total === report.calls.priced &&
      report.reservations.every((r) => r.state === 'settled') &&
      report.reservations.reduce((sum, r) => sum + r.n, 0) === report.calls.total;
  } else {
    await pool.query(`DROP SCHEMA IF EXISTS "${report.schema}" CASCADE`);
    report.cleanup = true;
  }
} catch (error) {
  report.passed = false;
  report.error = {
    code: error.code ?? error.name,
    message: error.code ? 'Database operation failed' : error.message
  };
  process.exitCode = 1;
} finally {
  await pool.end();
  await save('release-proof.json', report);
}
console.log(JSON.stringify(report));
