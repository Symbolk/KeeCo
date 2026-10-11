// Reads directory data using the copied production credentials. No provider
// mutation, no messages, no writes to either production application database.
import { readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import YAML from 'yaml';
import pg from 'pg';
import { SecretsBox } from '../../packages/secrets/dist/index.js';
import { OrgSyncService } from '../../packages/identity/dist/index.js';
import { orgSnapshotLoader } from '../../apps/api/dist/org-sync-source.js';

const [configPath, privateDirectory] = process.argv.slice(2);
const config = YAML.parse(await readFile(configPath, 'utf8'));
const url = new URL(config.database.connectionString);
if (!/^\/keeco_prod_rehearsal_\d{8}$/.test(url.pathname))
  throw new Error('Disposable copy required');
const client = new pg.Client({ connectionString: url.toString() });
const report = { sourceReadOnly: true, providerReadOnly: true, liveLoaderPassed: false };
const originalFetch = globalThis.fetch;
report.httpSummary = [];
globalThis.fetch = async (...args) => {
  const response = await originalFetch(...args);
  const body = await response.clone().json();
  const url = String(args[0]);
  report.httpSummary.push({
    endpoint: url.includes('/auth/')
      ? 'token'
      : url.includes('/departments/')
        ? 'departments'
        : 'users',
    status: response.status,
    code: body.code,
    dataKeys: Object.keys(body.data ?? {}),
    items: Array.isArray(body.data?.items) ? body.data.items.length : null,
    hasMore: body.data?.has_more,
    ...(body.code ? { providerMessage: body.msg } : {}),
    ...(url.includes('/departments/') && Array.isArray(body.data?.items)
      ? {
          departmentIdsPresent: body.data.items.filter(
            (item) => typeof item.department_id === 'string' && item.department_id
          ).length,
          openDepartmentIdsPresent: body.data.items.filter(
            (item) => typeof item.open_department_id === 'string' && item.open_department_id
          ).length
        }
      : {})
  });
  return response;
};
await client.connect();
try {
  await client.query('BEGIN READ ONLY');
  const tenants = (
    await client.query(
      "SELECT * FROM public.tenant_enterprise_auth_providers WHERE provider='feishu' AND enabled"
    )
  ).rows;
  const global = (
    await client.query(
      "SELECT * FROM public.platform_enterprise_oauth WHERE provider='feishu' AND enabled"
    )
  ).rows;
  if (tenants.length !== 1 || global.length !== 1)
    throw new Error('Expected one explicit enterprise and platform Feishu configuration');
  const tenant = tenants[0];
  const original = tenant.client_id && tenant.client_secret_ciphertext ? tenant : global[0];
  report.requiresPlatformCredentialFallback = original !== tenant;
  const keys = JSON.parse(await readFile(`${privateDirectory}/api-secrets.json`, 'utf8'));
  const oldBox = new SecretsBox({ masterKey: keys.masterKey });
  const box = new SecretsBox({ masterKey: randomBytes(32).toString('base64') });
  const settings = {
    client_id: original.client_id,
    corp_id: tenant.corp_id,
    client_secret_sealed: box.encrypt(
      oldBox.decrypt(original.client_secret_ciphertext),
      new TextEncoder().encode(
        original === tenant ? 'enterprise-auth-secret' : 'platform-oauth-secret'
      )
    )
  };
  const settingsPool = {
    query: async (sql) => ({
      rows:
        sql.includes('platform_oauth_settings') || original === tenant
          ? [settings]
          : [{ corp_id: tenant.corp_id, client_id: '', client_secret_sealed: '' }]
    })
  };
  await client.query('ROLLBACK');
  const snapshot = await orgSnapshotLoader(settingsPool, box)(tenant.tenant_id, 'feishu');
  report.liveLoaderPassed = true;
  report.counts = {
    departments: snapshot.departments.length,
    users: snapshot.users.length,
    memberships: snapshot.users.reduce((n, row) => n + row.departmentIds.length, 0),
    departmentsWithoutName: snapshot.departments.filter((row) => !row.name?.trim()).length,
    usersWithoutName: snapshot.users.filter((row) => !row.name?.trim()).length,
    usersWithoutEmail: snapshot.users.filter((row) => !row.email).length
  };
  try {
    // Exercise the production validator; TS private is not a JS private field.
    new OrgSyncService(settingsPool, async () => snapshot).validate(snapshot);
    report.snapshotValidationPassed = true;
  } catch (error) {
    report.snapshotValidationPassed = false;
    report.validationCode = error.code;
  }
  await writeFile(`${privateDirectory}/feishu-directory-snapshot.json`, JSON.stringify(snapshot), {
    mode: 0o600
  });
} catch (error) {
  report.error = { code: error.code ?? error.name, message: error.message };
} finally {
  await client.end();
  await writeFile(
    `${privateDirectory}/feishu-directory-proof.json`,
    JSON.stringify(report, null, 2) + '\n',
    { mode: 0o600 }
  );
}
console.log(JSON.stringify(report));
if (!report.liveLoaderPassed || !report.snapshotValidationPassed) process.exitCode = 1;
