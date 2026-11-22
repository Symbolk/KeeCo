import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { Button, Switch } from '@keeco/components/basic';
import { AppearanceRow } from '@keeco/components/advanced/AppearanceSettings';
import { useCompanionWindow } from './useCompanionWindow';

export function CompanionWindowSettings() {
  const { available, state, error, busy, command, reload } = useCompanionWindow();
  if (!available) return null;
  return (
    <>
      <AppearanceRow title="桌面浮窗">
        <Switch
          aria-label="桌面浮窗"
          checked={state?.enabled ?? false}
          disabled={!state || busy}
          onChange={(enabled) => void command({ action: enabled ? 'show' : 'hide' })}
        />
      </AppearanceRow>
      {error && (
        <StatusNotice as="p" tone="error" role="alert">
          {error}
          <Button type="text" onClick={() => void reload()}>
            重试
          </Button>
        </StatusNotice>
      )}
    </>
  );
}
