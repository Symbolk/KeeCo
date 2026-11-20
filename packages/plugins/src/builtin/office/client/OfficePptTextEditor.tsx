import {
  useLayoutEffect,
  useMemo,
  useRef,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent
} from 'react';
import type { OfficeElement } from '@keeco/shared/api/types/office';

type TextRange = { start: number; end: number; text: string; fullText: string };
type RenderedRun = {
  start: number;
  end: number;
  text: string;
  style: CSSProperties;
  lineIndex: number;
};
const editorBaselineTop = (baselineEm = 0) => `${-baselineEm}em`;
export type RenderedTextStyle = {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  color?: string;
  fontFamily?: string;
  fontSize?: number;
};

function renderedSvgText(svg: string, elementId: string, svgScale: number) {
  if (typeof DOMParser === 'undefined') return undefined;
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const group = [...parsed.querySelectorAll('[data-element]')].find(
    (node) => node.getAttribute('data-element') === elementId
  );
  if (!group) return undefined;
  const runs: RenderedRun[][] = [];
  const lineCounts: number[] = [];
  const align: Array<'left' | 'center' | 'right'> = [];
  const lineHeights: number[] = [];
  const indents: number[] = [];
  const bullets: Array<{ text: string; style: CSSProperties } | undefined> = [];
  for (const line of group.querySelectorAll('text[data-paragraph-index]')) {
    const index = Number(line.getAttribute('data-paragraph-index'));
    if (!Number.isSafeInteger(index) || index < 0) continue;
    runs[index] ??= [];
    const lineIndex = lineCounts[index] ?? 0;
    lineCounts[index] = lineIndex + 1;
    const anchor = line.getAttribute('text-anchor');
    if (!align[index] && anchor)
      align[index] = anchor === 'middle' ? 'center' : anchor === 'end' ? 'right' : 'left';
    const lineHeight = Number.parseFloat(line.getAttribute('data-line-height') ?? '');
    if (!lineHeights[index] && Number.isFinite(lineHeight) && lineHeight > 0)
      lineHeights[index] = lineHeight;
    const indent = Number.parseFloat(line.getAttribute('data-indent') ?? '');
    if (!indents[index] && Number.isFinite(indent) && indent > 0) indents[index] = indent;
    for (const span of line.querySelectorAll('tspan')) {
      const text = span.textContent ?? '';
      if (!span.hasAttribute('data-text-start') || !span.hasAttribute('data-text-end')) {
        if (text && bullets[index] === undefined) {
          const size = Number.parseFloat(span.getAttribute('font-size') ?? '');
          bullets[index] = {
            text,
            style: {
              position: 'relative',
              top: editorBaselineTop(),
              ...(Number.isFinite(size) && size > 0
                ? { fontSize: `${Math.max(4, size * svgScale)}px` }
                : {}),
              ...(span.getAttribute('fill') ? { color: span.getAttribute('fill')! } : {}),
              ...(span.getAttribute('font-family')
                ? { fontFamily: span.getAttribute('font-family')! }
                : {})
            }
          };
        }
        continue;
      }
      const start = Number(span.getAttribute('data-text-start'));
      const end = Number(span.getAttribute('data-text-end'));
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start || !text)
        continue;
      const fontSize = Number.parseFloat(span.getAttribute('font-size') ?? '');
      const baseline = span.getAttribute('baseline-shift');
      const baselinePercent = Number.parseFloat(baseline ?? '');
      const decoration = span.getAttribute('text-decoration');
      const style: CSSProperties = {
        position: 'relative',
        top: editorBaselineTop(Number.isFinite(baselinePercent) ? baselinePercent / 100 : 0),
        ...(Number.isFinite(fontSize) && fontSize > 0
          ? { fontSize: `${Math.max(4, fontSize * svgScale)}px` }
          : {}),
        ...(span.getAttribute('fill') ? { color: span.getAttribute('fill')! } : {}),
        ...(span.getAttribute('font-weight')
          ? { fontWeight: span.getAttribute('font-weight')! }
          : {}),
        ...(span.getAttribute('font-style') ? { fontStyle: span.getAttribute('font-style')! } : {}),
        ...(decoration ? { textDecoration: decoration } : {}),
        ...(span.getAttribute('font-family')
          ? { fontFamily: span.getAttribute('font-family')! }
          : {})
      };
      runs[index]!.push({ start, end, text, style, lineIndex });
    }
  }
  return { runs, lineCounts, align, lineHeights, indents, bullets };
}

export function selectedSvgTextStyles(
  svg: string,
  elementId: string,
  paragraphs: OfficeElement['paragraphs'],
  start: number,
  end: number
): RenderedTextStyle[] {
  if (typeof DOMParser === 'undefined') return [];
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const group = [...parsed.querySelectorAll('[data-element]')].find(
    (node) => node.getAttribute('data-element') === elementId
  );
  if (!group) return [];
  const paragraphOffsets: number[] = [];
  let offset = 0;
  for (const paragraph of paragraphs) {
    paragraphOffsets.push(offset);
    offset += [...paragraph.text].length + 1;
  }
  const result: RenderedTextStyle[] = [];
  for (const span of group.querySelectorAll('tspan[data-text-start][data-text-end]')) {
    const line = span.closest('text[data-paragraph-index]');
    const paragraphIndex = Number(line?.getAttribute('data-paragraph-index'));
    const paragraphStart = paragraphOffsets[paragraphIndex];
    if (paragraphStart === undefined) continue;
    const pieceStart = paragraphStart + Number(span.getAttribute('data-text-start'));
    const pieceEnd = paragraphStart + Number(span.getAttribute('data-text-end'));
    if (pieceStart >= end || pieceEnd <= start) continue;
    const decoration = span.getAttribute('text-decoration') ?? '';
    const family = span.getAttribute('font-family') ?? undefined;
    const fontSize = Number.parseFloat(span.getAttribute('font-size') ?? '');
    result.push({
      bold: span.getAttribute('font-weight') === '700',
      italic: span.getAttribute('font-style') === 'italic',
      underline: decoration.includes('underline'),
      strike: decoration.includes('line-through'),
      ...(span.getAttribute('fill') ? { color: span.getAttribute('fill')! } : {}),
      ...(family ? { fontFamily: family } : {}),
      ...(Number.isFinite(fontSize) && fontSize > 0 ? { fontSize: fontSize / 1.333 } : {})
    });
  }
  return result;
}

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function cssText(style: CSSProperties) {
  return Object.entries(style)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => {
      const property = key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
      // These numeric values are ratios/weights, not lengths. In particular,
      // turning a 1.2 line-height into 1.2px collapses the editor's line boxes
      // and moves its text above the SVG baseline.
      const unitless = key === 'lineHeight' || key === 'fontWeight';
      const rendered =
        typeof value === 'number' && value !== 0 && !unitless ? `${value}px` : String(value);
      return `${property}:${rendered}`;
    })
    .join(';');
}

function paragraphHtml(
  element: OfficeElement,
  fontScale: number,
  svgScale: number,
  rendered?: ReturnType<typeof renderedSvgText>
) {
  let paragraphOffset = 0;
  return element.paragraphs
    .map((paragraph, paragraphIndex) => {
      const text = paragraph.text;
      const start = paragraphOffset;
      paragraphOffset += [...text].length + 1;
      const runs = paragraph.runs?.length
        ? paragraph.runs
        : [{ startScalar: start, endScalar: start + [...text].length }];
      const renderedRuns = rendered?.runs[paragraphIndex];
      const sourceRuns = renderedRuns?.length
        ? renderedRuns
        : runs.map((run) => {
            const localStart = Math.max(0, run.startScalar - start);
            const localEnd = Math.min([...text].length, run.endScalar - start);
            return {
              start: localStart,
              end: localEnd,
              text: [...text].slice(localStart, localEnd).join(''),
              run
            };
          });
      const lineSpans: string[][] = [];
      for (const run of sourceRuns) {
        const localStart = run.start;
        const localEnd = run.end;
        if (localEnd <= localStart) continue;
        const value = run.text;
        const renderedRun = 'style' in run;
        const source = 'run' in run ? run.run : undefined;
        const size = source?.fontSizePt ?? element.fontSizePt ?? 18;
        const runStyle: CSSProperties = renderedRun
          ? run.style
          : {
              ...(source?.fontSizePt !== undefined
                ? { fontSize: `${Math.max(4, size * 12700 * fontScale)}px` }
                : {}),
              ...(source?.color ? { color: source.color } : {}),
              ...(source?.bold !== undefined ? { fontWeight: source.bold ? 700 : 400 } : {}),
              ...(source?.italic !== undefined
                ? { fontStyle: source.italic ? 'italic' : 'normal' }
                : {}),
              ...(source?.underline !== undefined || source?.strike !== undefined
                ? {
                    textDecoration:
                      [source?.underline && 'underline', source?.strike && 'line-through']
                        .filter(Boolean)
                        .join(' ') || 'none'
                  }
                : {}),
              ...(source?.latin || source?.ea
                ? {
                    fontFamily: [source.ea, source.latin, 'sans-serif']
                      .filter(Boolean)
                      .map((font) => {
                        const escaped = font!.replaceAll('\\', '\\\\').replaceAll("'", "\\'");
                        return /[\s\u0080-\uffff]/u.test(font!) ? `'${escaped}'` : escaped;
                      })
                      .join(', ')
                  }
                : {})
            };
        const style: CSSProperties = {
          ...runStyle,
          position: 'relative',
          top: renderedRun ? runStyle.top : editorBaselineTop((source?.baseline ?? 0) / 100000)
        };
        const lineIndex = 'lineIndex' in run ? run.lineIndex : 0;
        lineSpans[lineIndex] ??= [];
        lineSpans[lineIndex]!.push(
          `<span style="${escapeHtml(cssText(style))}">${escapeHtml(value)}</span>`
        );
      }
      const paragraphAlign =
        paragraph.align ?? rendered?.align[paragraphIndex] ?? element.align ?? 'left';
      const paragraphStyle: CSSProperties = {
        display: 'block',
        flex: '0 0 auto',
        margin: 0,
        textAlign: paragraphAlign,
        ...(rendered?.lineHeights[paragraphIndex] || paragraph.lineSpacing
          ? {
              lineHeight: Math.min(
                3,
                Math.max(
                  0.85,
                  rendered?.lineHeights[paragraphIndex] ?? paragraph.lineSpacing ?? 1.2
                )
              )
            }
          : {}),
        ...(paragraphAlign === 'left' && (rendered?.indents[paragraphIndex] ?? 0) > 0
          ? { paddingInlineStart: `${rendered!.indents[paragraphIndex]! * svgScale}px` }
          : {}),
        ...(paragraph.spaceBeforePt
          ? { marginTop: `${paragraph.spaceBeforePt * 12700 * fontScale}px` }
          : {}),
        ...(paragraph.spaceAfterPt
          ? { marginBottom: `${paragraph.spaceAfterPt * 12700 * fontScale}px` }
          : {})
      };
      const bullet = rendered?.bullets[paragraphIndex];
      const bulletHtml = bullet
        ? `<span data-office-decoration="true" contenteditable="false" style="${escapeHtml(cssText(bullet.style))}">${escapeHtml(bullet.text)}</span>`
        : '';
      const lineCount = Math.max(
        1,
        rendered?.lineCounts[paragraphIndex] ?? 0,
        lineSpans.length,
        bullet ? 1 : 0
      );
      const lines = Array.from({ length: lineCount }, (_, lineIndex) => {
        const lineBullet = lineIndex === 0 ? bulletHtml : '';
        const spans = lineSpans[lineIndex]?.join('') ?? '';
        return `<span data-office-visual-line="true" style="display:block">${lineBullet}${spans}</span>`;
      }).join('');
      return `<div data-office-paragraph="true" style="${escapeHtml(cssText(paragraphStyle))}">${lines}</div>`;
    })
    .join('');
}

function isBlock(node: Node): boolean {
  return (
    node.nodeType === Node.ELEMENT_NODE &&
    ((node as Element).hasAttribute('data-office-paragraph') ||
      ['DIV', 'P', 'LI'].includes((node as Element).tagName))
  );
}

function emptyBlockPlaceholder(node: Element) {
  const parent = node.parentElement;
  const logicalChildren = parent
    ? [...parent.childNodes].filter(
        (child) =>
          child.nodeType !== Node.ELEMENT_NODE ||
          !(child as Element).hasAttribute('data-office-decoration')
      )
    : [];
  return (
    node.tagName === 'BR' &&
    !!parent &&
    isBlock(parent) &&
    logicalChildren.length === 1 &&
    logicalChildren[0] === node
  );
}

function appendNodeText(node: Node, chunks: string[]) {
  if (
    node.nodeType === Node.ELEMENT_NODE &&
    (node as Element).hasAttribute('data-office-decoration')
  )
    return;
  if (node.nodeType === Node.TEXT_NODE) {
    chunks.push(node.textContent ?? '');
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const element = node as Element;
  if (element.tagName === 'BR') {
    if (emptyBlockPlaceholder(element)) return;
    chunks.push('\n');
    return;
  }
  for (let index = 0; index < node.childNodes.length; index++) {
    const child = node.childNodes[index]!;
    if (index && isBlock(child) && chunks.join('').length && !chunks.join('').endsWith('\n'))
      chunks.push('\n');
    appendNodeText(child, chunks);
  }
}

function editorText(root: HTMLElement) {
  const chunks: string[] = [];
  appendNodeText(root, chunks);
  return chunks.join('');
}

function logicalOffset(root: HTMLElement, target: Node, targetOffset: number): number | undefined {
  const chunks: string[] = [];
  let found = false;
  const visit = (node: Node) => {
    if (found) return;
    if (
      node.nodeType === Node.ELEMENT_NODE &&
      (node as Element).hasAttribute('data-office-decoration')
    )
      return;
    if (node === target) {
      if (node.nodeType === Node.TEXT_NODE)
        chunks.push((node.textContent ?? '').slice(0, targetOffset));
      else {
        for (let index = 0; index < Math.min(targetOffset, node.childNodes.length); index++) {
          const child = node.childNodes[index]!;
          if (index && isBlock(child) && chunks.join('').length && !chunks.join('').endsWith('\n'))
            chunks.push('\n');
          appendNodeText(child, chunks);
        }
      }
      found = true;
      return;
    }
    if (node.nodeType === Node.TEXT_NODE) {
      chunks.push(node.textContent ?? '');
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as Element;
    if (element.tagName === 'BR') {
      if (emptyBlockPlaceholder(element)) return;
      chunks.push('\n');
      return;
    }
    for (let index = 0; index < node.childNodes.length; index++) {
      const child = node.childNodes[index]!;
      if (index && isBlock(child) && chunks.join('').length && !chunks.join('').endsWith('\n'))
        chunks.push('\n');
      visit(child);
      if (found) return;
    }
  };
  visit(root);
  return found ? chunks.join('').length : undefined;
}

function scalarOffset(value: string, utf16Offset: number) {
  return [...value.slice(0, utf16Offset)].length;
}

function domPointAt(root: HTMLElement, wanted: number): [Node, number] | undefined {
  let position = 0;
  let found: [Node, number] | undefined;
  const visit = (node: Node) => {
    if (found) return;
    if (
      node.nodeType === Node.ELEMENT_NODE &&
      (node as Element).hasAttribute('data-office-decoration')
    )
      return;
    if (node.nodeType === Node.TEXT_NODE) {
      const value = node.textContent ?? '';
      if (wanted <= position + value.length) {
        found = [node, Math.max(0, wanted - position)];
        return;
      }
      position += value.length;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as Element;
    if (element.tagName === 'BR') {
      if (emptyBlockPlaceholder(element)) return;
      if (wanted <= position)
        found = [element.parentNode!, [...element.parentNode!.childNodes].indexOf(element)];
      else position++;
      return;
    }
    for (let index = 0; index < node.childNodes.length; index++) {
      const child = node.childNodes[index]!;
      if (index && isBlock(child) && position && wanted <= position) {
        found = [node, index];
        return;
      }
      if (index && isBlock(child) && position) position++;
      visit(child);
      if (found) return;
    }
  };
  visit(root);
  return found ?? [root, root.childNodes.length];
}

export function selectOfficeTextRange(root: HTMLElement, start: number, end: number) {
  const value = editorText(root);
  const startUtf16 = [...value].slice(0, start).join('').length;
  const endUtf16 = [...value].slice(0, end).join('').length;
  const startPoint = domPointAt(root, startUtf16);
  const endPoint = domPointAt(root, endUtf16);
  if (!startPoint || !endPoint) return;
  const selection = root.ownerDocument.getSelection();
  if (!selection) return;
  const range = root.ownerDocument.createRange();
  range.setStart(...startPoint);
  range.setEnd(...endPoint);
  selection.removeAllRanges();
  selection.addRange(range);
}

interface Props {
  element: OfficeElement;
  svg: string;
  /** CSS pixels per EMU, used when SVG text metadata is unavailable. */
  fontScale: number;
  /** CSS pixels per SVG viewBox unit. */
  svgScale: number;
  style: CSSProperties;
  ariaLabel: string;
  autoFocus?: boolean;
  disabled?: boolean;
  onInput: (text: string) => void;
  onSelect: (range?: TextRange) => void;
  onBlur: (event: FocusEvent<HTMLDivElement>) => void;
  onCompositionStart: () => void;
  onCompositionEnd: (text: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
}

export function OfficePptTextEditor({
  element,
  svg,
  fontScale,
  svgScale,
  style,
  ariaLabel,
  autoFocus,
  disabled,
  onInput,
  onSelect,
  onBlur,
  onCompositionStart,
  onCompositionEnd,
  onKeyDown
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const autoFocusedElement = useRef('');
  const previousHtml = useRef<string | undefined>(undefined);
  const html = useMemo(
    () =>
      paragraphHtml(
        element,
        fontScale,
        svgScale,
        renderedSvgText(svg, element.elementId, svgScale)
      ),
    [element, fontScale, svg, svgScale]
  );
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (previousHtml.current !== html || editorText(node) !== element.text) {
      const oldText = editorText(node);
      const selection = node.ownerDocument.getSelection();
      const anchor =
        selection?.anchorNode && node.contains(selection.anchorNode)
          ? logicalOffset(node, selection.anchorNode, selection.anchorOffset)
          : undefined;
      const focus =
        selection?.focusNode && node.contains(selection.focusNode)
          ? logicalOffset(node, selection.focusNode, selection.focusOffset)
          : undefined;
      const oldStart = anchor === undefined ? undefined : scalarOffset(oldText, anchor);
      const oldEnd = focus === undefined ? undefined : scalarOffset(oldText, focus);
      node.innerHTML = html;
      previousHtml.current = html;
      if (oldStart !== undefined && oldEnd !== undefined && oldText === element.text)
        selectOfficeTextRange(node, oldStart, oldEnd);
    }
    if (autoFocus && autoFocusedElement.current !== element.elementId) {
      autoFocusedElement.current = element.elementId;
      node.focus({ preventScroll: true });
      selectOfficeTextRange(node, [...element.text].length, [...element.text].length);
    }
  }, [element.elementId, element.text, html, autoFocus]);
  const publishSelection = () => {
    const node = ref.current;
    const selection = node?.ownerDocument.getSelection();
    if (!node || !selection?.anchorNode || !selection.focusNode) return;
    if (!node.contains(selection.anchorNode) || !node.contains(selection.focusNode)) return;
    const fullText = editorText(node);
    const anchor = logicalOffset(node, selection.anchorNode, selection.anchorOffset);
    const focus = logicalOffset(node, selection.focusNode, selection.focusOffset);
    if (anchor === undefined || focus === undefined || anchor === focus) {
      onSelect();
      return;
    }
    const from = Math.min(anchor, focus);
    const to = Math.max(anchor, focus);
    const start = scalarOffset(fullText, from);
    const end = scalarOffset(fullText, to);
    const text = [...fullText].slice(start, end).join('');
    onSelect(text ? { start, end, text, fullText } : undefined);
  };
  return (
    <div
      ref={ref}
      className="office-ppt-text-input"
      data-office-text-editor="true"
      role="textbox"
      aria-label={ariaLabel}
      aria-multiline="true"
      contentEditable={!disabled}
      suppressContentEditableWarning
      spellCheck={false}
      style={{ ...style, whiteSpace: 'pre-wrap', overflow: 'visible' }}
      onInput={(event) => onInput(editorText(event.currentTarget))}
      onMouseUp={publishSelection}
      onKeyUp={publishSelection}
      onSelect={publishSelection}
      onBlur={onBlur}
      onCompositionStart={onCompositionStart}
      onCompositionEnd={(event) => onCompositionEnd(editorText(event.currentTarget))}
      onKeyDown={onKeyDown}
      aria-disabled={disabled || undefined}
    />
  );
}
