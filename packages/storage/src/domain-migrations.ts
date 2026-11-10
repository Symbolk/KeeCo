import type { SqliteDriverStatement, SqliteDriverValue } from './driver.js';

/** One numbered migration step a domain applies through the driver. */
export interface DomainMigrationStep {
  readonly version: number;
  readonly statements: readonly SqliteDriverStatement[];
}

/**
 * Structural database view `applyDomainMigrations` runs against. The Node
 * transport (`SqliteDatabase`), a mobile `SqliteDriverPort` host and any
 * domain-local structural mirror (identity's `SqliteOwnerDatabase`) all
 * satisfy it — so a domain's migration entry can route through this helper
 * WITHOUT importing the transport type, keeping the mobile shell's closure
 * free of node:worker_threads (the `./driver` subpath charter).
 */
export interface DomainMigrationDatabase {
  query(
    sql: string,
    params?: readonly SqliteDriverValue[]
  ): Promise<{ rows: Record<string, SqliteDriverValue>[] }>;
  migrate(
    domain: string,
    version: number,
    statements: readonly SqliteDriverStatement[]
  ): Promise<void>;
}

/**
 * A01 ruling 2026-10-18 (five-terminal coordination, A05 static finding):
 * multi-version domain migrations must be RESTART-SAFE — a process that
 * opens an already-migrated owner re-runs its initialize sequence, and a
 * migrate() call with a version BELOW the recorded one trips the driver's
 * no-downgrade guard (`sqlite_domain_schema_newer_than_runtime`), so the
 * old "unconditionally call migrate(v1..vN)" composition was restart-dead.
 * This helper is the fair-scheduler pattern generalized: read the domain's
 * current version first, then hand the driver only the steps it can
 * legally take. The driver contract itself is untouched — the no-downgrade
 * throw, the gap guard and the checksum pinning all stay exactly as they
 * are.
 *
 * Sparse by design (delegations is three stores each owning ONE step of
 * the same domain, initialized in version order at the composition root):
 * steps need not be contiguous and a caller may pass exactly its own
 * steps — the driver's `version !== previous + 1` gap guard still bounds
 * the sequence across calls.
 *
 * Boundary, stated for the record: a step BELOW the current version is
 * skipped without a checksum comparison; the driver verifies checksums on
 * the exact-version no-op path, which the step AT the current version
 * still takes, but rewriting an already-superseded historical step is not
 * detected here — the same boundary fair-scheduler's `if (version < 1)`
 * skip has always had.
 */
export async function applyDomainMigrations(
  database: DomainMigrationDatabase,
  domain: string,
  steps: readonly DomainMigrationStep[]
): Promise<void> {
  const current = Number(
    (await database.query('SELECT version FROM keeco_schema_versions WHERE domain=?', [domain]))
      .rows[0]?.['version'] ?? 0
  );
  const ordered = [...steps].sort((a, b) => a.version - b.version);
  for (const step of ordered) {
    // === current: the driver's own no-op path (with checksum verify).
    // > current: applies (the gap guard still applies). < current:
    // skipped — calling would throw the no-downgrade guard.
    if (step.version >= current) {
      await database.migrate(domain, step.version, [...step.statements]);
    }
  }
}
