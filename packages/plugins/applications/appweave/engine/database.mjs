import { readFile, stat, cp } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { z } from 'zod';
import { inventory, jsonFile, digest } from './state.mjs';

const sourcesSchema = z.record(
  z.string().min(1).max(200),
  z.strictObject({
    engine: z.enum(['mysql', 'postgres', 'oracle']),
    url: z.string().min(1),
    databases: z.array(z.string().min(1)).min(1),
    tables: z.array(z.string().min(1)).min(1).optional(),
    profile: z.boolean().default(false)
  })
);
const dialects = {
  mysql: ['mysql/dialect-impl.ts', 'mysqlDialect'],
  postgres: ['postgres/index.ts', 'postgresDialect'],
  oracle: ['oracle/index.ts', 'oracleDialect']
};

/** Operator-owned private source registry; tool arguments never carry a DSN or SQL. */
export async function probeDatabase(upstream, store, task, input, call, configuration) {
  const file = configuration.databaseSourcesFile;
  if (!file) throw Error('appweave_database_source_not_configured');
  const mode = (await stat(file)).mode;
  if (mode & 0o077) throw Error('appweave_database_source_file_must_be_private');
  const bytes = await readFile(file);
  const registry = sourcesSchema.parse(JSON.parse(bytes));
  const source = Object.hasOwn(registry, input.sourceRef) ? registry[input.sourceRef] : null;
  if (!source) throw Error('appweave_database_source_not_authorized');
  const check = async () => {
    call.signal.throwIfAborted();
    await call.assertCurrent();
    if (digest(await readFile(file)) !== digest(bytes))
      throw Error('appweave_database_source_changed');
  };
  await check();
  const [path, name] = dialects[source.engine];
  const dialect = (await upstream.module(`tracer-db/src/adapters/${path}`))[name];
  const connection = dialect.connect(source.url);
  const guarded = {
    async query(sql, args) {
      await check();
      // All statements come from the pinned introspector/profiler, never the agent.
      if (!/^\s*(SELECT|SHOW|WITH)\b/i.test(sql)) throw Error('appweave_read_query_required');
      const result = await connection.query(sql, args);
      await check();
      return result;
    },
    close: () => connection.close()
  };
  try {
    const { runProbe } = await upstream.module('tracer-db/src/tasks/probe-runner.ts');
    const probe = {
      probeId: task.id,
      idempotencyKey: task.invocation_id,
      status: 'queued',
      diagnostics: [],
      schemaRef: null,
      profileRef: null,
      samplesRef: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null
    };
    const directory = store.directory(task.id);
    const result = await runProbe(dialect, guarded, probe, {
      allowedDatabases: source.databases,
      allowedTables: source.tables,
      profile: source.profile,
      sampleRows: 0,
      outputRoot: join(directory, 'probe')
    });
    await check();
    await cp(result.schemaPath, join(directory, 'physical_schema.json'));
    if (result.profile) await jsonFile(join(directory, 'data_profile.json'), result.profile);
    // A content-derived identity distinguishes same-named databases on different endpoints.
    const endpoint = new URL(source.url);
    endpoint.username = '';
    endpoint.password = '';
    endpoint.search = '';
    return {
      sourceRef: input.sourceRef,
      sourceIdentity: digest(
        `${source.engine}:${endpoint.href}:${JSON.stringify(source.databases)}`
      ),
      fingerprint: result.schema.schema_fingerprint,
      tables: result.schema.schemas.length,
      taskRoot: 'probe',
      profile: !!result.profile,
      samples: 'not_collected',
      // Diagnostics can contain driver messages; expose only stable codes and severity.
      diagnostics: probe.diagnostics.map((d) => ({ code: d.code, severity: d.severity })),
      probeDirectory: dirname(result.schemaPath).slice(directory.length + 1),
      artifacts: await inventory(directory)
    };
  } catch (_error) {
    if (call.signal.aborted) throw Error('appweave_database_probe_cancelled', { cause: _error });
    throw Error('appweave_database_probe_failed', { cause: _error });
  } finally {
    await connection.close();
  }
}
