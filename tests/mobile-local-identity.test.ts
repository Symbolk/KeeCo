import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

import { SqliteOwnerError, type SqliteDriverPort } from '@keeco/storage/driver';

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
 */

const ttl = { sessionTtlMs: 60_000, rememberMeTtlMs: 600_000 };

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
        openMobileLocalIdentity(driver, { sessionTtlMs: 60_000, rememberMeTtlMs: 1_000 })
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
});
