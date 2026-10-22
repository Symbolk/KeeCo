import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

import {
  SqliteOwnerError,
  type SqliteDriverPort,
  type SqliteDriverValue
} from '@keeco/storage/driver';
import type { IdentityCryptoPort } from '@keeco/identity/portable';

import {
  localDefaultAccountId,
  mobileLocalDefaultMetadata,
  openMobileLocalIdentity
} from '../apps/mobile/host/local-identity.js';
import { MobileSqliteDriver } from '../apps/mobile/host/sqlite-driver.js';
import { NodeSqliteBinding } from './helpers/mobile-sqlite-binding.js';

/**
 * M1 local-default identity seam (A05 host side).
 *
 * Asserts only what the seam owns: A02's local-default bootstrap runs on the
 * mobile owner driver, a restart over the same file yields the SAME account,
 * and the seam refuses settings that would create a meaningless session.
 * Identity's own suites own the bootstrap's row-level effects; nothing here
 * re-states them. Sources only — nothing runs during development.
 *
 * The seam consumes `@keeco/identity/portable` and REQUIRES explicit crypto
 * (the test harness supplies a Node reference implementation — the seam
 * itself never falls back to Node).
 */

/** Test-only reference capability: same semantics as the Node barrel default. */
const testCrypto: IdentityCryptoPort = {
  sha256Hex(text) {
    return createHash('sha256').update(text, 'utf8').digest('hex');
  },
  randomUrlSafeToken() {
    return randomBytes(32).toString('base64url');
  }
};

const ttl = { sessionTtlMs: 60_000, rememberMeTtlMs: 600_000, crypto: testCrypto };

function metadata() {
  return mobileLocalDefaultMetadata({ userAgent: 'keeco-mobile-test' });
}

async function withDriver(
  work: (context: { readonly driver: SqliteDriverPort; readonly path: string }) => Promise<void>
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-mobile-local-identity-'));
  const path = join(directory, 'keeco.sqlite3');
  const database = new DatabaseSync(path);
  const driver = await MobileSqliteDriver.open(new NodeSqliteBinding(path, database));
  try {
    await work({ driver, path });
  } finally {
    try {
      await driver.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

describe('data: mobile local-default identity', () => {
  it('bootstraps one local default and keeps returning the same account', async () => {
    await withDriver(async ({ driver }) => {
      const store = await openMobileLocalIdentity(driver, ttl);
      const first = await store.localDefault(metadata());
      expect(localDefaultAccountId(first)).not.toBe('');
      expect(first.tenantId).not.toBe('');

      const second = await store.localDefault(metadata());
      // Same account, a NEW session: the singleton made a second default
      // structurally impossible.
      expect(localDefaultAccountId(second)).toBe(localDefaultAccountId(first));
      expect(second.login.principal.session.id).not.toBe(first.login.principal.session.id);
      expect(second.tenantId).toBe(first.tenantId);
    });
  });

  it('answers the same account after a restart of the same owner file', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'keeco-mobile-local-identity-'));
    const path = join(directory, 'keeco.sqlite3');
    try {
      const first = new DatabaseSync(path);
      const firstDriver = await MobileSqliteDriver.open(new NodeSqliteBinding(path, first));
      const firstStore = await openMobileLocalIdentity(firstDriver, ttl);
      const accountId = localDefaultAccountId(await firstStore.localDefault(metadata()));
      await firstDriver.close();

      const second = new DatabaseSync(path);
      const secondDriver = await MobileSqliteDriver.open(new NodeSqliteBinding(path, second));
      const secondStore = await openMobileLocalIdentity(secondDriver, ttl);
      // Reopening re-runs migrations idempotently and reuses the saved default.
      expect(localDefaultAccountId(await secondStore.localDefault(metadata()))).toBe(accountId);
      await secondDriver.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('refuses session settings that would mean nothing', async () => {
    await withDriver(async ({ driver }) => {
      await expect(openMobileLocalIdentity(driver, { ...ttl, sessionTtlMs: 0 })).rejects.toThrow(
        /sessionTtlMs/u
      );
      await expect(openMobileLocalIdentity(driver, { ...ttl, sessionTtlMs: 1.5 })).rejects.toThrow(
        /sessionTtlMs/u
      );
      await expect(
        openMobileLocalIdentity(driver, {
          sessionTtlMs: 60_000,
          rememberMeTtlMs: 1_000,
          crypto: testCrypto
        })
      ).rejects.toThrow(/rememberMeTtlMs/u);
    });
  });

  it('refuses a driver that does not carry the owner port', async () => {
    const failure: unknown = await openMobileLocalIdentity(
      { path: '/tmp/x.sqlite3' } as unknown as SqliteDriverPort,
      ttl
    ).catch((reason: unknown) => reason);
    expect(failure).toBeInstanceOf(SqliteOwnerError);
    expect((failure as SqliteOwnerError).code).toBe('sqlite_driver_shape');
  });

  it('builds metadata without inventing request facts', () => {
    expect(mobileLocalDefaultMetadata({})).toEqual({ ip: null, userAgent: null });
    expect(mobileLocalDefaultMetadata({ deviceKey: 'dk', userAgent: 'app/1' })).toEqual({
      ip: null,
      userAgent: 'app/1',
      deviceKey: 'dk'
    });
  });

  it('uses the explicit crypto capability for tokens the same bridge can resolve', async () => {
    await withDriver(async ({ driver }) => {
      const store = await openMobileLocalIdentity(driver, ttl);
      const { login } = await store.localDefault(metadata());
      // resolve() hashes the presented token with the SAME injected
      // capability: a principal comes back, proving token mint and hash went
      // through the host bridge (a mismatched capability yields null).
      const principal = await store.resolve(login.token);
      expect(principal?.authentication.accountId).toBe(login.principal.authentication.accountId);
      // And a foreign capability that hashes differently cannot resolve it.
      const shifted: IdentityCryptoPort = {
        sha256Hex: (text) => testCrypto.sha256Hex(`${text}!`),
        randomUrlSafeToken: testCrypto.randomUrlSafeToken
      };
      const store2 = await openMobileLocalIdentity(driver, { ...ttl, crypto: shifted });
      expect(await store2.resolve(login.token)).toBeNull();
    });
  });

  it('leaves no partial default when the bootstrap transaction fails mid-batch', async () => {
    await withDriver(async ({ driver }) => {
      let failBootstrap = true;
      const owner: SqliteDriverPort = new Proxy(driver, {
        get(target, property, receiver) {
          if (property === 'transaction') {
            return (statements: readonly { sql: string }[]) => {
              // ONLY the real bootstrap batch inserts the singleton marker;
              // schema migrations (CREATE TABLE / table rebuilds) must pass
              // through untouched.
              const isBootstrap = statements.some((s) =>
                s.sql.startsWith('INSERT INTO identity_local_defaults(singleton')
              );
              if (failBootstrap && isBootstrap) {
                // A failing statement inside the SAME batch: the driver must
                // roll the whole bootstrap back (transaction = one unit).
                return target.transaction([
                  ...statements,
                  { sql: 'INSERT INTO keeco_missing_table(x) VALUES (1)' }
                ]);
              }
              return target.transaction(statements);
            };
          }
          return Reflect.get(target, property, receiver);
        }
      });
      const store = await openMobileLocalIdentity(owner, ttl);
      await expect(store.localDefault(metadata())).rejects.toThrow();
      const accounts = (await driver.query('SELECT count(*) AS n FROM identity_accounts')).rows[0];
      const defaults = (
        await driver.query('SELECT count(*) AS n FROM identity_local_defaults')
      ).rows[0];
      expect(Number(accounts?.['n'])).toBe(0);
      expect(Number(defaults?.['n'])).toBe(0);

      // Recovery: the next attempt bootstraps exactly one default.
      failBootstrap = false;
      const recovered = await store.localDefault(metadata());
      expect(localDefaultAccountId(recovered)).not.toBe('');
      const after = (
        await driver.query('SELECT count(*) AS n FROM identity_local_defaults')
      ).rows[0];
      expect(Number(after?.['n'])).toBe(1);
    });
  });

  it('retries a lost singleton race outside the coordination scope without deadlock', async () => {
    await withDriver(async ({ driver }) => {
      // The winner is REAL: the first store bootstraps the actual default on
      // the real isolated driver, so every id below is the owner's own
      // UUIDv7 allocation — no fixture entity ids anywhere.
      const winnerStore = await openMobileLocalIdentity(driver, ttl);
      const winner = await winnerStore.localDefault(metadata());
      const winnerAccountId = localDefaultAccountId(winner);

      // The loser sees ONE stale singleton read (exactly the cross-process
      // race the retry exists for): its first localDefault misses the saved
      // marker, runs its real bootstrap batch against real SQLite, and loses
      // on the genuine UNIQUE constraint — the whole batch rolls back. A
      // non-reentrant coordination guard rides along so the SAME call proves
      // the bounded retry runs outside the first scope (the pre-fix
      // recursive retry re-entered the held mutex and deadlocked).
      let staleReadsLeft = 1;
      let held = false;
      let reenteredWhileHeld = false;
      const owner: SqliteDriverPort = new Proxy(driver, {
        get(target, property, receiver) {
          if (property === 'query') {
            return (sql: string, params?: readonly SqliteDriverValue[]) => {
              if (
                staleReadsLeft > 0 &&
                sql === 'SELECT account_id FROM identity_local_defaults WHERE singleton=1'
              ) {
                staleReadsLeft -= 1;
                return Promise.resolve({ rows: [], changes: 0 });
              }
              return target.query(sql, params);
            };
          }
          if (property === 'coordinate') {
            return async <T>(key: string, work: () => Promise<T>): Promise<T> => {
              if (held && key === 'identity-local-default') reenteredWhileHeld = true;
              held = true;
              try {
                return await target.coordinate(key, work);
              } finally {
                held = false;
              }
            };
          }
          return Reflect.get(target, property, receiver);
        }
      });
      const loserStore = await openMobileLocalIdentity(owner, ttl);
      const loser = await loserStore.localDefault(metadata());
      // The bounded retry read the REAL winner, logged in against it, and
      // never re-acquired the coordination key while still holding it.
      expect(localDefaultAccountId(loser)).toBe(winnerAccountId);
      expect(staleReadsLeft).toBe(0);
      expect(reenteredWhileHeld).toBe(false);

      // The loser's rolled-back bootstrap left no orphan rows: exactly the
      // winner's account/credential/user exist, one singleton marker.
      const accounts = await driver.query(
        'SELECT count(*) AS n FROM identity_accounts WHERE id<>?',
        [winnerAccountId]
      );
      expect(Number(accounts.rows[0]?.['n'])).toBe(0);
      const credentials = await driver.query(
        'SELECT count(*) AS n FROM identity_account_credentials WHERE account_id<>?',
        [winnerAccountId]
      );
      expect(Number(credentials.rows[0]?.['n'])).toBe(0);
      const marker = (
        await driver.query('SELECT account_id FROM identity_local_defaults WHERE singleton=1')
      ).rows[0];
      expect(String(marker?.['account_id'])).toBe(winnerAccountId);

      // Concurrent in-process creation stays guarded to the same default.
      const [a, b] = await Promise.all([
        winnerStore.localDefault(metadata()),
        loserStore.localDefault(metadata())
      ]);
      expect(localDefaultAccountId(a)).toBe(winnerAccountId);
      expect(localDefaultAccountId(b)).toBe(winnerAccountId);
    });
  });
});
