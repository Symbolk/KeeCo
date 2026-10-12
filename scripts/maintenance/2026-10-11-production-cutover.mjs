// One-time operator for the authorized original-database production upgrade.
// Run only in the fixed master image, with private /stage and /evidence mounts.
import { readFile, writeFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { TextEncoder } from 'node:util';
import { parse, stringify } from 'yaml';
import { loadConfig } from '../../packages/config/dist/index.js';
import { createPool, migrate, acquireRuntimeAdmission } from '../../packages/storage/dist/index.js';
import { SecretsBox } from '../../packages/secrets/dist/index.js';
import { migrateProductionIdentity } from '../../packages/identity/dist/production-migration.js';
import { importProductionLoginHosts } from '../../packages/identity/dist/production-login-import.js';
import { importProductionModelCatalog } from '../../packages/model-gateway/dist/catalog/production-import.js';
import { importLegacyGatewayKeys } from '../../packages/model-gateway/dist/access/legacy-import.js';
import { schemeMatches } from '../../packages/model-gateway/dist/access/hashing.js';
import { importLegacyMonthlyQuotas } from '../../packages/usage/dist/legacy-quota-import.js';
import { importProductionUsage } from '../../packages/usage/dist/production-import.js';

const save = (path, value) =>
  writeFile(path, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
const mode = process.argv[2];
const imageRelease = JSON.parse(await readFile('/app/release-manifest.json', 'utf8')).release;
if (imageRelease !== 'independent-execution-ec0b687230ac') throw Error('Wrong release');

if (mode === 'prepare') {
  const api = parse(await readFile('/old/api.yaml', 'utf8'));
  const gateway = parse(await readFile('/old/gateway.yaml', 'utf8'));
  const url = new URL(api.database.url);
  if (url.pathname !== '/tongminglaic' || api.database.url !== gateway.database.url)
    throw Error('Original database mismatch');
  await save('/stage/secrets.json', {
    masterKey: api.security.encryption_key,
    legacyKeyPepper: gateway.security.gateway_key,
    legacyPasswordPepper: 'tongminglaic-v1'
  });
  const config = {
    server: { host: '0.0.0.0', port: 4310 },
    database: { connectionString: url.toString(), schema: 'keeco', maxConnections: 20 },
    logging: { level: 'warn' },
    monitor: { capacity: 300 },
    runtime: {
      deploymentMode: 'standard',
      authority: 'keeco-tlaic-prod',
      workerId: 'keeco-prod-api',
      maxConcurrentAttempts: 4
    },
    identity: { cookieName: 'keeco_session', cookieSecure: true },
    credentialsFile: '/run/keeco-credentials/secrets.json',
    artifacts: { directory: '/artifacts' }
  };
  await writeFile('/stage/api.yaml', stringify(config), { mode: 0o600 });
  await loadConfig('/stage/api.yaml');
  console.log(JSON.stringify({ prepared: true, release: imageRelease, originalDatabase: true }));
} else if (mode === 'routes') {
  const before = JSON.parse(await readFile('/evidence/caddy-before-cutover.json', 'utf8'));
  const maintenance = globalThis.structuredClone(before);
  const final = globalThis.structuredClone(before);
  let platforms = 0,
    gateways = 0;
  for (const [name, server] of Object.entries(before.apps.http.servers)) {
    for (const [index, route] of server.routes.entries()) {
      const hosts = route.match?.flatMap((m) => m.host ?? []) ?? [];
      if (!hosts.includes('platform.tlaic.ac.cn') && !hosts.includes('gateway.internal')) continue;
      const blocked = maintenance.apps.http.servers[name].routes[index];
      blocked.handle = [
        {
          handler: 'static_response',
          status_code: 503,
          headers: { 'Retry-After': ['120'] },
          body: 'KeeCo upgrade in progress. Please retry shortly.\n'
        }
      ];
      const target = final.apps.http.servers[name].routes[index];
      if (hosts.includes('platform.tlaic.ac.cn')) platforms++;
      else gateways++;
      // Preserve existing denial rules and unrelated hosts. Change only legacy
      // API, gateway and frontend upstreams; map the existing readiness URL.
      const visit = (node) => {
        if (!node || typeof node !== 'object') return;
        if (node.handler === 'reverse_proxy') {
          for (const upstream of node.upstreams ?? []) {
            if (/^(api:8080|gateway:8081|frontend:80|tlaic-frontend-1:80)$/.test(upstream.dial))
              upstream.dial = 'keeco-production-api:4310';
          }
          if (
            node.upstreams?.some((u) => u.dial === 'keeco-production-api:4310') &&
            node.health_checks?.active?.uri === '/readyz'
          ) {
            node.health_checks.active.uri = '/health/ready';
          }
        }
        if (node.match?.some((m) => m.path?.includes('/readyz'))) {
          node.handle.unshift({ handler: 'rewrite', uri: '/health/ready' });
        }
        for (const value of Object.values(node)) {
          if (Array.isArray(value)) value.forEach(visit);
          else if (value && typeof value === 'object') visit(value);
        }
      };
      visit(target);
    }
  }
  if (platforms !== 1 || gateways !== 1) throw Error('Unexpected edge host routes');
  await save('/evidence/caddy-maintenance.json', maintenance);
  await save('/evidence/caddy-keeco.json', final);
  console.log(JSON.stringify({ routesPrepared: true, platforms, gateways }));
} else if (mode === 'migrate') {
  const report = {
    release: imageRelease,
    startedAt: new Date().toISOString(),
    passed: false,
    sourceReadOnly: true
  };
  const config = await loadConfig('/stage/api.yaml');
  if (
    new URL(config.database.connectionString).pathname !== '/tongminglaic' ||
    config.database.schema !== 'keeco'
  )
    throw Error('Wrong destination');
  if ((await readFile('/evidence/phase', 'utf8')).trim() !== 'old-services-stopped')
    throw Error('Source must be stopped');
  if ((await stat('/evidence/database-after-pg-reclaim.dump')).size !== 18552658522)
    throw Error('Expected full backup missing');
  const admission = await acquireRuntimeAdmission(config.database, true, () => process.exit(1));
  const pool = createPool({ ...config.database, maxConnections: 4 }, () => {});
  const criticalTables = [
    'users',
    'tenants',
    'roles',
    'user_roles',
    'teams',
    'team_members',
    'user_external_identities',
    'gateway_api_keys',
    'tenant_quotas',
    'quota_policies',
    'monthly_quotas',
    'billing_exchange_rates',
    'model_providers',
    'models',
    'model_routes',
    'model_grants',
    'platform_login_hosts',
    'platform_enterprise_oauth'
  ];
  try {
    const exists = (
      await pool.query(
        "SELECT count(*)::int n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='keeco'"
      )
    ).rows[0].n;
    if (exists !== 0) throw Error('Target contains objects; operator must inspect before retry');
    // Small authoritative business snapshots plus only recent usage. The completed
    // full archive remains the baseline. Never rewrite the source for rollback.
    const snapshot = {
      baseline: 'database-after-pg-reclaim.dump',
      cutoff: '2026-10-11T21:24:00+08:00',
      tables: {},
      recentUsage: []
    };
    const sourceDigests = {};
    const available = new Set(
      (
        await pool.query(
          "SELECT table_name FROM information_schema.tables WHERE table_schema='public'"
        )
      ).rows.map((r) => r.table_name)
    );
    for (const table of criticalTables.filter((t) => available.has(t))) {
      const rows = (
        await pool.query(
          `SELECT to_jsonb(s) AS row FROM public."${table}" s ORDER BY to_jsonb(s)::text`
        )
      ).rows.map((r) => r.row);
      snapshot.tables[table] = rows;
      sourceDigests[table] = createHash('sha256').update(JSON.stringify(rows)).digest('hex');
    }
    snapshot.recentUsage = (
      await pool.query(
        'SELECT to_jsonb(s) AS row FROM public.model_usage_events s WHERE created_at >= $1 ORDER BY id',
        [snapshot.cutoff]
      )
    ).rows.map((r) => r.row);
    for (const table of ['gateway_reconciliation_tasks', 'usage_delivery_failures']) {
      if (available.has(table))
        snapshot.tables[table] = (
          await pool.query(`SELECT to_jsonb(s) AS row FROM public."${table}" s`)
        ).rows.map((r) => r.row);
    }
    await save('/evidence/business-cutover-supplement.json', snapshot);
    report.supplement = {
      tables: Object.fromEntries(
        Object.entries(snapshot.tables).map(([t, rows]) => [t, rows.length])
      ),
      recentUsage: snapshot.recentUsage.length
    };
    report.migrations = (await migrate(pool, '/app/migrations', 'keeco')).length;
    const secrets = JSON.parse(await readFile('/stage/secrets.json', 'utf8'));
    const legacyPepper = Buffer.from(secrets.legacyKeyPepper, 'utf8');
    const box = new SecretsBox({ masterKey: secrets.masterKey });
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
      apply: true,
      legacyPepper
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
    console.log(
      JSON.stringify({
        phase: 'identity-models-quotas-keys-imported',
        users: report.identity.users,
        keys: report.keys.imported
      })
    );
    const plan = await importProductionUsage(pool, { sourceSchema: 'public' });
    report.history = await importProductionUsage(pool, {
      sourceSchema: 'public',
      apply: true,
      planDigest: plan.planDigest
    });
    report.differences = (
      await pool.query(`SELECT
      (SELECT count(*)::int FROM public.users s JOIN identity_migration_map m ON m.legacy_user_id=s.id JOIN identity_users t ON t.id=m.identity_user_id WHERE coalesce(s.password_hash,'')<>'' AND t.password_hash IS DISTINCT FROM s.password_hash) AS passwords,
      (SELECT count(*)::int FROM public.gateway_api_keys s JOIN gateway_key_migration_map m ON m.source_schema='public' AND m.legacy_key_id=s.id JOIN gateway_api_keys t ON t.id=m.gateway_key_id WHERE t.token_hash<>s.token_hash OR t.status<>s.status OR t.purpose<>s.purpose OR t.expires_at IS DISTINCT FROM s.expires_at OR t.deleted<>s.deleted) AS keys,
      (SELECT count(*)::int FROM public.monthly_quotas s JOIN monthly_billing_migration_map m ON m.source_schema='public' AND m.source_table='monthly_quotas' AND m.source_id=s.id JOIN monthly_quotas t ON t.id=m.target_id WHERE t.used_cost<>s.used_cost OR t.used_tokens<>s.used_tokens OR t.cost_limit<>s.cost_limit OR t.token_limit<>s.token_limit OR t.month<>s.month) AS balances,
      (SELECT count(*)::int FROM public.quota_policies s JOIN monthly_billing_migration_map m ON m.source_schema='public' AND m.source_table='quota_policies' AND m.source_id=s.id JOIN monthly_quota_policies t ON t.id=m.target_id WHERE t.cost_limit<>s.cost_limit_yuan OR t.token_limit<>s.token_limit OR t.temporary_allowance_cost<>s.temporary_allowance_cost_yuan OR t.temporary_allowance_tokens<>s.temporary_allowance_tokens OR t.overage_policy<>s.overage_policy OR t.status<>s.status) AS policies
    `)
    ).rows[0];
    if (Object.values(report.differences).some((n) => n !== 0) || !report.history.reconciled)
      throw Error('Reconciliation mismatch');
    report.tokens = { originalDecryptedAndMatched: 0, hashPreservedWithoutCipher: 0 };
    for (const key of (
      await pool.query(
        `SELECT s.token_ciphertext,t.token_hash,t.hash_scheme FROM public.gateway_api_keys s JOIN gateway_key_migration_map m ON m.source_schema='public' AND m.legacy_key_id=s.id JOIN gateway_api_keys t ON t.id=m.gateway_key_id`
      )
    ).rows) {
      if (!key.token_ciphertext) {
        report.tokens.hashPreservedWithoutCipher++;
        continue;
      }
      if (
        !schemeMatches(
          box.decrypt(key.token_ciphertext),
          key.hash_scheme,
          key.token_hash,
          legacyPepper
        )
      )
        throw Error('Original token mismatch');
      report.tokens.originalDecryptedAndMatched++;
    }
    for (const [table, digest] of Object.entries(sourceDigests)) {
      const rows = (
        await pool.query(
          `SELECT to_jsonb(s) AS row FROM public."${table}" s ORDER BY to_jsonb(s)::text`
        )
      ).rows.map((r) => r.row);
      if (createHash('sha256').update(JSON.stringify(rows)).digest('hex') !== digest)
        throw Error('Original source changed');
    }
    // Select the original largest tenant through the authoritative mapping.
    const primary = (
      await pool.query(
        `SELECT tm.identity_tenant_id FROM identity_tenant_migration_map tm JOIN public.users u ON u.tenant_id=tm.legacy_tenant_id WHERE tm.source_schema='public' GROUP BY tm.identity_tenant_id ORDER BY count(*) DESC,tm.identity_tenant_id LIMIT 1`
      )
    ).rows[0];
    const rawConfig = parse(await readFile('/stage/api.yaml', 'utf8'));
    rawConfig.runtime.tenantId = primary.identity_tenant_id;
    await writeFile('/stage/api.yaml', stringify(rawConfig), { mode: 0o600 });
    report.passed = true;
    report.completedAt = new Date().toISOString();
  } catch (error) {
    report.error = {
      code: error.code ?? error.name,
      message: error.code ? 'Database operation failed' : error.message
    };
    process.exitCode = 1;
  } finally {
    await pool.end();
    await admission.release();
    await save('/evidence/production-migration-proof.json', report);
  }
  console.log(JSON.stringify(report));
} else if (mode === 'verify') {
  const config = await loadConfig('/stage/api.yaml');
  const pool = createPool(config.database, () => {});
  const report = { passed: false, checks: [], modelLists: [] };
  try {
    const base = process.argv[3] ?? 'http://keeco-production-api:4310';
    if (!['http://keeco-production-api:4310', 'https://platform.tlaic.ac.cn'].includes(base))
      throw Error('Unapproved verification origin');
    for (const path of ['/health/ready', '/', '/api/public/v1/login-config']) {
      const response = await globalThis.fetch(base + path, {
        headers: { host: 'platform.tlaic.ac.cn' },
        signal: globalThis.AbortSignal.timeout(15000)
      });
      const body = await response.text();
      const ok = response.status === 200 && (path !== '/' || /<html/i.test(body));
      report.checks.push({ path, status: response.status, ok });
      if (!ok) throw Error('HTTP readiness verification failed');
    }
    const secrets = JSON.parse(await readFile('/stage/secrets.json', 'utf8'));
    const box = new SecretsBox({ masterKey: secrets.masterKey });
    for (const purpose of ['general', 'coding_agent']) {
      const row = (
        await pool.query(
          `SELECT s.token_ciphertext FROM public.gateway_api_keys s JOIN public.users u ON u.id=s.user_id
        WHERE s.purpose=$1 AND NOT s.deleted AND s.status='active' AND s.token_ciphertext IS NOT NULL AND s.token_ciphertext<>''
        AND NOT u.deleted AND u.status='active' AND (s.expires_at IS NULL OR s.expires_at>now()) AND (s.rotation_due_at IS NULL OR s.rotation_due_at>now())
        AND EXISTS (SELECT 1 FROM models m JOIN identity_tenant_migration_map tm ON tm.identity_tenant_id=m.tenant_id WHERE tm.source_schema='public' AND tm.legacy_tenant_id=s.tenant_id)
        ORDER BY s.created_at DESC LIMIT 1`,
          [purpose]
        )
      ).rows[0];
      if (!row) throw Error('Original eligible token unavailable');
      const response = await globalThis.fetch(base + '/api/gateway/v1/models', {
        headers: {
          host: 'platform.tlaic.ac.cn',
          authorization: `Bearer ${box.decrypt(row.token_ciphertext)}`
        },
        signal: globalThis.AbortSignal.timeout(15000)
      });
      const body = await response.json();
      report.modelLists.push({ purpose, status: response.status, models: body.data?.length ?? 0 });
      if (response.status !== 200 || !body.data?.length)
        throw Error('Original key model access failed');
    }
    report.passed = true;
  } catch (error) {
    report.error = {
      code: error.code ?? error.name,
      message: error.code ? 'Verification failed' : error.message
    };
    process.exitCode = 1;
  } finally {
    await pool.end();
    await save(
      process.argv[3]
        ? '/evidence/production-public-proof.json'
        : '/evidence/production-startup-proof.json',
      report
    );
  }
  console.log(JSON.stringify(report));
} else throw Error('Required mode: prepare, routes, migrate, verify');
