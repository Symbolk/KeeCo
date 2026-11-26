import type { CSSProperties } from 'react';
import type { DocxBlock, UnderlineStyle } from '@keeco/shared/api/types/office';
type TextFormat = NonNullable<DocxBlock['format']>;

/** Normalize a run underline value to a line style, or undefined when there is
 *  none. `true` is the legacy single alias and `false`/absent means no
 *  underline. */
export function underlineStyle(
  value: boolean | UnderlineStyle | undefined
): UnderlineStyle | undefined {
  if (value === true) return 'single';
  if (!value) return undefined;
  return value;
}

/** Map an OOXML underline style to the closest CSS `text-decoration-style`.
 *  CSS has no dash-dot or thick line styles, so those are approximated; the
 *  stored OOXML value stays exact. */
export function underlineCssStyle(
  style: UnderlineStyle
): 'solid' | 'double' | 'dotted' | 'dashed' | 'wavy' {
  switch (style) {
    case 'double':
      return 'double';
    case 'dotted':
    case 'dotDotDash':
      return 'dotted';
    case 'dashed':
    case 'dotDash':
      return 'dashed';
    case 'wave':
      return 'wavy';
    default:
      return 'solid';
  }
}
export type WordFormatChange = TextFormat & {
  start?: number;
  count?: number;
  clearFormatting?: true;
};
const CHARACTER_FIELDS = [
  'bold',
  'italic',
  'underline',
  'strike',
  'highlight',
  'shading',
  'verticalAlign',
  'fontSizePt',
  'fontEa',
  'fontLatin',
  'textColor',
  'characterScale',
  'charSpacingPt'
] as const;
export function applyWordFormatChange(
  current: TextFormat,
  change: WordFormatChange,
  base: TextFormat
) {
  if (change.clearFormatting) {
    for (const key of CHARACTER_FIELDS) delete current[key];
    for (const key of CHARACTER_FIELDS)
      if (base[key] !== undefined) Object.assign(current, { [key]: base[key] });
  }
  const { start: _start, count: _count, clearFormatting: _clear, ...style } = change;
  Object.assign(current, style);
  // `textColor: 'none'` restores `base.textColor`; `shading: 'none'` stays
  // explicit so it overrides any inherited `base.shading` as transparent.
  if (style.textColor === 'none') {
    if (base.textColor !== undefined) current.textColor = base.textColor;
    else delete current.textColor;
  }
}
const EAST_ASIAN_FONT_FALLBACKS: Record<string, string[]> = {
  宋体: ['Songti SC', 'SimSun'],
  黑体: ['Heiti SC', 'SimHei'],
  楷体: ['Kaiti SC', 'KaiTi'],
  仿宋: ['FangSong', 'STFangsong'],
  微软雅黑: ['Microsoft YaHei', 'PingFang SC']
};
export function wordFontFamily(format: TextFormat): string {
  const latin = format.fontLatin ? [format.fontLatin] : ['Calibri', 'Arial'];
  const eastAsian = format.fontEa
    ? (EAST_ASIAN_FONT_FALLBACKS[format.fontEa] ?? [format.fontEa])
    : ['Songti SC', 'SimSun'];
  return [...latin, ...eastAsian].map((font) => JSON.stringify(font)).join(', ') + ', serif';
}
/** A stored zero is an explicit paragraph setting, not a request for UI defaults. */
export function wordParagraphStyle(format: TextFormat): CSSProperties {
  return {
    textAlign: format.align === 'distribute' ? 'justify' : format.align,
    textAlignLast: format.align === 'distribute' ? 'justify' : undefined,
    textJustify: format.align === 'distribute' ? 'inter-character' : undefined,
    lineHeight:
      format.lineSpacingPercent === undefined ? undefined : format.lineSpacingPercent / 100,
    textIndent: format.firstLineChars === undefined ? undefined : `${format.firstLineChars}em`,
    paddingLeft: format.leftChars === undefined ? undefined : `${format.leftChars}em`,
    marginTop: format.spaceBeforePt === undefined ? undefined : `${format.spaceBeforePt}pt`,
    marginBottom: format.spaceAfterPt === undefined ? undefined : `${format.spaceAfterPt}pt`
  };
}
export const WORD_HIGHLIGHT_COLORS: Record<string, string> = {
  none: 'transparent',
  black: '#000000',
  blue: '#0000ff',
  cyan: '#00ffff',
  green: '#00ff00',
  magenta: '#ff00ff',
  red: '#ff0000',
  yellow: '#ffff00',
  white: '#ffffff',
  darkBlue: '#000080',
  darkCyan: '#008080',
  darkGreen: '#008000',
  darkMagenta: '#800080',
  darkRed: '#800000',
  darkYellow: '#808000',
  darkGray: '#808080',
  lightGray: '#c0c0c0'
};
export function wordTextStyle(format: TextFormat): CSSProperties {
  const script = format.verticalAlign === 'superscript' || format.verticalAlign === 'subscript';
  const underline = underlineStyle(format.underline);
  return {
    fontSize: format.fontSizePt
      ? `${format.fontSizePt * (script ? 0.75 : 1)}pt`
      : script
        ? '0.75em'
        : undefined,
    fontWeight: format.bold === undefined ? undefined : format.bold ? 700 : 400,
    fontStyle: format.italic === undefined ? undefined : format.italic ? 'italic' : 'normal',
    // Longhands, not the shorthand: the line style needs text-decoration-style
    // and text-decoration-thickness alongside the line itself.
    textDecorationLine:
      format.underline === undefined && format.strike === undefined
        ? undefined
        : [underline ? 'underline' : '', format.strike ? 'line-through' : '']
            .filter(Boolean)
            .join(' ') || 'none',
    textDecorationStyle: underline ? underlineCssStyle(underline) : undefined,
    // CSS has no "thick" line style; thicken a solid underline instead.
    textDecorationThickness: underline === 'thick' ? '0.12em' : undefined,
    verticalAlign:
      format.verticalAlign === 'superscript'
        ? 'super'
        : format.verticalAlign === 'subscript'
          ? 'sub'
          : format.verticalAlign,
    // Character shading wins over highlight: it is an explicit fill the user
    // picked from the shading palette, while highlight is the named palette.
    backgroundColor:
      format.shading && format.shading !== 'none'
        ? format.shading
        : format.highlight
          ? WORD_HIGHLIGHT_COLORS[format.highlight]
          : undefined,
    // `none` clears the explicit color so the run inherits the paragraph color.
    color: format.textColor === 'none' ? undefined : format.textColor,
    letterSpacing: format.charSpacingPt === undefined ? undefined : `${format.charSpacingPt}pt`,
    fontFamily: wordFontFamily(format)
  };
}

export type WordTextRange = { start: number; count: number };

/** Built-in Word styles whose display name differs from the stored styleId. */
const WORD_STYLE_LABELS: Record<string, string> = {
  Normal: '正文',
  Title: '标题',
  Heading1: '标题 1',
  Heading2: '标题 2',
  Heading3: '标题 3'
};

/** Fallback gallery when the document declares no styles of its own. */
const WORD_STYLE_FALLBACK: ReadonlyArray<{ id: string; name: string }> = [
  { id: 'Normal', name: '正文' },
  { id: 'Title', name: '标题' },
  { id: 'Heading1', name: '标题 1' },
  { id: 'Heading2', name: '标题 2' },
  { id: 'Heading3', name: '标题 3' }
];

/** List styles the engine can always add, whether or not the document lists them. */
const WORD_LIST_STYLES: ReadonlyArray<{ id: string; name: string }> = [
  { id: 'ListBullet', name: '项目符号列表' },
  { id: 'ListNumber', name: '编号列表' }
];

/**
 * The paragraph styles to offer, in one place so the gallery and the dropdown
 * cannot drift. Only styles the document declares are listed — applying an
 * unknown name throws — plus the list styles, which ensureDocxStyles can add.
 */
export function wordStyleChoices(
  styles: ReadonlyArray<{ id: string; name: string }> = []
): Array<{ id: string; label: string }> {
  const source = styles.length ? styles : WORD_STYLE_FALLBACK;
  const seen = new Set<string>();
  return [...source, ...WORD_LIST_STYLES]
    .filter((style) => {
      if (!style.id || seen.has(style.id)) return false;
      seen.add(style.id);
      return true;
    })
    .map((style) => ({ id: style.id, label: WORD_STYLE_LABELS[style.id] ?? style.name }));
}
