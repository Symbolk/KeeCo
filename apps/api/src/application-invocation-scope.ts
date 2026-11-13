import { executionValueDigest, type RunRecord } from '@keeco/agent-runtime';
import type { ApplicationService } from '@keeco/app-store';
import type {
  ApplicationInstallationPredicates,
  ApplicationPermissionScope
} from '@keeco/execution-plane';

/** Declarations use the selected App instance and original dispatch capability.
 * Resolving this scope grants nothing; Run, policy and writer authorities still
 * authorize the call, and the installation owner supplies atomic use guards. */
export function applicationInvocationScope(applications: ApplicationService) {
  const resolve = async (ownerId: string, capability: string, installationId: string) => {
    if (!capability.startsWith('app.')) return null;
    const sources = await applications.resolveCapabilities(
      { kind: 'local-owner', id: ownerId },
      installationId
    );
    return sources.find((source) => `app.${source.capability.id}` === capability) ?? null;
  };
  type Source = NonNullable<Awaited<ReturnType<typeof resolve>>>;
  const scopeOf = (ownerId: string, source: Source): ApplicationPermissionScope => ({
    ownerId,
    installationId: source.installation.id,
    revisionId: source.revision.id,
    versionId: source.version.id,
    controlRevision: source.installation.controlRevision,
    destination: source.version.definition.meta.name
  });
  const current = async (
    run: RunRecord,
    capability: string,
    retained?: ApplicationPermissionScope
  ): Promise<ApplicationPermissionScope | null> => {
    const ownerId = run.binding?.principal.localOwnerAuthentication?.ownerId;
    const tool = run.binding?.tools.find((entry) => entry.capability === capability);
    const reference = tool?.application;
    if (
      !ownerId ||
      !reference ||
      tool.capabilityVersion !== '1' ||
      tool.plugin ||
      tool.connector ||
      tool.workflow ||
      capability !== `app.${reference.capabilityId}`
    )
      return null;
    const source = await resolve(ownerId, capability, reference.installationId);
    if (
      !source ||
      reference.kind !== 'invocation' ||
      reference.versionId !== source.version.id ||
      reference.revisionId !== source.revision.id ||
      reference.controlRevision !== source.installation.controlRevision ||
      reference.componentKey !== source.binding.componentKey ||
      tool.operations.length !== 1 ||
      tool.operations[0] !== source.binding.exportName
    )
      return null;
    const scope = scopeOf(ownerId, source);
    return retained && executionValueDigest(retained) !== executionValueDigest(scope)
      ? null
      : scope;
  };
  const predicates: ApplicationInstallationPredicates = async (capability, expected) => {
    const captured = structuredClone(expected);
    const source = await resolve(captured.ownerId, capability, captured.installationId);
    if (
      !source ||
      executionValueDigest(scopeOf(captured.ownerId, source)) !== executionValueDigest(captured)
    )
      throw new Error('application_installation_stale');
    return applications.useCommitGuards(source);
  };
  return { current, predicates };
}
