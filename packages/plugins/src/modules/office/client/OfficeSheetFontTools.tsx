import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button } from '@keeco/components/basic';
import { Bold, ChevronDown, Italic, Strikethrough, Underline } from 'lucide-react';
import type { XlsxCellFormat } from '@keeco/shared/api/types/office';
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
  useInterfaceLanguage();
  return (
    <span className="office-sheet-split-command">
      <Button
        type="text"
        size="small"
        aria-label={interfaceCopy('单元格加粗')}
        title={interfaceCopy('加粗')}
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
            aria-label={interfaceCopy('更多单元格字体格式')}
            title={interfaceCopy('更多字体格式')}
            aria-expanded={open}
          >
            <ChevronDown size={12} aria-hidden />
          </Button>
        )}
      >
        <div
          className="office-sheet-font-options"
          role="group"
          aria-label={interfaceCopy('单元格字体格式')}
        >
          <Button
            type="text"
            size="small"
            aria-label={interfaceCopy('字体选项：加粗')}
            title={interfaceCopy('加粗')}
            aria-pressed={Boolean(format.bold)}
            disabled={disabled}
            onClick={() => onChange({ bold: !format.bold })}
          >
            <Bold size={14} aria-hidden />
          </Button>
          <Button
            type="text"
            size="small"
            aria-label={interfaceCopy('单元格斜体')}
            title={interfaceCopy('倾斜')}
            aria-pressed={Boolean(format.italic)}
            disabled={disabled}
            onClick={() => onChange({ italic: !format.italic })}
          >
            <Italic size={14} aria-hidden />
          </Button>
          <Button
            type="text"
            size="small"
            aria-label={interfaceCopy('单元格下划线')}
            title={interfaceCopy('下划线')}
            aria-pressed={Boolean(format.underline)}
            disabled={disabled}
            onClick={() => onChange({ underline: !format.underline, doubleUnderline: false })}
          >
            <Underline size={14} aria-hidden />
          </Button>
          <Button
            type="text"
            size="small"
            aria-label={interfaceCopy('单元格双下划线')}
            title={interfaceCopy('双下划线')}
            aria-pressed={Boolean(format.doubleUnderline)}
            disabled={disabled}
            onClick={() => onChange({ doubleUnderline: !format.doubleUnderline, underline: false })}
          >
            <span className="office-sheet-thousands-symbol" aria-hidden>
              <u style={{ textDecorationStyle: 'double' }}>U</u>
            </span>
          </Button>
          <Button
            type="text"
            size="small"
            aria-label={interfaceCopy('单元格删除线')}
            title={interfaceCopy('删除线')}
            aria-pressed={Boolean(format.strike)}
            disabled={disabled}
            onClick={() => onChange({ strike: !format.strike })}
          >
            <Strikethrough size={14} aria-hidden />
          </Button>
          <Button
            type="text"
            size="small"
            aria-label={interfaceCopy('单元格上标')}
            title={interfaceCopy('上标')}
            aria-pressed={format.vertAlign === 'superscript'}
            disabled={disabled}
            onClick={() =>
              onChange({
                vertAlign: format.vertAlign === 'superscript' ? 'baseline' : 'superscript'
              })
            }
          >
            <span className="office-sheet-thousands-symbol" aria-hidden>
              x<sup>2</sup>
            </span>
          </Button>
          <Button
            type="text"
            size="small"
            aria-label={interfaceCopy('单元格下标')}
            title={interfaceCopy('下标')}
            aria-pressed={format.vertAlign === 'subscript'}
            disabled={disabled}
            onClick={() =>
              onChange({ vertAlign: format.vertAlign === 'subscript' ? 'baseline' : 'subscript' })
            }
          >
            <span className="office-sheet-thousands-symbol" aria-hidden>
              x<sub>2</sub>
            </span>
          </Button>
        </div>
      </OfficeToolbarPopover>
    </span>
  );
}
