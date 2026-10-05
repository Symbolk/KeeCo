// Import legacy AaaS agent requests (product feedback / agent requests) as
// historical rows. The legacy table carried tenant and requester identity plus
// triage status; imported rows keep their original id (deep-link continuity)
// and status, and are never re-activated or re-notified by this import.
//
// Default is a read-only report (column mapping, row counts, refusal
// reasons). --apply inserts with ON CONFLICT DO NOTHING and never overwrites
// an existing Node row. It prints counts only — no row values, no credentials.
//
// node scripts/migrate-data/import-aaas-agent-requests.mjs \
//   --config config/local.yaml --source public --target keeco [--apply]
import { pathToFileURL } from 'node:url';
import { loadConfig } from '../../packages/config/dist/index.js';
import { createPool } from '../../packages/storage/dist/index.js';

// The legacy chain renamed aaas_agent_requests → agent_requests; probe both.
const SOURCE_TABLE_CANDIDATES = ['agent_requests', 'aaas_agent_requests'];
const TARGET_TABLE = 'aaas_agent_requests';
const IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/;
const VALID_STATUS = new Set(['pending', 'triaged', 'closed']);

// Target column ← ordered candidate source columns. '∅' marks an explicit
// inert default (documented, never guessed from unrelated data).
const COLUMN_MAP = {
  id: ['id'],
  tenant_id: ['tenant_id'],
  user_id: ['user_id', 'created_by', 'owner_user_id'],
  title: ['title', 'name'],
  description: ['description', 'detail', 'body'],
  category: ['category', '∅'],
  source: ['source', '∅'],
  contact_email: ['contact_email', 'contactEmail', 'email', '∅'],
  status: ['status', '∅default:pending'],
  created_at: ['created_at'],
  updated_at: ['updated_at', '∅mirror:created_at']
};
const REQUIRED_SOURCE = ['id', 'tenant_id'];
const NO_DEFAULT_TARGETS = ['title', 'description', 'user_id', 'created_at'];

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

export async function importAaasAgentRequests(client, source, target, apply) {
  if (!IDENTIFIER.test(source) || !IDENTIFIER.test(target) || source === target) {
    throw new Error('Invalid or identical schemas');
  }
  const sourceTable = (
    await Promise.all(
      SOURCE_TABLE_CANDIDATES.map(async (table) =>
        (await tableExists(client, source, table)) ? table : null
      )
    )
  ).find((table) => table !== null);
  if (!sourceTable) {
    throw new Error(
      `None of ${SOURCE_TABLE_CANDIDATES.map((t) => `${source}.${t}`).join(', ')} exists`
    );
  }
  if (!(await tableExists(client, target, TARGET_TABLE))) {
    throw new Error(
      `Target table ${target}.${TARGET_TABLE} does not exist — run the API migrations first`
    );
  }
  const sourceColumns = await columnsOf(client, source, sourceTable);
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
    source: `${source}.${sourceTable}`,
    target: `${target}.${TARGET_TABLE}`,
    mapping,
    unresolved,
    imported: 0,
    skipped: { missingRequiredField: 0, unknownStatus: 0, alreadyPresent: 0 }
  };
  if (unresolved.length > 0 && apply) {
    throw new Error(`Unresolved column mapping, refusing to apply: ${unresolved.join('; ')}`);
  }

  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ');
  try {
    const rows = await client.query(
      `SELECT * FROM "${source}"."${sourceTable}" ORDER BY created_at LIMIT 100000`
    );
    const pick = (row, targetColumn) => {
      const candidate = mapping[targetColumn];
      if (candidate === undefined) return undefined;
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
      // Unknown legacy statuses are refused, not coerced: the triage
      // vocabulary on the Node side is fixed and a silent rename would
      // misrepresent history.
      const status = String(record['status'] ?? 'pending');
      if (!VALID_STATUS.has(status)) {
        report.skipped.unknownStatus += 1;
        continue;
      }
      if (!apply) {
        report.imported += 1;
        continue;
      }
      const inserted = await client.query(
        `INSERT INTO "${target}"."${TARGET_TABLE}"
           (id, tenant_id, user_id, title, description, category, source,
            contact_email, status, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [
          record['id'],
          record['tenant_id'],
          record['user_id'],
          record['title'],
          record['description'],
          // ∅-mapped fields arrive as null; target columns are NOT NULL
          // DEFAULT '' — continuity rows default to empty, never NULL.
          record['category'] ?? '',
          record['source'] ?? '',
          record['contact_email'] ?? '',
          status,
          record['created_at'],
          record['updated_at']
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
    const report = await importAaasAgentRequests(client, args.source, args.target, args.apply);
    console.log(JSON.stringify(report, null, 2));
  } finally {
    client.release();
    await pool.end();
  }
}
