import type { ApplicationService } from '@keeco/app-store';
import type {
  ApplicationPermissionScope,
  ApplicationInstallationPredicates
} from '@keeco/execution-plane';
import { applicationPolicyCapability } from '@keeco/execution-plane';

/** Binds existing execution declarations to a currently loaded canonical App revision.
 * This supplies installation protection only; the execution plane still owns grants. */
export function applicationPermissionScope(
  applications: ApplicationService,
  key: string,
  destination: string
) {
  // The shared Session Office dispatcher chooses an operation from sealed
  // arguments later. Here we pin its document installation, never grant the
  // chosen operation; the execution plane validates its exact policy separately.
  const scopeOperation = (capability: string) =>
    key === 'keeco.documents' && capability === 'session.office'
      ? 'documents.read'
      : applicationPolicyCapability(capability);
  const current = async (
    ownerId: string,
    capability: string,
    retained?: ApplicationPermissionScope,
    exactPreparation = false
  ): Promise<ApplicationPermissionScope | null> => {
    const owner = { kind: 'local-owner' as const, id: ownerId };
    const admitted = retained
      ? await applications.admittedInstallationCapability(
          owner,
          retained.installationId,
          key,
          scopeOperation(capability)
        )
      : await applications.admittedCapability(owner, key, scopeOperation(capability));
    if (!admitted) return null;
    const scope: ApplicationPermissionScope = {
      ownerId,
      installationId: admitted.installation.id,
      revisionId: admitted.revision.id,
      versionId: admitted.revision.versionId,
      controlRevision: admitted.installation.controlRevision,
      destination
    };
    if (retained) {
      // Executable recovery keeps its existing exact-preparation requirement.
      if (
        exactPreparation &&
        (retained.revisionId !== scope.revisionId ||
          retained.controlRevision !== scope.controlRevision)
      )
        return null;
      // A restart prepares a new runtime revision of the same installed release.
      // Historical declarations keep their original scope; current admission
      // and use predicates still protect every read. Never upgrade an old
      // declaration to a different installation or application version.
      if (
        retained.ownerId !== scope.ownerId ||
        retained.installationId !== scope.installationId ||
        retained.versionId !== scope.versionId ||
        retained.destination !== scope.destination ||
        retained.controlRevision > scope.controlRevision
      )
        return null;
      const original = (
        await applications.installations.revisions(owner, scope.installationId)
      ).find((revision) => revision.id === retained.revisionId);
      if (
        !original ||
        original.installationId !== scope.installationId ||
        original.versionId !== retained.versionId ||
        original.controlRevision !== retained.controlRevision
      )
        return null;
      return { ...retained };
    }
    return scope;
  };
  const predicates: ApplicationInstallationPredicates = async (capability, expected) => {
    const captured = structuredClone(expected);
    const admitted = await applications.admittedInstallationCapability(
      { kind: 'local-owner', id: captured.ownerId },
      captured.installationId,
      key,
      scopeOperation(capability)
    );
    if (
      !admitted ||
      admitted.installation.id !== captured.installationId ||
      admitted.revision.id !== captured.revisionId ||
      admitted.revision.versionId !== captured.versionId ||
      admitted.installation.controlRevision !== captured.controlRevision ||
      destination !== captured.destination
    )
      throw new Error('application_installation_stale');
    return applications.useCommitGuards(admitted);
  };
  return { current, predicates };
}
