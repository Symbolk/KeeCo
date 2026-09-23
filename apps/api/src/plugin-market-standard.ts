import type { PluginInstallationRecord } from '@keeco/plugin-platform';
import type { StandardControl, StandardRevision } from '@keeco/plugin-platform';
import { digestOf } from './plugin-market-shared.js';

export interface StandardMarketSnapshot {
  installation: PluginInstallationRecord;
  control: StandardControl;
  revision: StandardRevision;
}

export const standardReleaseHandle = (packageId: string): string => `standard:${packageId}`;

export function standardPackageId(handle: string): string | null {
  return /^standard:pp_[0-9a-f-]{36}$/.test(handle) ? handle.slice('standard:'.length) : null;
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
