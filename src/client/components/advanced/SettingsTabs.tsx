import { Tabs } from '@keeco/components/basic';
import type { TabsProps } from '@keeco/components/basic';
import './SettingsTabs.css';

/**
 * Section switcher for admin settings pages: plain antd line tabs with the
 * same semibold-label treatment as the app marketplace tabs. No extra chrome.
 */
export function SettingsTabs({ className, ...rest }: TabsProps) {
  return (
    <Tabs className={['admin-settings-tabs', className].filter(Boolean).join(' ')} {...rest} />
  );
}
