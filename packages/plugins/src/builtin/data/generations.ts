import type { SqliteDatabase, SqliteStatement } from '@keeco/storage';
import type { Representation } from './store.js';

/** Generation parts retain their parent's ID; row positions are not new entities.
 * Every statement runs in the same migration transaction, before legacy payloads
 * are compacted. No source ID, locator, quote or publication reference is rewritten. */
export const dataGenerationPartsMigration: SqliteStatement[] = [
  {
    sql: `SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM data_generations WHERE
      json_extract(representation,'$.id') IS NOT id OR
      json_type(representation,'$.text') IS NOT 'text' OR
      json_type(representation,'$.rows') IS NOT 'array' OR
      json_type(representation,'$.vector') IS NOT 'array' OR
      (json_type(representation,'$.table') IS NOT NULL AND
        (json_array_length(representation,'$.table.rowLocators') IS NOT json_array_length(representation,'$.rows') OR
         json_array_length(representation,'$.table.cellTypes') IS NOT json_array_length(representation,'$.rows'))) OR
      (json_type(representation,'$.graphEvidence') IS NOT NULL AND
        json_array_length(representation,'$.graphEvidence') IS NOT json_array_length(representation,'$.rows')))`,
    expectRows: 1
  },
  { sql: 'ALTER TABLE data_generations ADD COLUMN payload_bytes INTEGER NOT NULL DEFAULT 0' },
  { sql: 'ALTER TABLE data_generations ADD COLUMN row_count INTEGER NOT NULL DEFAULT 0' },
  { sql: 'ALTER TABLE data_generations ADD COLUMN vector_count INTEGER NOT NULL DEFAULT 0' },
  {
    sql: 'CREATE TABLE data_generation_content(generation_id TEXT PRIMARY KEY REFERENCES data_generations(id) ON DELETE CASCADE,text TEXT NOT NULL,vector TEXT NOT NULL)'
  },
  {
    sql: 'CREATE TABLE data_generation_rows(generation_id TEXT NOT NULL REFERENCES data_generations(id) ON DELETE CASCADE,row_index INTEGER NOT NULL CHECK(row_index>=0),row_values TEXT NOT NULL,locator TEXT,cell_types TEXT,graph_evidence TEXT,PRIMARY KEY(generation_id,row_index))'
  },
  {
    sql: `UPDATE data_generations SET payload_bytes=length(CAST(representation AS BLOB)),row_count=json_array_length(representation,'$.rows'),vector_count=json_array_length(representation,'$.vector')`
  },
  {
    sql: `INSERT INTO data_generation_content SELECT id,json_extract(representation,'$.text'),json_extract(representation,'$.vector') FROM data_generations`
  },
  {
    sql: `INSERT INTO data_generation_rows
      SELECT g.id,CAST(r.key AS INTEGER),r.value,
        json_extract(g.representation,'$.table.rowLocators['||r.key||']'),
        json_extract(g.representation,'$.table.cellTypes['||r.key||']'),
        json_extract(g.representation,'$.graphEvidence['||r.key||']')
      FROM data_generations g,json_each(g.representation,'$.rows') r`
  },
  {
    sql: `SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM data_generations g WHERE
      NOT EXISTS(SELECT 1 FROM data_generation_content c WHERE c.generation_id=g.id) OR
      (SELECT count(*) FROM data_generation_rows r WHERE r.generation_id=g.id)!=g.row_count)`,
    expectRows: 1
  },
  {
    sql: `UPDATE data_generations SET representation=json_set(representation,'$.text','','$.rows',json('[]'),'$.vector',json('[]'))`
  },
  {
    sql: `UPDATE data_generations SET representation=json_set(representation,'$.table.rowLocators',json('[]'),'$.table.cellTypes',json('[]')) WHERE json_type(representation,'$.table') IS NOT NULL`
  },
  {
    sql: `UPDATE data_generations SET representation=json_set(representation,'$.graphEvidence',json('[]')) WHERE json_type(representation,'$.graphEvidence') IS NOT NULL`
  }
];

export function dataGenerationInsert(
  accountId: string,
  sourceKey: string,
  value: Representation
): SqliteStatement[] {
  if (
    (value.table &&
      (value.table.rowLocators.length !== value.rows.length ||
        value.table.cellTypes.length !== value.rows.length)) ||
    (value.graphEvidence && value.graphEvidence.length !== value.rows.length)
  )
    throw new Error('data_generation_parts_invalid');
  const compact: Representation = {
    ...value,
    text: '',
    rows: [],
    vector: [],
    ...(value.table ? { table: { ...value.table, rowLocators: [], cellTypes: [] } } : {}),
    ...(value.graphEvidence ? { graphEvidence: [] } : {})
  };
  const parts = value.rows.map((values, index) => ({
    values,
    locator: value.table?.rowLocators[index] ?? null,
    cellTypes: value.table?.cellTypes[index] ?? null,
    graphEvidence: value.graphEvidence?.[index] ?? null
  }));
  return [
    {
      sql: 'INSERT INTO data_generations(id,account_id,source_key,representation,payload_bytes,row_count,vector_count) VALUES(?,?,?,?,?,?,?)',
      params: [
        value.id,
        accountId,
        sourceKey,
        JSON.stringify(compact),
        Buffer.byteLength(JSON.stringify(value)),
        value.rows.length,
        value.vector.length
      ]
    },
    {
      sql: 'INSERT INTO data_generation_content VALUES(?,?,?)',
      params: [value.id, value.text, JSON.stringify(value.vector)]
    },
    {
      sql: `INSERT INTO data_generation_rows SELECT ?,CAST(key AS INTEGER),json_extract(value,'$.values'),json_extract(value,'$.locator'),json_extract(value,'$.cellTypes'),json_extract(value,'$.graphEvidence') FROM json_each(?)`,
      params: [value.id, JSON.stringify(parts)]
    }
  ];
}

/** Internal storage read. The caller still owns manifest/session/resource authorization. */
export async function readDataGeneration(
  db: SqliteDatabase,
  accountId: string,
  id: string
): Promise<Representation | undefined> {
  const results = await db.transaction([
    {
      sql: 'SELECT representation,row_count,vector_count,payload_bytes FROM data_generations WHERE account_id=? AND id=?',
      params: [accountId, id]
    },
    {
      sql: 'SELECT c.text,c.vector FROM data_generation_content c JOIN data_generations g ON g.id=c.generation_id WHERE g.account_id=? AND g.id=?',
      params: [accountId, id]
    },
    {
      sql: 'SELECT r.* FROM data_generation_rows r JOIN data_generations g ON g.id=r.generation_id WHERE g.account_id=? AND g.id=? ORDER BY r.row_index',
      params: [accountId, id]
    }
  ]);
  const header = results[0]!.rows[0];
  if (!header) return;
  const content = results[1]!.rows[0],
    rows = results[2]!.rows;
  if (
    !content ||
    rows.length !== Number(header.row_count) ||
    rows.some((row, index) => Number(row.row_index) !== index)
  )
    throw new Error('data_generation_parts_missing');
  const value = JSON.parse(String(header.representation)) as Representation;
  const vector = JSON.parse(String(content.vector)) as number[];
  if (vector.length !== Number(header.vector_count))
    throw new Error('data_generation_parts_missing');
  return {
    ...value,
    text: String(content.text),
    vector,
    rows: rows.map((row) => JSON.parse(String(row.row_values)) as Record<string, string>),
    ...(value.table
      ? {
          table: {
            ...value.table,
            rowLocators: rows.map((row) => {
              if (row.locator === null) throw new Error('data_generation_parts_missing');
              return String(row.locator);
            }),
            cellTypes: rows.map((row) => {
              if (row.cell_types === null) throw new Error('data_generation_parts_missing');
              return JSON.parse(String(row.cell_types)) as Record<string, string>;
            })
          }
        }
      : {}),
    ...(value.graphEvidence
      ? {
          graphEvidence: rows.map((row) => {
            if (row.graph_evidence === null) throw new Error('data_generation_parts_missing');
            return JSON.parse(String(row.graph_evidence)) as NonNullable<
              Representation['graphEvidence']
            >[number];
          })
        }
      : {})
  };
}
