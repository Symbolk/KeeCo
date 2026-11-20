import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, cp, readdir, writeFile, lstat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { jsonFile, inventory, inside } from './state.mjs';

const runValidator = promisify(execFile);
const cmPath = 'context-model/src/';
const orchPath = 'build-orchestrator/apps/server/src/';
const json = async (path) => JSON.parse(await readFile(path, 'utf8'));
const requireDone = (store, id, kind) => {
  const task = store.get(id);
  if (task.kind !== kind || task.state !== 'done') throw Error('appweave_source_not_ready');
  return task;
};

export async function prepareContext(upstream, store, task, input) {
  const directory = store.directory(task.id);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const sources = input.evidenceIds.map((id) => requireDone(store, id, 'capture'));
  const roots = sources.flatMap((t) =>
    t.detail.profiles.map((p) => join(store.directory(t.id), 'evidence', p.traceDirectory))
  );
  if (!roots.length) throw Error('appweave_evidence_required');
  const { ingestMulti } = await upstream.module(cmPath + 'evidence/ingest.ts');
  const ingested = await ingestMulti({
    sessionRoot: roots[0],
    sessionRoots: roots,
    allowedRoots: sources.map((t) => store.directory(t.id)),
    generatedAt: new Date().toISOString(),
    redactAuth: true,
    redactCookies: true
  });
  if (ingested.blockingFindings) throw Error('appweave_invalid_evidence');
  await jsonFile(join(directory, 'evidence_ingest/evidence_catalog.json'), ingested.catalog);
  await jsonFile(join(directory, 'trace_acquire/evidence_session.json'), ingested.session);
  await jsonFile(
    join(directory, 'materials.json'),
    (input.materials ?? []).map((material, index) => ({
      sourcePath: material.name,
      format: material.format,
      content: material.content,
      evidenceId: `context:material-${index + 1}`
    }))
  );
  const { prepareEntityExtract } = await upstream.module(cmPath + 'agents/call-dir.ts');
  const prepared = await prepareEntityExtract(directory, ingested.catalog, ingested.session);
  return {
    pages: prepared.pages.length,
    workspace: '.',
    taskRoot: 'llm/entity-extract',
    evidenceCount: ingested.catalog.nodes.length,
    coverageWarnings: ingested.coverageWarnings
  };
}

export async function collectContext(upstream, store, task) {
  const directory = store.directory(task.id);
  const { scanTaskPackage } = await upstream.module(orchPath + 'task-package-status.ts');
  const scan = scanTaskPackage(join(store.root, 'tasks'), task.id, 'entity-extract');
  if (!scan || scan.total !== task.detail.pages || !scan.total || scan.invalid || scan.pending)
    throw Object.assign(Error('appweave_context_results_incomplete'), { issues: scan?.items });
  const { collectEntityExtract } = await upstream.module(cmPath + 'agents/call-dir.ts');
  const collected = await collectEntityExtract(directory);
  if (collected.missing.length || collected.failed.length)
    throw Object.assign(Error('appweave_context_results_incomplete'), {
      issues: { missing: collected.missing, failed: collected.failed }
    });
  const catalog = await json(join(directory, 'evidence_ingest/evidence_catalog.json'));
  const { buildContextModel } = await upstream.module(cmPath + 'build.ts');
  const materials = await json(join(directory, 'materials.json'));
  const result = await buildContextModel({
    evidenceCatalog: catalog,
    knownEvidenceIds: [
      ...catalog.nodes.map((n) => n.id),
      ...materials.map((material) => material.evidenceId)
    ],
    materials,
    collectedConcepts: collected.pages
      .filter((p) => p.ok)
      .map((p) => ({
        dir: join(directory, 'llm/entity-extract', p.dir),
        url: p.url,
        concepts: p.concepts
      }))
  });
  const { NormalizedContextSchema } = await upstream.module(cmPath + 'types/context-model.ts');
  const normalized = NormalizedContextSchema.parse(result.normalizedContext);
  const { finalizeContextModel } = await upstream.module(
    'build-orchestrator/packages/orchestrator/src/nodes/context-model-finalize.ts'
  );
  const output = finalizeContextModel(normalized, {
    runId: task.id,
    generatedAt: new Date().toISOString(),
    evidenceCatalog: catalog
  });
  await jsonFile(join(directory, 'context_model.json'), normalized);
  for (const [file, content] of [
    ['context-model.html', output.html],
    ['context-model-viz.html', output.vizHtml]
  ])
    if (content) await writeFile(join(directory, file), content, { mode: 0o600 });
  return {
    ...task.detail,
    entities: normalized.entities.length,
    operations: normalized.operations.length,
    diagnostics: result.diagnostics,
    artifacts: await inventory(directory)
  };
}

/** Database-only input remains independent of browser capture and credentials. */
export async function importDatabase(upstream, store, task, input) {
  const { PhysicalSchema, DataProfile } = await upstream.module('contracts/src/index.ts');
  const schema = PhysicalSchema.parse(input.schema);
  // Upstream views use schema/table names as directory segments.
  for (const table of [
    { schema_name: schema.database_name, table_name: schema.database_name },
    ...schema.schemas
  ])
    for (const name of [table.schema_name, table.table_name])
      // eslint-disable-next-line no-control-regex -- reject filesystem control characters.
      if (!name || name === '.' || name === '..' || /[\\/\x00-\x1f]/.test(name))
        throw Error('appweave_database_identifier_invalid');
  const { computeSchemaFingerprint } = await upstream.module('tracer-db/src/fingerprint/index.ts');
  schema.schema_fingerprint = computeSchemaFingerprint(schema);
  const directory = store.directory(task.id);
  await jsonFile(join(directory, 'physical_schema.json'), schema);
  const profile = input.profile ? DataProfile.parse(input.profile) : null;
  if (profile) await jsonFile(join(directory, 'data_profile.json'), profile);
  const { writeAiView } = await upstream.module('tracer-db/src/tasks/ai-view.ts');
  writeAiView(directory, schema, profile, null);
  return {
    taskRoot: schema.database_name,
    sourceRef: input.sourceRef,
    fingerprint: schema.schema_fingerprint,
    tables: schema.schemas.length,
    samples: 'not_imported',
    artifacts: await inventory(directory)
  };
}

async function seedWorkspace(store, task, contextId, databaseId) {
  const context = requireDone(store, contextId, 'context');
  const root = join(store.directory(task.id), 'workspace');
  await mkdir(join(root, 'outputs/03-context-model', context.id), { recursive: true });
  await cp(
    join(store.directory(context.id), 'context_model.json'),
    join(root, 'outputs/03-context-model', context.id, 'context_model.json')
  );
  await cp(
    join(store.directory(context.id), 'evidence_ingest'),
    join(root, 'logs/03-context-model', context.id, 'evidence_ingest'),
    { recursive: true }
  );
  if (databaseId) {
    const database = requireDone(store, databaseId, 'database');
    await cp(store.directory(database.id), join(root, 'outputs/02-db-schema', database.id), {
      recursive: true
    });
  }
  return root;
}

export async function prepareSemantic(upstream, store, task, input) {
  const root = await seedWorkspace(store, task, input.contextId, input.databaseId);
  const { prepareSemanticModelTx } = await upstream.module(
    orchPath + 'layer-actions/semantic-model.ts'
  );
  const tx = prepareSemanticModelTx(root, { cm: input.contextId, db: input.databaseId });
  return {
    upstreamId: tx.id,
    workspace: 'workspace',
    taskRoot: `workspace/${tx.task_dir}`,
    round: 1
  };
}

export async function collectSemantic(upstream, store, task, round) {
  const rounds = task.detail.collectedRounds ?? [];
  if (rounds.includes(round)) throw Error('appweave_round_already_collected');
  if (round === 3 && (!rounds.includes(1) || !rounds.includes(2)))
    throw Error('appweave_reconcile_not_ready');
  const root = join(store.directory(task.id), 'workspace');
  const runDir = join(root, 'logs/04-semantic-model', task.detail.upstreamId);
  const { scanTaskPackage } = await upstream.module(orchPath + 'task-package-status.ts');
  const suffix = round === 1 ? 'entity-to-table' : round === 2 ? 'table-to-entity' : 'reconcile';
  const summary = scanTaskPackage(
    join(root, 'logs/04-semantic-model'),
    task.detail.upstreamId,
    `semantic-link-bidirectional/${suffix}`
  );
  if (!summary || summary.invalid || summary.pending || summary.stale)
    throw Object.assign(Error('appweave_semantic_results_incomplete'), { issues: summary });
  // These validators are emitted by pinned upstream source and are never agent-writable.
  await runValidator(
    process.execPath,
    [join(runDir, 'llm/semantic-link-bidirectional', suffix, 'validate.mjs')],
    { timeout: 15000, maxBuffer: 1024 * 1024 }
  );
  if (round !== 3) {
    const { collectBidirectionalRound } = await upstream.module(
      'build-orchestrator/packages/orchestrator/src/nodes/semantic-link-bidirectional.ts'
    );
    const result = await collectBidirectionalRound(runDir, round);
    return { ...task.detail, round, collectedRounds: [...rounds, round], result };
  }
  const index = await json(join(runDir, 'llm/semantic-link-bidirectional/reconcile/INDEX.json'));
  if (index.material_status !== 'ready') throw Error('appweave_reconcile_not_ready');
  const { collectSemanticModelTx } = await upstream.module(
    orchPath + 'layer-actions/semantic-model.ts'
  );
  const { readTxManifest } = await upstream.module(orchPath + 'layer-tx.ts');
  const committed = readTxManifest(root, '04-semantic-model', task.detail.upstreamId);
  const tx =
    committed?.status === 'done'
      ? committed
      : await collectSemanticModelTx(root, task.detail.upstreamId, {
          catalogRoot: join(root, 'outputs/04-semantic-model'),
          taskPkg: summary
        });
  // Upstream publishes two report aliases. Materialize these known aliases so
  // all task readers retain the same no-symlink rule as agent-written files.
  for (const [alias, original] of [
    [`${tx.version}-semantic-viz.html`, 'semantic-catalog-viz.html'],
    [`${tx.version}-entity-table-mapping.md`, 'entity-table-mapping-simple.md']
  ]) {
    const report = join(root, 'reports', alias);
    if ((await lstat(report).catch(() => null))?.isSymbolicLink()) {
      await unlink(report);
      await cp(join(root, 'outputs/04-semantic-model/versions', tx.version, original), report);
    }
  }
  return {
    ...task.detail,
    version: tx.version,
    summary: tx.summary,
    artifacts: await inventory(store.directory(task.id))
  };
}

export async function prepareSkills(upstream, store, task, input) {
  const root = await seedWorkspace(store, task, input.contextId);
  const { prepareSkillsTx } = await upstream.module(orchPath + 'layer-actions/skills.ts');
  const tx = prepareSkillsTx(root, {
    cm: input.contextId,
    operations: input.operations,
    userNotes: input.notes
  });
  if (input.semanticId) {
    const semantic = requireDone(store, input.semanticId, 'semantic');
    if (!semantic.source.includes(input.contextId))
      throw Error('appweave_semantic_context_mismatch');
    await cp(
      join(
        store.directory(semantic.id),
        'workspace/outputs/04-semantic-model/versions',
        semantic.detail.version,
        'semantic_schema.json'
      ),
      join(root, tx.task_dir, 'inputs/semantic_schema.json')
    );
    await writeFile(
      join(root, tx.task_dir, 'inputs/semantic-source.json'),
      JSON.stringify({ taskId: semantic.id, version: semantic.detail.version })
    );
  }
  return {
    upstreamId: tx.id,
    workspace: 'workspace',
    taskRoot: `workspace/${tx.task_dir}`,
    summary: tx.summary,
    semanticId: input.semanticId ?? null
  };
}

export async function collectSkills(upstream, store, task) {
  const root = join(store.directory(task.id), 'workspace');
  const { collectSkillsTx, scanSkillPackage } = await upstream.module(
    orchPath + 'layer-actions/skills.ts'
  );
  const scan = scanSkillPackage(root, task.detail.upstreamId);
  if (scan.invalid || scan.pending || scan.stale || !scan.total)
    throw Object.assign(Error('appweave_skill_results_incomplete'), { issues: scan.items });
  // Never evaluate generated src/index.ts during validation or publication.
  const output = await inside(store.directory(task.id), `${task.detail.taskRoot}/output`);
  const { SkillManifest } = await upstream.module('contracts/src/skill-package.ts');
  const { parseAgentSkill } = await import('@keeco/imports/agent-skill');
  const skills = [];
  for (const entry of await readdir(output, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const directory = await inside(output, entry.name);
    const manifest = SkillManifest.parse(await json(join(directory, 'skill.json')));
    if (manifest.id !== entry.name) throw Error('appweave_skill_identity_mismatch');
    parseAgentSkill(await readFile(join(directory, 'SKILL.md')), entry.name);
    await inventory(directory);
    skills.push(manifest.id);
  }
  const { readTxManifest } = await upstream.module(orchPath + 'layer-tx.ts');
  const committed = readTxManifest(root, '05-skills', task.detail.upstreamId);
  const result =
    committed?.status === 'done' ? committed : collectSkillsTx(root, task.detail.upstreamId);
  return {
    ...task.detail,
    skills,
    summary: result.summary,
    executable: false,
    artifacts: await inventory(store.directory(task.id))
  };
}
