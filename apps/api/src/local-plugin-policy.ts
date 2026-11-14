import type { CapabilityPermissions } from '@keeco/execution-plane';
import { StandardPluginError } from '@keeco/plugin-platform';
import { SqliteOwnerError } from '@keeco/storage/local';
import type { LocalPluginAuthority } from './local-plugin-authority.js';

/** Enclose resource policy checks in the original Bundle's live contribution. */
export function localPluginPolicy(options: {
  plugin(): LocalPluginAuthority;
  permissions: Pick<CapabilityPermissions, 'withApplicationPolicy'>;
  owner(): Promise<{ tenantId: string; userId: string } | null>;
  unavailable(): Error;
}): Pick<CapabilityPermissions, 'withApplicationPolicy'> {
  return {
    async withApplicationPolicy(source, capability, task) {
      const owner = await options.owner();
      if (!owner || source !== owner.userId) throw options.unavailable();
      const actor = {
        tenantId: owner.tenantId,
        subjectId: owner.userId,
        subjectKind: 'user' as const
      };
      const plugin = options.plugin();
      try {
        const binding = await plugin.resolve(actor).catch((error: unknown) => {
          if (error instanceof SqliteOwnerError) throw options.unavailable();
          throw error;
        });
        if (!binding) throw options.unavailable();
        return await plugin.withCommit(actor, binding, () =>
          options.permissions.withApplicationPolicy(source, capability, task)
        );
      } catch (error) {
        if (
          (error instanceof StandardPluginError && error.code === 'owner_unavailable') ||
          (error instanceof SqliteOwnerError && error.code === 'sqlite_lifecycle_revoked')
        )
          throw options.unavailable();
        // Nested storage guards can fail at the outer Bundle commit boundary.
        // Re-read policy to surface a concurrent denial without replaying the action.
        if (error instanceof Error && error.message === 'sqlite_compare_and_swap_failed')
          await options.permissions.withApplicationPolicy(source, capability, async () => {});
        throw error;
      }
    }
  };
}
