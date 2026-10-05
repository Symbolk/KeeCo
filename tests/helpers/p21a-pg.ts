import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Pool } from 'pg';
import { describe } from 'vitest';
import { loadConfig, type DatabaseConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';

/**
 * Exclusive-schema PostgreSQL harness for the P21a integration suites.
 *
 * The candidate schema in docs/verification/P21a-schema.sql is NOT a migration
 * and never claims a migration number: it is applied here, by hand, into a
 * throwaway p21a_<hex> schema created for this run and dropped afterwards.
 * Nothing in the shared keeco schema, the co-tenant old database, or
 * public is read or written; no migrations are executed and no shared table
 * is TRUNCATEd. Skipped entirely unless .local/test-database.yaml exists —
 * database coordinates always come from that file, never from the
 * environment.
 */

export const P21A_TEST_DATABASE = resolve('.local/test-database.yaml');
export const p21aDatabaseConfigured = existsSync(P21A_TEST_DATABASE);
// §20.4: also skip when the DDL mirror was retired with the docs.
const p21aMirrorPresent = existsSync(resolve('docs/verification/P21a-schema.sql'));
export const p21aMirrorPending = !p21aMirrorPresent;

export const describeP21a: typeof describe = (
  p21aDatabaseConfigured && p21aMirrorPresent ? describe : describe.skip
) as typeof describe;

export interface P21aDatabase {
  readonly schema: string;
  readonly pool: Pool;
  /** A brand-new pool on the same exclusive schema — proves rows are on
   * disk, not in some per-connection state. Tracked for close(). */
  reopen(): Promise<Pool>;
  /** Drop the exclusive schema and end every pool this harness opened. */
  close(): Promise<void>;
}

export async function openP21aDatabase(): Promise<P21aDatabase> {
  const fileConfig = await loadConfig(P21A_TEST_DATABASE);
  if (!fileConfig.database) throw new Error('Integration database is not configured');
  const schema = `p21a_${randomBytes(5).toString('hex')}`;
  const scoped: DatabaseConfig = { ...fileConfig.database, schema, maxConnections: 5 };
  const pools: Pool[] = [];
  // The admin pool only issues schema-qualified DDL on one checked-out client.
  const admin = createPool({ ...scoped, maxConnections: 2 }, () => {});
  try {
    const client = await admin.connect();
    try {
      await client.query(`CREATE SCHEMA "${schema}"`);
      await client.query(`SET search_path TO "${schema}"`);
      // Multi-statement candidate DDL via the simple query protocol; the file
      // deliberately contains no client-side parameters.
      // §20.4: the retired DDL mirror is NOT faked with empty SQL — a
      // trusted mirror must be re-derived; tests depending on it report
      // pending rather than fabricate a pass.
      const ddlPath = resolve('docs/verification/P21a-schema.sql');
      let ddl: string;
      try {
        ddl = await readFile(ddlPath, 'utf8');
      } catch {
        throw new Error(
          `P21a DDL mirror PENDING: ${ddlPath} was retired with the engineering docs; re-derive a trusted mirror before this integration can assert`
        );
      }
      await client.query(ddl);
    } finally {
      client.release();
    }
  } catch (error) {
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined);
    await admin.end().catch(() => undefined);
    throw error;
  }
  const pool = createPool(scoped, () => {});
  pools.push(pool);
  return {
    schema,
    pool,
    reopen: async () => {
      const reopened = createPool(scoped, () => {});
      pools.push(reopened);
      return reopened;
    },
    close: async () => {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined);
      for (const opened of pools) await opened.end().catch(() => undefined);
      await admin.end().catch(() => undefined);
    }
  };
}

export interface P21aModelRow {
  id: string;
  types?: readonly string[];
  features?: readonly string[];
  deleted?: boolean;
}

/** Minimal in-schema `models` projection (id/model_types/model_features/
 * deleted) — exactly the columns the tag-usage aggregate reads, mirroring
 * migrations/0006_model_catalog.sql: production HAS this table, so the store
 * joins it unconditionally and mounting it here is mandatory for any test
 * that calls list(); `id` carries the per-row identity the legacy count(*)
 * semantics dedupe on. */
export async function createModelsFixture(
  pool: Pool,
  rows: readonly P21aModelRow[]
): Promise<void> {
  await pool.query(`CREATE TABLE IF NOT EXISTS models (
    id text PRIMARY KEY,
    model_types text[] NOT NULL DEFAULT '{}',
    model_features text[] NOT NULL DEFAULT '{}',
    deleted boolean NOT NULL DEFAULT false
  )`);
  for (const row of rows) {
    await pool.query(
      'INSERT INTO models (id, model_types, model_features, deleted) VALUES ($1, $2, $3, $4)',
      [row.id, [...(row.types ?? [])], [...(row.features ?? [])], row.deleted ?? false]
    );
  }
}

export interface P21aAgentRow {
  id: string;
  tags?: readonly string[];
}

/** Minimal in-schema `agent_catalog` projection (id/tags) — the shape the
 * legacy usage aggregate reads (the legacy table has no deleted column and
 * the legacy fragment filters nothing). This is a TEST FIXTURE for the
 * to_regclass-probed source, not production wiring: E01/agent-platform owns
 * the real relation and has not released it in this repo yet. */
export async function createAgentCatalogFixture(
  pool: Pool,
  rows: readonly P21aAgentRow[]
): Promise<void> {
  await pool.query(`CREATE TABLE IF NOT EXISTS agent_catalog (
    id text PRIMARY KEY,
    tags text[] NOT NULL DEFAULT '{}'
  )`);
  for (const row of rows) {
    await pool.query('INSERT INTO agent_catalog (id, tags) VALUES ($1, $2)', [
      row.id,
      [...(row.tags ?? [])]
    ]);
  }
}
