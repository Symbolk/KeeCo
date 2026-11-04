import { z } from 'zod';
import type { SqliteDatabase, SqliteStatement } from '@keeco/storage';
import { versionRefSchema, type DataInvocation } from './contracts.js';
import { dataCollectionReadGuard } from './collections.js';
import type { DataCatalogEntry } from './repository.js';

// Only original managed-graph references. Neither live heads nor graph/content rows are read.
const graphSourceSql = `SELECT g.id,NULLIF(json_extract(g.representation,'$.name'),'') AS name,
    json_extract(g.representation,'$.source') AS source,
    json_array(g.id,g.source_key,json_extract(g.representation,'$.name'),
      json_extract(g.representation,'$.source')) AS proof
  FROM data_generations g WHERE g.owner_id=? AND g.id=?
    AND json_extract(g.representation,'$.id')=g.id
    AND json_extract(g.representation,'$.kind')='graph'
    AND json_type(g.representation,'$.graphEvidence')='array'
    AND json_extract(g.source_key,'$[1]')='derived-graph'
    AND json_extract(g.source_key,'$[0]')=json_extract(g.representation,'$.source.resource')
    AND EXISTS(SELECT 1 FROM data_session_sources s WHERE s.owner_id=g.owner_id
      AND s.session_id=? AND s.source_key=json_extract(g.representation,'$.source.resource'))`;

/** The repository retains the original graph identity after its live head is retracted.
 * This selects references only; consumers still authorize and read the original live source. */
export async function selectDataGraphSources(
  db: SqliteDatabase,
  inv: DataInvocation,
  generationId: string
) {
  if (!inv.sessionId) throw new Error('data_session_scope_required');
  const signal = inv.signal;
  const scope = () =>
    JSON.stringify([
      inv.subjectId,
      inv.sessionId,
      inv.operationId,
      inv.installationId,
      inv.releaseDigest,
      inv.collectionId
    ]);
  const originalScope = scope();
  const check = () => {
    signal.throwIfAborted();
    inv.signal.throwIfAborted();
    if (scope() !== originalScope) throw new Error('data_graph_source_scope_changed');
  };
  check();
  const params = [inv.subjectId, generationId, inv.sessionId];
  const row = (await db.query(graphSourceSql, params)).rows[0];
  check();
  if (!row || row.id !== generationId) throw new Error('data_graph_source_unavailable');
  const source = versionRefSchema.parse(JSON.parse(String(row.source)));
  const name = z.string().nullable().parse(row.name);
  Object.freeze(source.resource);
  if (source.extraction) Object.freeze(source.extraction);
  Object.freeze(source);
  const catalog: readonly DataCatalogEntry[] = Object.freeze([
    Object.freeze({ id: generationId, ...(name === null ? {} : { name }), kind: 'graph', source })
  ]);
  const collection = dataCollectionReadGuard(inv);
  if (collection && !(await db.query(collection.sql, collection.params)).rows.length)
    throw new Error('data_collection_unavailable');
  check();
  const guard: SqliteStatement = {
    sql: `SELECT 1 FROM (${graphSourceSql}) WHERE proof=?`,
    params: [...params, String(row.proof)],
    expectRows: 1,
    beforeCommit: true
  };
  const lifecycle = {
    get active() {
      return !signal.aborted;
    },
    onDispose: (revoke: () => void) => {
      signal.addEventListener('abort', revoke, { once: true });
      return () => signal.removeEventListener('abort', revoke);
    }
  };
  const withRead = <T>(task: () => Promise<T>): Promise<T> => {
    check();
    return db.withLifecycleCommitGuard(lifecycle, () =>
      db.withReadConsumerGuard(() =>
        db.withCommitGuard(collection ? [guard, collection] : [guard], async () => {
          check();
          await db.query('SELECT 1');
          const value = await db.withLifecycleCommitGuard(lifecycle, task);
          check();
          return value;
        })
      )
    );
  };
  await withRead(async () => {});
  return Object.freeze({ generationId, catalog, withRead });
}
