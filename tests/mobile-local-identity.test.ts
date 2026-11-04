import { mobileTestOwnerOptions } from './helpers/mobile-secrets.js';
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
  mobileLocalOwnerMetadata,
  openMobileLocalIdentity
} from '../apps/mobile/host/local-identity.js';
import { MobileSqliteDriver } from '../apps/mobile/host/sqlite-driver.js';
import { NodeSqliteBinding } from './helpers/mobile-sqlite-binding.js';

/**
 * M1 local-owner identity seam (A05 host side).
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

const ttl = {
  ...mobileTestOwnerOptions('mobile-local-identity'),
  sessionTtlMs: 60_000,
  rememberMeTtlMs: 600_000,
  crypto: testCrypto
};

function metadata() {
  return mobileLocalOwnerMetadata({ userAgent: 'keeco-mobile-test' });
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

describe('data: mobile local-owner identity', () => {
  it('bootstraps one local owner and keeps returning the same owner', async () => {
    await withDriver(async ({ driver }) => {
      const store = await openMobileLocalIdentity(driver, ttl);
      const first = await store.bootstrap(metadata());
      expect(first.owner.ownerId).not.toBe('');
      expect(first.owner.tenantId).not.toBe('');

      const second = await store.bootstrap(metadata());
      // Same account, a NEW session: the singleton made a second default
      // structurally impossible.
      expect(second.owner.ownerId).toBe(first.owner.ownerId);
      expect(second.session.id).not.toBe(first.session.id);
      expect(second.owner.tenantId).toBe(first.owner.tenantId);
    });
  });

  it('answers the same owner after a restart of the same owner file', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'keeco-mobile-local-identity-'));
    const path = join(directory, 'keeco.sqlite3');
    try {
      const first = new DatabaseSync(path);
      const firstDriver = await MobileSqliteDriver.open(new NodeSqliteBinding(path, first));
      const firstStore = await openMobileLocalIdentity(firstDriver, ttl);
      const accountId = (await firstStore.bootstrap(metadata())).owner.ownerId;
      await firstDriver.close();

      const second = new DatabaseSync(path);
      const secondDriver = await MobileSqliteDriver.open(new NodeSqliteBinding(path, second));
      const secondStore = await openMobileLocalIdentity(secondDriver, ttl);
      // Reopening re-runs migrations idempotently and reuses the saved default.
      expect((await secondStore.bootstrap(metadata())).owner.ownerId).toBe(accountId);
      await secondDriver.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('refuses session settings that would mean nothing', async () => {
    await withDriver(async ({ driver }) => {
      await expect(openMobileLocalIdentity(driver, { ...ttl, sessionTtlMs: 0 })).rejects.toThrow(
        /local_owner_session_ttl_invalid/u
      );
      await expect(openMobileLocalIdentity(driver, { ...ttl, sessionTtlMs: 1.5 })).rejects.toThrow(
        /local_owner_session_ttl_invalid/u
      );
      // Legacy remember-me settings do not create or govern a local account.
      const store = await openMobileLocalIdentity(driver, { ...ttl, rememberMeTtlMs: 1_000 });
      expect((await store.bootstrap(metadata())).owner.kind).toBe('local-owner');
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
    expect(mobileLocalOwnerMetadata({})).toEqual({ ip: null, userAgent: null });
    expect(mobileLocalOwnerMetadata({ userAgent: 'app/1' })).toEqual({
      ip: null,
      userAgent: 'app/1'
    });
  });

  it('uses the explicit crypto capability for tokens the same bridge can resolve', async () => {
    await withDriver(async ({ driver }) => {
      const store = await openMobileLocalIdentity(driver, ttl);
      const login = await store.bootstrap(metadata());
      // resolve() hashes the presented token with the SAME injected
      // capability: a principal comes back, proving token mint and hash went
      // through the host bridge (a mismatched capability yields null).
      const principal = await store.resolve(login.token);
      expect(principal?.owner.ownerId).toBe(login.owner.ownerId);
      // And a foreign capability that hashes differently cannot resolve it.
      const shifted: IdentityCryptoPort = {
        sha256Hex: (text) => testCrypto.sha256Hex(`${text}!`),
        randomUrlSafeToken: testCrypto.randomUrlSafeToken
      };
      await expect(openMobileLocalIdentity(driver, { ...ttl, crypto: shifted })).rejects.toThrow(
        'local_owner_device_key_invalid'
      );
      expect((await store.resolve(login.token))?.owner.ownerId).toBe(login.owner.ownerId);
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
                s.sql.startsWith('INSERT INTO host_owners(singleton')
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
      await expect(openMobileLocalIdentity(owner, ttl)).rejects.toThrow();
      const accounts = (await driver.query('SELECT count(*) AS n FROM identity_accounts')).rows[0];
      const defaults = (await driver.query('SELECT count(*) AS n FROM host_owners')).rows[0];
      expect(Number(accounts?.['n'])).toBe(0);
      expect(Number(defaults?.['n'])).toBe(0);

      // Recovery: the next attempt bootstraps exactly one default.
      failBootstrap = false;
      const store = await openMobileLocalIdentity(owner, ttl);
      const recovered = await store.bootstrap(metadata());
      expect(recovered.owner.ownerId).not.toBe('');
      const after = (await driver.query('SELECT count(*) AS n FROM host_owners')).rows[0];
      expect(Number(after?.['n'])).toBe(1);
    });
  });

  it('retries a lost singleton race outside the coordination scope without deadlock', async () => {
    await withDriver(async ({ driver }) => {
      // The winner is REAL: the first store bootstraps the actual default on
      // the real isolated driver, so every id below is the owner's own
      // UUIDv7 allocation — no fixture entity ids anywhere.
      const winnerStore = await openMobileLocalIdentity(driver, ttl);
      const winner = await winnerStore.bootstrap(metadata());
      const winnerAccountId = winner.owner.ownerId;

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
              if (staleReadsLeft > 0 && sql.includes('FROM host_owners h JOIN identity_users')) {
                staleReadsLeft -= 1;
                return Promise.resolve({ rows: [], changes: 0 });
              }
              return target.query(sql, params);
            };
          }
          if (property === 'coordinate') {
            return async <T>(key: string, work: () => Promise<T>): Promise<T> => {
              if (held && key === 'host-owner-bootstrap') reenteredWhileHeld = true;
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
      const loser = await loserStore.bootstrap(metadata());
      // The bounded retry read the REAL winner, logged in against it, and
      // never re-acquired the coordination key while still holding it.
      expect(loser.owner.ownerId).toBe(winnerAccountId);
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
      const marker = (await driver.query('SELECT owner_id FROM host_owners WHERE singleton=1'))
        .rows[0];
      expect(String(marker?.['owner_id'])).toBe(winnerAccountId);

      // Concurrent in-process creation stays guarded to the same owner.
      const [a, b] = await Promise.all([
        winnerStore.bootstrap(metadata()),
        loserStore.bootstrap(metadata())
      ]);
      expect(a.owner.ownerId).toBe(winnerAccountId);
      expect(b.owner.ownerId).toBe(winnerAccountId);
    });
  });
});
