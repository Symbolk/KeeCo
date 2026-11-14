import { Tabs, type TabsProps } from 'antd';
import './InlineTabs.css';

/** Content tabs with compact navigation spacing. The Tabs type selects line or card styling. */
export function InlineTabs({ className, ...props }: TabsProps) {
  return <Tabs {...props} className={['keeco-inline-tabs', className].filter(Boolean).join(' ')} />;
}
