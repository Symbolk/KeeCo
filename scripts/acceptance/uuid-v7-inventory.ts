/**
 * Read-only count of KeeCo table `id` values before a reviewed UUID v7 cutover.
 * Prints counts and types only, never a row value or database credential.
 *
 *   npx tsx scripts/acceptance/uuid-v7-inventory.ts .local/test-database.yaml
 */
import { resolve } from 'node:path';
import { loadConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';

const identifier = /^[a-z_][a-z0-9_]*$/;
const uuidV7 = '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';

function idShapeCanBeChecked(type: string): boolean {
  return type === 'text' || type.startsWith('character varying') || type === 'uuid';
}

async function main(): Promise<void> {
  const file = resolve(process.argv[2] ?? '.local/test-database.yaml');
  const config = await loadConfig(file);
  if (!config.database) throw new Error('Database configuration is required');
  const schema = config.database.schema;
  if (!identifier.test(schema)) throw new Error('Unexpected schema identifier');
  const pool = createPool({ ...config.database, maxConnections: 1 }, () => undefined);
  const client = await pool.connect();
  try {
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const columns = await client.query<{ table_name: string; data_type: string }>(
      `SELECT c.table_name, c.data_type FROM information_schema.columns c
       JOIN information_schema.tables t ON t.table_schema=c.table_schema
         AND t.table_name=c.table_name AND t.table_type='BASE TABLE'
       WHERE c.table_schema=$1 AND c.column_name='id'
       ORDER BY c.table_name`,
      [schema]
    );
    const foreignKeys = await client.query<{ table_name: string; references: string }>(
      `SELECT target.relname AS table_name, count(*)::text AS references
       FROM pg_constraint relation
       JOIN pg_class target ON target.oid=relation.confrelid
       JOIN pg_namespace namespace ON namespace.oid=target.relnamespace
       WHERE relation.contype='f' AND namespace.nspname=$1
       GROUP BY target.relname`,
      [schema]
    );
    const incoming = new Map(
      foreignKeys.rows.map((row) => [row.table_name, Number(row.references)])
    );
    const foreignKeyColumns = await client.query<{
      table_name: string;
      column_name: string;
      referenced_table: string;
      data_type: string;
    }>(
      `SELECT child.relname AS table_name, child_column.attname AS column_name,
              target.relname AS referenced_table,
              format_type(child_column.atttypid, child_column.atttypmod) AS data_type
         FROM pg_constraint relation
         JOIN pg_class child ON child.oid=relation.conrelid
         JOIN pg_namespace child_namespace ON child_namespace.oid=child.relnamespace
         JOIN pg_class target ON target.oid=relation.confrelid
         JOIN pg_namespace target_namespace ON target_namespace.oid=target.relnamespace
         JOIN LATERAL unnest(relation.conkey, relation.confkey)
           AS columns(child_attnum, target_attnum) ON true
         JOIN pg_attribute child_column ON child_column.attrelid=child.oid
           AND child_column.attnum=columns.child_attnum
         JOIN pg_attribute target_column ON target_column.attrelid=target.oid
           AND target_column.attnum=columns.target_attnum
        WHERE relation.contype='f' AND child_namespace.nspname=$1
          AND target_namespace.nspname=$1 AND target_column.attname='id'
        ORDER BY child.relname, child_column.attname`,
      [schema]
    );
    const foreignKeyIdColumns: Array<{
      table: string;
      column: string;
      references: string;
      type: string;
      nonNull: number;
      notV7: number;
    }> = [];
    for (const column of foreignKeyColumns.rows) {
      if (!identifier.test(column.table_name) || !identifier.test(column.column_name))
        throw new Error('Unexpected foreign-key identifier');
      const table = `"${schema}"."${column.table_name}"`;
      const field = `"${column.column_name}"`;
      const textual = idShapeCanBeChecked(column.data_type);
      const result = await client.query<{ non_null: string; not_v7: string }>(
        textual
          ? `SELECT count(${field})::text AS non_null,
                    count(*) FILTER (WHERE ${field} IS NOT NULL AND ${field}::text !~ $1)::text AS not_v7
               FROM ${table}`
          : `SELECT count(${field})::text AS non_null,
                    count(${field})::text AS not_v7 FROM ${table}`,
        textual ? [uuidV7] : []
      );
      foreignKeyIdColumns.push({
        table: column.table_name,
        column: column.column_name,
        references: column.referenced_table,
        type: column.data_type,
        nonNull: Number(result.rows[0]?.non_null ?? 0),
        notV7: Number(result.rows[0]?.not_v7 ?? 0)
      });
    }
    const rows: Array<{
      table: string;
      type: string;
      total: number;
      notV7: number;
      incomingForeignKeys: number;
    }> = [];
    const legacyIds = new Set<string>();
    for (const column of columns.rows) {
      if (!identifier.test(column.table_name)) throw new Error('Unexpected table identifier');
      const table = `"${schema}"."${column.table_name}"`;
      const result = await client.query<{ total: string; not_v7: string }>(
        idShapeCanBeChecked(column.data_type)
          ? `SELECT count(*)::text AS total,
                    count(*) FILTER (WHERE id::text !~ $1)::text AS not_v7 FROM ${table}`
          : `SELECT count(*)::text AS total, count(*)::text AS not_v7 FROM ${table}`,
        idShapeCanBeChecked(column.data_type) ? [uuidV7] : []
      );
      rows.push({
        table: column.table_name,
        type: column.data_type,
        total: Number(result.rows[0]?.total ?? 0),
        notV7: Number(result.rows[0]?.not_v7 ?? 0),
        incomingForeignKeys: incoming.get(column.table_name) ?? 0
      });
      if (Number(result.rows[0]?.not_v7 ?? 0) > 0 && idShapeCanBeChecked(column.data_type)) {
        const identifiers = await client.query<{ id: string }>(
          `SELECT id::text AS id FROM ${table} WHERE id::text !~ $1`,
          [uuidV7]
        );
        for (const row of identifiers.rows) legacyIds.add(row.id);
      }
    }
    const legacyIdValues = [...legacyIds];
    const referenceColumns = await client.query<{
      table_name: string;
      column_name: string;
      data_type: string;
    }>(
      `SELECT c.table_name, c.column_name, c.data_type
         FROM information_schema.columns c
         JOIN information_schema.tables t ON t.table_schema=c.table_schema
           AND t.table_name=c.table_name AND t.table_type='BASE TABLE'
        WHERE c.table_schema=$1 AND c.column_name<>'id'
          AND (c.data_type IN ('json', 'jsonb')
            OR (c.data_type='ARRAY' AND c.column_name ~ '(^|_)ids?$')
            OR (c.data_type IN ('text', 'character varying')
              AND c.column_name ~ '(^|_)ids?$'))
        ORDER BY c.table_name, c.column_name`,
      [schema]
    );
    const declaredReferences = new Set(
      foreignKeyColumns.rows.map((column) => `${column.table_name}.${column.column_name}`)
    );
    const embeddedReferenceMatches: Array<{
      table: string;
      column: string;
      type: string;
      matchingRows: number;
    }> = [];
    for (const column of referenceColumns.rows) {
      if (!identifier.test(column.table_name) || !identifier.test(column.column_name))
        throw new Error('Unexpected embedded-reference identifier');
      if (declaredReferences.has(`${column.table_name}.${column.column_name}`)) continue;
      const table = `"${schema}"."${column.table_name}"`;
      const field = `"${column.column_name}"`;
      const json = column.data_type === 'json' || column.data_type === 'jsonb';
      const array = column.data_type === 'ARRAY';
      const result = await client.query<{ matching_rows: string }>(
        json
          ? `SELECT count(*)::text AS matching_rows FROM ${table}
               WHERE ${field} IS NOT NULL AND EXISTS (
                 SELECT 1 FROM jsonb_path_query(${field}::jsonb,
                   '$.** ? (@.type() == "string")') AS value
                  WHERE value #>> '{}' = ANY($1::text[]))`
          : array
            ? `SELECT count(*)::text AS matching_rows FROM ${table}
                 WHERE ${field} IS NOT NULL AND EXISTS (
                   SELECT 1 FROM unnest(${field}) AS element(value)
                    WHERE element.value::text = ANY($1::text[]))`
            : `SELECT count(*)::text AS matching_rows FROM ${table}
               WHERE ${field} = ANY($1::text[])`,
        [legacyIdValues]
      );
      const matchingRows = Number(result.rows[0]?.matching_rows ?? 0);
      if (matchingRows > 0)
        embeddedReferenceMatches.push({
          table: column.table_name,
          column: column.column_name,
          type: column.data_type,
          matchingRows
        });
    }
    const duplicateModelSpecKeys = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM (
         SELECT tenant_id, base_model_name FROM "${schema}"."model_specs"
         GROUP BY tenant_id, base_model_name HAVING count(*) > 1
       ) duplicates`
    );
    await client.query('COMMIT');
    process.stdout.write(
      JSON.stringify(
        {
          schema,
          tableCount: rows.length,
          totalRows: rows.reduce((total, row) => total + row.total, 0),
          notV7Rows: rows.reduce((total, row) => total + row.notV7, 0),
          incomingForeignKeys: foreignKeys.rows.reduce(
            (total, row) => total + Number(row.references),
            0
          ),
          foreignKeyIdColumnCount: foreignKeyIdColumns.length,
          foreignKeyIdNotV7Values: foreignKeyIdColumns.reduce(
            (total, column) => total + column.notV7,
            0
          ),
          foreignKeyIdColumnsWithLegacyValues: foreignKeyIdColumns.filter(
            (column) => column.notV7 > 0
          ),
          embeddedReferenceScan: {
            uniqueLegacyIdValues: legacyIds.size,
            candidateColumnCount:
              referenceColumns.rows.length -
              referenceColumns.rows.filter((column) =>
                declaredReferences.has(`${column.table_name}.${column.column_name}`)
              ).length,
            // Exact scalar matches only. IDs embedded inside prose/URLs and
            // undeclared columns without ID-like names require separate review.
            matchingRows: embeddedReferenceMatches.reduce(
              (total, column) => total + column.matchingRows,
              0
            ),
            matchedColumnCount: embeddedReferenceMatches.length,
            matchedJsonColumnCount: embeddedReferenceMatches.filter(
              (column) => column.type === 'json' || column.type === 'jsonb'
            ).length,
            columnsWithMatches: embeddedReferenceMatches
          },
          duplicateModelSpecKeys: Number(duplicateModelSpecKeys.rows[0]?.count ?? 0),
          tablesWithLegacyIds: rows.filter((row) => row.notV7 > 0)
        },
        null,
        2
      ) + '\n'
    );
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

await main();
