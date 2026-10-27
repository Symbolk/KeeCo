import { createHash } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import type { SqliteDatabase } from '@keeco/storage';
import { versionRefSchema, type DataInvocation, type VersionRef } from './contracts.js';
import type { DataAuthority, DataModels, DataResourceOwner } from './ports.js';
import { parseTable } from './csv.js';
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
    await db.migrate('unified-data', 1, [
      {
        sql: 'CREATE TABLE data_generations(id TEXT PRIMARY KEY,account_id TEXT NOT NULL,source_key TEXT NOT NULL,representation TEXT NOT NULL)'
      },
      {
        sql: 'CREATE TABLE data_heads(account_id TEXT NOT NULL,source_key TEXT NOT NULL,generation_id TEXT NOT NULL,PRIMARY KEY(account_id,source_key))'
      }
    ]);
    return new UnifiedDataStore(db, resources, models, authority);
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
      {
        sql: 'INSERT INTO data_generations VALUES(?,?,?,?)',
        params: [representation.id, inv.accountId, key, JSON.stringify(representation)]
      },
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
    return { generationId: representation.id, source };
  }
  async list(inv: DataInvocation): Promise<Representation[]> {
    await this.authority.authorize(inv, 'query');
    inv.signal.throwIfAborted();
    const rows = (
      await this.db.query(
        'SELECT g.representation FROM data_heads h JOIN data_generations g ON g.id=h.generation_id AND g.account_id=h.account_id WHERE h.account_id=? ORDER BY g.id LIMIT 101',
        [inv.accountId]
      )
    ).rows;
    if (rows.length > 100) throw new Error('data_query_catalog_limit');
    const visible: Representation[] = [];
    for (const row of rows) {
      const item = JSON.parse(String(row.representation)) as Representation;
      if (!this.resources.visible || (await this.resources.visible(inv, item.source)))
        visible.push(item);
    }
    return visible;
  }
}
