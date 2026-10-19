import type { ReactNode } from 'react';
import { Button, Dropdown, Tooltip } from '@keeco/components/basic';
import {
  AlignVerticalJustifyEnd,
  ChevronDown,
  Grid2X2,
  Percent,
  Table2,
  ALargeSmall,
  type LucideIcon
} from 'lucide-react';
import { OfficePendingCommand } from './OfficeToolbarChrome';
import { officeSheetMenuLayout } from './officeSheetMenus';

/** Reference order; slots preserve the existing editor's selection-bound commands. */
export function OfficeSheetExtendedTools({
  alignmentAction,
  wrapAction,
  mergeAction,
  numberFormatAction
}: {
  alignmentAction?: ReactNode;
  wrapAction?: ReactNode;
  mergeAction: ReactNode;
  numberFormatAction?: ReactNode;
}) {
  return (
    <div className="office-sheet-extended-tools" role="group" aria-label="表格布局与数字工具">
      <div className="office-sheet-extended-group">
        <OfficePendingCommand label="表格样式" icon={Table2} compact dropdown />
        <OfficePendingCommand label="单元格样式" icon={Grid2X2} compact dropdown />
      </div>
      <div className="office-sheet-extended-group">
        {alignmentAction}
        <PendingOptions
          label="垂直对齐"
          icon={AlignVerticalJustifyEnd}
          options={['顶端对齐', '居中对齐', '底端对齐']}
        />
        <PendingOptions
          label="文字方向"
          icon={ALargeSmall}
          options={[
            '逆时针斜排',
            '顺时针斜排',
            '竖排文字',
            '向上旋转文字',
            '向下旋转文字',
            '更多单元格对齐方式'
          ]}
        />
        {wrapAction}
        {mergeAction}
      </div>
      <div className="office-sheet-extended-group">
        {numberFormatAction}
        <OfficePendingCommand label="百分比样式" icon={Percent} compact />
        <Tooltip title="千位分隔样式 · 此功能暂未接入">
          <span
            className="office-pending-command"
            tabIndex={0}
            aria-label="千位分隔样式 · 此功能暂未接入"
          >
            <Button type="text" size="small" disabled aria-label="千位分隔样式">
              <span className="office-sheet-thousands-symbol" aria-hidden>
                0<sup>00</sup>
              </span>
            </Button>
          </span>
        </Tooltip>
      </div>
    </div>
  );
}

function PendingOptions({
  label,
  icon: Icon,
  options
}: {
  label: string;
  icon: LucideIcon;
  options: string[];
}) {
  return (
    <Dropdown
      trigger={['click']}
      destroyOnHidden
      menu={{
        ...officeSheetMenuLayout,
        items: options.map((option) => ({
          key: option,
          label: option,
          disabled: true,
          title: `${option} · 此功能暂未接入`
        }))
      }}
    >
      <Button type="text" size="small" aria-label={label} title={label}>
        <Icon size={15} aria-hidden />
        <ChevronDown size={10} aria-hidden />
      </Button>
    </Dropdown>
  );
}
