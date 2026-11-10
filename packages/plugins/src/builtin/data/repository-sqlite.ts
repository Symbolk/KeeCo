import { initializeDataChunkSchema } from './owner-schema.js';
import { migrateLocalOwnerTables } from '@keeco/identity/portable';
import type { SqliteDatabase, SqliteStatement, SqliteValue } from '@keeco/storage';
import type { Representation } from './store.js';
import type { DataInvocation } from './contracts.js';
import { selectDataGraphSources } from './generation-sources.js';
import type {
  DataRepository,
  DataScope,
  DataPublication,
  DataCatalogEntry,
  DataGenerationHeader,
  DataGenerationRow
} from './repository.js';
import {
  dataGenerationPartsMigration,
  dataGenerationInsert,
  readDataGeneration
} from './generations.js';

const header = (r: Record<string, SqliteValue>): DataGenerationHeader => ({
  value: JSON.parse(String(r.representation)) as Representation,
  sourceKey: String(r.source_key),
  bytes: Number(r.payload_bytes),
  rowCount: Number(r.row_count),
  vectorCount: Number(r.vector_count)
});
const row = (r: Record<string, SqliteValue>): DataGenerationRow => ({
  index: Number(r.row_index),
  values: JSON.parse(String(r.row_values)),
  locator: r.locator === null ? null : String(r.locator),
  cellTypes: r.cell_types === null ? null : JSON.parse(String(r.cell_types)),
  evidence: r.graph_evidence === null ? null : JSON.parse(String(r.graph_evidence))
});
const sourceScope = `FROM data_heads h JOIN data_generations g ON g.id=h.generation_id AND g.owner_id=h.owner_id
 WHERE h.owner_id=? AND (? IS NULL OR EXISTS(SELECT 1 FROM data_session_sources s WHERE s.owner_id=g.owner_id AND s.session_id=? AND s.source_key=json_extract(g.representation,'$.source.resource')))`;
const scopeParams = (scope: DataScope) => [
  scope.subjectId,
  scope.sessionId ?? null,
  scope.sessionId ?? null
];
const bind = (scope: DataScope, resourceKey: string): SqliteStatement[] =>
  scope.sessionId
    ? [
        {
          sql: 'INSERT OR IGNORE INTO data_session_sources VALUES(?,?,?)',
          params: [scope.subjectId, scope.sessionId, resourceKey]
        }
      ]
    : [];

export class SqliteDataRepository implements DataRepository {
  private constructor(private readonly db: SqliteDatabase) {}
  static selectGraphSources(db: SqliteDatabase, inv: DataInvocation, generationId: string) {
    return selectDataGraphSources(db, inv, generationId);
  }
  static async open(db: SqliteDatabase) {
    // Coordinate the version read as well as both migrations: two openers must
    // not observe v0 then attempt a v1 migration after the other has reached v2.
    await db.coordinate('unified-data:initialize', async () => {
      const current = Number(
        (
          await db.query('SELECT version FROM keeco_schema_versions WHERE domain=?', [
            'unified-data'
          ])
        ).rows[0]?.version ?? 0
      );
      if (current < 2)
        await db.migrate('unified-data', 1, [
          {
            sql: 'CREATE TABLE data_generations(id TEXT PRIMARY KEY,account_id TEXT NOT NULL,source_key TEXT NOT NULL,representation TEXT NOT NULL)'
          },
          {
            sql: 'CREATE TABLE data_heads(account_id TEXT NOT NULL,source_key TEXT NOT NULL,generation_id TEXT NOT NULL,PRIMARY KEY(account_id,source_key))'
          }
        ]);
      await db.migrate('unified-data', 2, dataGenerationPartsMigration);
      await db.migrate('data-session-sources', 1, [
        {
          sql: 'CREATE TABLE data_session_sources(account_id TEXT NOT NULL,session_id TEXT NOT NULL,source_key TEXT NOT NULL,PRIMARY KEY(account_id,session_id,source_key))'
        }
      ]);
    });
    await initializeDataChunkSchema(db);
    await migrateLocalOwnerTables(db, 'data_repository', [
      {
        table: 'data_generations',
        legacyColumn: 'account_id',
        ownerColumn: 'owner_id',
        preserveChildren: ['data_generation_content', 'data_generation_rows', 'data_chunk_vectors']
      },
      { table: 'data_heads', legacyColumn: 'account_id', ownerColumn: 'owner_id' },
      { table: 'data_session_sources', legacyColumn: 'account_id', ownerColumn: 'owner_id' }
    ]);
    return new SqliteDataRepository(db);
  }
  async publish(input: DataPublication) {
    const { scope, resourceKey, expected, records, original } = input;
    const headKey = original ? records[0]!.sourceKey : resourceKey;
    const statements: SqliteStatement[] = [
      ...(original
        ? [
            {
              sql: 'SELECT 1 FROM data_heads WHERE owner_id=? AND source_key=? AND generation_id=?',
              params: [scope.subjectId, resourceKey, original],
              expectRows: 1
            }
          ]
        : bind(scope, resourceKey)),
      expected === null
        ? {
            sql: 'SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM data_heads WHERE owner_id=? AND source_key=?)',
            params: [scope.subjectId, headKey],
            expectRows: 1
          }
        : {
            sql: 'SELECT 1 FROM data_heads WHERE owner_id=? AND source_key=? AND generation_id=?',
            params: [scope.subjectId, headKey, expected],
            expectRows: 1
          },
      original
        ? {
            sql: 'DELETE FROM data_heads WHERE owner_id=? AND source_key=?',
            params: [scope.subjectId, headKey]
          }
        : {
            sql: "DELETE FROM data_heads WHERE owner_id=? AND generation_id IN (SELECT id FROM data_generations WHERE owner_id=? AND json_extract(representation,'$.source.resource')=?)",
            params: [scope.subjectId, scope.subjectId, resourceKey]
          },
      ...records.flatMap(({ sourceKey, value }) => [
        ...dataGenerationInsert(scope.subjectId, sourceKey, value),
        {
          sql: 'INSERT INTO data_heads VALUES(?,?,?)',
          params: [scope.subjectId, sourceKey, value.id]
        }
      ])
    ];
    await this.db.transaction(statements);
  }
  async bindSession(scope: DataScope, resourceKey: string) {
    const statements = bind(scope, resourceKey);
    if (statements.length) await this.db.transaction(statements);
  }
  async catalog(scope: DataScope): Promise<DataCatalogEntry[]> {
    const result = await this.db.query(
      `SELECT g.id,json_extract(g.representation,'$.name') AS name,json_extract(g.representation,'$.kind') AS kind,json_extract(g.representation,'$.source') AS source ${sourceScope} ORDER BY g.id`,
      scopeParams(scope)
    );
    return result.rows.map((r) => ({
      id: String(r.id),
      ...(r.name ? { name: String(r.name) } : {}),
      kind: String(r.kind) as Representation['kind'],
      source: JSON.parse(String(r.source))
    }));
  }
  async headers(scope: DataScope, ids?: string[]) {
    return (
      await this.db.query(
        `SELECT g.* ${sourceScope} AND (? IS NULL OR g.id IN (SELECT value FROM json_each(?))) ORDER BY g.id`,
        [...scopeParams(scope), ids ? JSON.stringify(ids) : null, ids ? JSON.stringify(ids) : null]
      )
    ).rows.map(header);
  }
  async ownedSources(subjectId: string, after: string | undefined, search: string) {
    const rows = (
      await this.db.query(
        `SELECT g.id, json_extract(g.representation,'$.name') AS name,
      json_extract(g.representation,'$.source.resource.owner') AS owner, json_extract(g.representation,'$.kind') AS kind, g.vector_count AS vectors,
      (SELECT json_group_array(s.session_id) FROM data_session_sources s WHERE s.owner_id=g.owner_id AND s.source_key=g.source_key) AS sessions
      FROM data_heads h JOIN data_generations g ON g.id=h.generation_id AND g.owner_id=h.owner_id
      WHERE h.owner_id=? AND (? IS NULL OR g.id>?) AND instr(lower(COALESCE(json_extract(g.representation,'$.name'),'')),lower(?))>0
      AND json_extract(g.representation,'$.graphEvidence') IS NULL AND json_extract(g.representation,'$.table') IS NULL ORDER BY g.id LIMIT 51`,
        [subjectId, after ?? null, after ?? null, search]
      )
    ).rows;
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name ?? '未命名资料'),
      owner: String(r.owner ?? 'external'),
      kind: String(r.kind) as Representation['kind'],
      vectors: Number(r.vectors),
      sessionIds: JSON.parse(String(r.sessions)) as string[]
    }));
  }
  readGeneration(subjectId: string, id: string) {
    return readDataGeneration(this.db, subjectId, id);
  }
  async tablePage(scope: DataScope, id: string, offset: number, limit: number) {
    const params = [...scopeParams(scope), id];
    const results = await this.db.transaction([
      { sql: `SELECT g.* ${sourceScope} AND g.id=?`, params },
      {
        sql: `SELECT r.* FROM data_generation_rows r WHERE r.generation_id IN (SELECT g.id ${sourceScope} AND g.id=?) ORDER BY r.row_index LIMIT ? OFFSET ?`,
        params: [...params, limit, offset]
      }
    ]);
    return {
      ...(results[0]!.rows[0] ? { header: header(results[0]!.rows[0]) } : {}),
      items: results[1]!.rows.map(row)
    };
  }
  async removeGraph(subjectId: string, resourceKey: string, id: string) {
    await this.db.transaction([
      {
        sql: 'DELETE FROM data_heads WHERE owner_id=? AND source_key=? AND generation_id=? RETURNING generation_id',
        params: [subjectId, JSON.stringify([JSON.parse(resourceKey), 'derived-graph']), id],
        expectRows: 1
      }
    ]);
  }
  async removeSource(scope: DataScope, resourceKey: string, id: string) {
    const result = await this.db.transaction([
      {
        sql: `SELECT 1 ${sourceScope} AND g.id=? AND g.source_key=?`,
        params: [...scopeParams(scope), id, resourceKey],
        expectRows: 1
      },
      {
        sql: 'DELETE FROM data_heads WHERE owner_id=? AND source_key=? AND generation_id=? RETURNING generation_id',
        params: [scope.subjectId, resourceKey, id],
        expectRows: 1
      },
      {
        sql: "DELETE FROM data_heads WHERE owner_id=? AND generation_id IN (SELECT id FROM data_generations WHERE owner_id=? AND json_extract(representation,'$.source.resource')=?) RETURNING generation_id",
        params: [scope.subjectId, scope.subjectId, resourceKey]
      },
      {
        sql: 'DELETE FROM data_session_sources WHERE owner_id=? AND source_key=?',
        params: [scope.subjectId, resourceKey]
      }
    ]);
    return result.slice(1, 3).flatMap((r) => r.rows.map((r) => String(r.generation_id)));
  }
}
