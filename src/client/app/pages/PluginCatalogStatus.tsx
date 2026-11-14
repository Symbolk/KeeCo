import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { pluginStatusLabels } from '../plugins/catalog/statusLabels';

export type CatalogInstallation = {
  installation: { observedState: string };
  revision: { digest: string };
};

export function catalogStatus(rows: CatalogInstallation[], digest: string) {
  if (!rows.length) return 'not-installed';
  const states = new Set(
    rows
      .filter((row) => row.revision.digest === digest)
      .map((row) => row.installation.observedState)
  );
  if (!states.size) return 'other-version';
  if (states.size > 1) return 'mixed';
  return [...states][0]!;
}

export function catalogStatusLabel(state: string) {
  if (state === 'installed_disabled') return copy('已停用');
  if (state === 'other-version') return copy('已安装其他版本');
  if (state === 'mixed') return copy('多个安装状态');
  return pluginStatusLabels[state] ?? copy('待确认');
}

export function PluginCatalogStatus({
  state,
  label
}: {
  state: string;
  label?: string | undefined;
}) {
  return (
    <span className="plugin-catalog-status" data-state={state}>
      {label ?? catalogStatusLabel(state)}
    </span>
  );
}
