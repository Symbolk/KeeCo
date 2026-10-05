import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool, migrate, databaseStatus } from '@keeco/storage';

const filename = resolve('.local/test-database.yaml');
it.skipIf(!existsSync(filename))(
  'real PostgreSQL: readiness requires the first-turn migration without requiring the UUID rewrite',
  async () => {
    const config = await loadConfig(filename);
    if (!config.database) throw new Error('Integration database is not configured');
    const schema = `status_${randomBytes(5).toString('hex')}`;
    const admin = createPool(config.database, () => {});
    const scoped = createPool({ ...config.database, schema }, () => {});
    let created = false;
    try {
      await admin.query(`CREATE SCHEMA "${schema}"`);
      created = true;
      expect(await databaseStatus(scoped, schema)).toBe('migration-required');
      await scoped.query('CREATE TABLE keeco_metadata (id integer)');
      expect(await databaseStatus(scoped, schema)).toBe('migration-required');
      await scoped.query('CREATE TABLE keeco_schema_migrations (name text PRIMARY KEY)');
      expect(await databaseStatus(scoped, schema)).toBe('migration-required');
      await scoped.query('INSERT INTO keeco_schema_migrations (name) VALUES ($1)', [
        '0111_collaboration_initial_request_ids.sql'
      ]);
      expect(await databaseStatus(scoped, schema)).toBe('migration-required');
      await scoped.query('CREATE TABLE collaboration_initial_requests (id integer)');
      expect(await databaseStatus(scoped, schema)).toBe('ready');
    } finally {
      await scoped.end();
      try {
        if (created) await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
      } finally {
        await admin.end();
      }
    }
  }
);

it.skipIf(!existsSync(filename))(
  'real PostgreSQL: concurrent migrations, checksum integrity and transactional rollback',
  async () => {
    const config = await loadConfig(filename);
    if (!config.database) throw new Error('Integration database is not configured');
    const schema = config.database.schema;
    const pool = createPool(config.database, () => {});
    const directory = await mkdtemp(join(tmpdir(), 'keeco-migrations-'));
    try {
      // Mirror the full migration set: the shared integration database may
      // already record later migrations applied by other test files.
      const files = (await readdir('migrations')).filter((file) => file.endsWith('.sql')).sort();
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) await copyFile(join('migrations', file), join(directory, file));
      const results = await Promise.all([
        migrate(pool, directory, schema),
        migrate(pool, directory, schema)
      ]);
      expect(results.flat().filter((name) => name === files[0]).length).toBeLessThanOrEqual(1);
      expect(await databaseStatus(pool, schema)).toBe('ready');
      expect(await migrate(pool, directory, schema)).toEqual([]);
      const failureName = `${String(files.length + 1).padStart(4, '0')}_failure.sql`;
      await writeFile(
        join(directory, failureName),
        'CREATE TABLE keeco_should_rollback (id integer); SELECT missing_failure_column;'
      );
      await expect(migrate(pool, directory, schema)).rejects.toThrow();
      expect(
        (
          await pool.query('SELECT to_regclass($1) AS table_name', [
            `${schema}.keeco_should_rollback`
          ])
        ).rows[0].table_name
      ).toBeNull();
      await rm(join(directory, failureName));
      await writeFile(join(directory, files[0]!), 'SELECT 1;');
      await expect(migrate(pool, directory, schema)).rejects.toThrow('differs');
    } finally {
      await pool.end();
      await rm(directory, { recursive: true });
    }
  }
);

it.skipIf(!existsSync(filename))(
  'real PostgreSQL: shared database isolation — existing public tables stay untouched',
  async () => {
    const config = await loadConfig(filename);
    if (!config.database) throw new Error('Integration database is not configured');
    const schema = config.database.schema;
    const pool = createPool(config.database, () => {});
    try {
      // Simulate a co-tenant system already using the generic name in public,
      // exactly the reuse-an-existing-database scenario (old project has 357
      // tables there, including a plain "collaborations"). The test database
      // itself may already carry stale pre-schema artifacts in public, so the
      // contract asserted is "public is untouched", not "public is pristine".
      await pool.query('CREATE TABLE IF NOT EXISTS public.collaborations (legacy_id integer)');
      const publicTables = async () =>
        (
          await pool.query<{ table_name: string }>(
            'SELECT table_name FROM information_schema.tables ' +
              "WHERE table_schema = 'public' ORDER BY table_name"
          )
        ).rows.map((row) => row.table_name);
      const before = await publicTables();
      await migrate(pool, resolve('migrations'), schema);
      // to_regclass omits the schema prefix for search_path members, so assert
      // existence rather than the formatted name.
      const ours = await pool.query<{ exists: boolean }>(
        'SELECT to_regclass($1) IS NOT NULL AS exists',
        [`${schema}.collaborations`]
      );
      expect(ours.rows[0]?.exists).toBe(true);
      // No public table is created, altered or dropped by migrating.
      expect(await publicTables()).toEqual(before);
      // The legacy table is untouched: still exactly its original column.
      const legacy = await pool.query<{ columns: number }>(
        'SELECT count(*)::int AS columns FROM information_schema.columns ' +
          "WHERE table_schema = 'public' AND table_name = 'collaborations'"
      );
      expect(legacy.rows[0]?.columns).toBe(1);
      expect(await databaseStatus(pool, schema)).toBe('ready');
    } finally {
      // CASCADE only reaches the dummy's dependants; in a reused test database
      // those are stale pre-schema artifacts from earlier runs.
      await pool.query('DROP TABLE IF EXISTS public.collaborations CASCADE');
      await pool.end();
    }
  }
);
