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
    const rows: Array<{
      table: string;
      type: string;
      total: number;
      notV7: number;
      incomingForeignKeys: number;
    }> = [];
    for (const column of columns.rows) {
      if (!identifier.test(column.table_name)) throw new Error('Unexpected table identifier');
      const table = `"${schema}"."${column.table_name}"`;
      const result = await client.query<{ total: string; not_v7: string }>(
        column.data_type === 'text' || column.data_type === 'character varying'
          ? `SELECT count(*)::text AS total,
                    count(*) FILTER (WHERE id !~ $1)::text AS not_v7 FROM ${table}`
          : `SELECT count(*)::text AS total, count(*)::text AS not_v7 FROM ${table}`,
        column.data_type === 'text' || column.data_type === 'character varying' ? [uuidV7] : []
      );
      rows.push({
        table: column.table_name,
        type: column.data_type,
        total: Number(result.rows[0]?.total ?? 0),
        notV7: Number(result.rows[0]?.not_v7 ?? 0),
        incomingForeignKeys: incoming.get(column.table_name) ?? 0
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
