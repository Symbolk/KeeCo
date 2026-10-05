// US14 item 4 — isolated migration/roll-forward drill (UNIFIED-SESSION-MIGRATION-DRILL.md).
// Schema-isolated rehearsal in the LOCAL test database (.local/test-database.yaml,
// fresh keeco_us14) — never config/local.yaml, never the remote dev DB.
//
// Window shape (drill §4, rehearsed): fresh schema at 0163 → seed every 0164
// backfill branch + the §3 blockers + resource bytes → baseline inventory
// (step 1) → migrate to head 0168 (step 2) → post inventory + invariants +
// shadow equation (step 3/6) → alias/run-binding/lifecycle SQL proofs →
// document bytea byte readback + artifact row-facts readback → roll-forward
// idempotency (re-run 0164 backfill verbatim, §6) → old-writer boundary
// evidence (§5.5, isolated-scope rehearsal) → drop schema.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  createPool,
  migrate
} from 'file:///Users/zhpeng/workspace/projects/code/company/KeeCo/packages/storage/dist/index.js';

const ROOT = '/Users/zhpeng/workspace/projects/code/company/KeeCo';
const CONFIG = resolve(ROOT, '.local/test-database.yaml');
const TENANT = 'tenant-drill';
const WORKSPACE = 'ws-drill';
const OWNER = 'u1';

const failures = [];
let step = 0;
function section(name) {
  step += 1;
  console.log(`\n===== STEP ${step}: ${name} =====`);
}
function pass(msg) {
  console.log(`  PASS ${msg}`);
}
function fail(msg) {
  failures.push(`${step}: ${msg}`);
  console.log(`  FAIL ${msg}`);
}
function assertEq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a === b) pass(`${label} = ${a}`);
  else fail(`${label}: expected ${b}, got ${a}`);
}

// Minimal YAML database section reader (same shape loadConfig validates).
const configYaml = await readFile(CONFIG, 'utf8');
const connMatch = configYaml.match(/connectionString:\s*(\S+)/);
if (!connMatch) throw new Error('test-database.yaml has no connectionString');
const schema = `us14_drill_${randomBytes(5).toString('hex')}`;
const pool = createPool({ connectionString: connMatch[1], maxConnections: 2, schema }, () => {});
console.log(`drill schema: ${schema}`);
console.log(`start: ${new Date().toISOString()}`);

async function one(sql, params = []) {
  const result = await pool.query(sql, params);
  return result.rows[0];
}

const newId = (prefix) => `${prefix}_${randomBytes(9).toString('hex')}`;

try {
  // ---------------------------------------------------------------- STEP 1
  section('fresh schema at 0163 (pre-cutover shape)');
  await migrate(pool, resolve(ROOT, 'migrations'), schema, { throughVersion: '0163' });
  pass('migrated through 0163');

  // ---------------------------------------------------------------- STEP 2
  section('seed legacy roots: every 0164 backfill branch + blockers + bytes');
  // U1 shared identity: assistant session id == collaboration id.
  const sharedId = newId('ent');
  await pool.query(
    `INSERT INTO collaborations (id, tenant_id, workspace_id, kind, purpose, title, created_at, updated_at)
     VALUES ($1, $2, $3, 'conversation', 'general', '共享身份协作', now() - interval '3 days', now() - interval '1 day')`,
    [sharedId, TENANT, WORKSPACE]
  );
  await pool.query(
    `INSERT INTO collaboration_participants
       (id, collaboration_id, principal_type, principal_id, role, participant_scope, status, added_by, created_at, updated_at)
     VALUES ($1, $2, 'human', $3, 'owner', 'collaboration', 'active', $3, now() - interval '3 days', now())`,
    [newId('prt'), sharedId, OWNER]
  );
  await pool.query(
    `INSERT INTO assistant_sessions (id, tenant_id, owner_user_id, title, archived, collaboration_id, created_at, updated_at)
     VALUES ($1, $2, $3, '旧助手会话', false, $4, now() - interval '3 days', now())`,
    [sharedId, TENANT, OWNER, sharedId]
  );

  // Archived assistant, no collaboration.
  const archivedId = newId('ent');
  await pool.query(
    `INSERT INTO assistant_sessions (id, tenant_id, owner_user_id, title, archived, created_at, updated_at)
     VALUES ($1, $2, $3, '已归档', true, now() - interval '2 days', now())`,
    [archivedId, TENANT, OWNER]
  );

  // Standalone collaboration (human owner u9).
  const standaloneId = newId('ent');
  await pool.query(
    `INSERT INTO collaborations (id, tenant_id, workspace_id, kind, purpose, title, created_at, updated_at)
     VALUES ($1, $2, $3, 'group', 'general', '独立协作', now() - interval '2 days', now())`,
    [standaloneId, TENANT, WORKSPACE]
  );
  await pool.query(
    `INSERT INTO collaboration_participants
       (id, collaboration_id, principal_type, principal_id, role, participant_scope, status, added_by, created_at, updated_at)
     VALUES ($1, $2, 'human', 'u9', 'owner', 'collaboration', 'active', 'u9', now() - interval '2 days', now())`,
    [newId('prt'), standaloneId]
  );

  // Agent-led collaboration (owner is an agent principal).
  const agentLedId = newId('ent');
  await pool.query(
    `INSERT INTO collaborations (id, tenant_id, workspace_id, kind, purpose, title, created_at, updated_at)
     VALUES ($1, $2, $3, 'task', 'automation', 'Agent负责', now() - interval '2 days', now())`,
    [agentLedId, TENANT, WORKSPACE]
  );
  await pool.query(
    `INSERT INTO collaboration_participants
       (id, collaboration_id, principal_type, principal_id, role, participant_scope, status, added_by, created_at, updated_at)
     VALUES ($1, $2, 'agent', 'agent-1', 'owner', 'collaboration', 'active', 'agent-1', now() - interval '2 days', now())`,
    [newId('prt'), agentLedId]
  );

  // Orphan collaboration: no participant → no session, no alias.
  const orphanId = newId('ent');
  await pool.query(
    `INSERT INTO collaborations (id, tenant_id, workspace_id, kind, purpose, title, created_at, updated_at)
     VALUES ($1, $2, $3, 'personal', 'general', '空参与', now() - interval '1 day', now())`,
    [orphanId, TENANT, WORKSPACE]
  );

  // Historical ledger run bound through an assistant activity (run_role NULL lane).
  const histRunId = newId('run');
  await pool.query(
    `INSERT INTO agent_runs (id, tenant_id, workspace_id, authority, idempotency_key,
                             idempotency_digest, status, input, output, budget, usage,
                             lease_generation, barrier, driver_state, created_at, updated_at)
     VALUES ($1, $2, $3, 'legacy', $4, $5, 'succeeded', '{}'::jsonb, '旧的答案', '{}'::jsonb, '{}'::jsonb,
             1, 'null'::jsonb, 'null'::jsonb, now() - interval '2 days', now() - interval '2 days')`,
    [histRunId, TENANT, WORKSPACE, `key-${histRunId}`, `digest-${histRunId}`]
  );
  await pool.query(
    `INSERT INTO assistant_activities (id, session_id, input_id, sequence, run_id)
     VALUES ($1, $2, $3, 1, $4)`,
    [newId('act'), sharedId, newId('inp'), histRunId]
  );
  // Dangling activity (run vanished) — §7 counter, binds nothing.
  await pool.query(
    `INSERT INTO assistant_activities (id, session_id, input_id, sequence, run_id)
     VALUES ($1, $2, $3, 2, 'run-gone-forever')`,
    [newId('act'), sharedId, newId('inp')]
  );

  // §3 blocker: non-terminal collaboration outer run + its live inner run.
  const outerRunId = newId('colr');
  const innerRunId = newId('run');
  await pool.query(
    `INSERT INTO agent_runs (id, tenant_id, workspace_id, authority, idempotency_key,
                             idempotency_digest, status, input, budget, usage,
                             lease_generation, barrier, driver_state, created_at, updated_at)
     VALUES ($1, $2, $3, 'legacy', $4, $5, 'running', '{}'::jsonb, '{}'::jsonb, '{}'::jsonb,
             1, 'null'::jsonb, 'null'::jsonb, now() - interval '1 hour', now())`,
    [innerRunId, TENANT, WORKSPACE, `key-${innerRunId}`, `digest-${innerRunId}`]
  );
  await pool.query(
    `INSERT INTO collaboration_runs
       (id, collaboration_id, tenant_id, workspace_id, request_key, request_digest,
        status, attempt_count, max_attempts, prompt, inner_run_id, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, 'drill-digest', 'running', 1, 1, '切换窗口内未终态的外层 run', $6, now() - interval '1 hour', now())`,
    [outerRunId, standaloneId, TENANT, WORKSPACE, `rk-${outerRunId}`, innerRunId]
  );

  // §3 blocker: unclaimed outbox row (receipts must drain before cutover).
  await pool.query(
    `INSERT INTO agent_outbox (run_id, call_id, generation, claimed) VALUES ($1, $2, 1, false)`,
    [histRunId, newId('call')]
  );

  // §6 resource bytes: two genuine document revisions (bytea + real digests).
  const docId = 'doc-drill-report';
  const v1Bytes = Buffer.from(
    '# 报告 v1\n第一版正文内容 — drill byte-preservation line 1.\n',
    'utf8'
  );
  const v2Bytes = Buffer.from(
    '# 报告 v2\n第二版正文内容 — drill byte-preservation line 2, longer than v1.\n\x00binary\xffok\n',
    'utf8'
  );
  const sha = (buf) => createHash('sha256').update(buf).digest('hex');
  await pool.query(
    `INSERT INTO document_revisions (tenant_id, owner_user_id, document_id, version, content, content_digest, format, source_name, created_at)
     VALUES ($1, $2, $3, 1, $4, $5, 'markdown', 'drill-v1.md', now() - interval '2 days')`,
    [TENANT, OWNER, docId, v1Bytes, sha(v1Bytes)]
  );
  await pool.query(
    `INSERT INTO document_revisions (tenant_id, owner_user_id, document_id, version, content, content_digest, format, source_name, created_at)
     VALUES ($1, $2, $3, 2, $4, $5, 'markdown', 'drill-v2.md', now() - interval '1 day')`,
    [TENANT, OWNER, docId, v2Bytes, sha(v2Bytes)]
  );

  // §6 resource bytes: one available artifact row (blob BYTES live behind the
  // ObjectStore port, outside PG — the drill proves row-authority facts).
  const artifactBytes = Buffer.from('artifact binary payload — us14 drill \x01\x02\x03', 'utf8');
  const artifactId = newId('art');
  const artifactKey = `blobs/${sha(artifactBytes)}`;
  await pool.query(
    `INSERT INTO artifacts (id, tenant_id, name, media_type, size_bytes, digest, status, blob_key, idempotency_key, created_by, created_at, updated_at)
     VALUES ($1, $2, 'drill-report.pdf', 'application/pdf', $3, $4, 'available', $5, $6, $7, now() - interval '1 day', now() - interval '1 day')`,
    [
      artifactId,
      TENANT,
      artifactBytes.length,
      `sha256:${sha(artifactBytes)}`,
      artifactKey,
      `idem-${artifactId}`,
      OWNER
    ]
  );

  // Legacy-table freeze baseline (old-writer evidence, §5.5 rehearsal).
  const freeze = await one(
    `SELECT
       (SELECT count(*) FROM collaborations) AS collaborations,
       (SELECT count(*) FROM collaboration_participants) AS participants,
       (SELECT count(*) FROM collaboration_runs) AS outer_runs,
       (SELECT count(*) FROM assistant_sessions) AS assistants,
       (SELECT count(*) FROM assistant_activities) AS activities,
       (SELECT max(updated_at) FROM collaborations) AS collab_max_updated,
       (SELECT max(updated_at) FROM collaboration_runs) AS runs_max_updated`
  );
  console.log('  legacy freeze baseline:', JSON.stringify(freeze));
  const docBaseline = await pool.query(
    `SELECT version, content_digest, octet_length(content) AS bytes, format, source_name
     FROM document_revisions WHERE document_id = $1 ORDER BY version`,
    [docId]
  );
  const artBaseline = await one(
    `SELECT name, media_type, size_bytes, digest, status, blob_key FROM artifacts WHERE id = $1`,
    [artifactId]
  );
  pass(
    'seeded: 4 collaborations (shared/standalone/agent-led/orphan), 2 assistants, 2 runs, 1 outer run, 1 outbox row, 2 document revisions, 1 artifact'
  );

  // ---------------------------------------------------------------- STEP 3
  section('baseline inventory (drill §4 step 1 — pre-0164 schema)');
  const baseline = spawnSync(
    'node',
    [
      resolve(ROOT, 'scripts/migrate-data/inventory-unified-session-cutover.mjs'),
      '--config',
      CONFIG,
      '--schema',
      schema
    ],
    { encoding: 'utf8', cwd: ROOT }
  );
  console.log(baseline.stdout.replace(/^(?=\S)/gm, '  | '));
  if (baseline.stderr) console.log(baseline.stderr.replace(/^(?=\S)/gm, '  ! '));
  assertEq(
    baseline.status,
    0,
    'baseline inventory exit code (all invariants PASS, absent surface vacuous)'
  );
  const baselineOut = baseline.stdout;
  assertEq(/collaborations: 4/.test(baselineOut), true, '§1 collaborations = 4');
  assertEq(/assistantSessions: 2/.test(baselineOut), true, '§1 assistantSessions = 2');
  assertEq(/sessions: \(table absent\)/.test(baselineOut), true, '§2 sessions absent pre-0164');
  assertEq(/unclaimedOutbox: 1/.test(baselineOut), true, '§4 unclaimedOutbox = 1');
  assertEq(
    /nonTerminalCollaborationRuns: 1/.test(baselineOut),
    true,
    '§5 nonTerminalCollaborationRuns = 1'
  );

  // ---------------------------------------------------------------- STEP 4
  section('apply 0164–0168 to head (drill §4 step 2)');
  const t0 = Date.now();
  await migrate(pool, resolve(ROOT, 'migrations'), schema);
  pass(`migrated to head in ${Date.now() - t0}ms`);
  const applied = await one(
    `SELECT count(*)::int AS n, max(name) AS head FROM ${schema}.keeco_schema_migrations`
  );
  console.log('  migration bookkeeping:', JSON.stringify(applied));

  // ---------------------------------------------------------------- STEP 5
  section('post inventory: all invariants + shadow equation (drill §4 step 3/6)');
  const post = spawnSync(
    'node',
    [
      resolve(ROOT, 'scripts/migrate-data/inventory-unified-session-cutover.mjs'),
      '--config',
      CONFIG,
      '--schema',
      schema
    ],
    { encoding: 'utf8', cwd: ROOT }
  );
  console.log(post.stdout.replace(/^(?=\S)/gm, '  | '));
  if (post.stderr) console.log(post.stderr.replace(/^(?=\S)/gm, '  ! '));
  assertEq(post.status, 0, 'post inventory exit code (all invariants PASS)');
  assertEq(/ALL INVARIANTS PASS/.test(post.stdout), true, 'ALL INVARIANTS PASS banner');
  assertEq(
    /sessions: 4/.test(post.stdout),
    true,
    '§2 sessions = 4 (2 assistants + 3 participantful collabs − 1 merged)'
  );
  assertEq(/documentRevisions: 2/.test(post.stdout), true, '§6 documentRevisions = 2');
  assertEq(
    /assistantActivitiesWithDanglingRun: 1/.test(post.stdout),
    true,
    '§7 dangling activity = 1'
  );
  assertEq(
    /sessionBoundRuns: 1/.test(post.stdout),
    true,
    '§4 session-bound runs = 1 (historical only)'
  );
  assertEq(
    /sessionBoundRunsWithRunRole: 0/.test(post.stdout),
    true,
    '§4 bound runs with run_role = 0'
  );

  // Shadow equation, computed independently from raw tables:
  const shadow = await one(
    `SELECT
       (SELECT count(*) FROM assistant_sessions) AS assistants,
       (SELECT count(*) FROM collaborations c WHERE EXISTS (
          SELECT 1 FROM collaboration_participants p WHERE p.collaboration_id = c.id)) AS participantful,
       (SELECT count(*) FROM collaborations c WHERE EXISTS (
          SELECT 1 FROM assistant_sessions a WHERE a.collaboration_id = c.id)) AS merged,
       (SELECT count(*) FROM sessions) AS sessions`
  );
  assertEq(
    Number(shadow.sessions),
    Number(shadow.assistants) + Number(shadow.participantful) - Number(shadow.merged),
    `shadow equation sessions(${shadow.sessions}) = assistants(${shadow.assistants}) + participantful(${shadow.participantful}) − merged(${shadow.merged})`
  );

  // ---------------------------------------------------------------- STEP 6
  section('alias resolution / shared identity / lifecycle / orphan proofs');
  const sharedAliases = await pool.query(
    `SELECT source_kind, source_id, session_id FROM session_aliases WHERE source_id = $1 ORDER BY source_kind`,
    [sharedId]
  );
  assertEq(
    sharedAliases.rows.map((r) => r.source_kind).sort(),
    ['assistant', 'collaboration'],
    `shared id ${sharedId.slice(0, 12)}… carries BOTH aliases`
  );
  assertEq(
    sharedAliases.rows.every((r) => r.session_id === sharedId),
    true,
    'both aliases resolve onto the SAME session (identity collapse)'
  );

  const sharedSession = await one(
    `SELECT lifecycle, owner_type, owner_id, workspace_id, title FROM sessions WHERE id = $1`,
    [sharedId]
  );
  assertEq(sharedSession.lifecycle, 'open', 'shared session lifecycle open');
  assertEq(sharedSession.owner_id, OWNER, 'shared session owner is the assistant owner');
  assertEq(
    sharedSession.workspace_id,
    WORKSPACE,
    'shared session workspace inherited from collaboration'
  );
  assertEq(sharedSession.title, '旧助手会话', 'shared session title is the assistant title');

  const archived = await one(`SELECT lifecycle FROM sessions WHERE id = $1`, [archivedId]);
  assertEq(archived?.lifecycle, 'archived', 'archived assistant keeps lifecycle archived');

  for (const [label, id, ownerType, ownerId] of [
    ['standalone', standaloneId, 'human', 'u9'],
    ['agent-led', agentLedId, 'agent', 'agent-1']
  ]) {
    const row = await one(
      `SELECT s.owner_type, s.owner_id, s.lifecycle,
              (SELECT count(*) FROM session_aliases a WHERE a.session_id = s.id AND a.source_kind = 'collaboration') AS aliases
       FROM sessions s WHERE s.id = $1`,
      [id]
    );
    assertEq(row?.owner_type, ownerType, `${label} session owner_type`);
    assertEq(
      row?.owner_id,
      ownerId,
      `${label} session owner_id (LATERAL human-owner → human → any)`
    );
    assertEq(Number(row?.aliases), 1, `${label} session has exactly one collaboration alias`);
  }

  const orphanAlias = await one(
    `SELECT count(*)::int AS n FROM session_aliases WHERE source_id = $1`,
    [orphanId]
  );
  const orphanSession = await one(`SELECT count(*)::int AS n FROM sessions WHERE id = $1`, [
    orphanId
  ]);
  assertEq(orphanAlias.n, 0, 'orphan collaboration has NO alias');
  assertEq(orphanSession.n, 0, 'orphan collaboration has NO session');

  const memberships = await pool.query(
    `SELECT principal_type, principal_id, role FROM session_memberships ORDER BY session_id, principal_id`
  );
  assertEq(memberships.rows.length, 4, 'owner membership per backfilled root (4)');
  assertEq(
    memberships.rows.every((m) => m.role === 'owner'),
    true,
    'every backfilled membership is the owner role'
  );

  // ---------------------------------------------------------------- STEP 7
  section('run binding: historical run bound with run_role NULL; blocker inner run untouched');
  const bound = await one(`SELECT session_id, run_role FROM agent_runs WHERE id = $1`, [histRunId]);
  assertEq(
    bound.session_id,
    sharedId,
    'historical run bound to the shared session via assistant_activities'
  );
  assertEq(
    bound.run_role,
    null,
    'bound historical run keeps run_role NULL (outside one-live-root)'
  );
  const inner = await one(`SELECT session_id, run_role, status FROM agent_runs WHERE id = $1`, [
    innerRunId
  ]);
  assertEq(inner.session_id, null, 'blocker inner run stays unbound (no activity binding)');
  assertEq(inner.status, 'running', 'blocker inner run keeps its non-terminal status');
  const indexExists = await one(
    `SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname = $1 AND indexname = 'agent_runs_one_live_root_per_session'`,
    [schema]
  );
  assertEq(indexExists.n, 1, 'one-live-root partial unique index exists');

  // ---------------------------------------------------------------- STEP 8
  section('resource bytes: document bytea readback + artifact row-facts readback');
  const docs = await pool.query(
    `SELECT version, content, content_digest, octet_length(content) AS bytes, format, source_name
     FROM document_revisions WHERE document_id = $1 ORDER BY version`,
    [docId]
  );
  assertEq(docs.rows.length, 2, 'both document revisions survive');
  assertEq(docs.rows[0].content.equals(v1Bytes), true, 'v1 bytes byte-identical after migration');
  assertEq(
    docs.rows[1].content.equals(v2Bytes),
    true,
    'v2 bytes byte-identical (incl. NUL/0xff bytes) after migration'
  );
  assertEq(docs.rows[0].content_digest, sha(v1Bytes), 'v1 digest still matches recomputed sha256');
  assertEq(docs.rows[1].content_digest, sha(v2Bytes), 'v2 digest still matches recomputed sha256');
  assertEq(
    docs.rows.map((r) => Number(r.version)),
    [1, 2],
    'version ordering preserved (download/version consistency)'
  );
  assertEq(
    docs.rows.every(
      (r, i) =>
        Number(r.bytes) === Number(docBaseline.rows[i].bytes) &&
        r.format === docBaseline.rows[i].format &&
        r.source_name === docBaseline.rows[i].source_name
    ),
    true,
    'document row facts (bytes length/format/source_name) unchanged'
  );

  const art = await one(
    `SELECT name, media_type, size_bytes, digest, status, blob_key FROM artifacts WHERE id = $1`,
    [artifactId]
  );
  assertEq(
    JSON.stringify(art) === JSON.stringify(artBaseline),
    true,
    'artifact row authority facts unchanged (digest/size/status/blob_key)'
  );
  pass(
    'note: artifact BLOB bytes live behind the ObjectStore port outside PG — row-facts proof only, boundary documented'
  );

  // ---------------------------------------------------------------- STEP 9
  section(
    'legacy tables frozen: no legacy row changed by the migration (old-writer + no-rewrite proof)'
  );
  const freeze2 = await one(
    `SELECT
       (SELECT count(*) FROM collaborations) AS collaborations,
       (SELECT count(*) FROM collaboration_participants) AS participants,
       (SELECT count(*) FROM collaboration_runs) AS outer_runs,
       (SELECT count(*) FROM assistant_sessions) AS assistants,
       (SELECT count(*) FROM assistant_activities) AS activities,
       (SELECT max(updated_at) FROM collaborations) AS collab_max_updated,
       (SELECT max(updated_at) FROM collaboration_runs) AS runs_max_updated`
  );
  assertEq(
    JSON.stringify(freeze2),
    JSON.stringify(freeze),
    'legacy counts and max(updated_at) identical pre/post migration (0164 never rewrites legacy rows)'
  );

  // ---------------------------------------------------------------- STEP 10
  section('roll-forward idempotency: re-run 0164 backfill verbatim (drill §6)');
  const rerun = await pool.query(
    `UPDATE agent_runs r
     SET session_id = m.session_id
     FROM (
       SELECT DISTINCT a.run_id, a.session_id
       FROM assistant_activities a
       JOIN sessions s ON s.id = a.session_id
       WHERE a.run_id IS NOT NULL
     ) m
     WHERE r.id = m.run_id AND r.session_id IS NULL`
  );
  assertEq(
    rerun.rowCount,
    0,
    're-running the run-binding UPDATE changes 0 rows (NULL→value one-way)'
  );
  const sessionInsert = await pool.query(
    `INSERT INTO sessions (id, tenant_id, workspace_id, owner_type, owner_id, lifecycle,
                          title, revision, control_revision, policy_revision, stop_epoch,
                          created_at, updated_at)
     SELECT s.id, s.tenant_id, COALESCE(c.workspace_id, ''), 'human', s.owner_user_id,
            CASE WHEN s.archived THEN 'archived' ELSE 'open' END,
            s.title, s.revision, 0, 0, 0, s.created_at, s.updated_at
     FROM assistant_sessions s
     LEFT JOIN collaborations c ON c.id = s.collaboration_id
     ON CONFLICT (id) DO NOTHING`
  );
  assertEq(sessionInsert.rowCount, 0, 're-running the assistant sessions INSERT inserts 0 rows');
  const aliasInsert = await pool.query(
    `INSERT INTO session_aliases (tenant_id, source_kind, source_id, session_id)
     SELECT c.tenant_id, 'collaboration', c.id, COALESCE(s.id, c.id)
     FROM collaborations c
     LEFT JOIN assistant_sessions s ON s.collaboration_id = c.id
     JOIN sessions sess ON sess.id = COALESCE(s.id, c.id)
     ON CONFLICT (tenant_id, source_kind, source_id) DO NOTHING`
  );
  assertEq(aliasInsert.rowCount, 0, 're-running the collaboration alias INSERT inserts 0 rows');
  const sessionsAfter = await one(`SELECT count(*)::int AS n FROM sessions`);
  assertEq(sessionsAfter.n, 4, 'session count still 4 after the verbatim re-run');

  // ---------------------------------------------------------------- STEP 11
  section('old-writer boundary evidence (drill §5.5 — isolated rehearsal scope)');
  const writers = await pool.query(
    `SELECT pid, application_name, client_addr::text AS client_addr, state, left(query, 120) AS query
     FROM pg_stat_activity
     WHERE datname = current_database() AND pid <> pg_backend_pid()`
  );
  console.log('  connections to this database (census):', JSON.stringify(writers.rows, null, 0));
  assertEq(
    writers.rows.filter((r) => (r.query ?? '').includes(schema)).length,
    0,
    'no OTHER connection is running a query against the drill schema'
  );
  pass(
    'honest scope: this schema-isolated drill proves the census query + freeze discipline; the production window must attach ps/systemd + pg_stat_activity + frozen max(updated_at) + port evidence per §5.5'
  );

  // ---------------------------------------------------------------- STEP 12
  section('cleanup: drop the drill schema');
  await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
  pass(`schema ${schema} dropped`);
} finally {
  await pool.end();
}

console.log(
  `\n===== DRILL RESULT: ${failures.length === 0 ? 'PASS' : `${failures.length} FAILURE(S)`} =====`
);
for (const f of failures) console.log(`  ✗ ${f}`);
console.log(`end: ${new Date().toISOString()}`);
process.exit(failures.length === 0 ? 0 : 1);
