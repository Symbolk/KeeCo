import { AsyncLocalStorage } from 'node:async_hooks';
import type { AppStoreInstallations } from '@keeco/plugin-platform/resources';
import type { AppStoreInstallation, AppStorePreparationScope } from '@keeco/contracts';
import { permissionDigest, type CapabilityPermissions } from '@keeco/execution-plane';
import type { SqliteDatabase } from '@keeco/storage';

interface Admission {
  installation: AppStoreInstallation;
  scope: AppStorePreparationScope;
  assertLive?: () => Promise<void>;
}
interface Host {
  admitted(): Promise<Admission | null>;
}

/** Reuse an installed SQL fence in nested resource operations, never a grant decision. */
export function appStoreApplicationPolicy(options: {
  db: Pick<SqliteDatabase, 'withReadConsumerGuard'>;
  installations: Pick<AppStoreInstallations, 'withUseCommitGuard'>;
  permissions: Pick<CapabilityPermissions, 'withApplicationPolicy'>;
  host(): Host | undefined;
  unavailable(): Error;
}): Pick<CapabilityPermissions, 'withApplicationPolicy'> {
  const scopes = new AsyncLocalStorage<{
    active: boolean;
    source: string;
    host: Host;
    assertLive: () => Promise<void>;
  }>();
  return {
    async withApplicationPolicy(source, capability, task) {
      const host = options.host();
      const scope = scopes.getStore();
      if (scope && (!scope.active || scope.host !== host)) throw options.unavailable();
      const invoke = () => options.permissions.withApplicationPolicy(source, capability, task);
      const key = permissionDigest(source);
      if (scope?.source === key) {
        await scope.assertLive();
        const result = await invoke();
        await scope.assertLive();
        return result;
      }
      const admitted = await host?.admitted();
      const guard = options.installations.withUseCommitGuard;
      if (!host || !admitted || !guard) throw options.unavailable();
      return options.db.withReadConsumerGuard(() =>
        guard.call(options.installations, admitted.installation, admitted.scope, async () => {
          // Older hosts without a bound lifetime proof keep full admission on each use.
          if (!admitted.assertLive) return invoke();
          const assertLive = admitted.assertLive;
          const current = {
            active: true,
            source: key,
            host,
            assertLive: async () => {
              if (options.host() !== host) throw options.unavailable();
              await assertLive();
            }
          };
          try {
            return await scopes.run(current, async () => {
              await current.assertLive();
              const result = await invoke();
              await current.assertLive();
              return result;
            });
          } finally {
            current.active = false;
          }
        })
      ) as ReturnType<typeof invoke>;
    }
  };
}
