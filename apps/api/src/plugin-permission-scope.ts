import { StandardPluginError } from '@keeco/plugin-platform';
import type {
  ApplicationPermissionScope,
  ApplicationInstallationPredicates
} from '@keeco/execution-plane';
import type { LocalPluginAuthority } from './local-plugin-authority.js';
import type { PluginComponentBinding } from '@keeco/contracts';

/** Adapts the Bundle pin to the existing permission declaration ledger.
 * Resource grants and their commit predicates remain owned by that ledger. */
export function pluginPermissionScope(options: {
  destination: string | ((capability: string) => string);
  capabilities: readonly string[];
  permission?(capability: string): string;
  authority(): LocalPluginAuthority;
  owner(): Promise<{ ownerId: string; tenantId: string; userId: string } | null>;
}) {
  const destinationFor = (capability: string) =>
    typeof options.destination === 'function'
      ? options.destination(capability)
      : options.destination;
  const actorFor = async (ownerId: string) => {
    const owner = await options.owner();
    if (!owner || owner.ownerId !== ownerId) throw new Error('plugin_owner_changed');
    return { tenantId: owner.tenantId, subjectId: owner.userId, subjectKind: 'user' as const };
  };
  const originalPin = (
    binding: PluginComponentBinding,
    scope: ApplicationPermissionScope
  ): PluginComponentBinding => ({
    ...binding,
    installationId: scope.installationId,
    resourceId: scope.revisionId,
    packageId: scope.versionId,
    controlVersion: scope.controlRevision
  });
  return {
    async current(
      ownerId: string,
      capability: string,
      retained?: ApplicationPermissionScope,
      exact = false
    ): Promise<ApplicationPermissionScope | null> {
      const destination = destinationFor(capability);
      if (!options.capabilities.includes(options.permission?.(capability) ?? capability))
        return null;
      const actor = await actorFor(ownerId);
      try {
        const binding = await options.authority().resolve(actor, retained?.installationId);
        if (!binding) return null;
        const scope = {
          ownerId,
          installationId: binding.installationId,
          revisionId: binding.resourceId,
          versionId: binding.packageId,
          controlRevision: binding.controlVersion,
          destination
        };
        if (!retained) return scope;
        if (
          retained.ownerId !== ownerId ||
          retained.destination !== destination ||
          (exact &&
            (retained.revisionId !== binding.resourceId ||
              retained.controlRevision !== binding.controlVersion))
        )
          return null;
        await options.authority().resolveHistorical(actor, originalPin(binding, retained));
        return retained;
      } catch (error) {
        if (
          error instanceof StandardPluginError &&
          ['conflict', 'not_found', 'owner_unavailable', 'unauthorized'].includes(error.code)
        )
          return null;
        throw error;
      }
    },
    predicates: (async (capability, scope) => {
      const destination = destinationFor(capability);
      if (!options.capabilities.includes(options.permission?.(capability) ?? capability))
        throw new Error('plugin_capability_unavailable');
      if (scope.destination !== destination) throw new Error('plugin_scope_changed');
      const actor = await actorFor(scope.ownerId);
      const binding = await options.authority().resolve(actor, scope.installationId);
      if (!binding) throw new Error('plugin_scope_unavailable');
      const current = await options
        .authority()
        .resolveHistorical(actor, originalPin(binding, scope));
      return options.authority().guards(actor, current);
    }) satisfies ApplicationInstallationPredicates
  };
}
