import type { CapabilityPermissions } from '@keeco/execution-plane';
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
      const binding = await options.plugin().resolve(actor);
      if (!binding) throw options.unavailable();
      try {
        return await options
          .plugin()
          .withCommit(actor, binding, () =>
            options.permissions.withApplicationPolicy(source, capability, task)
          );
      } catch (error) {
        // Nested storage guards can fail at the outer Bundle commit boundary.
        // Re-read policy to surface a concurrent denial without replaying the action.
        if (error instanceof Error && error.message === 'sqlite_compare_and_swap_failed')
          await options.permissions.withApplicationPolicy(source, capability, async () => {});
        throw error;
      }
    }
  };
}
