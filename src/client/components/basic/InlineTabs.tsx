import { Tabs, type TabsProps } from 'antd';
import './InlineTabs.css';

/** Content switches with a label-width indicator and no full-width divider. */
export function InlineTabs({ className, ...props }: TabsProps) {
  return <Tabs {...props} className={['keeco-inline-tabs', className].filter(Boolean).join(' ')} />;
}
