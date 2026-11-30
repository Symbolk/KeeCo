import { CatalogEnableSwitch } from '@keeco/components/advanced/market/CatalogEnableSwitch';
import {
  canTogglePlugin,
  pluginInstallActive,
  type PluginInstallControl
} from './pluginEnablement';

export { CatalogEnableSwitch };

/** Enable or disable one installed plugin. Installation stays on the capability pages. */
export function PluginEnableSwitch({
  row,
  name,
  busy = false,
  onChange
}: {
  row: PluginInstallControl;
  name: string;
  busy?: boolean;
  onChange?: (enabled: boolean) => void;
}) {
  return (
    <CatalogEnableSwitch
      name={name}
      checked={pluginInstallActive(row.installation.observedState)}
      busy={busy}
      disabled={!canTogglePlugin(row)}
      {...(onChange ? { onChange } : {})}
    />
  );
}
