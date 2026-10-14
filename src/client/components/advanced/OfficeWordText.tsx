import { useEffect, useLayoutEffect, useRef, type CSSProperties } from 'react';
import type { DocxBlock } from '../../shared/api/office';

export type WordTextRange = { start: number; count: number };
type TextFormat = NonNullable<DocxBlock['format']>;

/** The editor uses stable block IDs internally, but readers locate a
 * paragraph by its position in the inspected document. */
export function wordParagraphLabel(blockId: string, blocks: readonly DocxBlock[]): string {
  const index = blocks
    .filter((block) => block.type === 'paragraph')
    .findIndex((block) => block.blockId === blockId);
  return index < 0 ? '段落' : `第 ${index + 1} 段`;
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

export function wordSelectionFormat(
  block: DocxBlock,
  selection: WordTextRange,
  changes: Array<TextFormat & Partial<WordTextRange>>
): TextFormat {
  const position = Math.min(selection.start, Math.max(0, [...(block.text ?? '')].length - 1));
  const format = { ...block.format };
  let offset = 0;
  for (const run of block.runs ?? []) {
    const end = offset + [...run.text].length;
    if (position >= offset && position < end) Object.assign(format, run.format);
    offset = end;
  }
  for (const change of changes) {
    if (
      change.start === undefined ||
      change.count === undefined ||
      (position >= change.start && position < change.start + change.count)
    )
      Object.assign(format, change);
  }
  return format;
}

const MIXABLE_FIELDS = [
  'fontLatin',
  'fontEa',
  'fontSizePt',
  'bold',
  'italic',
  'underline',
  'textColor'
] as const;

/** Character-level formats inside a selection. A field is `true` in `mixed`
 * when the selected characters do not agree on its value, so the toolbar can
 * show an explicit mixed state instead of the first character's format. */
export function wordSelectionMixed(
  block: DocxBlock,
  selection: WordTextRange,
  changes: Array<TextFormat & Partial<WordTextRange>>
): Record<string, boolean> {
  const length = [...(block.text ?? '')].length;
  const from = Math.min(selection.start, Math.max(0, length - 1));
  const to = Math.min(selection.start + selection.count, length);
  const mixed: Record<string, boolean> = {};
  if (to - from < 2) return mixed;
  const resolve = (position: number): TextFormat => {
    const format: TextFormat = { ...block.format };
    let offset = 0;
    for (const run of block.runs ?? []) {
      const end = offset + [...run.text].length;
      if (position >= offset && position < end) Object.assign(format, run.format);
      offset = end;
    }
    for (const change of changes) {
      if (
        change.start === undefined ||
        change.count === undefined ||
        (position >= change.start && position < change.start + change.count)
      )
        Object.assign(format, change);
    }
    return format;
  };
  const first = resolve(from);
  for (let position = from + 1; position < to; position += 1) {
    const format = resolve(position);
    for (const field of MIXABLE_FIELDS) {
      if (format[field] !== first[field]) mixed[field] = true;
    }
  }
  return mixed;
}

/** How a staged run range survives a text edit between `previous` and `next`.
 * Ranges entirely before or after the edited characters keep their meaning
 * (shifted by the length change); a range touching the replaced characters
 * would format the wrong text and is invalidated (`undefined`). */
export function wordRunRangeAfterEdit(
  previous: string,
  next: string,
  range: WordTextRange
): WordTextRange | undefined {
  if (previous === next) return range;
  const previousScalars = [...previous];
  const nextScalars = [...next];
  const cap = Math.min(previousScalars.length, nextScalars.length);
  let prefix = 0;
  while (prefix < cap && previousScalars[prefix] === nextScalars[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < cap - prefix &&
    previousScalars[previousScalars.length - 1 - suffix] ===
      nextScalars[nextScalars.length - 1 - suffix]
  )
    suffix += 1;
  const replacedEnd = previousScalars.length - suffix;
  const end = range.start + range.count;
  // Edit strictly after the range: the selected characters did not move.
  if (end <= prefix) return range;
  // Edit strictly before the range: shift with the surrounding text.
  if (range.start >= replacedEnd)
    return {
      start: range.start + (nextScalars.length - previousScalars.length),
      count: range.count
    };
  return undefined;
}

export function wordTextStyle(format: TextFormat): CSSProperties {
  return {
    fontSize: format.fontSizePt ? `${format.fontSizePt}pt` : undefined,
    fontWeight: format.bold === undefined ? undefined : format.bold ? 700 : 400,
    fontStyle: format.italic === undefined ? undefined : format.italic ? 'italic' : 'normal',
    textDecoration:
      format.underline === undefined ? undefined : format.underline ? 'underline' : 'none',
    color: format.textColor,
    fontFamily: wordFontFamily(format)
  };
}

function textRange(element: HTMLElement): WordTextRange | undefined {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (!element.contains(range.startContainer) || !element.contains(range.endContainer)) return;
  const prefix = range.cloneRange();
  prefix.selectNodeContents(element);
  prefix.setEnd(range.startContainer, range.startOffset);
  return { start: [...prefix.toString()].length, count: [...range.toString()].length };
}

/** Place the caret at a character offset inside the paragraph's text nodes. */
export function restoreWordTextRange(element: HTMLElement, selected: WordTextRange) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  let cursor = 0;
  const range = document.createRange();
  let started = false;
  for (const node of nodes) {
    const length = [...node.data].length;
    if (!started && cursor + length >= selected.start) {
      range.setStart(
        node,
        [...node.data].slice(0, Math.max(0, selected.start - cursor)).join('').length
      );
      started = true;
    }
    if (started && cursor + length >= selected.start + selected.count) {
      range.setEnd(
        node,
        [...node.data].slice(0, selected.start + selected.count - cursor).join('').length
      );
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      return;
    }
    cursor += length;
  }
}

/** Editable text uses DOM text nodes only. Imported HTML is never persisted. */
export function OfficeWordText({
  block,
  label,
  value,
  className,
  style,
  disabled,
  onFocus,
  onChange,
  onRange,
  onNavigate,
  onSplit,
  onMergeStart,
  runChanges = []
}: {
  block: DocxBlock;
  label: string;
  value: string;
  className: string;
  style: CSSProperties;
  disabled: boolean;
  onFocus: () => void;
  onChange: (value: string) => void;
  onRange: (range: WordTextRange) => void;
  onNavigate?: (direction: 'previous' | 'next') => boolean;
  onSplit?: (range: WordTextRange, text: string) => boolean;
  /** Backspace at the paragraph start: merge into the previous paragraph or
   * delete this one. Return true when the gesture is handled. */
  onMergeStart?: () => boolean;
  runChanges?: Array<TextFormat & Partial<WordTextRange>>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const report = () => {
      const selected = ref.current && textRange(ref.current);
      if (selected) onRange(selected);
    };
    document.addEventListener('selectionchange', report);
    return () => document.removeEventListener('selectionchange', report);
  }, [onRange]);
  const signature = JSON.stringify([value, block.runs, runChanges]);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    // Preserve the browser's active composition and caret while typing.
    if (element.textContent === value && value !== block.text) return;
    const selected = textRange(element);
    const runs =
      value === block.text && block.runs?.length ? block.runs : [{ text: value, format: {} }];
    let offset = 0;
    const fragment = document.createDocumentFragment();
    for (const run of runs) {
      const characters = [...run.text];
      const cuts = new Set([0, characters.length]);
      for (const change of runChanges) {
        if (change.start !== undefined && change.count !== undefined) {
          cuts.add(Math.max(0, Math.min(characters.length, change.start - offset)));
          cuts.add(Math.max(0, Math.min(characters.length, change.start + change.count - offset)));
        }
      }
      const points = [...cuts].sort((a, b) => a - b);
      for (let i = 0; i < points.length - 1; i++) {
        const start = points[i]!;
        const end = points[i + 1]!;
        const format = { ...run.format };
        for (const change of runChanges) {
          if (
            change.start === undefined ||
            change.count === undefined ||
            (start + offset >= change.start && end + offset <= change.start + change.count)
          )
            Object.assign(format, change);
        }
        const span = document.createElement('span');
        span.textContent = characters.slice(start, end).join('');
        const css = wordTextStyle(format);
        for (const [key, value] of Object.entries(css))
          if (value !== undefined)
            span.style.setProperty(
              key.replace(/[A-Z]/g, (match) => `-${match.toLowerCase()}`),
              String(value)
            );
        fragment.append(span);
      }
      offset += characters.length;
    }
    element.replaceChildren(fragment);
    if (selected) restoreWordTextRange(element, selected);
  }, [signature, block.text]);
  const insertText = (text: string) => {
    const element = ref.current;
    const selection = window.getSelection();
    if (!element || !selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!element.contains(range.commonAncestorContainer)) return;
    range.deleteContents();
    const node = document.createTextNode(text);
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
    onChange(element.textContent ?? '');
  };
  const reportRange = () => {
    if (!ref.current) return;
    const selected = textRange(ref.current);
    if (selected) onRange(selected);
  };
  return (
    <div
      ref={ref}
      role="textbox"
      aria-multiline="true"
      aria-label={`编辑${label}`}
      aria-disabled={disabled}
      contentEditable={disabled ? false : 'plaintext-only'}
      suppressContentEditableWarning
      className={className}
      style={style}
      tabIndex={disabled ? -1 : 0}
      onFocus={onFocus}
      onInput={(event) => onChange(event.currentTarget.textContent ?? '')}
      onMouseUp={reportRange}
      onKeyUp={reportRange}
      onKeyDown={(event) => {
        if (
          !event.nativeEvent.isComposing &&
          ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
        ) {
          const selected = ref.current && textRange(ref.current);
          const length = [...(ref.current?.textContent ?? '')].length;
          if (selected?.count === 0) {
            const previous = ['ArrowLeft', 'ArrowUp'].includes(event.key) && selected.start === 0;
            const next =
              ['ArrowRight', 'ArrowDown'].includes(event.key) && selected.start === length;
            if ((previous && onNavigate?.('previous')) || (next && onNavigate?.('next'))) {
              event.preventDefault();
              return;
            }
          }
        }
        if (event.key === 'Backspace' && !event.nativeEvent.isComposing) {
          const selected = ref.current && textRange(ref.current);
          if (selected?.count === 0 && selected.start === 0 && onMergeStart?.()) {
            event.preventDefault();
            return;
          }
        }
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
          event.preventDefault();
          if (event.shiftKey) {
            insertText('\n');
            return;
          }
          const element = ref.current;
          const selected = element && textRange(element);
          if (element && selected && onSplit?.(selected, element.textContent ?? '')) return;
          insertText('\n');
        }
      }}
      onPaste={(event) => {
        event.preventDefault();
        insertText(event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n'));
      }}
    />
  );
}
