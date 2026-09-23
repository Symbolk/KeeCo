import type {
  PluginInstallationRecord,
  StandardPluginService,
  StandardActor
} from '@keeco/plugin-platform';
import type { StandardControl, StandardRevision } from '@keeco/plugin-platform';
import { isEntityId } from '@keeco/ids';
import { digestOf } from './plugin-market-shared.js';

export interface StandardMarketSnapshot {
  installation: PluginInstallationRecord;
  control: StandardControl;
  revision: StandardRevision;
}

export const standardReleaseHandle = (packageId: string): string => `standard:${packageId}`;

export interface StandardMarketBinding {
  packageId: string;
  digest: string;
}

/** Read-only compatibility for package IDs minted before the UUID v7 transition. */
const isStandardPackageId = (value: string): boolean =>
  isEntityId(value) || /^pp_[0-9a-f-]{36}$/.test(value);

export function standardMarketBinding(release: unknown): StandardMarketBinding | null {
  if (!release || typeof release !== 'object' || Array.isArray(release)) return null;
  const value = (release as Record<string, unknown>)['standardPackage'];
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const binding = value as Record<string, unknown>;
  if (
    typeof binding['packageId'] !== 'string' ||
    !isStandardPackageId(binding['packageId']) ||
    typeof binding['digest'] !== 'string' ||
    !/^sha256:[0-9a-f]{64}$/.test(binding['digest'])
  )
    return null;
  return { packageId: binding['packageId'], digest: binding['digest'] };
}

export function boundStandardRevision(
  release: unknown,
  packageKey: string,
  revisions: StandardRevision[]
): StandardRevision | null {
  const binding = standardMarketBinding(release);
  if (!binding) return null;
  const version = (release as Record<string, unknown>)['version'];
  return (
    revisions.find(
      (revision) =>
        revision.packageId === binding.packageId &&
        revision.digest === binding.digest &&
        revision.packageKey === packageKey &&
        (typeof version !== 'string' || revision.originalVersion === version) &&
        revision.components.length > 0 &&
        revision.components.every((component) => component.kind === 'mcp-server')
    ) ?? null
  );
}

export const standardMarketActor = (actor: {
  tenantId: string;
  userId: string;
}): StandardActor => ({
  tenantId: actor.tenantId,
  subjectId: actor.userId,
  subjectKind: 'user'
});

export async function boundStandardPackage(
  standard: StandardPluginService | null | undefined,
  actor: { tenantId: string; userId: string },
  release: unknown,
  packageKey: string
): Promise<StandardRevision | null> {
  if (!standard || !standardMarketBinding(release)) return null;
  return boundStandardRevision(
    release,
    packageKey,
    await standard.listRevisions(standardMarketActor(actor))
  );
}

export function standardPackageId(handle: string): string | null {
  if (!handle.startsWith('standard:')) return null;
  const packageId = handle.slice('standard:'.length);
  return isStandardPackageId(packageId) ? packageId : null;
}

export function standardControlDigest(snapshot: StandardMarketSnapshot): string {
  return digestOf({
    installationId: snapshot.installation.id,
    controlVersion: snapshot.installation.controlVersion,
    packageId: snapshot.revision.packageId,
    packageDigest: snapshot.revision.digest,
    observedState: snapshot.installation.observedState,
    phase: snapshot.control.phase
  });
}

export function standardMarketPackage(
  snapshot: StandardMarketSnapshot,
  isOwnedReady: (resourceId: string) => boolean
) {
  const { installation, control, revision } = snapshot;
  const manifest = revision.originalManifest;
  const active = installation.desiredState === 'enabled' && installation.observedState === 'active';
  const unsettled = control.phase !== 'idle' || installation.observedState === 'failed';
  const resourcesReady =
    active &&
    revision.components.length > 0 &&
    revision.components.every((component) => {
      const acquisition = control.acquisitions.find(
        (row) => row.componentId === component.id && !row.released && row.resourceId
      );
      return acquisition?.resourceId ? isOwnedReady(acquisition.resourceId) : false;
    });
  const activationStatus =
    active && resourcesReady ? 'active' : active || unsettled ? 'unavailable' : 'inactive';
  const controlDigest = standardControlDigest(snapshot);
  const name = typeof manifest['name'] === 'string' ? manifest['name'] : revision.packageKey;
  const description = typeof manifest['description'] === 'string' ? manifest['description'] : '';
  return {
    installationHandle: installation.id,
    operationHandle: `standard:${installation.id}:${installation.controlVersion}`,
    scope: {
      kind: installation.scopeKind,
      tenantHandle: installation.tenantId,
      ...(installation.scopeKind === 'workspace' && installation.scopeId
        ? { workspaceHandle: installation.scopeId }
        : {}),
      ...(installation.scopeKind === 'user' && installation.scopeId
        ? { userHandle: installation.scopeId }
        : {})
    },
    installationState: installation.observedState,
    pluginKey: revision.packageKey,
    pluginVersion: revision.originalVersion ?? `content:${revision.digest.slice(-12)}`,
    name,
    description,
    displayName: name,
    developer: { name: 'Agent Plugins package' },
    pluginCount: revision.components.length,
    manifest,
    manifestDigest: revision.digest,
    evidence: {
      releaseHandle: standardReleaseHandle(revision.packageId),
      installationControlDigest: controlDigest
    },
    activation: {
      status: activationStatus,
      ...(active || unsettled
        ? {
            leaseHandle: installation.id,
            recordDigest: controlDigest,
            recordedState: installation.observedState
          }
        : {}),
      ...(activationStatus === 'unavailable'
        ? { unavailableReason: active ? 'resource_owner_not_ready' : control.phase }
        : {}),
      plugins: []
    },
    createdBy: '',
    createdAt: installation.createdAt
  };
}
