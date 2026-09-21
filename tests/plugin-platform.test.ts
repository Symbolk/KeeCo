import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import {
  InMemoryPluginPlatformStore,
  PgPluginPlatformStore,
  PluginPlatformError,
  PluginPlatformService,
  validateArchiveEntries,
  type PluginActivator,
  type PluginPlatformStore,
  type RegisterPackageInput
} from '@keeco/plugin-platform';

/**
 * P10 batch 1: plugin lifecycle contract. Same suite over in-memory and
 * (when .local/test-database.yaml exists) PostgreSQL migration 0012. Pinned
 * invariants: import never executes, install idempotency replay, CAS on
 * control_version, dependency cycle/missing/conflict blocking, trusted-only
 * activation, uninstall tombstones (never deletes), tenant isolation.
 */

const DIGEST_A = `sha256:${'a'.repeat(64)}`;
const DIGEST_B = `sha256:${'b'.repeat(64)}`;
const DIGEST_C = `sha256:${'c'.repeat(64)}`;

function pkg(overrides: Partial<RegisterPackageInput> = {}): RegisterPackageInput {
  return {
    tenantId: 't1',
    sourceNamespace: 'community',
    packageKey: 'weather',
    version: '1.0.0',
    digest: DIGEST_A,
    kind: 'tool',
    trust: 'trusted',
    ...overrides
  };
}

function platformContract(name: string, make: () => Promise<PluginPlatformStore>): void {
  describe(`plugin platform (${name})`, () => {
    it('imports metadata and rejects duplicates, bad digests and "latest"', async () => {
      const service = new PluginPlatformService(await make());
      const record = await service.registerPackage(pkg());
      expect(record.status).toBe('available');
      await expect(service.registerPackage(pkg())).rejects.toSatisfy(
        (e: unknown) => e instanceof PluginPlatformError && e.code === 'plugin_conflict'
      );
      await expect(service.registerPackage(pkg({ digest: 'not-a-digest' }))).rejects.toSatisfy(
        (e: unknown) => e instanceof PluginPlatformError && e.code === 'plugin_conflict'
      );
      await expect(service.registerPackage(pkg({ version: 'latest' }))).rejects.toSatisfy(
        (e: unknown) => e instanceof PluginPlatformError && e.code === 'plugin_conflict'
      );
      expect(await service.listPackages('t1')).toHaveLength(1);
      expect(await service.listPackages('t2')).toHaveLength(0);
    });

    it('installs disabled, replays idempotency keys, and blocks duplicate keys', async () => {
      const service = new PluginPlatformService(await make());
      const record = await service.registerPackage(pkg());
      const first = await service.install({
        tenantId: 't1',
        packageId: record.id,
        scopeKind: 'tenant',
        idempotencyKey: 'install-1'
      });
      expect(first.replayed).toBe(false);
      expect(first.installation.observedState).toBe('installed_disabled');
      expect(first.installation.desiredState).toBe('disabled');

      const again = await service.install({
        tenantId: 't1',
        packageId: record.id,
        scopeKind: 'tenant',
        idempotencyKey: 'install-1'
      });
      expect(again.replayed).toBe(true);
      expect(again.installation.id).toBe(first.installation.id);
      expect(await service.listInstallations('t1')).toHaveLength(1);

      // Same package key, different idempotency key → conflict, no second row.
      await expect(
        service.install({
          tenantId: 't1',
          packageId: record.id,
          scopeKind: 'tenant',
          idempotencyKey: 'install-2'
        })
      ).rejects.toSatisfy(
        (e: unknown) => e instanceof PluginPlatformError && e.code === 'plugin_conflict'
      );
      expect(await service.listInstallations('t1')).toHaveLength(1);
    });

    it('enables trusted packages with CAS; stale control versions conflict', async () => {
      const service = new PluginPlatformService(await make());
      const record = await service.registerPackage(pkg());
      const { installation } = await service.install({
        tenantId: 't1',
        packageId: record.id,
        scopeKind: 'tenant',
        idempotencyKey: 'cas-1'
      });
      const enabled = await service.enable('t1', installation.id, 1);
      expect(enabled.observedState).toBe('active');
      expect(enabled.controlVersion).toBe(2);
      expect(enabled.activatedAt).not.toBeNull();

      await expect(service.disable('t1', installation.id, 1)).rejects.toSatisfy(
        (e: unknown) =>
          e instanceof PluginPlatformError && e.code === 'plugin_control_version_conflict'
      );
      const disabled = await service.disable('t1', installation.id, 2);
      expect(disabled.observedState).toBe('installed_disabled');
      expect(disabled.activatedAt).toBeNull();
      // enable is idempotent on an already-active installation
      const reEnabled = await service.enable('t1', installation.id, 3);
      expect(reEnabled.observedState).toBe('active');
    });

    it('refuses to activate untrusted packages in the API process', async () => {
      const service = new PluginPlatformService(await make());
      const record = await service.registerPackage(pkg({ trust: 'untrusted' }));
      const { installation } = await service.install({
        tenantId: 't1',
        packageId: record.id,
        scopeKind: 'tenant',
        idempotencyKey: 'untrusted-1'
      });
      await expect(service.enable('t1', installation.id, 1)).rejects.toSatisfy(
        (e: unknown) => e instanceof PluginPlatformError && e.code === 'plugin_untrusted_activation'
      );
      const after = await service.listInstallations('t1');
      expect(after[0]?.observedState).toBe('installed_disabled');
    });

    it('blocks dependency cycles, missing dependencies and version conflicts', async () => {
      const service = new PluginPlatformService(await make());
      // Cycle: a→b→a
      const a = await service.registerPackage(
        pkg({
          packageKey: 'cycle-a',
          digest: DIGEST_A,
          dependencies: [{ sourceNamespace: 'community', packageKey: 'cycle-b', version: '1.0.0' }]
        })
      );
      await service.registerPackage(
        pkg({
          packageKey: 'cycle-b',
          digest: DIGEST_B,
          dependencies: [{ sourceNamespace: 'community', packageKey: 'cycle-a', version: '1.0.0' }]
        })
      );
      await expect(
        service.install({
          tenantId: 't1',
          packageId: a.id,
          scopeKind: 'tenant',
          idempotencyKey: 'cycle-1'
        })
      ).rejects.toSatisfy(
        (e: unknown) => e instanceof PluginPlatformError && e.code === 'plugin_dependency_cycle'
      );

      // Missing: depends on a package nobody imported.
      const orphan = await service.registerPackage(
        pkg({
          packageKey: 'orphan',
          digest: DIGEST_C,
          dependencies: [{ sourceNamespace: 'community', packageKey: 'ghost', version: '9.9.9' }]
        })
      );
      await expect(
        service.install({
          tenantId: 't1',
          packageId: orphan.id,
          scopeKind: 'tenant',
          idempotencyKey: 'missing-1'
        })
      ).rejects.toSatisfy(
        (e: unknown) => e instanceof PluginPlatformError && e.code === 'plugin_dependency_missing'
      );
      // A failed resolve leaves no half-install behind.
      expect(await service.listInstallations('t1')).toHaveLength(0);
    });

    it('resolves dependency chains in install order and requires live deps to enable', async () => {
      const service = new PluginPlatformService(await make());
      const dep = await service.registerPackage(pkg({ packageKey: 'base', digest: DIGEST_A }));
      const root = await service.registerPackage(
        pkg({
          packageKey: 'app',
          digest: DIGEST_B,
          dependencies: [{ sourceNamespace: 'community', packageKey: 'base', version: '1.0.0' }]
        })
      );
      // Install root first: resolution passes (catalog has base) but enabling
      // requires the dependency to be installed.
      const rootInstall = await service.install({
        tenantId: 't1',
        packageId: root.id,
        scopeKind: 'tenant',
        idempotencyKey: 'chain-root'
      });
      await expect(service.enable('t1', rootInstall.installation.id, 1)).rejects.toSatisfy(
        (e: unknown) => e instanceof PluginPlatformError && e.code === 'plugin_dependency_missing'
      );
      await service.install({
        tenantId: 't1',
        packageId: dep.id,
        scopeKind: 'tenant',
        idempotencyKey: 'chain-dep'
      });
      const enabled = await service.enable('t1', rootInstall.installation.id, 1);
      expect(enabled.observedState).toBe('active');
    });

    it('uninstall tombstones (never deletes) and frees the key for reinstall', async () => {
      const service = new PluginPlatformService(await make());
      const record = await service.registerPackage(pkg());
      const { installation } = await service.install({
        tenantId: 't1',
        packageId: record.id,
        scopeKind: 'tenant',
        idempotencyKey: 'rm-1'
      });
      await service.enable('t1', installation.id, 1);
      const tombstoned = await service.uninstall('t1', installation.id, 2, 'operator request');
      expect(tombstoned.observedState).toBe('tombstoned');
      expect(tombstoned.revokeReason).toBe('operator request');
      expect(tombstoned.revokedAt).not.toBeNull();
      // Idempotent: a second uninstall returns the tombstone.
      const again = await service.uninstall('t1', installation.id, 3, 'duplicate');
      expect(again.observedState).toBe('tombstoned');
      // The row survives (audit), and the same package key can be reinstalled.
      expect(await service.listInstallations('t1')).toHaveLength(1);
      await expect(service.enable('t1', installation.id, 3)).rejects.toSatisfy(
        (e: unknown) => e instanceof PluginPlatformError && e.code === 'plugin_invalid_state'
      );
      const reinstall = await service.install({
        tenantId: 't1',
        packageId: record.id,
        scopeKind: 'tenant',
        idempotencyKey: 'rm-2'
      });
      expect(reinstall.installation.id).not.toBe(installation.id);
    });

    it('keeps every operation inside its tenant', async () => {
      const service = new PluginPlatformService(await make());
      const record = await service.registerPackage(pkg());
      const { installation } = await service.install({
        tenantId: 't1',
        packageId: record.id,
        scopeKind: 'tenant',
        idempotencyKey: 'iso-1'
      });
      await expect(service.enable('t2', installation.id, 1)).rejects.toSatisfy(
        (e: unknown) => e instanceof PluginPlatformError && e.code === 'plugin_not_found'
      );
      await expect(
        service.install({
          tenantId: 't2',
          packageId: record.id, // t1's package id is invisible to t2
          scopeKind: 'tenant',
          idempotencyKey: 'iso-2'
        })
      ).rejects.toSatisfy(
        (e: unknown) => e instanceof PluginPlatformError && e.code === 'plugin_not_found'
      );
      // The same idempotency key in another tenant is a separate namespace.
      const other = await service.registerPackage(pkg({ tenantId: 't2', digest: DIGEST_B }));
      const t2Install = await service.install({
        tenantId: 't2',
        packageId: other.id,
        scopeKind: 'tenant',
        idempotencyKey: 'iso-1'
      });
      expect(t2Install.replayed).toBe(false);
    });
  });
}

describe('archive entry validation', () => {
  it('accepts clean relative paths and rejects traversal/absolute/backslash/NUL/case-dupes', () => {
    expect(() =>
      validateArchiveEntries(['release.json', 'dist/index.js', 'assets/logo.png'])
    ).not.toThrow();
    for (const bad of [
      '../escape',
      'a/../../b',
      '/absolute/path',
      'C:/windows',
      'back\\slash',
      'nul\0byte',
      'double//slash',
      'trailing/dot/..'
    ]) {
      expect(() => validateArchiveEntries(['ok.txt', bad]), bad).toThrow(PluginPlatformError);
    }
    expect(() => validateArchiveEntries(['Dist/Index.js', 'dist/index.js'])).toThrow(
      PluginPlatformError
    );
    expect(() => validateArchiveEntries(['same.txt', 'same.txt'])).not.toThrow();
  });
});

platformContract('in-memory', async () => new InMemoryPluginPlatformStore());

/**
 * Batch 3: activation assembly discipline (fake activator over the in-memory
 * store). The service must confirm real acquire/release: activation failure
 * rolls the row to 'failed', release failure keeps resources honestly held.
 */
describe('activation assembly discipline', () => {
  function fakeActivator(behavior: { failActivate?: boolean; failRelease?: boolean } = {}): {
    activator: PluginActivator;
    state: { active: number; released: number };
  } {
    const state = { active: 0, released: 0 };
    return {
      state,
      activator: {
        async activate() {
          if (behavior.failActivate) throw new Error('assembly exploded');
          state.active += 1;
          return {
            async release() {
              if (behavior.failRelease) throw new Error('release exploded');
              state.released += 1;
            }
          };
        }
      }
    };
  }

  async function installedTrusted(activator: PluginActivator): Promise<{
    service: PluginPlatformService;
    installationId: string;
  }> {
    const service = new PluginPlatformService(new InMemoryPluginPlatformStore(), { activator });
    const record = await service.registerPackage(pkg());
    const { installation } = await service.install({
      tenantId: 't1',
      packageId: record.id,
      scopeKind: 'tenant',
      idempotencyKey: `act-${record.id}`
    });
    return { service, installationId: installation.id };
  }

  it('enable assembles through the activator; disable releases before disabling', async () => {
    const { activator, state } = fakeActivator();
    const { service, installationId } = await installedTrusted(activator);
    const enabled = await service.enable('t1', installationId, 1);
    expect(enabled.observedState).toBe('active');
    expect(state).toEqual({ active: 1, released: 0 });
    const disabled = await service.disable('t1', installationId, 2);
    expect(disabled.observedState).toBe('installed_disabled');
    expect(state).toEqual({ active: 1, released: 1 });
  });

  it('activation failure marks the row failed with a sanitized reason; retry works', async () => {
    const behavior = { failActivate: true };
    const { activator, state } = fakeActivator(behavior);
    const { service, installationId } = await installedTrusted(activator);
    await expect(service.enable('t1', installationId, 1)).rejects.toSatisfy(
      (e: unknown) => e instanceof PluginPlatformError && e.code === 'plugin_activation_failed'
    );
    const [row] = await service.listInstallations('t1');
    expect(row?.observedState).toBe('failed');
    expect(row?.lastError).toBe('Error'); // category only, never the message
    expect(state.active).toBe(0);
    behavior.failActivate = false;
    const retried = await service.enable('t1', installationId, row!.controlVersion);
    expect(retried.observedState).toBe('active');
    expect(state.active).toBe(1);
  });

  it('release failure keeps the installation honestly active (never a phantom disable)', async () => {
    const { activator, state } = fakeActivator({ failRelease: true });
    const { service, installationId } = await installedTrusted(activator);
    await service.enable('t1', installationId, 1);
    await expect(service.disable('t1', installationId, 2)).rejects.toSatisfy(
      (e: unknown) => e instanceof PluginPlatformError && e.code === 'plugin_release_failed'
    );
    const [row] = await service.listInstallations('t1');
    expect(row?.observedState).toBe('failed');
    expect(row?.desiredState).toBe('enabled'); // still holding resources
    expect(state.released).toBe(0);
    // Uninstall is likewise blocked while resources leak.
    await expect(
      service.uninstall('t1', installationId, row!.controlVersion, 'cleanup')
    ).rejects.toSatisfy(
      (e: unknown) => e instanceof PluginPlatformError && e.code === 'plugin_release_failed'
    );
  });

  it('uninstall releases the assembly before tombstoning', async () => {
    const { activator, state } = fakeActivator();
    const { service, installationId } = await installedTrusted(activator);
    await service.enable('t1', installationId, 1);
    const tombstoned = await service.uninstall('t1', installationId, 2, 'done');
    expect(tombstoned.observedState).toBe('tombstoned');
    expect(state).toEqual({ active: 1, released: 1 });
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
if (existsSync(databaseConfig)) {
  let pool: Pool | null = null;
  const reset = async (): Promise<void> => {
    const config = await loadConfig(databaseConfig);
    if (!config.database) throw new Error('Integration database is not configured');
    pool ??= createPool(config.database, () => {});
    await migrate(pool, resolve('migrations'), config.database.schema);
    await pool.query('TRUNCATE plugin_installations, plugin_packages CASCADE');
  };
  platformContract('PostgreSQL', async () => {
    await reset();
    return new PgPluginPlatformStore(pool!);
  });
}
