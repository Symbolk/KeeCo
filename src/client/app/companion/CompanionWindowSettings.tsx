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
      <AppearanceRow title="本机知伴免打扰" description="暂停本机知伴弹出提醒，任务继续运行。">
        <Switch
          aria-label="本机知伴免打扰"
          checked={state?.quiet ?? false}
          disabled={!state || busy}
          onChange={(value) => void command({ action: 'quiet', value })}
        />
      </AppearanceRow>
      {error && (
        <p role="alert">
          {error}
          <Button type="text" onClick={() => void reload()}>
            重试
          </Button>
        </p>
      )}
    </>
  );
}
