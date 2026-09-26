// Import legacy runtime sessions as closed, expired historical rows.
//
// Legacy runtime sessions carry IDs the frozen frontend deep-linked against;
// the Node execution authority never derives execution rights from a session
// row, so imported rows are inert continuity records (status 'closed',
// expires_at = created_at). Re-launching a migrated session ID is refused by
// the runtime-session adapter and the client re-launches through
// /api/self/v1/agent-center/agents/launch — never resurrected here.
//
// Default is a read-only report (column mapping, row counts, refusal
// reasons). --apply inserts with ON CONFLICT DO NOTHING and never overwrites
// an existing Node row. It prints counts only — no row values, no credentials.
//
// node scripts/migrate-data/import-runtime-sessions.mjs \
//   --config config/local.yaml --source public --target keeco [--apply]
import { pathToFileURL } from 'node:url';
import { loadConfig } from '../../packages/config/dist/index.js';
import { createPool } from '../../packages/storage/dist/index.js';

const SOURCE_TABLE = 'runtime_sessions';
const TARGET_TABLE = 'agent_runtime_sessions';
const IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/;

// Target column ← ordered candidate source columns. The first present source
// column wins; '∅' marks an explicit inert default (documented, never guessed
// from unrelated data).
const COLUMN_MAP = {
  id: ['id'],
  tenant_id: ['tenant_id'],
  owner_user_id: ['owner_user_id', 'user_id', 'created_by'],
  installation_id: ['installation_id'],
  agent_id: ['agent_id'],
  runtime_revision_id: ['runtime_revision_id', '∅'],
  runtime_revision_digest: ['runtime_revision_digest', '∅'],
  agent_plan_digest: ['agent_plan_digest', 'behavior_digest', '∅'],
  environment_id: ['environment_id', '∅'],
  deployment_revision_id: ['deployment_revision_id', '∅'],
  deployment_revision_digest: ['deployment_revision_digest', '∅'],
  execution_mode: ['execution_mode', '∅default:platform'],
  conversation_id: ['conversation_id', '∅'],
  trigger_id: ['trigger_id', '∅'],
  trigger_kind: ['trigger_kind', '∅default:manual'],
  status: ['∅const:closed'],
  created_at: ['created_at'],
  expires_at: ['∅mirror:created_at'],
  last_seen_at: ['last_seen_at', '∅mirror:created_at']
};
const REQUIRED_SOURCE = ['id', 'tenant_id'];
// Rows missing a required target field are reported and skipped, never
// back-filled with invented values.
const NO_DEFAULT_TARGETS = ['installation_id', 'agent_id', 'created_at'];

export function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (key === '--apply') {
      args['--apply'] = true;
      continue;
    }
    const value = argv[i + 1];
    i += 1;
    if (!['--config', '--source', '--target'].includes(key) || !value || args[key]) {
      throw new Error('Usage: --config FILE --source SCHEMA --target SCHEMA [--apply]');
    }
    args[key] = value;
  }
  if (!args['--config'] || !args['--source'] || !args['--target']) {
    throw new Error('Usage: --config FILE --source SCHEMA --target SCHEMA [--apply]');
  }
  for (const key of ['--source', '--target']) {
    if (!IDENTIFIER.test(args[key])) throw new Error(`Invalid ${key} schema`);
  }
  if (args['--source'] === args['--target']) throw new Error('Source and target must differ');
  return {
    config: args['--config'],
    source: args['--source'],
    target: args['--target'],
    apply: Boolean(args['--apply'])
  };
}

async function columnsOf(client, schema, table) {
  const result = await client.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema=$1 AND table_name=$2 ORDER BY ordinal_position`,
    [schema, table]
  );
  return new Set(result.rows.map((row) => row.column_name));
}

async function tableExists(client, schema, table) {
  const result = await client.query(
    `SELECT 1 FROM information_schema.tables WHERE table_schema=$1 AND table_name=$2`,
    [schema, table]
  );
  return result.rows.length > 0;
}

export async function importRuntimeSessions(client, source, target, apply) {
  if (!IDENTIFIER.test(source) || !IDENTIFIER.test(target) || source === target) {
    throw new Error('Invalid or identical schemas');
  }
  if (!(await tableExists(client, source, SOURCE_TABLE))) {
    throw new Error(`Source table ${source}.${SOURCE_TABLE} does not exist`);
  }
  if (!(await tableExists(client, target, TARGET_TABLE))) {
    throw new Error(
      `Target table ${target}.${TARGET_TABLE} does not exist — run the API migrations first`
    );
  }
  const sourceColumns = await columnsOf(client, source, SOURCE_TABLE);
  const targetColumns = await columnsOf(client, target, TARGET_TABLE);

  const mapping = {};
  const unresolved = [];
  for (const [targetColumn, candidates] of Object.entries(COLUMN_MAP)) {
    if (!targetColumns.has(targetColumn)) {
      unresolved.push(`${targetColumn}: absent on target`);
      continue;
    }
    const hit = candidates.find(
      (candidate) => candidate.startsWith('∅') || sourceColumns.has(candidate)
    );
    if (!hit) unresolved.push(`${targetColumn}: none of [${candidates.join(', ')}]`);
    else mapping[targetColumn] = hit;
  }
  for (const required of REQUIRED_SOURCE) {
    if (!sourceColumns.has(required)) throw new Error(`Source lacks required column ${required}`);
  }

  const report = {
    mode: apply ? 'apply' : 'read-only',
    source: `${source}.${SOURCE_TABLE}`,
    target: `${target}.${TARGET_TABLE}`,
    mapping,
    unresolved,
    imported: 0,
    skipped: { missingRequiredField: 0, alreadyPresent: 0 },
    refused: 0
  };
  if (unresolved.length > 0 && apply) {
    throw new Error(`Unresolved column mapping, refusing to apply: ${unresolved.join('; ')}`);
  }

  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ');
  try {
    const rows = await client.query(
      `SELECT * FROM "${source}"."${SOURCE_TABLE}" ORDER BY created_at LIMIT 100000`
    );
    const pick = (row, targetColumn) => {
      const candidate = mapping[targetColumn];
      if (candidate === undefined) return undefined;
      if (candidate.startsWith('∅const:')) return candidate.slice('∅const:'.length);
      if (candidate.startsWith('∅default:')) return candidate.slice('∅default:'.length);
      if (candidate.startsWith('∅mirror:')) {
        const mirror = mapping[candidate.slice('∅mirror:'.length)];
        return mirror && !mirror.startsWith('∅') ? row[mirror] : null;
      }
      if (candidate.startsWith('∅')) return null;
      return row[candidate];
    };
    for (const row of rows.rows) {
      const record = {};
      let missingRequired = false;
      for (const targetColumn of Object.keys(COLUMN_MAP)) {
        const value = pick(row, targetColumn);
        if (
          (value === null || value === undefined || value === '') &&
          NO_DEFAULT_TARGETS.includes(targetColumn)
        ) {
          missingRequired = true;
          break;
        }
        record[targetColumn] = value === undefined ? null : value;
      }
      if (missingRequired) {
        report.skipped.missingRequiredField += 1;
        continue;
      }
      if (!apply) {
        report.imported += 1;
        continue;
      }
      const inserted = await client.query(
        `INSERT INTO "${target}"."${TARGET_TABLE}"
           (id, tenant_id, owner_user_id, installation_id, agent_id,
            runtime_revision_id, runtime_revision_digest, agent_plan_digest,
            environment_id, deployment_revision_id, deployment_revision_digest,
            execution_mode, conversation_id, trigger_id, trigger_kind,
            status, created_at, expires_at, last_seen_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [
          record['id'],
          record['tenant_id'],
          record['owner_user_id'],
          record['installation_id'],
          record['agent_id'],
          // ∅-mapped fields arrive as null; the target columns are NOT NULL
          // DEFAULT '' — inert continuity rows default to empty, never NULL.
          record['runtime_revision_id'] ?? '',
          record['runtime_revision_digest'] ?? '',
          record['agent_plan_digest'] ?? '',
          record['environment_id'] ?? '',
          record['deployment_revision_id'] ?? '',
          record['deployment_revision_digest'] ?? '',
          record['execution_mode'] ?? 'platform',
          record['conversation_id'] ?? '',
          record['trigger_id'] ?? '',
          record['trigger_kind'] ?? 'manual',
          'closed',
          record['created_at'],
          record['created_at'],
          record['last_seen_at']
        ]
      );
      if (inserted.rows.length === 0) report.skipped.alreadyPresent += 1;
      else report.imported += 1;
    }
    if (apply) await client.query('COMMIT');
    else await client.query('ROLLBACK');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
  return report;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  const config = await loadConfig(args.config);
  const pool = createPool({ ...config.database, maxConnections: 1 }, () => undefined);
  const client = await pool.connect();
  try {
    const report = await importRuntimeSessions(client, args.source, args.target, args.apply);
    console.log(JSON.stringify(report, null, 2));
  } finally {
    client.release();
    await pool.end();
  }
}
