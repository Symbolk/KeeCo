import { useEffect, useLayoutEffect, useRef, type CSSProperties } from 'react';
import type { DocxBlock } from '../api/office';

export type WordTextRange = { start: number; count: number };
type TextFormat = NonNullable<DocxBlock['format']>;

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

export function wordTextStyle(format: TextFormat): CSSProperties {
  return {
    fontSize: format.fontSizePt ? `${format.fontSizePt}pt` : undefined,
    fontWeight: format.bold === undefined ? undefined : format.bold ? 700 : 400,
    fontStyle: format.italic === undefined ? undefined : format.italic ? 'italic' : 'normal',
    textDecoration:
      format.underline === undefined ? undefined : format.underline ? 'underline' : 'none',
    color: format.textColor,
    fontFamily: [format.fontEa, format.fontLatin].filter(Boolean).join(', ') || undefined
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

function restoreRange(element: HTMLElement, selected: WordTextRange) {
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
  value,
  className,
  style,
  disabled,
  onFocus,
  onChange,
  onRange,
  runChanges = []
}: {
  block: DocxBlock;
  value: string;
  className: string;
  style: CSSProperties;
  disabled: boolean;
  onFocus: () => void;
  onChange: (value: string) => void;
  onRange: (range: WordTextRange) => void;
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
    if (selected) restoreRange(element, selected);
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
      aria-label={`编辑段落 ${block.blockId}`}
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
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
          event.preventDefault();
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
