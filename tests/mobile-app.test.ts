import { mobileTestOwnerOptions } from './helpers/mobile-secrets.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

import { LocalTrustedTarget, type ExecutionTarget, type ModelClient } from '@keeco/agent-runtime';
import { nodeIdentityCrypto } from '@keeco/identity';
import { SqliteOwnerError, type SqliteDriverPort } from '@keeco/storage/driver';

import { openMobileApp, type MobileAppRefusal } from '../apps/mobile/host/app.js';
import { MobileSqliteDriver } from '../apps/mobile/host/sqlite-driver.js';
import type { MobileEnvironment } from '../apps/mobile/src/entry.js';
import type { MobileReadCachePort, MobileShellHost } from '../apps/mobile/src/pwa-shell.js';
import type { SecureStorageBinding } from '../apps/mobile/src/secure-storage.js';
import { NodeSqliteBinding } from './helpers/mobile-sqlite-binding.js';

/**
 * Mobile app assembly (A05 host side, design E/07).
 *
 * `entry.ts` decides the tier, `local-host.ts` opens M1 and `execution.ts`
 * opens M2; this file asserts the seam that composes them:
 *
 * 1. a refused environment (insecure context, unverified native claims, a
 *    tier with a missing capability) returns a typed refusal and opens
 *    NOTHING — the driver handed in stays usable;
 * 2. an accepted M0/M1/M2 host gets exactly its tier's capabilities, with the
 *    queue present only when a sender and probe were supplied;
 * 3. M2 runs an accepted Run through the ONE execution authority and closes
 *    by stopping the pass first;
 * 4. a construction failure part-way (M2 without a model target) closes the
 *    M1 stack and the owner driver — no half-open stack is ever returned.
 *
 * WRITTEN, NOT RUN: development freeze. A05 runs it during unified isolated
 * verification.
 */

const ttl = {
  ...mobileTestOwnerOptions('mobile-app'),
  sessionTtlMs: 60_000,
  rememberMeTtlMs: 600_000
};
const metadata = { ip: null, userAgent: 'keeco-mobile-app-test' };
const scope = { tenantId: 'tenant-mobile', workspaceId: 'ws-mobile' } as const;

const NATIVE: MobileEnvironment['native'] = {
  verified_mobile_runtime: true,
  local_sqlite: true,
  private_files: true,
  os_secure_storage: true,
  offline_pending_queue: true
};

const nativeEnvironment = (
  overrides: Partial<MobileEnvironment> = {},
  native: MobileEnvironment['native'] = NATIVE
): MobileEnvironment => ({
  secureContext: true,
  online: true,
  shell: 'native',
  native,
  ...overrides
});

const pwaEnvironment = (overrides: Partial<MobileEnvironment> = {}): MobileEnvironment => ({
  secureContext: true,
  online: true,
  shell: 'pwa',
  ...overrides
});

function memoryCache(): MobileReadCachePort & { entries: Map<string, unknown> } {
  const entries = new Map<string, { value: unknown; fetchedAt: number }>();
  return {
    entries,
    async read(key) {
      return entries.get(key);
    },
    async write(key, read) {
      entries.set(key, read);
    }
  };
}

function shellHost(environment: MobileEnvironment): MobileShellHost {
  return {
    environment,
    cache: memoryCache(),
    request: async () => ({ ok: true }),
    now: () => 10
  };
}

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

const openDriver = (path: string): SqliteDriverPort =>
  MobileSqliteDriver.open(new NodeSqliteBinding(path, new DatabaseSync(path)));

const failureCode = async (run: () => Promise<unknown>): Promise<string> => {
  try {
    await run();
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    throw error;
  }
  throw new Error('the call resolved; this case must fail');
};

const refused = (result: unknown): MobileAppRefusal => {
  const candidate = result as MobileAppRefusal;
  expect(candidate.ok).toBe(false);
  return candidate;
};

const model = (label: string): ModelClient => ({
  id: `mobile-model-${label}`,
  async generate() {
    return { content: `mobile-${label}-result`, toolCalls: [] };
  }
});

const nonModelTarget: ExecutionTarget = {
  id: 'mobile-no-model',
  kind: 'local-trusted',
  trusted: true,
  canExecute: () => false,
  describeCapability: () => null,
  execute: async () => {
    throw new Error('the non-model target must never be dispatched');
  }
};

async function until(
  predicate: () => Promise<boolean> | boolean,
  timeoutMs = 5_000
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('condition not met before the deadline');
}

describe('data: mobile app assembly', () => {
  it('opens M0 as a read-only surface with no local authority', async () => {
    const app = await openMobileApp({ tier: 'M0', shell: shellHost(pwaEnvironment()) });

    expect(app.ok).toBe(true);
    if (!app.ok || app.tier !== 'M0') throw new Error('expected an M0 app');
    expect(app.capabilities).toMatchObject({
      tier: 'M0',
      entry: 'online-only',
      localPersistentData: false,
      offlineExecution: false,
      queuedWrites: false,
      deviceLocalLedger: false,
      executionTargets: 0
    });
    const read = await app.surface.read('/api/v1/me', (value) => value);
    expect(read).toMatchObject({ ok: true, source: 'network', stale: false });
    await app.close();
  });

  it('refuses a native shell at M0 instead of hiding its claims', async () => {
    const result = await openMobileApp({
      tier: 'M0',
      shell: shellHost(nativeEnvironment())
    });

    const refusal = refused(result);
    expect(refusal.reason).toBe('mobile_native_claims_unverified');
  });

  it('refuses an insecure context before opening anything', async () => {
    const result = await openMobileApp({
      tier: 'M0',
      shell: shellHost(pwaEnvironment({ secureContext: false }))
    });

    const refusal = refused(result);
    expect(refusal.reason).toBe('mobile_insecure_context');
  });

  it('lists the missing capability and leaves the caller’s driver untouched', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'keeco-mobile-app-'));
    const path = join(directory, 'keeco.sqlite3');
    try {
      const driver = openDriver(path);
      const missing: MobileEnvironment['native'] = { ...NATIVE, offline_pending_queue: false };
      const result = await openMobileApp({
        tier: 'M1',
        shell: shellHost(nativeEnvironment({}, missing)),
        driver,
        identity: ttl,
        crypto: nodeIdentityCrypto,
        secureStorage: memoryKeystore()
      });

      const refusal = refused(result);
      expect(refusal.reason).toBe('mobile_tier_requirements_unmet');
      expect(refusal.missing).toContain('offline_pending_queue');
      // The refusal happened before the host took ownership.
      expect((await driver.query('SELECT 1 AS one')).rows).toEqual([{ one: 1 }]);
      await driver.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('opens M1 with its seams and closes the owner driver as one unit', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'keeco-mobile-app-'));
    const path = join(directory, 'keeco.sqlite3');
    try {
      const driver = openDriver(path);
      const app = await openMobileApp({
        tier: 'M1',
        shell: shellHost(nativeEnvironment()),
        driver,
        identity: ttl,
        crypto: nodeIdentityCrypto,
        secureStorage: memoryKeystore(),
        queue: { writer: { send: async () => undefined }, online: () => true }
      });

      expect(app.ok).toBe(true);
      if (!app.ok || app.tier !== 'M1') throw new Error('expected an M1 app');
      expect(app.capabilities).toMatchObject({
        tier: 'M1',
        localPersistentData: true,
        offlineExecution: false,
        queuedWrites: true,
        deviceLocalLedger: false
      });
      expect(app.queue).not.toBeNull();
      const ownerId = (await app.identity.bootstrap(metadata)).owner.ownerId;
      expect(ownerId.length).toBeGreaterThan(0);

      await app.close();
      await app.close();
      const failure: unknown = await driver.query('SELECT 1 AS one').catch((reason) => reason);
      expect(failure).toBeInstanceOf(SqliteOwnerError);
      expect((failure as SqliteOwnerError).code).toBe('sqlite_owner_closed');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('runs an accepted M2 Run through the one execution authority, then closes', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'keeco-mobile-app-'));
    const path = join(directory, 'keeco.sqlite3');
    try {
      const driver = openDriver(path);
      const app = await openMobileApp({
        tier: 'M2',
        shell: shellHost(nativeEnvironment({}, { ...NATIVE, local_execution: true })),
        driver,
        identity: ttl,
        crypto: nodeIdentityCrypto,
        secureStorage: memoryKeystore(),
        ledger: { prepareSessions: async () => undefined },
        execution: {
          authority: 'personal-local',
          scope,
          targets: [new LocalTrustedTarget(model('app'), [], 'mobile-model')],
          autoStart: false
        }
      });

      expect(app.ok).toBe(true);
      if (!app.ok || app.tier !== 'M2') throw new Error('expected an M2 app');
      expect(app.capabilities).toMatchObject({
        tier: 'M2',
        localPersistentData: true,
        offlineExecution: true,
        deviceLocalLedger: true,
        executionTargets: 1
      });
      const submitted = await app.execution.submit({
        idempotencyKey: 'mobile-app-m2',
        prompt: 'hello',
        tools: []
      });
      if (submitted.outcome !== 'created') {
        throw new Error(`expected created, got ${submitted.outcome}`);
      }
      app.execution.kick();
      await until(
        async () => (await app.ledger.store.getRun(submitted.run.id))?.status === 'succeeded'
      );

      await app.close();
      const failure: unknown = await driver.query('SELECT 1 AS one').catch((reason) => reason);
      expect(failure).toBeInstanceOf(SqliteOwnerError);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('fails closed when M2 has no model target: the M1 stack is closed, not returned', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'keeco-mobile-app-'));
    const path = join(directory, 'keeco.sqlite3');
    try {
      const driver = openDriver(path);
      const failure: unknown = await openMobileApp({
        tier: 'M2',
        shell: shellHost(nativeEnvironment({}, { ...NATIVE, local_execution: true })),
        driver,
        identity: ttl,
        crypto: nodeIdentityCrypto,
        secureStorage: memoryKeystore(),
        ledger: { prepareSessions: async () => undefined },
        execution: {
          authority: 'personal-local',
          scope,
          targets: [nonModelTarget],
          autoStart: false
        }
      }).catch((reason) => reason);

      expect(failure).toBeInstanceOf(TypeError);
      expect((failure as Error).message).toContain('mobile_execution_requires_model_target');
      const probe: unknown = await driver.query('SELECT 1 AS one').catch((reason) => reason);
      expect(probe).toBeInstanceOf(SqliteOwnerError);
      expect((probe as SqliteOwnerError).code).toBe('sqlite_owner_closed');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('surfaces a construction failure code without leaving the driver open', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'keeco-mobile-app-'));
    const path = join(directory, 'keeco.sqlite3');
    try {
      const driver = openDriver(path);
      const code = await failureCode(() =>
        openMobileApp({
          tier: 'M1',
          shell: shellHost(nativeEnvironment()),
          driver,
          identity: ttl,
          // An empty object is not the native crypto bridge; the cache refuses it.
          crypto: {} as typeof nodeIdentityCrypto,
          secureStorage: memoryKeystore()
        })
      );
      expect(code).toBe('identity_crypto_shape');
      const probe: unknown = await driver.query('SELECT 1 AS one').catch((reason) => reason);
      expect(probe).toBeInstanceOf(SqliteOwnerError);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
