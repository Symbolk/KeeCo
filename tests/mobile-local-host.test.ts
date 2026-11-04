import { mobileTestOwnerOptions } from './helpers/mobile-secrets.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

import { IdentityCryptoError, nodeIdentityCrypto, type IdentityCryptoPort } from '@keeco/identity';
import { SqliteOwnerError, type SqliteDriverPort } from '@keeco/storage/driver';

import { openMobileLocalHost } from '../apps/mobile/host/local-host.js';
import { MobileSqliteDriver } from '../apps/mobile/host/sqlite-driver.js';
import type { SecureStorageBinding } from '../apps/mobile/src/secure-storage.js';
import { NodeSqliteBinding } from './helpers/mobile-sqlite-binding.js';

/**
 * M1 local host composition (A05 host side).
 *
 * Asserts only what the composition owns: every seam opens on ONE owner
 * driver, the driver is closed as one unit, a failure part-way through leaves
 * nothing half-open, and the loop survives a restart — the same local default,
 * the same draft, the same queued write. The seams' own suites own their
 * semantics; nothing here re-states them. Sources only — nothing runs during
 * development.
 */

const ttl = {
  ...mobileTestOwnerOptions('mobile-local-host'),
  sessionTtlMs: 60_000,
  rememberMeTtlMs: 600_000
};

function memoryKeystore(): SecureStorageBinding {
  const entries = new Map<string, string>();
  return {
    get: (key) => entries.get(key) ?? null,
    set: (key, value) => {
      entries.set(key, value);
    },
    delete: (key) => {
      entries.delete(key);
    }
  };
}

function openDriver(path: string): SqliteDriverPort {
  return MobileSqliteDriver.open(new NodeSqliteBinding(path, new DatabaseSync(path)));
}

const metadata = { ip: null, userAgent: 'keeco-mobile-host-test' };

describe('data: mobile local host composition', () => {
  it('opens every seam on one driver and closes it as a unit', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'keeco-mobile-local-host-'));
    const path = join(directory, 'keeco.sqlite3');
    try {
      const driver = openDriver(path);
      const host = await openMobileLocalHost({
        driver,
        identity: ttl,
        crypto: nodeIdentityCrypto,
        secureStorage: memoryKeystore(),
        queue: { writer: { send: async () => undefined }, online: () => false }
      });
      expect(host.queue).not.toBeNull();

      await host.close();
      // A second close is the caller being defensive, not an error.
      await host.close();
      const failure: unknown = await driver.query('SELECT 1 AS one').catch((reason) => reason);
      expect(failure).toBeInstanceOf(SqliteOwnerError);
      expect((failure as SqliteOwnerError).code).toBe('sqlite_owner_closed');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('keeps the same default, draft and queued write across a restart', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'keeco-mobile-local-host-'));
    const path = join(directory, 'keeco.sqlite3');
    const keystore = memoryKeystore();
    try {
      const firstDriver = openDriver(path);
      const first = await openMobileLocalHost({
        driver: firstDriver,
        identity: ttl,
        crypto: nodeIdentityCrypto,
        secureStorage: keystore,
        queue: { writer: { send: async () => undefined }, online: () => false }
      });
      const ownerId = (await first.identity.bootstrap(metadata)).owner.ownerId;
      const saved = await first.drafts.save({ target: 'composer', body: '未提交的内容' });
      expect(saved.ok).toBe(true);
      const firstQueue = first.queue;
      if (firstQueue === null) throw new Error('the composition opened no queue');
      const queued = await firstQueue.enqueue({
        id: 'write-1',
        key: 'idempotency-1',
        target: 'notes:1',
        body: '{"title":"a"}'
      });
      expect(queued.ok).toBe(true);
      first.secureStorage.saveDeviceCredential('device-credential-1');
      await first.close();

      const second = await openMobileLocalHost({
        driver: openDriver(path),
        identity: ttl,
        crypto: nodeIdentityCrypto,
        secureStorage: keystore,
        queue: { writer: { send: async () => undefined }, online: () => false }
      });
      expect((await second.identity.bootstrap(metadata)).owner.ownerId).toBe(ownerId);
      expect((await second.drafts.read('composer'))?.body).toBe('未提交的内容');
      const secondQueue = second.queue;
      if (secondQueue === null) throw new Error('the composition opened no queue');
      // The server-facing key survives: a replay after a crash is the same write.
      expect((await secondQueue.list()).map((entry) => entry.key)).toEqual(['idempotency-1']);
      expect(second.secureStorage.loadDeviceCredential()).toBe('device-credential-1');
      await second.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('opens drafts without a sender but never invents a queue', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'keeco-mobile-local-host-'));
    const path = join(directory, 'keeco.sqlite3');
    try {
      const host = await openMobileLocalHost({
        driver: openDriver(path),
        identity: ttl,
        crypto: nodeIdentityCrypto,
        secureStorage: memoryKeystore()
      });
      expect(host.queue).toBeNull();
      expect((await host.drafts.save({ target: 'composer', body: 'a' })).ok).toBe(true);
      await host.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('leaves nothing half-open when a seam refuses to open', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'keeco-mobile-local-host-'));
    const path = join(directory, 'keeco.sqlite3');
    try {
      const driver = openDriver(path);
      // The authorization cache refuses a host with no native crypto bridge.
      const failure: unknown = await openMobileLocalHost({
        driver,
        identity: ttl,
        crypto: {} as IdentityCryptoPort,
        secureStorage: memoryKeystore()
      }).catch((reason) => reason);
      expect(failure).toBeInstanceOf(IdentityCryptoError);
      expect((failure as IdentityCryptoError).code).toBe('identity_crypto_shape');
      // The driver the composition took ownership of is closed, not handed back.
      const probe: unknown = await driver.query('SELECT 1 AS one').catch((reason) => reason);
      expect(probe).toBeInstanceOf(SqliteOwnerError);
      expect((probe as SqliteOwnerError).code).toBe('sqlite_owner_closed');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
