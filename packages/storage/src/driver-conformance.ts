import { SqliteOwnerError } from './sqlite-errors.js';
import type { SqliteDriverPort, SqliteDriverStatement } from './driver.js';

/**
 * Host-run conformance suite for the portable SQLite driver port (E 批 /
 * EC-07): the checks encode the OWNER INVARIANTS every domain adapter relies
 * on (batch atomicity, coordinate-is-a-mutex, migrate bookkeeping, close
 * drainage, taxonomy codes), so a mobile/restricted-device host proves its
 * native bridge equivalent to the Node transport by running these against
 * its own driver factory — on its own runtime, no Node required to import
 * this module (hosts map checks to their test runner; vitest usage below).
 *
 * Every check is independent: it uses its own table/domain name and leaves
 * no state another check reads. One driver handle per check is the intended
 * cadence:
 *
 * ```ts
 * import { sqliteDriverConformanceChecks } from '@keeco/storage';
 * const openDriver = async () => buildHandleOverHostSqlite();
 * for (const check of sqliteDriverConformanceChecks()) {
 *   it(check.name, async () => {
 *     const handle = await openDriver();
 *     try { await check.run(handle.driver); } finally { await handle.cleanup(); }
 *   });
 * }
 * ```
 */

export interface SqliteDriverHandle {
  driver: SqliteDriverPort;
  /** Removes the database file/environment; must tolerate an already-closed driver. */
  cleanup(): Promise<void>;
}

export type SqliteDriverFactory = () => Promise<SqliteDriverHandle>;

export interface SqliteDriverConformanceCheck {
  readonly group: string;
  readonly name: string;
  run(driver: SqliteDriverPort): Promise<void>;
}

function expectErrorCode(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  if (typeof code !== 'string') {
    throw new Error(
      `driver rejected without a taxonomy code (got: ${
        error instanceof Error ? error.message : String(error)
      })`
    );
  }
  return code;
}

async function rejects(work: () => Promise<unknown>, code?: string): Promise<string> {
  let caught: unknown;
  try {
    await work();
  } catch (error) {
    caught = error;
  }
  if (caught === undefined) throw new Error(`driver resolved where a typed rejection was required`);
  const actual = expectErrorCode(caught);
  if (code && actual !== code) {
    throw new Error(`expected code ${code}, driver rejected with ${actual}`);
  }
  return actual;
}

const table = (name: string): SqliteDriverStatement => ({
  sql: `CREATE TABLE ${name}(id TEXT PRIMARY KEY, n INTEGER, blob BLOB)`
});

export function sqliteDriverConformanceChecks(): SqliteDriverConformanceCheck[] {
  return [
    {
      group: 'basics',
      name: 'round-trips every value kind (string/number/null/blob)',
      async run(driver) {
        const payload = new Uint8Array([1, 2, 3, 250, 0, 128]);
        await driver.transaction([
          table('conf_values'),
          {
            sql: "INSERT INTO conf_values(id,n,blob) VALUES ('ünïcode',9007199254740991,?)",
            params: [payload]
          }
        ]);
        const row = (
          await driver.query('SELECT id,n,blob FROM conf_values WHERE id=?', ['ünïcode'])
        ).rows[0];
        if (row?.['id'] !== 'ünïcode' || row?.['n'] !== 9007199254740991) {
          throw new Error(`scalar round-trip damaged: ${JSON.stringify(row)}`);
        }
        const blob = row?.['blob'];
        if (
          !(blob instanceof Uint8Array) ||
          blob.length !== payload.length ||
          blob.some((byte, index) => byte !== payload[index])
        ) {
          throw new Error('blob round-trip damaged');
        }
        await driver.transaction([
          { sql: "INSERT INTO conf_values(id,n,blob) VALUES ('nullrow',NULL,NULL)" }
        ]);
        const nullRow = (await driver.query("SELECT n,blob FROM conf_values WHERE id='nullrow'"))
          .rows[0];
        if (nullRow?.['n'] !== null || nullRow?.['blob'] !== null) {
          throw new Error('null round-trip damaged');
        }
      }
    },
    {
      group: 'basics',
      name: 'binds repeated placeholders positionally',
      async run(driver) {
        await driver.transaction([table('conf_bind')]);
        await driver.query('INSERT INTO conf_bind(id,n) VALUES (?,?)', ['same', 7]);
        const rows = (
          await driver.query('SELECT count(*) AS n FROM conf_bind WHERE id=? OR id=?', [
            'same',
            'missing'
          ])
        ).rows;
        if (rows[0]?.['n'] !== 1) throw new Error('repeated placeholder binding damaged');
      }
    },
    {
      group: 'transactions',
      name: 'commits a multi-statement batch atomically visible',
      async run(driver) {
        await driver.transaction([
          table('conf_commit'),
          { sql: "INSERT INTO conf_commit(id,n) VALUES ('a',1)" },
          { sql: "INSERT INTO conf_commit(id,n) VALUES ('b',2)" }
        ]);
        const count = (await driver.query('SELECT count(*) AS n FROM conf_commit')).rows[0]?.['n'];
        if (count !== 2) throw new Error(`expected 2 committed rows, saw ${count}`);
      }
    },
    {
      group: 'transactions',
      name: 'rolls back the whole batch on mid-batch failure and stays typed',
      async run(driver) {
        const code = await rejects(() =>
          driver.transaction([
            table('conf_rollback'),
            { sql: "INSERT INTO conf_rollback(id,n) VALUES ('a',1)" },
            { sql: 'INSERT INTO conf_rollback(id,n) VALUES (this is not sql' }
          ])
        );
        if (code === 'sqlite_owner_closed')
          throw new Error('misclassified failure as closed owner');
        const after = (
          await driver.query("SELECT count(*) AS n FROM sqlite_master WHERE name='conf_rollback'")
        ).rows[0]?.['n'];
        if (after !== 0) throw new Error('failed batch left committed statements behind');
      }
    },
    {
      group: 'transactions',
      name: 'enforces expectRows guards as typed batch failures',
      async run(driver) {
        await rejects(
          () =>
            driver.transaction([
              table('conf_guard'),
              { sql: "INSERT INTO conf_guard(id,n) VALUES ('a',1)", expectRows: 2 }
            ]),
          'sqlite_compare_and_swap_failed'
        );
        const after = (
          await driver.query("SELECT count(*) AS n FROM sqlite_master WHERE name='conf_guard'")
        ).rows[0]?.['n'];
        if (after !== 0) throw new Error('guard failure did not roll the batch back');
      }
    },
    {
      group: 'coordination',
      name: 'serializes work under one coordinate key with no overlap',
      async run(driver) {
        await driver.transaction([table('conf_coord')]);
        let inside = 0;
        let overlapped = false;
        const worker = async (id: string): Promise<void> => {
          await driver.coordinate('conf-coordination', async () => {
            inside += 1;
            if (inside !== 1) overlapped = true;
            await driver.transaction([
              { sql: 'INSERT INTO conf_coord(id,n) VALUES (?,?)', params: [id, inside] }
            ]);
            inside -= 1;
          });
        };
        await Promise.all([worker('w1'), worker('w2'), worker('w3')]);
        if (overlapped) throw new Error('coordinate key allowed overlapping work');
        const count = (await driver.query('SELECT count(*) AS n FROM conf_coord')).rows[0]?.['n'];
        if (count !== 3) throw new Error(`expected 3 coordinated rows, saw ${count}`);
      }
    },
    {
      group: 'coordination',
      name: 'coordinate is a mutex, not a transaction',
      async run(driver) {
        await driver.transaction([table('conf_mutex')]);
        await rejects(() =>
          driver.coordinate('conf-mutex', async () => {
            await driver.transaction([{ sql: "INSERT INTO conf_mutex(id,n) VALUES ('kept',1)" }]);
            throw new SqliteOwnerError('sqlite_query_failed', 'post-commit work failed');
          })
        );
        const kept = (await driver.query("SELECT count(*) AS n FROM conf_mutex WHERE id='kept'"))
          .rows[0]?.['n'];
        if (kept !== 1) {
          throw new Error('coordinate rolled back committed work — it must not be a transaction');
        }
      }
    },
    {
      group: 'migrations',
      name: 'applies a domain version and is idempotent on re-run',
      async run(driver) {
        const statements = [table('conf_mig_v1')];
        await driver.migrate('conf_migrations', 1, statements);
        await driver.migrate('conf_migrations', 1, statements);
        const version = (
          await driver.query(
            "SELECT version FROM keeco_schema_versions WHERE domain='conf_migrations'"
          )
        ).rows[0]?.['version'];
        if (version !== 1) throw new Error(`expected recorded version 1, saw ${version}`);
      }
    },
    {
      group: 'migrations',
      name: 'refuses same version with different statements (checksum)',
      async run(driver) {
        await driver.migrate('conf_checksum', 1, [table('conf_checksum_t')]);
        await rejects(
          () =>
            driver.migrate('conf_checksum', 1, [
              table('conf_checksum_t'),
              { sql: 'CREATE INDEX conf_checksum_i ON conf_checksum_t(n)' }
            ]),
          'sqlite_migration_checksum_mismatch'
        );
      }
    },
    {
      group: 'migrations',
      name: 'refuses version gaps',
      async run(driver) {
        await rejects(
          () => driver.migrate('conf_gap', 2, [table('conf_gap_t')]),
          'sqlite_domain_migration_gap'
        );
      }
    },
    {
      group: 'migrations',
      name: 'refuses migrating a newer domain back down',
      async run(driver) {
        await driver.migrate('conf_newer', 1, [table('conf_newer_t')]);
        await driver.migrate('conf_newer', 2, [
          { sql: 'CREATE INDEX conf_newer_i ON conf_newer_t(n)' }
        ]);
        await rejects(
          () => driver.migrate('conf_newer', 1, [table('conf_newer_t')]),
          'sqlite_domain_schema_newer_than_runtime'
        );
      }
    },
    {
      group: 'lifecycle',
      name: 'close drains barriers, then every method refuses typed',
      async run(driver) {
        let drained = false;
        driver.beforeClose(async () => {
          await Promise.resolve();
          drained = true;
        });
        await driver.close();
        if (!drained) throw new Error('close resolved without draining the barrier');
        await driver.close(); // idempotent
        await rejects(() => driver.query('SELECT 1 AS n'), 'sqlite_owner_closed');
        await rejects(() => driver.transaction([{ sql: 'SELECT 1 AS n' }]), 'sqlite_owner_closed');
      }
    },
    {
      group: 'lifecycle',
      name: 'a failing barrier rejects close and leaves the driver usable',
      async run(driver) {
        const remove = driver.beforeClose(async () => {
          throw new Error('dependent not drained');
        });
        await rejects(() => driver.close(), 'sqlite_dependents_not_drained');
        const alive = (await driver.query('SELECT 41+1 AS n')).rows[0]?.['n'];
        if (alive !== 42) throw new Error('driver unusable after a failed close');
        remove(); // the remover must drop the barrier so close converges
        await driver.close();
      }
    }
  ];
}
