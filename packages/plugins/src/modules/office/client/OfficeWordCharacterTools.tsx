import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button, Dropdown } from '@keeco/components/basic';
import {
  Highlighter,
  Strikethrough,
  Subscript,
  Superscript,
  ChevronDown,
  Square,
  Sparkles,
  EyeOff
} from 'lucide-react';
import { WORD_HIGHLIGHT_COLORS, type WordFormatChange } from './OfficeWordStyle';
import type { DocxBlock } from '@keeco/shared/api/types/office';
import type { ReactNode } from 'react';

type Format = NonNullable<DocxBlock['format']>;
const colorLabels: Record<string, string> = {
  get none() {
    return interfaceCopy('无高亮');
  },
  get yellow() {
    return interfaceCopy('黄色');
  },
  get green() {
    return interfaceCopy('绿色');
  },
  get cyan() {
    return interfaceCopy('青色');
  },
  get magenta() {
    return interfaceCopy('品红色');
  },
  get blue() {
    return interfaceCopy('蓝色');
  },
  get red() {
    return interfaceCopy('红色');
  },
  get darkBlue() {
    return interfaceCopy('深蓝色');
  },
  get darkCyan() {
    return interfaceCopy('深青色');
  },
  get darkGreen() {
    return interfaceCopy('深绿色');
  },
  get darkMagenta() {
    return interfaceCopy('深品红色');
  },
  get darkRed() {
    return interfaceCopy('深红色');
  },
  get darkYellow() {
    return interfaceCopy('深黄色');
  },
  get darkGray() {
    return interfaceCopy('深灰色');
  },
  get lightGray() {
    return interfaceCopy('浅灰色');
  },
  get black() {
    return interfaceCopy('黑色');
  },
  get white() {
    return interfaceCopy('白色');
  }
};

/** Word character effects toggled from one menu. Emboss and imprint are
 *  mutually exclusive, so picking one clears the other. */
const TEXT_EFFECTS = ['outline', 'shadow', 'emboss', 'imprint'] as const;
const TEXT_EFFECT_LABELS: Record<(typeof TEXT_EFFECTS)[number], string> = {
  outline: '空心字',
  shadow: '阴影字',
  emboss: '阳文',
  imprint: '阴文'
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
  useInterfaceLanguage();
  return (
    <>
      <Button
        type="text"
        aria-label={interfaceCopy('删除线')}
        title={interfaceCopy('删除线')}
        disabled={disabled}
        aria-pressed={mixed.has('strike') ? 'mixed' : Boolean(format.strike)}
        onClick={() => onChange({ strike: !format.strike })}
      >
        <Strikethrough size={14} />
      </Button>
      <Button
        type="text"
        aria-label={interfaceCopy('着重号')}
        title={interfaceCopy('着重号')}
        disabled={disabled}
        aria-pressed={mixed.has('emphasisMark') ? 'mixed' : Boolean(format.emphasisMark)}
        onClick={() => onChange({ emphasisMark: !format.emphasisMark })}
      >
        <span aria-hidden className="office-word-emphasis-glyph">
          文
        </span>
      </Button>
      <Button
        type="text"
        aria-label={interfaceCopy('双删除线')}
        title={interfaceCopy('双删除线')}
        disabled={disabled}
        aria-pressed={mixed.has('doubleStrike') ? 'mixed' : Boolean(format.doubleStrike)}
        onClick={() => onChange({ doubleStrike: !format.doubleStrike })}
      >
        <span aria-hidden className="office-word-double-strike-glyph">
          S
        </span>
      </Button>
      <Button
        type="text"
        aria-label={interfaceCopy('下标')}
        title={interfaceCopy('下标')}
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
        aria-label={interfaceCopy('上标')}
        title={interfaceCopy('上标')}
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
      <Button
        type="text"
        aria-label={interfaceCopy('字符边框')}
        title={interfaceCopy('字符边框')}
        disabled={disabled}
        aria-pressed={mixed.has('characterBorder') ? 'mixed' : Boolean(format.characterBorder)}
        onClick={() => onChange({ characterBorder: !format.characterBorder })}
      >
        <Square size={14} />
      </Button>
      {beforeHighlight}
      <Button
        type="text"
        aria-label={interfaceCopy('字符间距调整')}
        title={interfaceCopy('字符间距调整')}
        disabled={disabled}
        aria-pressed={mixed.has('kerningPt') ? 'mixed' : Boolean(format.kerningPt)}
        onClick={() => onChange({ kerningPt: format.kerningPt ? 0 : 12 })}
      >
        <span aria-hidden className="office-word-kerning-glyph">
          AV
        </span>
      </Button>
      <Dropdown
        trigger={['click']}
        destroyOnHidden
        disabled={disabled}
        menu={{
          selectable: true,
          selectedKeys: TEXT_EFFECTS.filter((key) => Boolean(format[key])),
          items: TEXT_EFFECTS.map((key) => ({
            key,
            label: interfaceCopy(TEXT_EFFECT_LABELS[key])
          })),
          onClick: ({ key }) => {
            const field = key as (typeof TEXT_EFFECTS)[number];
            const next = !format[field];
            const change: WordFormatChange = {};
            change[field] = next;
            // Emboss and imprint read as a raised vs engraved pair; one excludes
            // the other, matching Word's own effect radio group.
            if (next && field === 'emboss') change.imprint = false;
            if (next && field === 'imprint') change.emboss = false;
            onChange(change);
          }
        }}
      >
        <Button
          type="text"
          aria-label={interfaceCopy('文字效果')}
          title={interfaceCopy('文字效果')}
          disabled={disabled}
        >
          <Sparkles size={14} />
          <ChevronDown size={10} />
        </Button>
      </Dropdown>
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
          aria-label={interfaceCopy('文本高亮')}
          title={
            mixed.has('highlight')
              ? interfaceCopy('文本高亮 · 混合颜色')
              : interfaceCopy('文本高亮 · {{v0}}', {
                  v0: colorLabels[format.highlight || 'none'] || interfaceCopy('无高亮')
                })
          }
          disabled={disabled}
        >
          <Highlighter size={14} />
          <ChevronDown size={10} />
        </Button>
      </Dropdown>
      <Button
        type="text"
        aria-label={interfaceCopy('隐藏文字')}
        title={interfaceCopy('隐藏文字')}
        disabled={disabled}
        aria-pressed={mixed.has('hidden') ? 'mixed' : Boolean(format.hidden)}
        onClick={() => onChange({ hidden: !format.hidden })}
      >
        <EyeOff size={14} />
      </Button>
    </>
  );
}
