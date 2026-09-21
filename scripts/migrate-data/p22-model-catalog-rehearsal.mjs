// P22 first isolated rehearsal — the legacy model-catalog four tables
// (model_providers / models / model_routes / model_grants) migrated between
// two uniquely-owned scratch schema pairs inside the LOCAL disposable
// container database (127.0.0.1:55432, .local/test-database.yaml). The
// shared legacy database is never touched: both schemas carry a
// p22-rehearsal ownership marker and are dropped after marker verification.
//
// Runbook under proof (operator CLI for dry-run/apply, library only for the
// crash-injection phase):
//   A. dry-run via CLI → planDigest issued, target stays empty (zero writes)
//   B. apply without / with a wrong plan-digest → refused, no writes
//   C. apply with the reviewed digest → ID / FK / decimal-literal /
//      microsecond-timestamp / credential-ref byte reconciliation
//   D. immediate re-apply → idempotent (nothing new written)
//   E. crash mid-apply (fresh pair, simulateFailureAfter) → full rollback,
//      whole-batch retry converges (checkpoint = in-transaction marker)
//   F. source drift → old digest rejected; new dry-run/apply converges
//      incrementally
//   G. ownership markers verified, schemas dropped
//
//   node scripts/migrate-data/p22-model-catalog-rehearsal.mjs
// Exit 0 = every phase held; the JSON rehearsal record is printed last.

import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { loadConfig } from '../../packages/config/dist/index.js';
import { createPool } from '../../packages/storage/dist/index.js';
import { importLegacyModelCatalog } from '../../packages/model-gateway/dist/index.js';

const CONFIG = '.local/test-database.yaml';
const runId = randomBytes(4).toString('hex');
const OWNER = `p22-rehearsal-${runId}`;
const SRC1 = `p22r_src_${runId}`;
const TGT1 = `p22r_tgt_${runId}`;
const SRC2 = `p22r_src2_${runId}`;
const TGT2 = `p22r_tgt2_${runId}`;

let failures = 0;
const fail = (message) => {
  failures += 1;
  console.error(`FAIL ${message}`);
};
const ok = (message) => console.log(`ok ${message}`);
const record = { runId: OWNER, phases: {} };

const SOURCE_DDL = `
CREATE TABLE model_providers (
  id text PRIMARY KEY, tenant_id text NOT NULL, provider_key text,
  name text NOT NULL, base_url text NOT NULL, credential_ref text NOT NULL,
  rpm_limit integer, tpm_limit integer, status text NOT NULL,
  owner_user_id text, deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL);
CREATE TABLE models (
  id text PRIMARY KEY, tenant_id text NOT NULL, provider_id text NOT NULL,
  owner_user_id text, model_id text NOT NULL, legacy_model_ids text[],
  upstream_model_id text NOT NULL, upstream_model_name text,
  base_model_name text, display_name text NOT NULL, model_vendor text,
  model_types text[], model_features text[], protocol_capabilities jsonb,
  parameter_policy jsonb, model_spec_id text,
  web_search_enabled boolean, context_length bigint, max_output_tokens integer,
  model_source text, price_currency text, input_price_currency text,
  output_price_currency text, cache_price_currency text,
  inference_pricing jsonb, input_price_per_1k numeric,
  output_price_per_1k numeric, cache_price_cents_per_1k numeric,
  implicit_cache_hit_price_per_1k numeric, explicit_cache_read_price_per_1k numeric,
  cache_creation_price_per_1k numeric, reasoning_output_price_per_1k numeric,
  image_output_price_per_1k numeric, status text NOT NULL,
  deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL);
CREATE TABLE model_routes (
  id text PRIMARY KEY, tenant_id text NOT NULL, model_catalog_id text NOT NULL,
  provider_id text NOT NULL, upstream_model_id text NOT NULL, priority integer,
  weight integer, compliance_tags text[], protocol_capabilities jsonb,
  parameter_policy jsonb, status text NOT NULL, route_kind text NOT NULL,
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL);
CREATE TABLE model_grants (
  id text PRIMARY KEY, tenant_id text NOT NULL, model_catalog_id text NOT NULL,
  scope text NOT NULL, subject_id text NOT NULL, status text NOT NULL,
  created_at timestamptz NOT NULL);
CREATE TABLE m01b_ownership (marker text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now());
`;

const TARGET_DDL = `
CREATE TABLE model_providers (
  id text PRIMARY KEY, tenant_id text NOT NULL, provider_key text NOT NULL,
  name text NOT NULL, base_url text NOT NULL, credential_ref text NOT NULL,
  rpm_limit integer, tpm_limit integer, status text NOT NULL,
  owner_user_id text, deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL);
CREATE TABLE models (
  id text PRIMARY KEY, tenant_id text NOT NULL, provider_id text NOT NULL,
  owner_user_id text, model_id text NOT NULL, legacy_model_ids text[] NOT NULL DEFAULT '{}',
  upstream_model_id text NOT NULL, upstream_model_name text, base_model_name text,
  display_name text NOT NULL, model_vendor text,
  model_types text[] NOT NULL DEFAULT '{}', model_features text[] NOT NULL DEFAULT '{}',
  protocol_capabilities jsonb, web_search_enabled boolean NOT NULL DEFAULT false,
  context_length bigint, max_output_tokens integer, model_source text, pricing jsonb,
  status text NOT NULL, deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL);
CREATE TABLE model_routes (
  id text PRIMARY KEY, tenant_id text NOT NULL, model_catalog_id text NOT NULL,
  provider_id text NOT NULL, upstream_model_id text NOT NULL,
  priority integer NOT NULL DEFAULT 100, weight integer NOT NULL DEFAULT 100,
  compliance_tags text[] NOT NULL DEFAULT '{}', protocol_capabilities jsonb,
  protocol text NOT NULL DEFAULT 'openai.chat', status text NOT NULL DEFAULT 'enabled',
  route_kind text NOT NULL, deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL);
CREATE TABLE model_grants (
  id text PRIMARY KEY, tenant_id text NOT NULL, model_catalog_id text NOT NULL,
  scope text NOT NULL, subject_id text NOT NULL, status text NOT NULL DEFAULT 'active',
  deleted boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL);
CREATE UNIQUE INDEX model_providers_active_key_idx
  ON model_providers (tenant_id, provider_key, COALESCE(owner_user_id, '')) WHERE NOT deleted;
CREATE UNIQUE INDEX models_active_tenant_model_idx
  ON models (tenant_id, model_id, COALESCE(owner_user_id, '')) WHERE NOT deleted;
CREATE UNIQUE INDEX model_routes_single_default_idx
  ON model_routes (tenant_id, model_catalog_id) WHERE route_kind = 'catalog_default' AND NOT deleted;
CREATE UNIQUE INDEX model_grants_active_idx
  ON model_grants (tenant_id, model_catalog_id, scope, subject_id) WHERE NOT deleted;
CREATE TABLE m01b_ownership (marker text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now());
`;

const TENANT = 'tnt-p22-rehearsal';
// Mock ciphertext with bytes a JSON round-trip could mangle; the rehearsal
// proves byte-identical transport, never prints the value.
const MOCK_CIPHERTEXT = 'Y2lwaGVyK3RleHQvPD4+PT09AAH+/w==';
const LONG_DECIMAL = '1.234567890123456789';
const TS_CREATED = '2024-05-01 08:30:00.123456+00';
const TS_UPDATED = '2024-05-02 09:31:00.123999+00';

const SEED = `
INSERT INTO model_providers VALUES
  ('prov-a','${TENANT}','deepseek','DeepSeek','https://api.deepseek.example','${MOCK_CIPHERTEXT}',
   600,90000,'active',NULL,false,'${TS_CREATED}','${TS_UPDATED}'),
  ('prov-b','${TENANT}','retired','Retired','https://retired.example','c2VhbGVkLW9sZA==',
   NULL,NULL,'disabled',NULL,true,'${TS_CREATED}','${TS_UPDATED}');
INSERT INTO models VALUES
  ('mdl-a','${TENANT}','prov-a',NULL,'deepseek-chat','{deepseek-v2}','deepseek-chat','DeepSeek Chat',
   NULL,'DeepSeek Chat','DeepSeek','{chat}','{tools}','{"openai.chat":true}',
   '{"temperature":0.7}','spec-123',
   false,128000,4096,'official','CNY',NULL,NULL,NULL,
   '{"input":"${LONG_DECIMAL}"}',0.001,0.002,NULL,NULL,NULL,NULL,NULL,NULL,
   'active',false,'${TS_CREATED}','${TS_UPDATED}'),
  ('mdl-b','${TENANT}','prov-a',NULL,'deepseek-reasoner','{}','deepseek-reasoner','DeepSeek R1',
   NULL,'DeepSeek R1','DeepSeek','{chat}','{reasoning}','{"openai.chat":true}',
   NULL,NULL,
   false,64000,8192,'official','CNY',NULL,NULL,NULL,
   NULL,0.004,0.016,NULL,NULL,NULL,NULL,NULL,NULL,
   'active',false,'${TS_CREATED}','${TS_UPDATED}'),
  ('mdl-c','${TENANT}','prov-a',NULL,'legacy-removed','{}','legacy-removed','Removed',
   NULL,'Removed','DeepSeek','{chat}','{}',NULL,NULL,NULL,
   false,NULL,NULL,'official',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,
   'disabled',true,'${TS_CREATED}','${TS_UPDATED}');
INSERT INTO model_routes VALUES
  ('rte-a','${TENANT}','mdl-a','prov-a','deepseek-chat',10,100,'{}','{"openai.chat":true}',
   NULL,'enabled','catalog_default','${TS_CREATED}','${TS_UPDATED}'),
  ('rte-b','${TENANT}','mdl-b','prov-a','deepseek-reasoner',20,100,'{region:cn}',
   '{"openai.chat":true}',NULL,'enabled','fallback','${TS_CREATED}','${TS_UPDATED}');
INSERT INTO model_grants VALUES
  ('grt-a','${TENANT}','mdl-a','tenant','${TENANT}','active','${TS_CREATED}'),
  ('grt-b','${TENANT}','mdl-b','user','usr-rehearsal','active','${TS_CREATED}');
`;

const CLI = 'scripts/import-legacy-models.mjs';
function cli(args) {
  const run = spawnSync('node', [CLI, ...args], { encoding: 'utf8' });
  return { code: run.status, stdout: run.stdout, stderr: run.stderr };
}
function cliJson(args) {
  const run = cli(args);
  if (run.code !== 0) return { run, report: null };
  try {
    return { run, report: JSON.parse(run.stdout) };
  } catch {
    return { run, report: null };
  }
}

const config = await loadConfig(CONFIG);
if (!config.database) {
  console.error(`${CONFIG} has no database configured`);
  process.exit(2);
}
const pool = createPool(config.database, () => {});
const q = (text, params) => pool.query(text, params);

async function tableCounts(schema) {
  const counts = {};
  for (const table of ['model_providers', 'models', 'model_routes', 'model_grants']) {
    const r = await q(`SELECT count(*)::int AS n FROM "${schema}"."${table}"`);
    counts[table] = r.rows[0].n;
  }
  return counts;
}

async function createPair(source, target) {
  await q(`CREATE SCHEMA "${source}"`);
  await q(`SET search_path TO "${source}"`);
  await q(SOURCE_DDL);
  await q('INSERT INTO m01b_ownership (marker) VALUES ($1)', [OWNER]);
  await q(SEED);
  await q(`CREATE SCHEMA "${target}"`);
  await q(`SET search_path TO "${target}"`);
  await q(TARGET_DDL);
  await q('INSERT INTO m01b_ownership (marker) VALUES ($1)', [OWNER]);
  await q('RESET search_path');
}

async function dropPair(source, target) {
  for (const schema of [source, target]) {
    const exists = await q('SELECT to_regclass($1) AS rel', [`${schema}.m01b_ownership`]);
    if (exists.rows[0]?.rel === null) continue; // pair creation never completed
    const marker = await q(`SELECT marker FROM "${schema}".m01b_ownership`);
    if (marker.rows[0]?.marker !== OWNER) {
      fail(`ownership marker mismatch on ${schema} — refusing to drop`);
      continue;
    }
    await q(`DROP SCHEMA "${schema}" CASCADE`);
  }
}

try {
  // ---------- Phase A: dry-run issues a plan digest, writes nothing
  await createPair(SRC1, TGT1);
  const dry = cliJson(['--config', CONFIG, '--source', SRC1, '--target', TGT1]);
  if (!dry.report || dry.report.mode !== 'dry-run' || !dry.report.planDigest) {
    fail(`A dry-run: exit ${dry.run.code} ${dry.run.stderr.trim()}`);
  }
  const planDigest = dry.report?.planDigest ?? '';
  const afterDry = await tableCounts(TGT1);
  if (Object.values(afterDry).some((n) => n !== 0)) {
    fail(`A dry-run wrote target rows: ${JSON.stringify(afterDry)}`);
  } else ok('A dry-run zero writes, planDigest issued');
  record.phases.A = { planDigest, targetAfterDryRun: afterDry };

  // ---------- Phase B: apply requires the reviewed digest
  const noDigest = cli(['--config', CONFIG, '--source', SRC1, '--target', TGT1, '--apply']);
  if (noDigest.code === 0) fail('B apply without --plan-digest succeeded');
  const wrongDigest = cli([
    '--config',
    CONFIG,
    '--source',
    SRC1,
    '--target',
    TGT1,
    '--apply',
    '--plan-digest',
    'f'.repeat(64)
  ]);
  if (wrongDigest.code === 0) fail('B apply with a wrong plan-digest succeeded');
  const afterB = await tableCounts(TGT1);
  if (Object.values(afterB).some((n) => n !== 0)) fail('B refusal still wrote rows');
  else ok('B apply refused without/with wrong digest, no writes');
  record.phases.B = { withoutDigestExit: noDigest.code, wrongDigestExit: wrongDigest.code };

  // ---------- Phase C: apply + full reconciliation
  const applied = cliJson([
    '--config',
    CONFIG,
    '--source',
    SRC1,
    '--target',
    TGT1,
    '--apply',
    '--plan-digest',
    planDigest
  ]);
  if (!applied.report) {
    fail(`C apply: exit ${applied.run.code} ${applied.run.stderr.trim()}`);
  }
  const report = applied.report ?? {};
  const want = { model_providers: 1, models: 2, model_routes: 2, model_grants: 2 };
  const got = await tableCounts(TGT1);
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    fail(`C target counts ${JSON.stringify(got)} != ${JSON.stringify(want)}`);
  }
  // ID + FK: every model's provider resolvable inside the target
  const fk = await q(
    `SELECT count(*)::int AS n FROM "${TGT1}".models m
     LEFT JOIN "${TGT1}".model_providers p ON p.id = m.provider_id AND p.tenant_id = m.tenant_id
     WHERE p.id IS NULL`
  );
  if (fk.rows[0].n !== 0) fail(`C dangling provider FK in target: ${fk.rows[0].n}`);
  const routeFk = await q(
    `SELECT count(*)::int AS n FROM "${TGT1}".model_routes r
     LEFT JOIN "${TGT1}".models m ON m.id = r.model_catalog_id AND m.tenant_id = r.tenant_id
     WHERE m.id IS NULL`
  );
  if (routeFk.rows[0].n !== 0) fail(`C dangling model FK in target: ${routeFk.rows[0].n}`);
  // decimal literal preserved (would collapse through JSON.parse)
  const pricing = await q(`SELECT pricing::text AS p FROM "${TGT1}".models WHERE id = 'mdl-a'`);
  if (!pricing.rows[0]?.p?.includes(LONG_DECIMAL)) {
    fail(`C long decimal not preserved: ${pricing.rows[0]?.p}`);
  }
  // microsecond timestamps preserved
  const stamps = await q(
    `SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') AS c,
            to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') AS u
     FROM "${TGT1}".models WHERE id = 'mdl-a'`
  );
  if (
    stamps.rows[0]?.c !== '2024-05-01 08:30:00.123456' ||
    stamps.rows[0]?.u !== '2024-05-02 09:31:00.123999'
  ) {
    fail(`C microsecond timestamps not preserved: ${JSON.stringify(stamps.rows[0])}`);
  }
  // credential_ref byte-identical
  const cred = await q(
    `SELECT credential_ref = '${MOCK_CIPHERTEXT}' AS same FROM "${TGT1}".model_providers WHERE id = 'prov-a'`
  );
  if (cred.rows[0]?.same !== true) fail('C credential_ref bytes differ');
  // soft-deleted source rows stayed behind
  const softDeleted = await q(`SELECT count(*)::int AS n FROM "${TGT1}".models WHERE id = 'mdl-c'`);
  if (softDeleted.rows[0].n !== 0) fail('C soft-deleted source model migrated');
  // unmapped fields documented → mapped-only reconcile
  if (report.mappedReconcile !== true || report.fullReconcile !== false) {
    fail(`C reconcile flags: mapped=${report.mappedReconcile} full=${report.fullReconcile}`);
  }
  if (!(report.unmappedSourceFields ?? []).some((f) => f.includes('parameter_policy'))) {
    fail(`C unmapped fields not reported: ${JSON.stringify(report.unmappedSourceFields)}`);
  }
  if (failures === 0) ok('C apply reconciled: ID/FK/decimal/timestamps/credential bytes');
  record.phases.C = {
    counts: got,
    mappedReconcile: report.mappedReconcile,
    fullReconcile: report.fullReconcile,
    unmappedSourceFields: report.unmappedSourceFields,
    batch: report.batch
  };

  // ---------- Phase D: immediate re-apply is idempotent
  const reDry = cliJson(['--config', CONFIG, '--source', SRC1, '--target', TGT1]);
  const reApply = cliJson([
    '--config',
    CONFIG,
    '--source',
    SRC1,
    '--target',
    TGT1,
    '--apply',
    '--plan-digest',
    reDry.report?.planDigest ?? ''
  ]);
  const afterD = await tableCounts(TGT1);
  const wrote =
    (reApply.report?.counts?.written?.providers ?? 0) +
    (reApply.report?.counts?.written?.models ?? 0) +
    (reApply.report?.counts?.written?.routes ?? 0) +
    (reApply.report?.counts?.written?.grants ?? 0);
  if (reApply.run.code !== 0 || wrote !== 0 || JSON.stringify(afterD) !== JSON.stringify(want)) {
    fail(`D idempotent re-apply: exit ${reApply.run.code} wrote ${wrote}`);
  } else ok('D re-apply idempotent (0 rows written)');
  record.phases.D = { writtenOnReapply: wrote };

  // ---------- Phase E: crash mid-apply → rollback → whole-batch retry
  await createPair(SRC2, TGT2);
  const crashPlan = await importLegacyModelCatalog(pool, {
    sourceSchema: SRC2,
    targetSchema: TGT2
  });
  let crashed = false;
  try {
    await importLegacyModelCatalog(pool, {
      sourceSchema: SRC2,
      targetSchema: TGT2,
      mode: 'apply',
      planDigest: crashPlan.planDigest,
      simulateFailureAfter: 'models'
    });
  } catch {
    crashed = true;
  }
  if (!crashed) fail('E crash injection did not fire');
  const afterCrash = await tableCounts(TGT2);
  if (Object.values(afterCrash).some((n) => n !== 0)) {
    fail(`E crash left partial rows: ${JSON.stringify(afterCrash)}`);
  }
  const retryPlan = cliJson(['--config', CONFIG, '--source', SRC2, '--target', TGT2]);
  const retry = cliJson([
    '--config',
    CONFIG,
    '--source',
    SRC2,
    '--target',
    TGT2,
    '--apply',
    '--plan-digest',
    retryPlan.report?.planDigest ?? ''
  ]);
  const afterRetry = await tableCounts(TGT2);
  if (retry.run.code !== 0 || JSON.stringify(afterRetry) !== JSON.stringify(want)) {
    fail(`E whole-batch retry: exit ${retry.run.code} ${JSON.stringify(afterRetry)}`);
  } else ok('E crash rolled back fully; whole-batch retry converged');
  record.phases.E = { crashed, afterCrash, afterRetry };

  // ---------- Phase F: source drift → old digest rejected → re-plan converges
  await q(
    `INSERT INTO "${SRC1}".model_grants VALUES
     ('grt-c','${TENANT}','mdl-a','user','usr-second','active','${TS_CREATED}')`
  );
  const stale = cli([
    '--config',
    CONFIG,
    '--source',
    SRC1,
    '--target',
    TGT1,
    '--apply',
    '--plan-digest',
    reDry.report?.planDigest ?? ''
  ]);
  if (stale.code === 0) fail('F apply with a stale digest succeeded after source drift');
  const replan = cliJson(['--config', CONFIG, '--source', SRC1, '--target', TGT1]);
  if (replan.report?.planDigest === reDry.report?.planDigest) {
    fail('F planDigest did not change after source drift');
  }
  const converge = cliJson([
    '--config',
    CONFIG,
    '--source',
    SRC1,
    '--target',
    TGT1,
    '--apply',
    '--plan-digest',
    replan.report?.planDigest ?? ''
  ]);
  const finalCounts = await tableCounts(TGT1);
  if (converge.run.code !== 0 || finalCounts.model_grants !== 3 || finalCounts.models !== 2) {
    fail(`F convergence: exit ${converge.run.code} ${JSON.stringify(finalCounts)}`);
  } else ok('F source drift rejected with stale digest; re-plan converged incrementally');
  record.phases.F = { staleExit: stale.code, finalCounts };
} catch (error) {
  fail(`rehearsal aborted: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  // ---------- Phase G: ownership-verified teardown
  try {
    await dropPair(SRC1, TGT1);
    await dropPair(SRC2, TGT2);
    record.phases.G = { dropped: [SRC1, TGT1, SRC2, TGT2].length };
  } catch (error) {
    fail(`G teardown: ${error instanceof Error ? error.message : String(error)}`);
  }
  await pool.end();
}

record.failures = failures;
console.log(`P22_REHEARSAL_RECORD ${JSON.stringify(record)}`);
if (failures > 0) {
  console.error(`P22 rehearsal: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`P22 rehearsal: model-catalog four-table isolated run verified (${OWNER})`);
