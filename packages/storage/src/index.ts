import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';
import type { DatabaseConfig } from '@keeco/config';

export {
  acquireRuntimeAdmission,
  assertTrialEntrypoint,
  assertTrialSchema,
  RuntimeAdmissionError
} from './runtime-admission.js';

export function createPool(config: DatabaseConfig, onError: (error?: Error) => void): pg.Pool {
  const pool = new pg.Pool({
    connectionString: config.connectionString,
    max: config.maxConnections,
    // Remote databases (e.g. over a VPN) need room for DNS + TCP + auth when a
    // cold connection is established; 2s timed out against the real target.
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    statement_timeout: 5000,
    application_name: 'keeco',
    // Every table we manage lives in the configured schema, so unqualified SQL
    // never resolves into a co-tenant's tables in a shared database.
    options: `-c search_path=${config.schema}`
  });
  // pg-pool owns the error listener only while a client is idle. It removes
  // that listener while the client is checked out, so a socket failure during
  // a manual transaction rejects the query AND emits an otherwise-unhandled
  // Client `error` event. Keep one listener for the physical client's entire
  // lifetime; the transaction still receives the rejection and releases the
  // now-unqueryable client, while the process remains alive to recover.
  pool.on('connect', (client) => {
    client.on('error', onError);
  });
  pool.on('error', onError);
  return pool;
}

export async function databaseStatus(
  pool: pg.Pool,
  schema: string = 'keeco'
): Promise<'ready' | 'unavailable' | 'migration-required'> {
  try {
    const objects = await pool.query<{ metadata: boolean; ledger: boolean; firstTurn: boolean }>(
      'SELECT to_regclass($1) IS NOT NULL AS metadata, to_regclass($2) IS NOT NULL AS ledger, to_regclass($3) IS NOT NULL AS "firstTurn"',
      [
        `${schema}.keeco_metadata`,
        `${schema}.keeco_schema_migrations`,
        `${schema}.collaboration_initial_requests`
      ]
    );
    if (!objects.rows[0]?.metadata || !objects.rows[0].ledger || !objects.rows[0].firstTurn)
      return 'migration-required';
    // The current collaboration first-turn path writes this table. A schema
    // stopped at 0109 used to report ready despite rejecting every new turn.
    // Later UUID v7 data rewrites are deliberately not required for readiness.
    const required = await pool.query<{ applied: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM ${quoteSchema(schema)}.keeco_schema_migrations WHERE name = $1) AS applied`,
      ['0111_collaboration_initial_request_ids.sql']
    );
    return required.rows[0]?.applied ? 'ready' : 'migration-required';
  } catch {
    return 'unavailable';
  }
}

function quoteSchema(schema: string): string {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(schema)) throw new Error('Invalid database schema name');
  return `"${schema}"`;
}

/**
 * Forward-only migrations, serialized per database and committed as one
 * transaction. Creates the target schema when missing; every object name in
 * the SQL files is unqualified and resolves through the pool's search_path,
 * so a shared database keeps its existing public tables untouched.
 */
export async function migrate(
  pool: pg.Pool,
  directory: string,
  schema: string = 'keeco',
  options: {
    allowUuidV7DataRewrite?: boolean;
    /** P09/0154: physical runtime-identity renames rewrite control rows and break old binaries' SQL — require the explicit cutover flag. */
    allowRuntimeIdentityRename?: boolean;
    throughVersion?: string;
  } = {}
): Promise<string[]> {
  const names = (await readdir(directory))
    .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name))
    .sort();
  if (!names.length) throw new Error('No migration files found');
  if (new Set(names.map((n) => n.slice(0, 4))).size !== names.length)
    throw new Error('Duplicate migration version');
  const migrations = await Promise.all(
    names.map(async (name) => {
      const sql = await readFile(join(directory, name), 'utf8');
      return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') };
    })
  );
  const throughVersion = options.throughVersion;
  if (
    throughVersion !== undefined &&
    (!/^\d{4}$/.test(throughVersion) ||
      !migrations.some(({ name }) => name.startsWith(`${throughVersion}_`)))
  )
    throw new Error('Migration throughVersion must name an existing four-digit version');
  const selected =
    throughVersion === undefined
      ? migrations
      : migrations.filter(({ name }) => name.slice(0, 4) <= throughVersion);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('keeco:migrations'))");
    try {
      await client.query(`CREATE SCHEMA IF NOT EXISTS ${quoteSchema(schema)}`);
    } catch (error) {
      throw new Error(
        `Cannot ensure schema "${schema}" on the target database. When reusing an ` +
          'existing database whose user lacks CREATE privilege, ask its administrator ' +
          `to run CREATE SCHEMA ${quoteSchema(schema)} once. ` +
          `Underlying cause: ${error instanceof Error ? error.message : 'unknown'}`,
        { cause: error }
      );
    }
    await client.query(`CREATE TABLE IF NOT EXISTS keeco_schema_migrations (
      name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const applied = await client.query<{ name: string; checksum: string }>(
      'SELECT name, checksum FROM keeco_schema_migrations ORDER BY name'
    );
    const byName = new Map(migrations.map((m) => [m.name, m]));
    for (const row of applied.rows) {
      if (byName.get(row.name)?.checksum !== row.checksum)
        throw new Error(`Applied migration differs or is missing: ${row.name}`);
    }
    const existing = new Set(applied.rows.map((row) => row.name));
    const lastApplied = applied.rows.at(-1)?.name;
    if (throughVersion !== undefined && lastApplied && lastApplied.slice(0, 4) > throughVersion)
      throw new Error('Migration head is newer than the requested throughVersion');
    // The UUID v7 numeric-PK migrations rewrite existing rows. Never let an
    // ordinary migration invocation do that on an established schema before
    // the all-domain cutover has a verified backup and stopped writers.
    if (
      existing.size > 0 &&
      !options.allowUuidV7DataRewrite &&
      selected.some(
        ({ name }) => (name.startsWith('0113_') || name.startsWith('0114_')) && !existing.has(name)
      )
    ) {
      throw new Error(
        'UUID v7 data rewrite requires an explicit, verified all-domain cutover; ordinary db migrate is blocked'
      );
    }
    // P09/0154 renames the runtime identity columns and rewrites bridged
    // control rows: every still-running old binary fails closed on the missing
    // old names, so the same cutover rule applies — stopped writers, verified
    // backup, explicit flag. Fresh schemas (existing.size === 0) apply freely,
    // which is what every test harness and new deployment does.
    if (
      existing.size > 0 &&
      !options.allowRuntimeIdentityRename &&
      selected.some(({ name }) => name.startsWith('0154_') && !existing.has(name))
    ) {
      throw new Error(
        'Runtime identity rename (0154) requires an explicit cutover with stopped writers and a verified backup; ordinary db migrate is blocked (db migrate --through 0153 applies the safe prefix)'
      );
    }
    const executed: string[] = [];
    for (const migration of selected) {
      if (existing.has(migration.name)) continue;
      if (lastApplied && migration.name < lastApplied)
        throw new Error('Cannot insert a historical migration');
      await client.query(migration.sql);
      await client.query('INSERT INTO keeco_schema_migrations(name, checksum) VALUES ($1, $2)', [
        migration.name,
        migration.checksum
      ]);
      executed.push(migration.name);
    }
    await client.query('COMMIT');
    return executed;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// Object storage plane: the ObjectStore port (byte storage behind a narrow
// key-value surface) with an in-memory store for tests and an S3-compatible
// client (RustFS / Alibaba OSS) over plain fetch + in-repo SigV4 — KeeCo
// adds no SDKs.
export {
  ObjectStoreError,
  InMemoryObjectStore,
  assertStoreKey,
  type ObjectStore
} from './object-store.js';
export {
  S3ObjectStore,
  signRequestV4,
  signingKey,
  uriEncode,
  encodeKeyPath,
  type S3StoreConfig,
  type SigV4Credentials,
  type SigV4Request,
  type SigV4Signature
} from './s3-store.js';
