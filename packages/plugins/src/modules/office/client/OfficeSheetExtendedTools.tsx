import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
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
  verticalAction,
  wrapAction,
  mergeAction,
  tableStyleAction,
  numberFormatAction,
  percentAction,
  thousandsAction,
  textRotationAction,
  cellStyleAction
}: {
  alignmentAction?: ReactNode;
  verticalAction?: ReactNode;
  wrapAction?: ReactNode;
  mergeAction: ReactNode;
  tableStyleAction?: ReactNode;
  numberFormatAction?: ReactNode;
  percentAction?: ReactNode;
  thousandsAction?: ReactNode;
  textRotationAction?: ReactNode;
  cellStyleAction?: ReactNode;
}) {
  useInterfaceLanguage();
  return (
    <div
      className="office-sheet-extended-tools"
      role="group"
      aria-label={interfaceCopy('表格布局与数字工具')}
    >
      <div className="office-sheet-extended-group">
        {tableStyleAction ?? (
          <OfficePendingCommand label={interfaceCopy('表格样式')} icon={Table2} compact dropdown />
        )}
        {cellStyleAction ?? (
          <OfficePendingCommand label={interfaceCopy('单元格样式')} icon={Grid2X2} compact dropdown />
        )}
      </div>
      <div className="office-sheet-extended-group">
        {alignmentAction}
        {verticalAction ?? (
          <PendingOptions
            label={interfaceCopy('垂直对齐')}
            icon={AlignVerticalJustifyEnd}
            options={[
              interfaceCopy('顶端对齐'),
              interfaceCopy('居中对齐'),
              interfaceCopy('底端对齐')
            ]}
          />
        )}
        {textRotationAction ?? (
          <PendingOptions
            label={interfaceCopy('文字方向')}
            icon={ALargeSmall}
            options={[
              interfaceCopy('逆时针斜排'),
              interfaceCopy('顺时针斜排'),
              interfaceCopy('竖排文字'),
              interfaceCopy('向上旋转文字'),
              interfaceCopy('向下旋转文字'),
              interfaceCopy('更多单元格对齐方式')
            ]}
          />
        )}
        {wrapAction}
        {mergeAction}
      </div>
      <div className="office-sheet-extended-group">
        {numberFormatAction}
        {percentAction ?? (
          <OfficePendingCommand label={interfaceCopy('百分比样式')} icon={Percent} compact />
        )}
        {thousandsAction ?? (
          <Tooltip title={interfaceCopy('千位分隔样式 · 此功能暂未接入')}>
            <span
              className="office-pending-command"
              tabIndex={0}
              aria-label={interfaceCopy('千位分隔样式 · 此功能暂未接入')}
            >
              <Button type="text" size="small" disabled aria-label={interfaceCopy('千位分隔样式')}>
                <span className="office-sheet-thousands-symbol" aria-hidden>
                  0<sup>00</sup>
                </span>
              </Button>
            </span>
          </Tooltip>
        )}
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
  useInterfaceLanguage();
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
          title: interfaceCopy('{{v0}} · 此功能暂未接入', { v0: option })
        }))
      }}
    >
      <Button type="text" size="small" aria-label={label} title={label}>
        <Icon size={15} aria-hidden />
        <ChevronDown size={12} aria-hidden />
      </Button>
    </Dropdown>
  );
}
