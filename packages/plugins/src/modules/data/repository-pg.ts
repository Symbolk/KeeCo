import type { Pool, PoolClient } from 'pg';
import type { Representation } from './store.js';
import {
  assembleDataGeneration,
  splitDataGeneration,
  type DataRepository,
  type DataScope,
  type DataPublication,
  type DataCatalogEntry,
  type DataGenerationHeader,
  type DataGenerationRow
} from './repository.js';

interface HeaderRow {
  representation: Representation;
  source_key: string;
  payload_bytes: string | number;
  row_count: number;
  vector_count: number;
}
interface PartRow {
  row_index: number;
  row_values: Record<string, string>;
  locator: string | null;
  cell_types: Record<string, string> | null;
  graph_evidence: DataGenerationRow['evidence'];
}
const header = (r: HeaderRow): DataGenerationHeader => ({
  value: r.representation,
  sourceKey: r.source_key,
  bytes: Number(r.payload_bytes),
  rowCount: r.row_count,
  vectorCount: r.vector_count
});
const row = (r: PartRow): DataGenerationRow => ({
  index: r.row_index,
  values: r.row_values,
  locator: r.locator,
  cellTypes: r.cell_types,
  evidence: r.graph_evidence
});
const sourceScope = `FROM data_heads h JOIN data_generations g ON g.id=h.generation_id AND g.account_id=h.account_id
 WHERE h.account_id=$1 AND ($2::text IS NULL OR EXISTS(SELECT 1 FROM data_session_sources s WHERE s.account_id=g.account_id AND s.session_id=$2 AND s.source_key::jsonb=g.representation::jsonb#>'{source,resource}'))`;
const scopeParams = (scope: DataScope) => [scope.subjectId, scope.sessionId ?? null];

/** Uses native PostgreSQL transactions/JSON operators, never SQLite SQL translation. */
export class PgDataRepository implements DataRepository {
  constructor(private readonly pool: Pool) {}
  private async transaction<T>(
    work: (client: PoolClient) => Promise<T>,
    readOnly = false
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query(readOnly ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
  private async lock(client: PoolClient, subjectId: string, resourceKey: string) {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      JSON.stringify(['data-source', subjectId, resourceKey])
    ]);
  }
  private async bind(client: PoolClient, scope: DataScope, resourceKey: string) {
    if (scope.sessionId)
      await client.query(
        'INSERT INTO data_session_sources VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
        [scope.subjectId, scope.sessionId, resourceKey]
      );
  }
  async publish(input: DataPublication) {
    const { scope, resourceKey, records, expected, original } = input;
    await this.transaction(async (client) => {
      await this.lock(client, scope.subjectId, resourceKey);
      const headKey = original ? records[0]!.sourceKey : resourceKey;
      const current = await client.query<{ generation_id: string }>(
        'SELECT generation_id FROM data_heads WHERE account_id=$1 AND source_key=$2',
        [scope.subjectId, headKey]
      );
      if ((current.rows[0]?.generation_id ?? null) !== expected)
        throw new Error('data_generation_conflict');
      if (original) {
        const source = await client.query(
          'SELECT 1 FROM data_heads WHERE account_id=$1 AND source_key=$2 AND generation_id=$3',
          [scope.subjectId, resourceKey, original]
        );
        if (!source.rowCount) throw new Error('data_generation_conflict');
        await client.query('DELETE FROM data_heads WHERE account_id=$1 AND source_key=$2', [
          scope.subjectId,
          headKey
        ]);
      } else {
        await this.bind(client, scope, resourceKey);
        await client.query(
          `DELETE FROM data_heads WHERE account_id=$1 AND generation_id IN
          (SELECT id FROM data_generations WHERE account_id=$1 AND representation::jsonb#>'{source,resource}'=$2::jsonb)`,
          [scope.subjectId, resourceKey]
        );
      }
      for (const { sourceKey, value } of records) {
        const parts = splitDataGeneration(value);
        await client.query('INSERT INTO data_generations VALUES($1,$2,$3,$4::json,$5,$6,$7)', [
          value.id,
          scope.subjectId,
          sourceKey,
          JSON.stringify(parts.compact),
          parts.bytes,
          value.rows.length,
          value.vector.length
        ]);
        await client.query('INSERT INTO data_generation_content VALUES($1,$2,$3::json)', [
          value.id,
          value.text,
          JSON.stringify(value.vector)
        ]);
        await client.query(
          `INSERT INTO data_generation_rows SELECT $1,(v->>'index')::integer,v->'values',v->>'locator',CASE WHEN json_typeof(v->'cellTypes')='null' THEN NULL ELSE v->'cellTypes' END,CASE WHEN json_typeof(v->'evidence')='null' THEN NULL ELSE v->'evidence' END FROM json_array_elements($2::json) v`,
          [value.id, JSON.stringify(parts.rows)]
        );
        await client.query('INSERT INTO data_heads VALUES($1,$2,$3)', [
          scope.subjectId,
          sourceKey,
          value.id
        ]);
      }
    });
  }
  async bindSession(scope: DataScope, resourceKey: string) {
    if (!scope.sessionId) return;
    await this.transaction(async (client) => {
      await this.lock(client, scope.subjectId, resourceKey);
      await this.bind(client, scope, resourceKey);
    });
  }
  async catalog(scope: DataScope): Promise<DataCatalogEntry[]> {
    const result = await this.pool.query<Omit<DataCatalogEntry, 'name'> & { name: string | null }>(
      `SELECT g.id,g.representation->>'name' AS name,g.representation->>'kind' AS kind,g.representation->'source' AS source ${sourceScope} ORDER BY g.id`,
      scopeParams(scope)
    );
    return result.rows.map((r) => ({
      id: r.id,
      ...(r.name ? { name: r.name } : {}),
      kind: r.kind,
      source: r.source
    }));
  }
  async headers(scope: DataScope, ids?: string[]) {
    return (
      await this.pool.query<HeaderRow>(
        `SELECT g.* ${sourceScope} AND ($3::text[] IS NULL OR g.id=ANY($3::text[])) ORDER BY g.id`,
        [...scopeParams(scope), ids ?? null]
      )
    ).rows.map(header);
  }
  async ownedSources(subjectId: string, after: string | undefined, search: string) {
    const result = await this.pool.query<{
      id: string;
      name: string;
      owner: string;
      kind: Representation['kind'];
      vectors: number;
      sessions: string[];
    }>(
      `SELECT g.id, COALESCE(g.representation->>'name','未命名资料') AS name,
      COALESCE(g.representation#>>'{source,resource,owner}','external') AS owner,g.representation->>'kind' AS kind,g.vector_count AS vectors,
      ARRAY(SELECT s.session_id FROM data_session_sources s WHERE s.account_id=g.account_id AND s.source_key=g.source_key ORDER BY s.session_id) AS sessions
      FROM data_heads h JOIN data_generations g ON g.id=h.generation_id AND g.account_id=h.account_id
      WHERE h.account_id=$1 AND ($2::text IS NULL OR g.id>$2) AND strpos(lower(COALESCE(g.representation->>'name','')),lower($3))>0
      AND g.representation->'graphEvidence' IS NULL AND g.representation->'table' IS NULL ORDER BY g.id LIMIT 51`,
      [subjectId, after ?? null, search]
    );
    return result.rows.map((r) => ({
      id: r.id,
      name: r.name,
      owner: r.owner,
      kind: r.kind,
      vectors: r.vectors,
      sessionIds: r.sessions
    }));
  }
  async readGeneration(subjectId: string, id: string) {
    return this.transaction(async (client) => {
      const result = await client.query<HeaderRow>(
        'SELECT * FROM data_generations WHERE account_id=$1 AND id=$2',
        [subjectId, id]
      );
      if (!result.rows[0]) return;
      const content = await client.query<{ text: string; vector: number[] }>(
        'SELECT * FROM data_generation_content WHERE generation_id=$1',
        [id]
      );
      if (!content.rows[0]) throw new Error('data_generation_parts_missing');
      const parts = await client.query<PartRow>(
        'SELECT * FROM data_generation_rows WHERE generation_id=$1 ORDER BY row_index',
        [id]
      );
      return assembleDataGeneration(
        header(result.rows[0]),
        content.rows[0].text,
        content.rows[0].vector,
        parts.rows.map(row)
      );
    }, true);
  }
  async tablePage(scope: DataScope, id: string, offset: number, limit: number) {
    return this.transaction(async (client) => {
      const result = await client.query<HeaderRow>(`SELECT g.* ${sourceScope} AND g.id=$3`, [
        ...scopeParams(scope),
        id
      ]);
      if (!result.rows[0]) return { items: [] };
      const parts = await client.query<PartRow>(
        'SELECT * FROM data_generation_rows WHERE generation_id=$1 ORDER BY row_index LIMIT $2 OFFSET $3',
        [id, limit, offset]
      );
      return { header: header(result.rows[0]), items: parts.rows.map(row) };
    }, true);
  }
  async removeGraph(subjectId: string, resourceKey: string, id: string) {
    await this.transaction(async (client) => {
      await this.lock(client, subjectId, resourceKey);
      const result = await client.query(
        'DELETE FROM data_heads WHERE account_id=$1 AND source_key=$2 AND generation_id=$3 RETURNING generation_id',
        [subjectId, JSON.stringify([JSON.parse(resourceKey), 'derived-graph']), id]
      );
      if (!result.rowCount) throw new Error('data_generation_conflict');
    });
  }
  async removeSource(scope: DataScope, resourceKey: string, id: string) {
    return this.transaction(async (client) => {
      await this.lock(client, scope.subjectId, resourceKey);
      const current = await client.query(
        `SELECT 1 ${sourceScope} AND g.id=$3 AND g.source_key=$4`,
        [...scopeParams(scope), id, resourceKey]
      );
      if (!current.rowCount) throw new Error('data_generation_conflict');
      const result = await client.query<{ generation_id: string }>(
        `DELETE FROM data_heads WHERE account_id=$1 AND generation_id IN
        (SELECT id FROM data_generations WHERE account_id=$1 AND representation::jsonb#>'{source,resource}'=$2::jsonb) RETURNING generation_id`,
        [scope.subjectId, resourceKey]
      );
      await client.query('DELETE FROM data_session_sources WHERE account_id=$1 AND source_key=$2', [
        scope.subjectId,
        resourceKey
      ]);
      return result.rows.map((r) => r.generation_id);
    });
  }
}
