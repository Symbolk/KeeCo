import { Switch } from '@keeco/components/basic';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import {
  canTogglePlugin,
  pluginInstallActive,
  type PluginInstallControl
} from './pluginEnablement';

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
    <Switch
      aria-label={copy('启用 {{v0}}', { v0: name })}
      checked={pluginInstallActive(row.installation.observedState)}
      loading={busy}
      disabled={!onChange || busy || !canTogglePlugin(row)}
      onChange={(enabled) => onChange?.(enabled)}
    />
  );
}
