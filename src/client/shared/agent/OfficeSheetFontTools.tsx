import { Button } from '@keeco/components/basic';
import { Bold, ChevronDown, Italic, Strikethrough, Underline } from 'lucide-react';
import type { XlsxCellFormat } from '../api/office';
import { OfficePendingCommand } from './OfficeToolbarChrome';
import { OfficeToolbarPopover } from './OfficeToolbarPopover';

export function OfficeSheetFontTools({
  format,
  disabled,
  onChange
}: {
  format: XlsxCellFormat;
  disabled: boolean;
  onChange: (change: XlsxCellFormat) => void;
}) {
  return (
    <span className="office-sheet-split-command">
      <Button
        type="text"
        size="small"
        aria-label="单元格加粗"
        title="加粗"
        aria-pressed={Boolean(format.bold)}
        disabled={disabled}
        onClick={() => onChange({ bold: !format.bold })}
      >
        <Bold size={14} aria-hidden />
      </Button>
      <OfficeToolbarPopover
        placement="bottomLeft"
        trigger={(open) => (
          <Button
            type="text"
            size="small"
            className="office-sheet-split-arrow"
            aria-label="更多单元格字体格式"
            title="更多字体格式"
            aria-expanded={open}
          >
            <ChevronDown size={10} aria-hidden />
          </Button>
        )}
      >
        <div className="office-sheet-font-options" role="group" aria-label="单元格字体格式">
          <Button
            type="text"
            size="small"
            aria-label="字体选项：加粗"
            title="加粗"
            aria-pressed={Boolean(format.bold)}
            disabled={disabled}
            onClick={() => onChange({ bold: !format.bold })}
          >
            <Bold size={14} aria-hidden />
          </Button>
          <Button
            type="text"
            size="small"
            aria-label="单元格斜体"
            title="倾斜"
            aria-pressed={Boolean(format.italic)}
            disabled={disabled}
            onClick={() => onChange({ italic: !format.italic })}
          >
            <Italic size={14} aria-hidden />
          </Button>
          <Button
            type="text"
            size="small"
            aria-label="单元格下划线"
            title="下划线"
            aria-pressed={Boolean(format.underline)}
            disabled={disabled}
            onClick={() => onChange({ underline: !format.underline })}
          >
            <Underline size={14} aria-hidden />
          </Button>
          <OfficePendingCommand label="单元格删除线" icon={Strikethrough} compact />
        </div>
      </OfficeToolbarPopover>
    </span>
  );
}
