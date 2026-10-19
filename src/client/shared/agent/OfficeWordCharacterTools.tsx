import { Button, Dropdown } from '@keeco/components/basic';
import { Highlighter, Strikethrough, Subscript, Superscript, ChevronDown } from 'lucide-react';
import {
  WORD_HIGHLIGHT_COLORS,
  type WordFormatChange
} from '@keeco/components/advanced/OfficeWordStyle';
import type { DocxBlock } from '../api/office';
import type { ReactNode } from 'react';

type Format = NonNullable<DocxBlock['format']>;
const colorLabels: Record<string, string> = {
  none: '无高亮',
  yellow: '黄色',
  green: '绿色',
  cyan: '青色',
  magenta: '品红色',
  blue: '蓝色',
  red: '红色',
  darkBlue: '深蓝色',
  darkCyan: '深青色',
  darkGreen: '深绿色',
  darkMagenta: '深品红色',
  darkRed: '深红色',
  darkYellow: '深黄色',
  darkGray: '深灰色',
  lightGray: '浅灰色',
  black: '黑色',
  white: '白色'
};

/** Character controls share the same native range command as bold and underline. */
export function OfficeWordCharacterTools({
  format,
  mixed,
  disabled,
  onChange,
  beforeHighlight
}: {
  format: Format;
  mixed: { has: (key: keyof Format) => boolean };
  disabled: boolean;
  onChange: (change: WordFormatChange) => void;
  beforeHighlight?: ReactNode;
}) {
  return (
    <>
      <Button
        type="text"
        aria-label="删除线"
        title="删除线"
        disabled={disabled}
        aria-pressed={mixed.has('strike') ? 'mixed' : Boolean(format.strike)}
        onClick={() => onChange({ strike: !format.strike })}
      >
        <Strikethrough size={14} />
      </Button>
      <Button
        type="text"
        aria-label="下标"
        title="下标"
        disabled={disabled}
        aria-pressed={mixed.has('verticalAlign') ? 'mixed' : format.verticalAlign === 'subscript'}
        onClick={() =>
          onChange({
            verticalAlign: format.verticalAlign === 'subscript' ? 'baseline' : 'subscript'
          })
        }
      >
        <Subscript size={14} />
      </Button>
      <Button
        type="text"
        aria-label="上标"
        title="上标"
        disabled={disabled}
        aria-pressed={mixed.has('verticalAlign') ? 'mixed' : format.verticalAlign === 'superscript'}
        onClick={() =>
          onChange({
            verticalAlign: format.verticalAlign === 'superscript' ? 'baseline' : 'superscript'
          })
        }
      >
        <Superscript size={14} />
      </Button>
      {beforeHighlight}
      <Dropdown
        trigger={['click']}
        destroyOnHidden
        disabled={disabled}
        menu={{
          selectable: true,
          selectedKeys: mixed.has('highlight') ? [] : [format.highlight || 'none'],
          items: Object.entries(colorLabels).map(([key, label]) => ({
            key,
            label: (
              <span className="office-word-highlight-option">
                <span aria-hidden style={{ backgroundColor: WORD_HIGHLIGHT_COLORS[key] }} />
                {label}
              </span>
            )
          })),
          onClick: ({ key }) => onChange({ highlight: key })
        }}
      >
        <Button
          type="text"
          aria-label="文本高亮"
          title={
            mixed.has('highlight')
              ? '文本高亮 · 混合颜色'
              : `文本高亮 · ${colorLabels[format.highlight || 'none'] || '无高亮'}`
          }
          disabled={disabled}
        >
          <Highlighter size={14} />
          <ChevronDown size={10} />
        </Button>
      </Dropdown>
    </>
  );
}
