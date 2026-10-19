import type { ReactNode } from 'react';
import { Button, Dropdown, type MenuProps } from '@keeco/components/basic';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ChevronDown,
  ListChevronsUpDown,
  Pilcrow,
  Printer
} from 'lucide-react';
import type { DocxBlock } from '../api/office';
import { OfficePendingCommand } from './OfficeToolbarChrome';

type Format = NonNullable<DocxBlock['format']>;
const alignments = [
  ['left', '左对齐', AlignLeft],
  ['center', '居中对齐', AlignCenter],
  ['right', '右对齐', AlignRight],
  ['justify', '两端对齐', AlignJustify]
] as const;

/** Compact overflow contains displaced controls and one row of paragraph actions. */
export function OfficeWordCompactOverflow({
  id,
  selectors,
  font,
  fontMore,
  paragraph,
  format,
  mixed,
  disabled,
  onChange,
  onParagraphSettings
}: {
  id: string;
  selectors?: ReactNode;
  font?: ReactNode;
  fontMore?: ReactNode;
  paragraph?: ReactNode;
  format: Format;
  mixed: { has: (key: keyof Format) => boolean };
  disabled: boolean;
  onChange: (change: Record<string, unknown>) => void;
  onParagraphSettings?: () => void;
}) {
  const AlignmentIcon = alignments.find(([value]) => value === format.align)?.[2] ?? AlignLeft;
  const menu = (items: MenuProps['items'], selectedKeys: string[]): MenuProps => ({
    items,
    selectedKeys,
    selectable: true,
    className: 'office-word-compact-option-menu'
  });
  return (
    <div
      id={id}
      className="office-word-compact-overflow"
      role="group"
      aria-label="更多文档工具"
      onMouseDown={(event) => {
        if ((event.target as HTMLElement).closest('button')) event.preventDefault();
      }}
    >
      {selectors ? <div className="office-word-overflow-selectors">{selectors}</div> : null}
      {font ? (
        <div className="office-word-overflow-row" role="group" aria-label="文字格式">
          {font}
        </div>
      ) : null}
      {fontMore ? (
        <div className="office-word-overflow-row" role="group" aria-label="更多文字格式">
          {fontMore}
        </div>
      ) : null}
      {paragraph ? (
        <div className="office-word-overflow-row" role="group" aria-label="列表和缩进">
          {paragraph}
        </div>
      ) : null}
      <div className="office-word-overflow-row" role="group" aria-label="段落和打印">
        <Dropdown
          trigger={['click']}
          destroyOnHidden
          disabled={disabled}
          menu={menu(
            [
              ...alignments.map(([value, label, Icon]) => ({
                key: value,
                label: (
                  <span aria-label={label} title={label}>
                    <Icon size={15} aria-hidden />
                  </span>
                ),
                onClick: () => onChange({ align: value })
              })),
              {
                key: 'distributed',
                label: (
                  <span aria-label="分散对齐" title="分散对齐 · 此功能暂未接入">
                    <AlignJustify size={15} aria-hidden />
                  </span>
                ),
                disabled: true
              }
            ],
            mixed.has('align') ? [] : [format.align || 'left']
          )}
        >
          <Button type="text" aria-label="对齐" title="对齐" disabled={disabled}>
            <AlignmentIcon size={15} aria-hidden />
            <ChevronDown size={10} aria-hidden />
          </Button>
        </Dropdown>
        <Dropdown
          trigger={['click']}
          destroyOnHidden
          disabled={disabled}
          menu={menu(
            [100, 115, 130, 150, 200, 300].map((value) => ({
              key: String(value),
              label: String(value / 100),
              onClick: () => onChange({ lineSpacingPercent: value })
            })),
            mixed.has('lineSpacingPercent') ? [] : [String(format.lineSpacingPercent || 100)]
          )}
        >
          <Button type="text" aria-label="行距" title="行距" disabled={disabled}>
            <ListChevronsUpDown size={15} aria-hidden />
            <ChevronDown size={10} aria-hidden />
          </Button>
        </Dropdown>
        <Button
          type="text"
          aria-label="段落设置"
          title="段落设置"
          aria-haspopup="dialog"
          disabled={!onParagraphSettings}
          onClick={onParagraphSettings}
        >
          <Pilcrow size={15} aria-hidden />
        </Button>
        <span className="office-word-overflow-print">
          <OfficePendingCommand label="打印" icon={Printer} />
        </span>
      </div>
    </div>
  );
}
