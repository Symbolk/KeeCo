import { apiCommand, apiGet } from '@keeco/shared/api/client';
import { withPluginDeactivation } from '@keeco/shared/pluginUI/deactivation';

/** The installation fields required to show and change the enable switch. */
export type PluginInstallControl = {
  codeApproved?: boolean;
  installation: {
    id: string;
    observedState: string;
    controlVersion?: number;
  };
  control?: { phase: string };
  revision: {
    digest: string;
    packageKey: string;
    components?: { kind: string }[];
    hostRequirement?: string;
  };
};

export function pluginInstallActive(state: string) {
  return state === 'active' || state === 'partially_active';
}

/** One row per package: the running installation, otherwise the one that can be enabled. */
export function preferredInstall<T extends PluginInstallControl>(rows: T[]): T | undefined {
  const live = rows.filter((row) => row.installation.observedState !== 'tombstoned');
  return (
    live.find((row) => pluginInstallActive(row.installation.observedState)) ??
    live.find((row) => row.installation.observedState === 'installed_disabled') ??
    live[0]
  );
}

export function describeInstall<T extends PluginInstallControl>(
  row: T,
  hostRequirement?: string
): T {
  if (!hostRequirement || row.revision.hostRequirement) return row;
  return { ...row, revision: { ...row.revision, hostRequirement } };
}

export function canTogglePlugin(row: PluginInstallControl) {
  const version = row.installation.controlVersion;
  if (!Number.isInteger(version) || !version || version < 1) return false;
  if (row.control && row.control.phase !== 'idle') return false;
  const active = pluginInstallActive(row.installation.observedState);
  if (active) return true;
  return !row.revision.hostRequirement && row.installation.observedState === 'installed_disabled';
}

export async function loadStandardInstall(id: string) {
  const rows = await apiGet<PluginInstallControl[]>('/api/v1/standard-plugins/installations');
  return rows.find((row) => row.installation.id === id);
}

export async function setPluginEnabled(row: PluginInstallControl, enabled: boolean) {
  const approveCode =
    enabled &&
    !row.codeApproved &&
    (row.revision.components ?? []).some(
      (component) => component.kind === 'bundle-host' || component.kind === 'client-module'
    );
  const digest = /^sha256:[a-f0-9]{64}$/.test(row.revision.digest)
    ? row.revision.digest
    : undefined;
  const change = () =>
    apiCommand(
      `/api/v1/standard-plugins/installations/${row.installation.id}/${enabled ? 'enable' : 'disable'}`,
      {
        expectedControlVersion: row.installation.controlVersion,
        ...(approveCode && digest ? { approvedDigest: digest } : {})
      }
    );
  if (enabled) await change();
  else
    await withPluginDeactivation(
      {
        installationId: row.installation.id,
        packageKey: row.revision.packageKey
      },
      change
    );
}
