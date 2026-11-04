// Source-level storage and queue checks. All files and databases are temporary.
import { build } from '../../../../node_modules/esbuild/lib/main.js';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

if (process.argv.length !== 4)
  throw new Error('Usage: node application-check.mjs DSH_CHECKOUT OUTPUT_JSON');
const source = resolve(process.argv[2]);
const output = resolve(process.argv[3]);
const scratch = await mkdtemp(join(tmpdir(), 'keeco-cordis-application-review-'));
try {
  const outfile = join(scratch, 'components.mjs');
  await build({
    stdin: {
      contents: [
        "export { SqliteStorageBackend } from './packages/storage/storage-sqlite/src/index.ts'",
        "export { DomainImpl } from './packages/storage/storage-domain/src/domain.ts'",
        "export { openSingleUnit } from './packages/storage/storage-json/src/single-unit.ts'",
        "export { CompressionLimiter } from './packages/attachment/attachment-local/src/compression-limiter.ts'"
      ].join('\n'),
      resolveDir: source,
      sourcefile: 'application-review.ts',
      loader: 'ts'
    },
    tsconfig: join(source, 'tsconfig.base.json'),
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    logLevel: 'silent'
  });
  const { SqliteStorageBackend, DomainImpl, openSingleUnit, CompressionLimiter } = await import(
    pathToFileURL(outfile)
  );
  const results = { node: process.version };
  const descriptor = { name: 'review', version: 1, tables: ['records'], hasGlobal: false };
  {
    const a = await openSingleUnit(descriptor, scratch, () => {});
    const b = await openSingleUnit(descriptor, scratch, () => {});
    try {
      await a.putRecord('records', 'a', { value: 'from-a' });
      await b.putRecord('records', 'b', { value: 'from-b' });
      const reader = await openSingleUnit(descriptor, scratch, () => {});
      try {
        results.jsonIndependentOwners = {
          aSees: Object.keys((await a.loadAll()).tables.records),
          bSees: Object.keys((await b.loadAll()).tables.records),
          diskContains: Object.keys((await reader.loadAll()).tables.records),
          diskBytes: Buffer.byteLength(await readFile(join(scratch, 'review.json')))
        };
      } finally {
        await reader.close();
      }
    } finally {
      await a.close();
      await b.close();
    }
  }
  {
    const path = join(scratch, 'isolated.sqlite');
    const a = new SqliteStorageBackend({ path, journalMode: 'wal' });
    const b = new SqliteStorageBackend({ path, journalMode: 'wal' });
    try {
      const ua = await a.kv.open(descriptor);
      await ua.putRecord('records', 'counter', { value: 0 });
      const ub = await b.kv.open(descriptor);
      const context = { emit() {}, logger: { warn() {} } };
      const spec = { name: 'review', tables: { records: {} } };
      const domain = async (unit) => {
        const loaded = await unit.loadAll();
        const maps = new Map(
          Object.entries(loaded.tables).map(([name, records]) => [
            name,
            new Map(Object.entries(records))
          ])
        );
        return new DomainImpl(context, spec, unit, maps, loaded.global, () => {});
      };
      const da = await domain(ua);
      const db = await domain(ub);
      await da.table('records').update('counter', (old) => ({ value: old.value + 1 }));
      const bReadAfterA = db.table('records').get('counter').value;
      await db.table('records').update('counter', (old) => ({ value: old.value + 1 }));
      results.sqliteIndependentDomains = {
        bReadAfterA,
        persistedAfterTwoIncrements: (await ua.loadAll()).tables.records.counter.value
      };
      const blocker = new DatabaseSync(path);
      try {
        blocker.exec('BEGIN IMMEDIATE');
        const start = performance.now();
        try {
          await ub.putRecord('records', 'locked', { value: 1 });
        } catch (error) {
          results.sqliteWriterContention = {
            message: error.message,
            code: error.code,
            elapsedMs: Math.round(performance.now() - start)
          };
        }
        blocker.exec('ROLLBACK');
      } finally {
        blocker.close();
      }
      await da.close();
      await db.close();
    } finally {
      await a.close();
      await b.close();
    }
  }
  {
    const limiter = new CompressionLimiter(2);
    const gate = Promise.withResolvers();
    const tasks = Array.from({ length: 1000 }, () => limiter.run(() => gate.promise));
    await Promise.resolve();
    results.compressionQueue = {
      submitted: 1000,
      active: limiter.active,
      queued: limiter.waiting.length
    };
    gate.resolve();
    await Promise.all(tasks);
    results.compressionQueue.remainingAfterDrain = limiter.waiting.length;
  }
  await writeFile(output, JSON.stringify(results, null, 2) + '\n');
  console.log(JSON.stringify(results, null, 2));
} finally {
  await rm(scratch, { recursive: true });
}
