// One-off rehearsal for the runtime-session / AaaS-request import pair.
// Builds scratch source/target schemas on the configured database, seeds mock
// LEGACY-SHAPED tables, runs both importers in read-only and apply modes,
// prints a PASS/FAIL summary, and always drops the scratch schemas.
//
// This drills the column-mapping and refusal logic only — mock rows are
// invented fixtures, never real legacy data, and never claim production
// semantics. Run against a disposable local database.
//
// node scripts/migrate-data/rehearse-legacy-imports.mjs --config config/local.yaml
import { pathToFileURL } from 'node:url';
import { loadConfig } from '../../packages/config/dist/index.js';
import { createPool } from '../../packages/storage/dist/index.js';
import { importRuntimeSessions } from './import-runtime-sessions.mjs';
import { importAaasAgentRequests } from './import-aaas-agent-requests.mjs';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    const value = argv[i + 1];
    if (key !== '--config' || !value || args[key]) {
      throw new Error('Usage: --config FILE');
    }
    args[key] = value;
  }
  if (!args['--config']) throw new Error('Usage: --config FILE');
  return { config: args['--config'] };
}

const checks = [];
function check(name, condition, detail = '') {
  checks.push({ name, ok: Boolean(condition), detail });
}

export async function rehearse(client, source, target) {
  // ---- mock legacy shapes (invented, subset of the real columns) ----
  await client.query(`CREATE SCHEMA "${source}"`);
  await client.query(`CREATE SCHEMA "${target}"`);
  await client.query(`
    CREATE TABLE "${source}".runtime_sessions (
      id text PRIMARY KEY,
      tenant_id text NOT NULL,
      user_id text NOT NULL,
      installation_id text NOT NULL,
      agent_id text NOT NULL,
      runtime_revision_id text NOT NULL DEFAULT '',
      conversation_id text NOT NULL DEFAULT '',
      trigger_id text NOT NULL DEFAULT '',
      trigger_kind text NOT NULL DEFAULT 'manual',
      created_at timestamptz NOT NULL DEFAULT now()
    )`);
  await client.query(`
    CREATE TABLE "${source}".agent_requests (
      id text PRIMARY KEY,
      tenant_id text NOT NULL,
      created_by text NOT NULL,
      title text NOT NULL,
      description text NOT NULL,
      category text NOT NULL DEFAULT '',
      status text NOT NULL DEFAULT 'pending',
      created_at timestamptz NOT NULL DEFAULT now()
    )`);
  // Target tables use the real migrations' shape.
  await client.query(`
    CREATE TABLE "${target}".agent_runtime_sessions (
      id text PRIMARY KEY,
      tenant_id text NOT NULL,
      owner_user_id text NOT NULL,
      installation_id text NOT NULL,
      agent_id text NOT NULL,
      runtime_revision_id text NOT NULL DEFAULT '',
      runtime_revision_digest text NOT NULL DEFAULT '',
      agent_plan_digest text NOT NULL DEFAULT '',
      environment_id text NOT NULL DEFAULT '',
      deployment_revision_id text NOT NULL DEFAULT '',
      deployment_revision_digest text NOT NULL DEFAULT '',
      execution_mode text NOT NULL DEFAULT 'platform',
      conversation_id text NOT NULL DEFAULT '',
      trigger_id text NOT NULL DEFAULT '',
      trigger_kind text NOT NULL DEFAULT 'manual',
      status text NOT NULL DEFAULT 'active',
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL DEFAULT now(),
      last_seen_at timestamptz
    )`);
  await client.query(`
    CREATE TABLE "${target}".aaas_agent_requests (
      id text PRIMARY KEY,
      tenant_id text NOT NULL,
      user_id text NOT NULL,
      title text NOT NULL,
      description text NOT NULL,
      category text NOT NULL DEFAULT '',
      source text NOT NULL DEFAULT '',
      contact_email text NOT NULL DEFAULT '',
      status text NOT NULL DEFAULT 'pending',
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )`);

  await client.query(
    `INSERT INTO "${source}".runtime_sessions
       (id, tenant_id, user_id, installation_id, agent_id, created_at)
     VALUES ('rs1', 't1', 'u1', 'ins1', 'agt1', now() - interval '1 day'),
            ('rs2', 't1', 'u2', '', 'agt2', now() - interval '2 days')`
  );
  await client.query(
    `INSERT INTO "${source}".agent_requests
       (id, tenant_id, created_by, title, description, status, created_at)
     VALUES ('rq1', 't1', 'u1', 'Feedback A', 'body A', 'pending', now()),
            ('rq2', 't1', 'u1', 'Feedback B', 'body B', 'mystery', now())`
  );

  // ---- runtime sessions: read-only then apply ----
  const rsReport = await importRuntimeSessions(client, source, target, false);
  check(
    'rs read-only imports the mappable row, reports the skip',
    rsReport.imported === 1 && rsReport.skipped.missingRequiredField === 1,
    JSON.stringify(rsReport)
  );
  const rsAfterReadOnly = await client.query(
    `SELECT count(*)::int AS n FROM "${target}".agent_runtime_sessions`
  );
  check('rs read-only leaves the target empty', rsAfterReadOnly.rows[0]['n'] === 0);

  const rsApply = await importRuntimeSessions(client, source, target, true);
  check(
    'rs apply imports 1, skips 1',
    rsApply.imported === 1 && rsApply.skipped.missingRequiredField === 1
  );
  const rsRows = await client.query(
    `SELECT id, status, expires_at, created_at FROM "${target}".agent_runtime_sessions`
  );
  check('rs apply persisted exactly one closed row', rsRows.rows.length === 1);
  const rsRow = rsRows.rows[0];
  check(
    'rs migrated row is closed and expired at creation',
    rsRow['status'] === 'closed' &&
      new Date(rsRow['expires_at']).getTime() === new Date(rsRow['created_at']).getTime()
  );
  const rsIdempotent = await importRuntimeSessions(client, source, target, true);
  check(
    'rs re-apply is idempotent',
    rsIdempotent.imported === 0 && rsIdempotent.skipped.alreadyPresent === 1
  );

  // ---- aaas requests: unknown status refused ----
  const rqReport = await importAaasAgentRequests(client, source, target, false);
  check(
    'rq read-only counts importable + refused status',
    rqReport.imported === 1 && rqReport.skipped.unknownStatus === 1,
    JSON.stringify(rqReport)
  );

  const rqApply = await importAaasAgentRequests(client, source, target, true);
  check(
    'rq apply imports 1, refuses mystery status',
    rqApply.imported === 1 && rqApply.skipped.unknownStatus === 1
  );
  const rqRows = await client.query(
    `SELECT id, status, user_id, updated_at, created_at FROM "${target}".aaas_agent_requests`
  );
  check(
    'rq persisted row keeps original id',
    rqRows.rows.length === 1 && rqRows.rows[0]['id'] === 'rq1'
  );
  check(
    'rq legacy created_by mapped to user_id; updated_at mirrored',
    rqRows.rows[0]['user_id'] === 'u1' &&
      new Date(rqRows.rows[0]['updated_at']).getTime() ===
        new Date(rqRows.rows[0]['created_at']).getTime()
  );

  return checks;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  const config = await loadConfig(args.config);
  const pool = createPool({ ...config.database, maxConnections: 1 }, () => undefined);
  const client = await pool.connect();
  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const source = `mig_src_${suffix}`;
  const target = `mig_tgt_${suffix}`;
  try {
    const results = await rehearse(client, source, target);
    let failed = 0;
    for (const result of results) {
      console.log(
        `${result.ok ? 'PASS' : 'FAIL'} ${result.name}${result.detail && !result.ok ? ` — ${result.detail}` : ''}`
      );
      if (!result.ok) failed += 1;
    }
    console.log(`${results.length - failed}/${results.length} checks passed`);
    process.exitCode = failed > 0 ? 1 : 0;
  } finally {
    await client.query(`DROP SCHEMA IF EXISTS "${source}" CASCADE`).catch(() => undefined);
    await client.query(`DROP SCHEMA IF EXISTS "${target}" CASCADE`).catch(() => undefined);
    client.release();
    await pool.end();
  }
}
