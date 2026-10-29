import { createHash } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import type { SqliteDatabase } from '@keeco/storage';
import { versionRefSchema, type DataInvocation, type VersionRef } from './contracts.js';
import type { DataAuthority, DataModels, DataResourceOwner } from './ports.js';
import { parseDataTables } from './tables.js';
import { parseTable } from './csv.js';
import {
  dataGenerationPartsMigration,
  dataGenerationInsert,
  readDataGeneration
} from './generations.js';
export const textDigest = (text: string) =>
  `sha256:${createHash('sha256').update(text).digest('hex')}`;
export const sourceTextDigest = (source: VersionRef) => source.extraction?.digest ?? source.digest;
export interface Representation {
  id: string;
  name?: string;
  kind: 'document' | 'table' | 'graph';
  source: VersionRef;
  text: string;
  columns: string[];
  rows: Record<string, string>[];
  vector: number[];
  table?: {
    key: string;
    format: 'json' | 'xlsx';
    rowLocators: string[];
    cellTypes: Record<string, string>[];
  };
  graphEvidence?: { quote: string; offset: number; method: 'agent-extracted' }[];
  graphTruncated?: boolean;
}
export class UnifiedDataStore {
  private constructor(
    private readonly db: SqliteDatabase,
    readonly resources: DataResourceOwner,
    readonly models: DataModels,
    readonly authority: DataAuthority
  ) {}
  static async open(
    db: SqliteDatabase,
    resources: DataResourceOwner,
    models: DataModels,
    authority: DataAuthority
  ) {
    const current = Number(
      (await db.query('SELECT version FROM keeco_schema_versions WHERE domain=?', ['unified-data']))
        .rows[0]?.version ?? 0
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
    return new UnifiedDataStore(db, resources, models, authority);
  }

  private sessionSource(inv: DataInvocation, source: VersionRef) {
    return inv.sessionId
      ? [
          {
            sql: 'INSERT OR IGNORE INTO data_session_sources VALUES(?,?,?)',
            params: [inv.accountId, inv.sessionId, JSON.stringify(source.resource)]
          }
        ]
      : [];
  }
  async store(
    inv: DataInvocation,
    source: VersionRef,
    kind: Representation['kind'],
    expectedGeneration: string | null,
    name?: string
  ) {
    inv.signal.throwIfAborted();
    await this.authority.authorize(inv, 'store');
    source = versionRefSchema.parse(source);
    if (source.readMode === 'observed') throw new Error('data_snapshot_required');
    const text = await this.resources.read(inv, source);
    if (textDigest(text) !== sourceTextDigest(source)) throw new Error('data_source_changed');
    if (Buffer.byteLength(text) > 2 * 1024 * 1024) throw new Error('data_source_limit');
    const table = kind === 'document' ? { columns: [], rows: [] } : parseTable(text);
    if (
      kind === 'graph' &&
      ['subject', 'relation', 'object'].some((column) => !table.columns.includes(column))
    )
      throw new Error('data_graph_schema_invalid');
    const vector =
      kind === 'document' && this.models.embed ? await this.models.embed(inv, text) : [];
    if (
      kind === 'document' &&
      this.models.embed &&
      (!vector.length || vector.length > 4096 || vector.some((v) => !Number.isFinite(v)))
    )
      throw new Error('data_vector_invalid');
    const representation: Representation = {
      id: newEntityId(),
      ...(name ? { name } : {}),
      kind,
      source,
      text,
      ...table,
      vector
    };
    await this.authority.authorize(inv, 'store');
    inv.signal.throwIfAborted();
    if (textDigest(await this.resources.read(inv, source)) !== sourceTextDigest(source))
      throw new Error('data_source_changed');
    const key = JSON.stringify(source.resource);
    // A candidate never hides the previous complete generation. CAS and all surfaces publish together.
    await this.db.transaction([
      ...this.sessionSource(inv, source),
      ...dataGenerationInsert(inv.accountId, key, representation),
      expectedGeneration === null
        ? {
            sql: 'INSERT INTO data_heads VALUES(?,?,?)',
            params: [inv.accountId, key, representation.id]
          }
        : {
            sql: 'UPDATE data_heads SET generation_id=? WHERE account_id=? AND source_key=? AND generation_id=? RETURNING generation_id',
            params: [representation.id, inv.accountId, key, expectedGeneration],
            expectRows: 1
          },
      {
        sql: "DELETE FROM data_heads WHERE account_id=? AND generation_id!=? AND generation_id IN (SELECT id FROM data_generations WHERE account_id=? AND json_extract(representation,'$.source.resource')=?)",
        params: [inv.accountId, representation.id, inv.accountId, key]
      }
    ]);
    return { generationId: representation.id, source };
  }
  /** Import document and each structured table as one atomic source generation set. */
  async storeStructured(
    inv: DataInvocation,
    source: VersionRef,
    name: string,
    expectedGeneration: string | null
  ) {
    await this.authority.authorize(inv, 'store');
    inv.signal.throwIfAborted();
    source = versionRefSchema.parse(source);
    if (source.readMode === 'observed') throw new Error('data_snapshot_required');
    const text = await this.resources.read(inv, source);
    if (textDigest(text) !== sourceTextDigest(source)) throw new Error('data_source_changed');
    if (Buffer.byteLength(text) > 2 * 1024 * 1024) throw new Error('data_source_limit');
    const tables = parseDataTables(name, text);
    const document: Representation = {
      id: newEntityId(),
      name,
      kind: 'document',
      source,
      text,
      columns: [],
      rows: [],
      vector: []
    };
    const records: Representation[] = [
      document,
      ...tables.map((t) => ({
        id: newEntityId(),
        name: `${name} / ${t.name}`,
        kind: 'table' as const,
        source,
        text,
        columns: t.columns,
        rows: t.rows,
        vector: [],
        table: { key: t.key, format: t.format, rowLocators: t.rowLocators, cellTypes: t.cellTypes }
      }))
    ];
    await this.authority.authorize(inv, 'store');
    inv.signal.throwIfAborted();
    if (textDigest(await this.resources.read(inv, source)) !== sourceTextDigest(source))
      throw new Error('data_source_changed');
    const key = JSON.stringify(source.resource);
    await this.db.transaction([
      ...this.sessionSource(inv, source),
      ...(expectedGeneration
        ? [
            {
              sql: 'SELECT generation_id FROM data_heads WHERE account_id=? AND source_key=? AND generation_id=?',
              params: [inv.accountId, key, expectedGeneration],
              expectRows: 1
            }
          ]
        : [
            {
              sql: 'SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM data_heads WHERE account_id=? AND source_key=?)',
              params: [inv.accountId, key],
              expectRows: 1
            }
          ]),
      {
        sql: "DELETE FROM data_heads WHERE account_id=? AND generation_id IN (SELECT id FROM data_generations WHERE account_id=? AND json_extract(representation,'$.source.resource')=?)",
        params: [inv.accountId, inv.accountId, key]
      },
      ...records.flatMap((r) => {
        const sourceKey = r.table ? JSON.stringify([source.resource, 'table', r.table.key]) : key;
        return [
          ...dataGenerationInsert(inv.accountId, sourceKey, r),
          { sql: 'INSERT INTO data_heads VALUES(?,?,?)', params: [inv.accountId, sourceKey, r.id] }
        ];
      })
    ]);
    return {
      generationId: document.id,
      source,
      tables: records
        .filter((r) => r.table)
        .map((r) => ({ generationId: r.id, name: r.name, rows: r.rows.length }))
    };
  }
  async catalog(
    inv: DataInvocation
  ): Promise<Pick<Representation, 'id' | 'name' | 'kind' | 'source'>[]> {
    await this.authority.authorize(inv, 'query');
    inv.signal.throwIfAborted();
    const rows = (
      await this.db.query(
        "SELECT g.id,json_extract(g.representation,'$.name') AS name,json_extract(g.representation,'$.kind') AS kind,json_extract(g.representation,'$.source') AS source FROM data_heads h JOIN data_generations g ON g.id=h.generation_id AND g.account_id=h.account_id WHERE h.account_id=? AND (? IS NULL OR EXISTS(SELECT 1 FROM data_session_sources s WHERE s.account_id=g.account_id AND s.session_id=? AND s.source_key=json_extract(g.representation,'$.source.resource'))) ORDER BY g.id",
        [inv.accountId, inv.sessionId ?? null, inv.sessionId ?? null]
      )
    ).rows;
    const visible: Pick<Representation, 'id' | 'name' | 'kind' | 'source'>[] = [];
    for (const row of rows) {
      inv.signal.throwIfAborted();
      const source = versionRefSchema.parse(JSON.parse(String(row.source)));
      if (!this.resources.visible || (await this.resources.visible(inv, source)))
        visible.push({
          id: String(row.id),
          ...(row.name ? { name: String(row.name) } : {}),
          kind: String(row.kind) as Representation['kind'],
          source
        });
    }
    return visible;
  }
  async forResource(inv: DataInvocation, source: VersionRef) {
    // Called by explicit ingestion only. Revalidate the original before making
    // a retained representation visible in this session; naming an ID alone
    // in a query never extends its scope.
    await this.authority.authorize(inv, 'store');
    await this.resources.read(inv, source);
    inv.signal.throwIfAborted();
    const scope = this.sessionSource(inv, source);
    if (scope.length) await this.db.transaction(scope);
    const ids = (await this.catalog(inv))
      .filter((r) => JSON.stringify(r.source.resource) === JSON.stringify(source.resource))
      .map((r) => r.id);
    return this.list(inv, ids);
  }
  /** Account-owned ingestion receipts for management, never a query source selector.
   * Metadata remains removable after access to the original resource is revoked. */
  async ownedSources(inv: DataInvocation, after?: string, search = '') {
    await this.authority.authorize(inv, 'query');
    inv.signal.throwIfAborted();
    const rows = (
      await this.db.query(
        `SELECT g.id, json_extract(g.representation,'$.name') AS name,
        json_extract(g.representation,'$.source.resource.owner') AS owner,
        json_extract(g.representation,'$.kind') AS kind,
        g.vector_count AS vectors,
        (SELECT json_group_array(s.session_id) FROM data_session_sources s
         WHERE s.account_id=g.account_id AND s.source_key=g.source_key) AS sessions
       FROM data_heads h JOIN data_generations g ON g.id=h.generation_id AND g.account_id=h.account_id
       WHERE h.account_id=? AND (? IS NULL OR g.id>?)
         AND instr(lower(COALESCE(json_extract(g.representation,'$.name'),'')), lower(?))>0
         AND json_extract(g.representation,'$.graphEvidence') IS NULL
         AND json_extract(g.representation,'$.table') IS NULL
       ORDER BY g.id LIMIT 51`,
        [inv.accountId, after ?? null, after ?? null, search]
      )
    ).rows;
    return {
      items: rows.slice(0, 50).map((row) => ({
        id: String(row.id),
        name: String(row.name ?? '未命名资料'),
        source: String(row.owner ?? 'external'),
        sessionIds: JSON.parse(String(row.sessions)) as string[],
        status:
          row.kind === 'document' && !Number(row.vectors)
            ? ('partial' as const)
            : ('ready' as const),
        ...(row.kind === 'document' && !Number(row.vectors)
          ? { reason: '未建立语义索引；仍可读取原文和进行结构化查询。' }
          : {})
      })),
      ...(rows.length > 50 ? { nextCursor: String(rows[49]!.id) } : {})
    };
  }
  async list(inv: DataInvocation, ids?: string[]): Promise<Representation[]> {
    await this.authority.authorize(inv, 'query');
    inv.signal.throwIfAborted();
    const rows = (
      await this.db.query(
        "SELECT g.id,g.representation,g.payload_bytes FROM data_heads h JOIN data_generations g ON g.id=h.generation_id AND g.account_id=h.account_id WHERE h.account_id=? AND (? IS NULL OR g.id IN (SELECT value FROM json_each(?))) AND (? IS NULL OR EXISTS(SELECT 1 FROM data_session_sources s WHERE s.account_id=g.account_id AND s.session_id=? AND s.source_key=json_extract(g.representation,'$.source.resource'))) ORDER BY g.id",
        [
          inv.accountId,
          ids ? JSON.stringify(ids) : null,
          ids ? JSON.stringify(ids) : null,
          inv.sessionId ?? null,
          inv.sessionId ?? null
        ]
      )
    ).rows;
    if (rows.reduce((bytes, row) => bytes + Number(row.payload_bytes), 0) > 64 * 1024 * 1024)
      throw new Error('data_catalog_byte_budget');
    const visible: Representation[] = [];
    for (const row of rows) {
      const item = JSON.parse(String(row.representation)) as Representation;
      if (!this.resources.visible || (await this.resources.visible(inv, item.source))) {
        const full = await readDataGeneration(this.db, inv.accountId, String(row.id));
        if (!full) throw new Error('data_source_unavailable');
        visible.push(full);
      }
    }
    return visible;
  }

  /** Bounded live table projection: neither full text nor unrelated rows enter this read. */
  async tablePage(inv: DataInvocation, id: string, offset: number, limit: number) {
    await this.authority.authorize(inv, 'query');
    inv.signal.throwIfAborted();
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100
    )
      throw new Error('data_page_invalid');
    const scope = `FROM data_generations g JOIN data_heads h ON h.generation_id=g.id AND h.account_id=g.account_id
      WHERE g.account_id=? AND g.id=? AND (? IS NULL OR EXISTS(SELECT 1 FROM data_session_sources s WHERE s.account_id=g.account_id AND s.session_id=? AND s.source_key=json_extract(g.representation,'$.source.resource')))`;
    const params = [inv.accountId, id, inv.sessionId ?? null, inv.sessionId ?? null];
    const [headers, parts] = await this.db.transaction([
      { sql: `SELECT g.representation,g.row_count ${scope}`, params },
      {
        sql: `SELECT r.* FROM data_generation_rows r WHERE r.generation_id IN (SELECT g.id ${scope}) ORDER BY r.row_index LIMIT ? OFFSET ?`,
        params: [...params, limit, offset]
      }
    ]);
    const header = headers!.rows[0];
    if (!header) throw new Error('data_source_unavailable');
    const r = JSON.parse(String(header.representation)) as Representation;
    if (this.resources.visible && !(await this.resources.visible(inv, r.source)))
      throw new Error('data_source_unavailable');
    if (r.kind === 'document') throw new Error('data_table_required');
    inv.signal.throwIfAborted();
    const total = Number(header.row_count);
    if (
      parts!.rows.length !== Math.min(limit, Math.max(0, total - offset)) ||
      parts!.rows.some((row, index) => Number(row.row_index) !== offset + index)
    )
      throw new Error('data_generation_parts_missing');
    return {
      metadata: {
        id: r.id,
        ...(r.name ? { name: r.name } : {}),
        source: r.source,
        columns: r.columns,
        format: r.table?.format ?? 'csv'
      },
      total,
      nextOffset: offset + limit < total ? offset + limit : null,
      ...(r.table
        ? {
            cellTypes: parts!.rows.map((row) => {
              if (row.cell_types === null) throw new Error('data_generation_parts_missing');
              return JSON.parse(String(row.cell_types)) as Record<string, string>;
            })
          }
        : {}),
      items: parts!.rows.map((row) => {
        const evidence =
          row.graph_evidence === null
            ? null
            : (JSON.parse(String(row.graph_evidence)) as NonNullable<
                Representation['graphEvidence']
              >[number]);
        if ((r.graphEvidence && !evidence) || (r.table && row.locator === null))
          throw new Error('data_generation_parts_missing');
        return {
          values: JSON.parse(String(row.row_values)) as Record<string, string>,
          locator: evidence
            ? `text:${evidence.offset}`
            : row.locator === null
              ? `csv:record:${Number(row.row_index) + 2}`
              : String(row.locator),
          ...(evidence ? { quote: evidence.quote, derived: true } : {})
        };
      })
    };
  }

  /** Publish derived relationships independently of the original document representation. */
  async replaceGraph(
    inv: DataInvocation,
    original: Representation,
    rows: Record<string, string>[],
    evidence: NonNullable<Representation['graphEvidence']>,
    expectedGeneration: string | null,
    truncated: boolean
  ) {
    await this.authority.authorize(inv, 'store');
    inv.signal.throwIfAborted();
    if (
      rows.length !== evidence.length ||
      rows.some((row) => !row.subject || !row.relation || !row.object) ||
      evidence.some(
        (item) =>
          !item.quote ||
          original.text.slice(item.offset, item.offset + item.quote.length) !== item.quote
      )
    )
      throw new Error('data_graph_evidence_invalid');
    if (
      textDigest(await this.resources.read(inv, original.source)) !==
      sourceTextDigest(original.source)
    )
      throw new Error('data_source_changed');
    const representation: Representation = {
      id: newEntityId(),
      ...(original.name ? { name: original.name } : {}),
      kind: 'graph',
      source: original.source,
      text: original.text,
      columns: ['subject', 'relation', 'object', 'subjectType', 'objectType'],
      rows,
      vector: [],
      graphEvidence: evidence,
      graphTruncated: truncated
    };
    const key = JSON.stringify([original.source.resource, 'derived-graph']);
    await this.authority.authorize(inv, 'store');
    inv.signal.throwIfAborted();
    if (
      textDigest(await this.resources.read(inv, original.source)) !==
      sourceTextDigest(original.source)
    )
      throw new Error('data_source_changed');
    await this.db.transaction([
      {
        sql: 'SELECT generation_id FROM data_heads WHERE account_id=? AND source_key=? AND generation_id=?',
        params: [inv.accountId, JSON.stringify(original.source.resource), original.id],
        expectRows: 1
      },
      ...dataGenerationInsert(inv.accountId, key, representation),
      expectedGeneration === null
        ? {
            sql: 'INSERT INTO data_heads VALUES(?,?,?)',
            params: [inv.accountId, key, representation.id]
          }
        : {
            sql: 'UPDATE data_heads SET generation_id=? WHERE account_id=? AND source_key=? AND generation_id=? RETURNING generation_id',
            params: [representation.id, inv.accountId, key, expectedGeneration],
            expectRows: 1
          }
    ]);
    return {
      generationId: representation.id,
      source: original.source,
      triples: rows.length,
      truncated,
      evidence: 'exact-source-quotes; relationship-semantics-are-agent-extracted'
    };
  }
  async forgetGraph(inv: DataInvocation, graph: Representation) {
    await this.authority.authorize(inv, 'store');
    inv.signal.throwIfAborted();
    if (graph.kind !== 'graph' || !graph.graphEvidence)
      throw new Error('data_managed_graph_required');
    await this.resources.read(inv, graph.source);
    await this.authority.authorize(inv, 'store');
    const result = await this.db.transaction([
      {
        sql: 'DELETE FROM data_heads WHERE account_id=? AND source_key=? AND generation_id=? RETURNING generation_id',
        params: [inv.accountId, JSON.stringify([graph.source.resource, 'derived-graph']), graph.id],
        expectRows: 1
      }
    ]);
    return {
      retracted: result[0]!.rows.length === 1,
      generationId: graph.id,
      originalDeleted: false,
      publishedRevisionsChanged: false
    };
  }
  /** Withdrawing account-owned derived data must remain possible after source access is revoked. */
  async forgetSource(inv: DataInvocation, generationId: string) {
    await this.authority.authorize(inv, 'store');
    inv.signal.throwIfAborted();
    const rows = (
      await this.db.query(
        "SELECT g.representation,g.source_key FROM data_heads h JOIN data_generations g ON g.id=h.generation_id AND g.account_id=h.account_id WHERE h.account_id=? AND g.id=? AND (? IS NULL OR EXISTS(SELECT 1 FROM data_session_sources s WHERE s.account_id=g.account_id AND s.session_id=? AND s.source_key=json_extract(g.representation,'$.source.resource')))",
        [inv.accountId, generationId, inv.sessionId ?? null, inv.sessionId ?? null]
      )
    ).rows;
    if (!rows[0]) throw new Error('data_source_unavailable');
    const source = JSON.parse(String(rows[0].representation)) as Representation;
    if (source.graphEvidence || source.table)
      throw new Error('data_original_representation_required');
    await this.authority.authorize(inv, 'store');
    inv.signal.throwIfAborted();
    const deleted = await this.db.transaction([
      {
        sql: 'DELETE FROM data_heads WHERE account_id=? AND source_key=? AND generation_id=? RETURNING generation_id',
        params: [inv.accountId, String(rows[0].source_key), generationId],
        expectRows: 1
      },
      {
        sql: "DELETE FROM data_heads WHERE account_id=? AND generation_id IN (SELECT id FROM data_generations WHERE account_id=? AND json_extract(representation,'$.source.resource')=?) RETURNING generation_id",
        params: [inv.accountId, inv.accountId, JSON.stringify(source.source.resource)]
      },
      {
        sql: 'DELETE FROM data_session_sources WHERE account_id=? AND source_key=?',
        params: [inv.accountId, JSON.stringify(source.source.resource)]
      }
    ]);
    return {
      removedGenerations: deleted.flatMap((result) =>
        result.rows.map((row) => String(row.generation_id))
      ),
      originalDeleted: false,
      publishedRevisionsChanged: false
    };
  }
}
