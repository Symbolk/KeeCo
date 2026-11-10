// US12 read-only cutover inventory (M01/M02): counts and summary invariants
// over the legacy roots, the unified Session surface, the run ledger, pending
// effects and resource bytes. Read-only by construction — every statement is
// a SELECT; the script never opens a transaction that writes and refuses to
// guess: missing tables count as null (schema not applied), never zero.
//
// Output is counts and PASS/FAIL invariants only — no row values, no
// credentials. Exit code 1 when an invariant fails, so a maintenance window
// can gate on it (`node ... && next-step`).
//
// WRITTEN, NOT RUN (dev-phase rule): grounded in migrations 0002–0167; run
// against the maintenance-window database during US12/US14 only.
//
// node scripts/migrate-data/inventory-unified-session-cutover.mjs \
//   --config config/local.yaml [--schema keeco] [--json]
import { loadConfig } from '../../packages/config/dist/index.js';
import { createPool } from '../../packages/storage/dist/index.js';

function parseArgs(argv) {
  const args = { config: '', schema: 'keeco', json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--config') {
      args.config = argv[index + 1] ?? '';
      index += 1;
    } else if (arg === '--schema') {
      args.schema = argv[index + 1] ?? '';
      index += 1;
    } else if (arg === '--json') {
      args.json = true;
    } else if (arg.startsWith('--config=')) {
      args.config = arg.slice('--config='.length);
    } else if (arg.startsWith('--schema=')) {
      args.schema = arg.slice('--schema='.length);
    } else {
      throw new Error(`unknown argument: ${arg ?? '(none)'}`);
    }
  }
  if (args.config === '')
    throw new Error(
      'usage: inventory-unified-session-cutover --config FILE [--schema NAME] [--json]'
    );
  return args;
}

/** One scalar COUNT; null when the table is absent in this schema. */
async function count(pool, schema, table, where = '') {
  const exists = await pool.query(`SELECT to_regclass($1::text) AS reg`, [`${schema}.${table}`]);
  if (!exists.rows[0].reg) return null;
  const result = await pool.query(`SELECT count(*)::bigint AS n FROM ${schema}.${table} ${where}`);
  return Number(result.rows[0].n);
}

/** Grouped counts; null when the table is absent. */
async function by(pool, schema, table, column, where = '') {
  const exists = await pool.query(`SELECT to_regclass($1::text) AS reg`, [`${schema}.${table}`]);
  if (!exists.rows[0].reg) return null;
  const result = await pool.query(
    `SELECT ${column} AS k, count(*)::bigint AS n FROM ${schema}.${table} ${where} GROUP BY 1 ORDER BY 1`
  );
  return Object.fromEntries(result.rows.map((row) => [row.k ?? '(null)', Number(row.n)]));
}

/** True when the table column exists (0164 adds agent_runs.session_id/run_role). */
async function columnExists(pool, schema, table, column) {
  const result = await pool.query(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema = $1 AND table_name = $2 AND column_name = $3`,
    [schema, table, column]
  );
  return result.rows.length > 0;
}

const checks = [];
function check(name, condition, detail = '') {
  checks.push({ name, ok: Boolean(condition), detail });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = await loadConfig(args.config);
  if (!config.database) throw new Error('Missing database configuration');
  const pool = createPool({ ...config.database, schema: args.schema }, () => {});
  const schema = args.schema;
  const report = { schema, generatedAt: new Date().toISOString(), sections: {} };

  try {
    // ---- §1 legacy roots (migration sources, M01) ------------------------
    report.sections.legacyRoots = {
      assistantSessions: await count(pool, schema, 'assistant_sessions'),
      collaborations: await count(pool, schema, 'collaborations'),
      collaborationsReferencedByAssistant: await count(
        pool,
        schema,
        'collaborations',
        'WHERE id IN (SELECT collaboration_id FROM assistant_sessions WHERE collaboration_id IS NOT NULL)'
      ),
      collaborationsWithoutParticipants: await count(
        pool,
        schema,
        'collaborations',
        'WHERE NOT EXISTS (SELECT 1 FROM collaboration_participants p WHERE p.collaboration_id = collaborations.id)'
      ),
      agentConversations: await count(pool, schema, 'agent_conversations'),
      agentRuntimeSessions: await count(pool, schema, 'agent_runtime_sessions')
    };

    // ---- §2 unified surface ---------------------------------------------
    report.sections.unified = {
      sessions: await count(pool, schema, 'sessions'),
      aliasesByKind: await by(pool, schema, 'session_aliases', 'source_kind'),
      membershipsByType: await by(pool, schema, 'session_memberships', 'principal_type'),
      unconsumedDrafts: await count(pool, schema, 'session_drafts', 'WHERE consumed_at IS NULL')
    };

    // ---- §3 alias invariants (0164 backfill contract) --------------------
    // Pre-0164 schemas have no unified surface at all: the alias invariants
    // are VACUOUSLY satisfied (there is no alias to be wrong), never a crash —
    // the step-1 baseline of the maintenance window runs against exactly this
    // shape (drill §4), so the gate must answer PASS with an explicit
    // "surface absent" detail instead of 42P01.
    const aliasChecks = {};
    const unifiedSurfacePresent = report.sections.unified.sessions !== null;
    if (!unifiedSurfacePresent) {
      check(
        'alias invariants (unified surface absent — vacuous before 0164)',
        true,
        'sessions/session_aliases not created yet'
      );
    }
    if (report.sections.legacyRoots.assistantSessions !== null && unifiedSurfacePresent) {
      aliasChecks.assistantRootsMissingAlias = Number(
        (
          await pool.query(
            `SELECT count(*)::bigint AS n FROM ${schema}.assistant_sessions a
             WHERE NOT EXISTS (SELECT 1 FROM ${schema}.session_aliases x
                               WHERE x.source_kind = 'assistant' AND x.source_id = a.id
                                 AND x.tenant_id = a.tenant_id)`
          )
        ).rows[0].n
      );
      check(
        'every assistant session has exactly one alias',
        aliasChecks.assistantRootsMissingAlias === 0,
        `${aliasChecks.assistantRootsMissingAlias} missing`
      );
    }
    if (report.sections.legacyRoots.collaborations !== null && unifiedSurfacePresent) {
      aliasChecks.participantfulCollaborationsMissingAlias = Number(
        (
          await pool.query(
            `SELECT count(*)::bigint AS n FROM ${schema}.collaborations c
             WHERE EXISTS (SELECT 1 FROM ${schema}.collaboration_participants p
                           WHERE p.collaboration_id = c.id)
               AND NOT EXISTS (SELECT 1 FROM ${schema}.session_aliases x
                               WHERE x.source_kind = 'collaboration' AND x.source_id = c.id
                                 AND x.tenant_id = c.tenant_id)`
          )
        ).rows[0].n
      );
      aliasChecks.participantlessCollaborationsWithAlias = Number(
        (
          await pool.query(
            `SELECT count(*)::bigint AS n FROM ${schema}.collaborations c
             WHERE NOT EXISTS (SELECT 1 FROM ${schema}.collaboration_participants p
                               WHERE p.collaboration_id = c.id)
               AND EXISTS (SELECT 1 FROM ${schema}.session_aliases x
                           WHERE x.source_kind = 'collaboration' AND x.source_id = c.id
                             AND x.tenant_id = c.tenant_id)`
          )
        ).rows[0].n
      );
      aliasChecks.assistantReferencedCollaborationsDoubleAliased = Number(
        (
          await pool.query(
            `SELECT count(*)::bigint AS n FROM ${schema}.collaborations c
             JOIN ${schema}.assistant_sessions a ON a.collaboration_id = c.id
             JOIN ${schema}.session_aliases x ON x.source_kind = 'collaboration'
               AND x.source_id = c.id AND x.tenant_id = c.tenant_id
             JOIN ${schema}.sessions s ON s.id = x.session_id
             WHERE s.id <> a.id`
          )
        ).rows[0].n
      );
      check(
        'every participantful collaboration has exactly one alias',
        aliasChecks.participantfulCollaborationsMissingAlias === 0,
        `${aliasChecks.participantfulCollaborationsMissingAlias} missing`
      );
      check(
        'participantless collaborations stay unaliased (readonly archive)',
        aliasChecks.participantlessCollaborationsWithAlias === 0,
        `${aliasChecks.participantlessCollaborationsWithAlias} aliased`
      );
      check(
        'assistant-referenced collaborations alias onto the assistant session',
        aliasChecks.assistantReferencedCollaborationsDoubleAliased === 0,
        `${aliasChecks.assistantReferencedCollaborationsDoubleAliased} divergent`
      );
    }
    let orphanAliases = null;
    if (unifiedSurfacePresent) {
      orphanAliases = Number(
        (
          await pool.query(
            `SELECT count(*)::bigint AS n FROM ${schema}.session_aliases x
             WHERE NOT EXISTS (SELECT 1 FROM ${schema}.sessions s WHERE s.id = x.session_id)`
          )
        ).rows[0].n
      );
      check(
        'zero orphan aliases (dangling session references)',
        orphanAliases === 0,
        `${orphanAliases} orphaned`
      );
    }
    report.sections.aliasInvariants = { ...aliasChecks, orphanAliases };

    // ---- §4 run ledger ---------------------------------------------------
    report.sections.runLedger = {
      runs: await count(pool, schema, 'agent_runs'),
      runsByExecutionKind: await by(pool, schema, 'agent_runs', 'execution_kind'),
      nonTerminalRuns: await count(
        pool,
        schema,
        'agent_runs',
        "WHERE status IN ('pending','running','canceling')"
      ),
      nonTerminalRunsByKind: await by(
        pool,
        schema,
        'agent_runs',
        'execution_kind',
        "WHERE status IN ('pending','running','canceling')"
      ),
      // session_id/run_role are 0164 columns: before it they are absent (null),
      // never zero — a pre-0164 baseline must not crash on them.
      sessionBoundRuns: (await columnExists(pool, schema, 'agent_runs', 'session_id'))
        ? await count(pool, schema, 'agent_runs', 'WHERE session_id IS NOT NULL')
        : null,
      sessionBoundRunsWithRunRole:
        (await columnExists(pool, schema, 'agent_runs', 'session_id')) &&
        (await columnExists(pool, schema, 'agent_runs', 'run_role'))
          ? await count(
              pool,
              schema,
              'agent_runs',
              'WHERE session_id IS NOT NULL AND run_role IS NOT NULL'
            )
          : null,
      unclaimedOutbox: await count(pool, schema, 'agent_outbox', 'WHERE NOT claimed')
    };
    check(
      'backfilled legacy runs keep run_role NULL (one-live-root governs the new path only)',
      report.sections.runLedger.sessionBoundRunsWithRunRole === null ||
        report.sections.runLedger.sessionBoundRunsWithRunRole === 0,
      report.sections.runLedger.sessionBoundRunsWithRunRole === null
        ? '(session binding columns absent — vacuous before 0164)'
        : `${report.sections.runLedger.sessionBoundRunsWithRunRole} bound with a role`
    );

    // ---- §5 pending effects at the window (M02 drain/blocking input) -----
    report.sections.pendingEffects = {
      nonTerminalCollaborationRuns: await count(
        pool,
        schema,
        'collaboration_runs',
        "WHERE status NOT IN ('succeeded','partial','failed','cancelled')"
      ),
      nonTerminalWorkflowExecutions: await count(
        pool,
        schema,
        'workflow_executions',
        "WHERE status IN ('pending','running','waiting_input')"
      ),
      queuedSessionInputs: await count(
        pool,
        schema,
        'session_inputs',
        "WHERE status IN ('queued','attached')"
      ),
      openDelegations: await count(
        pool,
        schema,
        'session_delegations',
        "WHERE state IN ('pending','dispatched','waiting_question','awaiting_resolution')"
      ),
      pendingInteractions: await count(
        pool,
        schema,
        'session_interactions',
        "WHERE state = 'pending'"
      ),
      askedQuestions: await count(pool, schema, 'session_questions', "WHERE status = 'asked'")
    };

    // ---- §6 resource bytes ----------------------------------------------
    report.sections.resources = {
      artifacts: await count(pool, schema, 'artifacts'),
      artifactBytes:
        (await count(pool, schema, 'artifacts')) === null
          ? null
          : Number(
              (
                await pool.query(
                  `SELECT coalesce(sum(size_bytes), 0)::bigint AS n FROM ${schema}.artifacts`
                )
              ).rows[0].n
            ),
      documentRevisions: await count(pool, schema, 'document_revisions'),
      collaborationResources: await count(pool, schema, 'collaboration_resources'),
      sessionResourceLinks: await count(pool, schema, 'session_resource_links')
    };

    // ---- §7 unmigratable / blocking detail counters (M02) ----------------
    report.sections.blockingDetail = {
      participantlessCollaborations: report.sections.legacyRoots.collaborationsWithoutParticipants,
      assistantActivitiesWithDanglingRun: await count(
        pool,
        schema,
        'assistant_activities',
        'WHERE run_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM agent_runs r WHERE r.id = assistant_activities.run_id)'
      )
    };
  } finally {
    await pool.end();
  }

  const failed = checks.filter((entry) => !entry.ok);
  if (args.json) {
    console.log(JSON.stringify({ ...report, checks, ok: failed.length === 0 }, null, 2));
  } else {
    for (const [section, body] of Object.entries(report.sections)) {
      console.log(`[${section}]`);
      for (const [key, value] of Object.entries(body)) {
        console.log(`  ${key}: ${value === null ? '(table absent)' : JSON.stringify(value)}`);
      }
    }
    console.log('[invariants]');
    for (const entry of checks)
      console.log(
        `  ${entry.ok ? 'PASS' : 'FAIL'} ${entry.name}${entry.detail ? ` (${entry.detail})` : ''}`
      );
    console.log(
      failed.length === 0 ? 'ALL INVARIANTS PASS' : `${failed.length} INVARIANT(S) FAILED`
    );
  }
  return failed.length === 0 ? 0 : 1;
}

main().then(
  (code) => {
    process.exit(code);
  },
  (error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
);
