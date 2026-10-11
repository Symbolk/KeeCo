import { randomBytes } from 'node:crypto';
import { TextEncoder } from 'node:util';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import yaml from 'js-yaml';
import Fastify from 'fastify';
import { loadConfig } from '../../packages/config/dist/index.js';
import { createPool, migrate } from '../../packages/storage/dist/index.js';
import { SecretsBox } from '../../packages/secrets/dist/index.js';
import { migrateProductionIdentity } from '../../packages/identity/dist/production-migration.js';
import { importProductionLoginHosts } from '../../packages/identity/dist/production-login-import.js';
import { readFeishuLoginConfig } from '../../apps/api/dist/feishu-oauth.js';

const [configPath, privateDirectory, reportPath] = process.argv.slice(2);
if (!configPath || !privateDirectory || !reportPath)
  throw Error('CONFIG PRIVATE_DIRECTORY REPORT required');
const config = await loadConfig(configPath);
if (
  !/^keeco_prod_rehearsal_\d{8}$/.test(new URL(config.database.connectionString).pathname.slice(1))
)
  throw Error('Disposable rehearsal database required');
const security = yaml.load(await readFile(resolve(privateDirectory, 'api-security.yaml'), 'utf8'));
const box = new SecretsBox({ masterKey: security.encryption_key });
const schema = `login_live_${randomBytes(8).toString('hex')}`;
const pool = createPool({ ...config.database, schema, maxConnections: 2 }, () => {});
const app = Fastify();
const report = { schema, cleanup: false, passed: false, secretsVerified: 0 };
try {
  await migrate(pool, resolve('migrations'), schema);
  await migrateProductionIdentity(pool, { sourceSchema: 'public', apply: true });
  const options = {
    sourceSchema: 'public',
    rewrapSecret: (value, kind) => {
      const original = box.decrypt(value);
      const aad = new TextEncoder().encode(
        kind === 'oauth' ? 'platform-oauth-secret' : 'login-host-smtp-password'
      );
      const sealed = box.encrypt(original, aad);
      if (box.decrypt(sealed, aad) !== original) throw Error('Rewrap verification failed');
      return sealed;
    }
  };
  report.dryRun = await importProductionLoginHosts(pool, options);
  report.dryRunMappings = (
    await pool.query('SELECT count(*)::int n FROM login_host_migration_map')
  ).rows[0].n;
  report.apply = await importProductionLoginHosts(pool, { ...options, apply: true });
  report.repeat = await importProductionLoginHosts(pool, { ...options, apply: true });
  report.identity = (
    await pool.query(`SELECT
    (SELECT count(*)::int FROM identity_external_identities) AS external_bindings,
    (SELECT count(*)::int FROM public.users s JOIN identity_migration_map m ON m.legacy_user_id=s.id
      JOIN identity_users u ON u.id=m.identity_user_id WHERE u.password_change_required IS DISTINCT FROM s.password_reset_required) AS reset_policy_mismatches`)
  ).rows[0];
  const rows = (
    await pool.query(`SELECT t.*,s.client_secret_ciphertext,s.client_id AS original_client_id,s.redirect_uri AS original_redirect_uri
    FROM platform_oauth_settings t JOIN login_host_migration_map m ON m.target_id=t.host_id
    JOIN public.platform_enterprise_oauth s ON s.host_id=m.source_id AND s.provider=t.provider`)
  ).rows;
  for (const row of rows) {
    if (row.client_id !== row.original_client_id || row.redirect_uri !== row.original_redirect_uri)
      throw Error('OAuth identity mismatch');
    if (row.client_secret_ciphertext) {
      if (
        box.decrypt(row.client_secret_sealed, new TextEncoder().encode('platform-oauth-secret')) !==
        box.decrypt(row.client_secret_ciphertext)
      )
        throw Error('OAuth secret mismatch');
      report.secretsVerified++;
    }
  }
  app.get('/config-proof', async (request) => ({
    ready: Boolean((await readFeishuLoginConfig(pool, request))?.ready)
  }));
  report.productionHostReady = (
    await app.inject({ url: '/config-proof', headers: { host: 'platform.tlaic.ac.cn' } })
  ).json().ready;
  report.unknownHostDisabled = !(
    await app.inject({ url: '/config-proof', headers: { host: 'unregistered.example.test' } })
  ).json().ready;
  report.passed =
    report.apply.hosts === 2 &&
    report.repeat.hosts === 0 &&
    report.repeat.alreadyMapped === 2 &&
    report.dryRunMappings === 0 &&
    report.secretsVerified === 1 &&
    report.identity.reset_policy_mismatches === 0 &&
    report.identity.external_bindings === 34 &&
    report.productionHostReady &&
    report.unknownHostDisabled;
} catch (error) {
  report.error = {
    code: error.code ?? error.name,
    message: error.code ? 'Database migration failed' : error.message
  };
} finally {
  await app.close();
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
