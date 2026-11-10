import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { SqliteDatabase, SqliteStatement } from '@keeco/storage';
import { versionRefSchema, type DataInvocation } from './contracts.js';
import { DataPublications } from './publications.js';
import { dataCollectionReadGuard } from './collections.js';
import { listDataDirectory, type DataDirectoryPort } from './directory-observation.js';

const path = z
  .string()
  .max(1000)
  .refine(
    (value) =>
      !value.includes('\\') &&
      (!value || value.split('/').every((part) => part && part !== '.' && part !== '..'))
  );
const source = z.strictObject({ path: path.refine(Boolean), source: versionRefSchema });
const observed = source.extend({ generationId: z.uuidv7() });
const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
export const dataDirectoryCompletionSchema = z.strictObject({
  version: z.literal('keeco-data-directory-completion-v1'),
  invocation: z.strictObject({
    subjectId: z.uuidv7(),
    operationId: z.uuidv7(),
    installationId: z.uuidv7(),
    releaseDigest: digest,
    sessionId: z.uuidv7().optional(),
    collectionId: z.uuidv7().optional()
  }),
  projectId: z.uuidv7(),
  projectPath: path,
  recursive: z.boolean(),
  dryRun: z.boolean(),
  before: z.strictObject({
    revision: z.number().int().nonnegative(),
    sources: z.array(observed).max(500)
  }),
  listing: z.strictObject({
    paths: z.array(path).max(500),
    skipped: z.array(path).max(2000),
    listedEntries: z.array(z.string()).max(2000),
    directories: z.array(path).min(1).max(2001)
  }),
  files: z.array(source).max(500),
  after: z
    .strictObject({
      revision: z.number().int().positive(),
      sources: z.array(observed).max(500),
      buildId: z.uuidv7(),
      buildDigest: digest,
      generationIds: z.array(z.uuidv7()).max(1000)
    })
    .nullable()
});
export type DataDirectoryCompletion = z.infer<typeof dataDirectoryCompletionSchema>;
const freeze = <T>(value: T): T => {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
};
const scope = ({ signal: _signal, ...value }: DataInvocation) => value;
const invalid = () => new Error('data_directory_completion_invalid');

/** Validate internal consistency, never authenticate a caller or a receipt. */
export function parseDataDirectoryCompletion(raw: unknown): DataDirectoryCompletion {
  const facts = dataDirectoryCompletionSchema.parse(raw);
  const sortedUnique = (values: string[]) => isDeepStrictEqual(values, [...new Set(values)].sort());
  const within = (value: string) => {
    const prefix = facts.projectPath ? `${facts.projectPath}/` : '';
    return (
      value.startsWith(prefix) &&
      value.length > prefix.length &&
      (facts.recursive || !value.slice(prefix.length).includes('/'))
    );
  };
  const entries = facts.listing.listedEntries.map((value) =>
    z.tuple([path.refine(Boolean), z.string()]).parse(JSON.parse(value))
  );
  const directories = new Set([facts.projectPath]);
  const files: string[] = [],
    skipped: string[] = [];
  for (const [entry, kind] of entries) {
    if (!within(entry)) throw invalid();
    if (kind === 'directory') {
      if (facts.recursive) directories.add(entry);
    } else if (
      kind === 'file' &&
      /\.(txt|md|csv|json|jsonl|ndjson|xlsx|docx|pdf|pptx)$/i.test(entry)
    )
      files.push(entry);
    else skipped.push(entry);
  }
  if (
    !sortedUnique(facts.listing.listedEntries) ||
    new Set(entries.map(([entry]) => entry)).size !== entries.length ||
    entries.some(
      ([entry]) => !directories.has(entry.slice(0, Math.max(0, entry.lastIndexOf('/'))))
    ) ||
    !isDeepStrictEqual([...directories].sort(), facts.listing.directories) ||
    !isDeepStrictEqual(files.sort(), facts.listing.paths) ||
    !isDeepStrictEqual(skipped.sort(), facts.listing.skipped) ||
    !isDeepStrictEqual(
      facts.files.map((file) => file.path),
      facts.listing.paths
    ) ||
    !sortedUnique(facts.before.sources.map((file) => file.path)) ||
    facts.before.sources.some((file) => !within(file.path)) ||
    (facts.before.revision === 0 && facts.before.sources.length > 0) ||
    facts.dryRun !== (facts.after === null)
  )
    throw invalid();
  if (
    facts.after &&
    (facts.after.revision !== facts.before.revision + 1 ||
      !isDeepStrictEqual(
        facts.after.sources.map(({ generationId: _id, ...file }) => file),
        facts.files
      ) ||
      new Set(facts.after.generationIds).size !== facts.after.generationIds.length ||
      facts.after.sources.some((file) => !facts.after!.generationIds.includes(file.generationId)))
  )
    throw invalid();
  return freeze(facts);
}

// Only the actual successful owner operation can associate a result with facts.
// No alternate ledger, durable identifier or client-supplied completion record.
const completed = new WeakMap<object, { result: unknown; facts: DataDirectoryCompletion }>();
export function rememberDataDirectoryCompletion<T extends object>(result: T, raw: unknown): T {
  completed.set(result, {
    result: structuredClone(result),
    facts: parseDataDirectoryCompletion(raw)
  });
  return result;
}
export function dataDirectoryCompletion(result: object): DataDirectoryCompletion | undefined {
  const original = completed.get(result);
  if (original && !isDeepStrictEqual(original.result, result)) throw invalid();
  return original?.facts;
}

/** Executing facts must come from the original owner's result. Recorded facts
 * must come from an already authenticated original successful ledger receipt.
 * The supplied port must enforce current host/list permissions; source content
 * access remains the resource owner's responsibility, not this metadata selector. */
async function prepareDataDirectoryCompletion(
  db: SqliteDatabase,
  port: DataDirectoryPort,
  inv: DataInvocation,
  raw: unknown,
  phase: 'executing' | 'recorded'
) {
  const facts = parseDataDirectoryCompletion(raw);
  if (!port.assertInvocation) throw new Error('data_directory_scope_unavailable');
  const request = Object.freeze({ ...inv }),
    signal = inv.signal;
  const originalScope = scope(request);
  const assertInvocation = port.assertInvocation.bind(port);
  const check = () => {
    signal.throwIfAborted();
    inv.signal.throwIfAborted();
    if (
      !isDeepStrictEqual(scope(inv), originalScope) ||
      !isDeepStrictEqual(originalScope, facts.invocation)
    )
      throw new Error('data_directory_scope_changed');
  };
  check();
  const collection = dataCollectionReadGuard(request);
  if (collection && !(await db.query(collection.sql, collection.params)).rows.length)
    throw new Error('data_collection_unavailable');
  await assertInvocation(request);
  check();
  const state = facts.after ?? facts.before;
  const where =
    'owner_id=? AND installation_id=? AND scope_id=? AND project_id=? AND path=? AND recursive=?';
  const params = [
    request.subjectId,
    request.installationId,
    request.collectionId ?? request.sessionId ?? request.operationId,
    facts.projectId,
    facts.projectPath,
    facts.recursive ? 1 : 0
  ];
  const guards: SqliteStatement[] = collection ? [collection] : [];
  if (phase === 'executing')
    guards.push({
      sql: state.revision
        ? `SELECT 1 FROM data_directories WHERE ${where} AND revision=? AND sources=?`
        : `SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM data_directories WHERE ${where})`,
      params: state.revision ? [...params, state.revision, JSON.stringify(state.sources)] : params,
      expectRows: 1,
      beforeCommit: true
    });
  const build = facts.after
    ? await DataPublications.selectBuildSources(db, request, facts.after.buildId)
    : null;
  if (
    facts.after &&
    (!build?.frozen ||
      build.digest !== facts.after.buildDigest ||
      !isDeepStrictEqual(
        build.catalog.map((entry) => entry.id),
        facts.after.generationIds
      ) ||
      build.catalog.some(
        (entry) => !facts.files.some((file) => isDeepStrictEqual(file.source, entry.source))
      ) ||
      facts.after.sources.some(
        (file) =>
          !build.catalog.some(
            (entry) =>
              entry.id === file.generationId && isDeepStrictEqual(entry.source, file.source)
          )
      ))
  )
    throw new Error('data_directory_build_changed');
  const lifecycle = {
    get active() {
      return !signal.aborted;
    },
    onDispose(revoke: () => void) {
      signal.addEventListener('abort', revoke, { once: true });
      return () => signal.removeEventListener('abort', revoke);
    }
  };
  const verify = async () => {
    check();
    await assertInvocation(request);
    check();
    if ((await port.target()).projectId !== facts.projectId)
      throw new Error('data_project_changed');
    if (phase === 'executing') {
      if (!isDeepStrictEqual(await listDataDirectory(port, request, facts), facts.listing))
        throw new Error('data_directory_changed');
      for (const file of facts.files)
        if (!isDeepStrictEqual((await port.read(file.path)).source, file.source))
          throw new Error('data_directory_changed');
    } else {
      // Reauthorize the exact original directories, including empty ones. Their
      // current contents are not substituted for the authenticated historical facts.
      for (const directory of facts.listing.directories) await port.list(directory);
    }
    if ((await port.target()).projectId !== facts.projectId)
      throw new Error('data_project_changed');
    await assertInvocation(request);
    check();
  };
  const consume = <T>(task: () => Promise<T>, hasConsumer: boolean): Promise<T> => {
    check();
    const read = () =>
      db.withLifecycleCommitGuard(lifecycle, () =>
        db.withReadConsumerGuard(() =>
          db.withCommitGuard(guards, async () => {
            await db.query('SELECT 1');
            if (hasConsumer) await verify();
            const value = await db.withLifecycleCommitGuard(lifecycle, task);
            await verify();
            return value;
          })
        )
      );
    return build ? build.withRead(read) : read();
  };
  const withRead = <T>(task: () => Promise<T>): Promise<T> => consume(task, true);
  return {
    selected: Object.freeze({ facts, catalog: build?.catalog ?? Object.freeze([]), withRead }),
    validateSelection: () => consume(async () => {}, false)
  };
}

/** A reusable selector authenticates its facts before returning, then rechecks
 * both boundaries of every later consumer. */
export async function selectDataDirectoryCompletion(
  db: SqliteDatabase,
  port: DataDirectoryPort,
  inv: DataInvocation,
  raw: unknown,
  phase: 'executing' | 'recorded'
) {
  const prepared = await prepareDataDirectoryCompletion(db, port, inv, raw, phase);
  await prepared.validateSelection();
  return prepared.selected;
}

/** Consume authenticated completion facts immediately under both read boundaries. */
export async function consumeDataDirectoryCompletion<T>(
  db: SqliteDatabase,
  port: DataDirectoryPort,
  inv: DataInvocation,
  raw: unknown,
  phase: 'executing' | 'recorded',
  task: (selected: Awaited<ReturnType<typeof selectDataDirectoryCompletion>>) => Promise<T>
): Promise<T> {
  const { selected } = await prepareDataDirectoryCompletion(db, port, inv, raw, phase);
  // No facts leave the owner until the first read boundary has authenticated
  // them. The same final SQL, source and host checks guard callback completion.
  return selected.withRead(() => task(selected));
}
