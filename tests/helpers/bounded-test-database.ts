import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { createPool, migrate } from '@keeco/storage';
import type { Pool } from 'pg';
import type { DatabaseConfig } from '@keeco/config';

/** Bound every connection in a private test schema, including pools opened by
 * API/worker composition. Matches the cloud sync transaction horizon contract. */
export function boundedTestDatabase(base: DatabaseConfig, schema: string): DatabaseConfig {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(schema)) throw new Error('Invalid private test schema');
  const connection = new URL(base.connectionString);
  connection.searchParams.set('options', `-c search_path=${schema} -c transaction_timeout=30s`);
  return { ...base, schema, connectionString: connection.toString() };
}

/** Release only this test's schema in bounded batches to limit PostgreSQL locks. */
export async function dropTestSchema(pool: Pool, schema: string): Promise<void> {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(schema)) throw new Error('Invalid private test schema');
  const tables = await pool.query<{ tablename: string }>(
    'SELECT tablename FROM pg_tables WHERE schemaname=$1',
    [schema]
  );
  for (let offset = 0; offset < tables.rows.length; offset += 16) {
    const names = tables.rows
      .slice(offset, offset + 16)
      .map((row) => `"${schema}"."${row.tablename.replaceAll('"', '""')}"`);
    await pool.query(`DROP TABLE IF EXISTS ${names.join(',')} CASCADE`);
  }
  await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
}

/** Each contract fixture owns its migrated schema, including when suites run concurrently. */
export async function openMigratedTestPool(
  base: DatabaseConfig,
  cleanup: (() => Promise<unknown>)[],
  throughVersion?: string
) {
  const schema = `fixture_${randomBytes(8).toString('hex')}`;
  const pool = createPool(boundedTestDatabase(base, schema), () => {});
  cleanup.push(async () => {
    try {
      await dropTestSchema(pool, schema);
    } finally {
      await pool.end();
    }
  });
  await migrate(pool, resolve('migrations'), schema, throughVersion ? { throughVersion } : {});
  return pool;
}
