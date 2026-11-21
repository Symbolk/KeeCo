import { Switch } from '@keeco/components/basic';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import {
  canTogglePlugin,
  pluginInstallActive,
  type PluginInstallControl
} from './pluginEnablement';

/** The same enable switch used on catalog cards and detail headers. */
export function CatalogEnableSwitch({
  name,
  checked,
  busy = false,
  disabled = false,
  onChange
}: {
  name: string;
  checked: boolean;
  busy?: boolean;
  disabled?: boolean;
  onChange?: (enabled: boolean) => void;
}) {
  return (
    <Switch
      aria-label={copy('启用 {{v0}}', { v0: name })}
      checked={checked}
      loading={busy}
      disabled={!onChange || busy || disabled}
      onChange={(enabled) => onChange?.(enabled)}
    />
  );
}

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
