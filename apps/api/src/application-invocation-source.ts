import type { ApplicationService } from '@keeco/app-store';
import type { AppInvocationCapabilityReference, AppOwner } from '@keeco/contracts';

/** Business owners use the exact host-resolved source of an App-selected call.
 * Human/default access still requires an unambiguous active installation. */
export async function applicationInvocationSource(
  applications: ApplicationService,
  owner: AppOwner,
  key: string,
  operation: string,
  reference?: AppInvocationCapabilityReference,
  exportName?: string
) {
  if (!reference) return applications.admittedCapability(owner, key, operation, exportName);
  const source = await applications.resolveCapability(
    owner,
    reference.installationId,
    reference.revisionId,
    reference.capabilityId
  );
  if (
    !source ||
    source.version.definition.key !== key ||
    reference.kind !== 'invocation' ||
    source.version.id !== reference.versionId ||
    source.installation.controlRevision !== reference.controlRevision ||
    source.binding.componentKey !== reference.componentKey ||
    (exportName !== undefined && source.binding.exportName !== exportName)
  )
    return null;
  const declaration = source.version.definition.capabilities.find(
    (entry) => entry.key === source.capability.key
  );
  if (
    !declaration ||
    declaration.kind === 'discovery' ||
    !declaration.permissionKeys.some((permissionKey) =>
      source.version.definition.permissions.some(
        (permission) => permission.key === permissionKey && permission.operation === operation
      )
    )
  )
    return null;
  return source;
}
