import { EditableText } from '@keeco/components/basic';
import {
  useLayoutEffect,
  useEffect,
  useState,
  useMemo,
  useRef,
  type CSSProperties,
  type ClipboardEvent,
  type FocusEvent,
  type KeyboardEvent
} from 'react';
import { svgTextGeometry, nearestTextCaret, type TextGeometry } from './officePptTextGeometry';
import type { OfficeElement } from '@keeco/shared/api/types/office';

type TextRange = { start: number; end: number; text: string; fullText: string };
export type RenderedTextStyle = {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  color?: string;
  highlightColor?: string;
  fontFamily?: string;
  fontSize?: number;
};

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
      underline: span.getAttribute('data-underline') === 'true' || decoration.includes('underline'),
      strike: decoration.includes('line-through'),
      ...(span.hasAttribute('data-highlight-color')
        ? { highlightColor: span.getAttribute('data-highlight-color')! }
        : {}),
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

/** The native DOM is an input buffer, not another visible text renderer. */
function inputHtml(element: OfficeElement) {
  const sourceText = element.paragraphs.map((paragraph) => paragraph.text).join('\n');
  if (sourceText !== element.text || !element.paragraphs.length)
    return element.text
      .split('\n')
      .map((line) => `<div data-office-paragraph="true">${escapeHtml(line) || '<br>'}</div>`)
      .join('');
  return element.paragraphs
    .map((paragraph) => {
      const content = escapeHtml(paragraph.text).replaceAll(
        '\n',
        '<br data-office-soft-break="true">'
      );
      return `<div data-office-paragraph="true">${content || '<br>'}</div>`;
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
    if (index && isBlock(child)) chunks.push('\n');
    appendNodeText(child, chunks);
  }
}

export function editorText(root: HTMLElement) {
  const chunks: string[] = [];
  appendNodeText(root, chunks);
  return chunks.join('');
}

function editorSoftBreakOffsets(root: HTMLElement, text = editorText(root)) {
  return [...root.querySelectorAll<HTMLBRElement>('br[data-office-soft-break]')]
    .map((softBreak) => {
      const parent = softBreak.parentNode;
      if (!parent) return undefined;
      const offset = logicalOffset(root, parent, [...parent.childNodes].indexOf(softBreak));
      return offset === undefined ? undefined : scalarOffset(text, offset);
    })
    .filter((offset): offset is number => offset !== undefined)
    .sort((left, right) => left - right);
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
          if (index && isBlock(child)) chunks.push('\n');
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
      if (index && isBlock(child)) chunks.push('\n');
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
      if (index && isBlock(child) && wanted <= position) {
        found = [node, index];
        return;
      }
      if (index && isBlock(child)) position++;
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
  /** CSS pixels per SVG viewBox unit. */
  svgScale: number;
  style: CSSProperties;
  ariaLabel: string;
  autoFocus?: boolean;
  initialPoint?: { x: number; y: number };
  disabled?: boolean;
  onInput: (text: string, softBreakOffsets: number[]) => void;
  onSoftBreak: (offset: number, text: string, softBreakOffsets: number[]) => void;
  onSelect: (range?: TextRange) => void;
  onBlur: (event: FocusEvent<HTMLDivElement>) => void;
  onCompositionStart: () => void;
  onCompositionEnd: (text: string, softBreakOffsets: number[]) => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
}

export function OfficePptTextEditor({
  element,
  svg,
  svgScale,
  style,
  ariaLabel,
  autoFocus,
  initialPoint,
  disabled,
  onInput,
  onSoftBreak,
  onSelect,
  onBlur,
  onCompositionStart,
  onCompositionEnd,
  onKeyDown
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const dragAnchor = useRef<number | undefined>(undefined);
  const scenePointer = useRef<(event: PointerEvent) => void>(() => {});
  const [overlay, setOverlay] = useState<{
    geometry: TextGeometry;
    anchor: number;
    focus: number;
    active: boolean;
  }>({ geometry: { carets: [], glyphs: [] }, anchor: 0, focus: 0, active: false });
  const preferredX = useRef<number | undefined>(undefined);
  const affinity = useRef<number | undefined>(undefined);
  const autoFocusedElement = useRef('');
  const previousHtml = useRef<string | undefined>(undefined);
  const html = useMemo(() => inputHtml(element), [element]);
  const localInput = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const focused = node.ownerDocument.activeElement === node;
    if (localInput.current === element.text) localInput.current = undefined;
    const hasLocalInput = localInput.current !== undefined;
    if (
      !composing.current &&
      !(focused && hasLocalInput) &&
      (previousHtml.current === undefined || editorText(node) !== element.text)
    ) {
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
      if (oldStart !== undefined && oldEnd !== undefined && oldText === element.text)
        selectOfficeTextRange(node, oldStart, oldEnd);
    }
    previousHtml.current = html;
    if (autoFocus && autoFocusedElement.current !== element.elementId) {
      autoFocusedElement.current = element.elementId;
      node.focus({ preventScroll: true });
      const host = surface.current;
      const rect = host?.getBoundingClientRect();
      const caret =
        initialPoint && host && rect
          ? nearestTextCaret(
              svgTextGeometry(host, element.elementId, editorText(node)),
              initialPoint.x - rect.left,
              initialPoint.y - rect.top
            )
          : undefined;
      affinity.current = caret?.line;
      const offset = caret?.offset ?? [...element.text].length;
      selectOfficeTextRange(node, offset, offset);
    }
  }, [element.elementId, element.text, html, autoFocus, initialPoint]);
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
  const refreshOverlay = () => {
    const node = ref.current;
    const host = surface.current;
    const selection = node?.ownerDocument.getSelection();
    if (
      !node ||
      !host ||
      !selection?.anchorNode ||
      !selection.focusNode ||
      !node.contains(selection.anchorNode) ||
      !node.contains(selection.focusNode)
    ) {
      setOverlay((current) => (current.active ? { ...current, active: false } : current));
      return;
    }
    const text = editorText(node);
    const anchor = logicalOffset(node, selection.anchorNode, selection.anchorOffset);
    const focus = logicalOffset(node, selection.focusNode, selection.focusOffset);
    if (anchor === undefined || focus === undefined) return;
    const geometry = svgTextGeometry(host, element.elementId, text);
    const scalarAnchor = scalarOffset(text, anchor);
    const scalarFocus = scalarOffset(text, focus);
    setOverlay({
      geometry,
      anchor: scalarAnchor,
      focus: scalarFocus,
      active: node.ownerDocument.activeElement === node
    });
    // Keep the native composition/candidate anchor at the painted SVG caret.
    const caret =
      geometry.carets.find(
        (caret) =>
          caret.offset === scalarFocus &&
          (affinity.current === undefined || caret.line === affinity.current)
      ) ?? geometry.carets.find((caret) => caret.offset === scalarFocus);
    if (caret && selection.isCollapsed) {
      const range = selection.getRangeAt(0);
      const native =
        typeof range.getBoundingClientRect === 'function'
          ? range.getBoundingClientRect()
          : undefined;
      if (native && native.height) {
        const hostRect = host.getBoundingClientRect();
        const priorX = Number(node.dataset.inputOffsetX ?? 0);
        const priorY = Number(node.dataset.inputOffsetY ?? 0);
        const x = priorX + hostRect.left + caret.top.x - native.left;
        const y = priorY + hostRect.top + caret.bottom.y - native.bottom;
        node.dataset.inputOffsetX = String(x);
        node.dataset.inputOffsetY = String(y);
        node.style.transform = `translate(${x}px, ${y}px)`;
      }
    }
  };
  const refresh = useRef(refreshOverlay);
  refresh.current = refreshOverlay;
  useLayoutEffect(() => {
    refresh.current();
  }, [element, svg, svgScale, html]);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    let disposed = false;
    const changed = () => {
      if (!disposed) refresh.current();
    };
    node.ownerDocument.addEventListener('selectionchange', changed);
    // Scene nodes can change on optimistic drafts without a server SVG change.
    const scene = surface.current?.closest('.office-ppt-board')?.querySelector('.office-ppt-scene');
    const board = scene?.closest('.office-ppt-board');
    const isPaintedText = (target: EventTarget | null) =>
      target instanceof Element &&
      target.closest('.office-ppt-scene [data-element]')?.getAttribute('data-element') ===
        element.elementId;
    const pointer = (event: Event) => {
      if (!isPaintedText(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      scenePointer.current(event as PointerEvent);
    };
    const clicked = (event: Event) => {
      if (!isPaintedText(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    // Rotated/overflowing glyphs may extend beyond the object's HTML bounds.
    board?.addEventListener('pointerdown', pointer, true);
    board?.addEventListener('click', clicked, true);
    const observer = new MutationObserver(changed);
    if (scene)
      observer.observe(scene, {
        childList: true,
        subtree: true,
        attributes: true,
        characterData: true
      });
    const resized = new ResizeObserver(changed);
    if (surface.current) resized.observe(surface.current);
    window.addEventListener('resize', changed);
    window.addEventListener('scroll', changed, true);
    node.ownerDocument.fonts?.addEventListener('loadingdone', changed);
    void node.ownerDocument.fonts?.ready.then(changed);
    return () => {
      disposed = true;
      node.ownerDocument.removeEventListener('selectionchange', changed);
      board?.removeEventListener('pointerdown', pointer, true);
      board?.removeEventListener('click', clicked, true);
      observer.disconnect();
      resized.disconnect();
      window.removeEventListener('resize', changed);
      window.removeEventListener('scroll', changed, true);
      node.ownerDocument.fonts?.removeEventListener('loadingdone', changed);
    };
  }, [element.elementId]);
  const setSelection = (anchor: number, focus: number) => {
    const node = ref.current;
    if (!node) return;
    const value = editorText(node);
    const point = (offset: number) => domPointAt(node, [...value].slice(0, offset).join('').length);
    const from = point(anchor);
    const to = point(focus);
    if (!from || !to) return;
    node.ownerDocument.getSelection()?.setBaseAndExtent(...from, ...to);
    refresh.current();
    publishSelection();
  };
  const pointAt = (clientX: number, clientY: number) => {
    const host = surface.current;
    const node = ref.current;
    if (!host || !node) return;
    const rect = host.getBoundingClientRect();
    return nearestTextCaret(
      svgTextGeometry(host, element.elementId, editorText(node)),
      clientX - rect.left,
      clientY - rect.top
    );
  };
  const start = Math.min(overlay.anchor, overlay.focus);
  scenePointer.current = (event) => {
    if (disabled || composing.current || event.button !== 0) return;
    const caret = pointAt(event.clientX, event.clientY);
    if (!caret) return;
    ref.current?.focus({ preventScroll: true });
    affinity.current = caret.line;
    preferredX.current = undefined;
    dragAnchor.current = event.shiftKey ? overlay.anchor : caret.offset;
    setSelection(dragAnchor.current, caret.offset);
    surface.current?.setPointerCapture(event.pointerId);
  };
  const end = Math.max(overlay.anchor, overlay.focus);
  const copySelection = (event: ClipboardEvent<HTMLElement>) => {
    const selection = event.currentTarget.ownerDocument.getSelection();
    if (!selection || selection.isCollapsed) return;
    const text = editorText(event.currentTarget);
    const anchor =
      selection.anchorNode &&
      logicalOffset(event.currentTarget, selection.anchorNode, selection.anchorOffset);
    const focus =
      selection.focusNode &&
      logicalOffset(event.currentTarget, selection.focusNode, selection.focusOffset);
    if (anchor == null || focus == null) return;
    event.preventDefault();
    event.clipboardData.setData(
      'text/plain',
      text.slice(Math.min(anchor, focus), Math.max(anchor, focus))
    );
  };
  const caret =
    overlay.geometry.carets.find(
      (caret) =>
        caret.offset === overlay.focus &&
        (affinity.current === undefined || caret.line === affinity.current)
    ) ?? overlay.geometry.carets.find((caret) => caret.offset === overlay.focus);
  return (
    <div
      ref={surface}
      className="office-ppt-text-overlay"
      onPointerDown={(event) => {
        if (disabled || composing.current || event.button !== 0) return;
        const caret = pointAt(event.clientX, event.clientY);
        if (!caret) return;
        event.preventDefault();
        ref.current?.focus({ preventScroll: true });
        affinity.current = caret.line;
        preferredX.current = undefined;
        dragAnchor.current = event.shiftKey ? overlay.anchor : caret.offset;
        setSelection(dragAnchor.current, caret.offset);
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (dragAnchor.current === undefined) return;
        const caret = pointAt(event.clientX, event.clientY);
        if (!caret) return;
        affinity.current = caret.line;
        setSelection(dragAnchor.current, caret.offset);
      }}
      onPointerUp={(event) => {
        dragAnchor.current = undefined;
        if (event.currentTarget.hasPointerCapture(event.pointerId))
          event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      onPointerCancel={() => {
        dragAnchor.current = undefined;
      }}
      onLostPointerCapture={() => {
        dragAnchor.current = undefined;
      }}
      onDoubleClick={(event) => {
        const caret = pointAt(event.clientX, event.clientY);
        const node = ref.current;
        if (!caret || !node) return;
        event.preventDefault();
        const text = editorText(node);
        for (const segment of new Intl.Segmenter(undefined, { granularity: 'word' }).segment(
          text
        )) {
          const start = scalarOffset(text, segment.index);
          const end = start + [...segment.segment].length;
          if (caret.offset >= start && caret.offset < end) {
            setSelection(start, end);
            break;
          }
        }
      }}
    >
      <EditableText
        ref={ref}
        className="office-ppt-text-input"
        data-office-text-editor="true"
        role="textbox"
        aria-label={ariaLabel}
        aria-multiline="true"
        disabled={disabled}
        spellCheck={false}
        style={{
          ...style,
          whiteSpace: 'pre-wrap',
          overflow: 'visible',
          color: 'transparent',
          caretColor: 'transparent',
          WebkitTextFillColor: 'transparent'
        }}
        onInput={(event) => {
          const text = editorText(event.currentTarget);
          const softBreakOffsets = editorSoftBreakOffsets(event.currentTarget, text);
          localInput.current = text;
          onInput(text, softBreakOffsets);
          refresh.current();
        }}
        onCopy={copySelection}
        onCut={(event) => {
          copySelection(event);
          if (event.defaultPrevented && !disabled)
            event.currentTarget.ownerDocument.execCommand('delete');
        }}
        onPaste={(event) => {
          event.preventDefault();
          // Native insertText participates in the browser's undo/IME transaction history.
          event.currentTarget.ownerDocument.execCommand(
            'insertText',
            false,
            event.clipboardData.getData('text/plain')
          );
        }}
        onMouseUp={publishSelection}
        onKeyUp={publishSelection}
        onSelect={publishSelection}
        onFocus={() => refresh.current()}
        onBlur={(event) => {
          onBlur(event as FocusEvent<HTMLDivElement>);
          refresh.current();
        }}
        onCompositionStart={() => {
          composing.current = true;
          onCompositionStart();
        }}
        onCompositionEnd={(event) => {
          composing.current = false;
          const text = editorText(event.currentTarget);
          const softBreakOffsets = editorSoftBreakOffsets(event.currentTarget, text);
          localInput.current = text;
          onCompositionEnd(text, softBreakOffsets);
          refresh.current();
        }}
        onKeyDown={(event) => {
          onKeyDown(event as KeyboardEvent<HTMLDivElement>);
          if (event.defaultPrevented || composing.current || event.nativeEvent.isComposing) return;
          if (event.key === 'Enter' && event.shiftKey) {
            const root = ref.current;
            const selection = root?.ownerDocument.getSelection();
            if (!root || !selection?.rangeCount || !selection.isCollapsed) return;
            event.preventDefault();
            const range = selection.getRangeAt(0);
            const from = range.startContainer;
            const utf16Offset = logicalOffset(root, from, range.startOffset);
            if (utf16Offset === undefined) return;
            const beforeText = editorText(root);
            const offset = scalarOffset(beforeText, utf16Offset);
            range.deleteContents();
            const softBreak = root.ownerDocument.createElement('br');
            softBreak.dataset.officeSoftBreak = 'true';
            range.insertNode(softBreak);
            range.setStartAfter(softBreak);
            range.collapse(true);
            selection.removeAllRanges();
            selection.addRange(range);
            const text = editorText(root);
            const softBreakOffsets = editorSoftBreakOffsets(root, text);
            localInput.current = text;
            onInput(text, softBreakOffsets);
            onSoftBreak(offset, text, softBreakOffsets);
            refresh.current();
            publishSelection();
            return;
          }
          const geometry = overlay.geometry;
          const current = caret;
          if (
            !current ||
            !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key) ||
            event.altKey
          ) {
            preferredX.current = undefined;
            affinity.current = undefined;
            return;
          }
          if (event.ctrlKey || event.metaKey) return;
          event.preventDefault();
          let target;
          if (event.key === 'Home' || event.key === 'End') {
            const line = geometry.carets.filter((caret) => caret.line === current.line);
            target = event.key === 'Home' ? line[0] : line.at(-1);
          } else {
            preferredX.current ??= current.top.x;
            const line = current.line + (event.key === 'ArrowUp' ? -1 : 1);
            const candidates = geometry.carets.filter((caret) => caret.line === line);
            target = candidates.reduce<typeof current | undefined>(
              (nearest, caret) =>
                !nearest ||
                Math.abs(caret.top.x - preferredX.current!) <
                  Math.abs(nearest.top.x - preferredX.current!)
                  ? caret
                  : nearest,
              undefined
            );
          }
          if (target) {
            affinity.current = target.line;
            setSelection(event.shiftKey ? overlay.anchor : target.offset, target.offset);
          }
        }}
        aria-disabled={disabled || undefined}
      />
      <svg className="office-ppt-text-selection" aria-hidden="true">
        <g className="office-ppt-text-highlight">
          {overlay.geometry.glyphs
            .filter((glyph) => glyph.start < end && glyph.end > start)
            .map((glyph, index) => (
              <polygon
                key={index}
                points={glyph.points.map((point) => `${point.x},${point.y}`).join(' ')}
              />
            ))}
        </g>
        {overlay.active && start === end && caret && (
          <g
            key={`${overlay.focus}:${caret.top.x}:${caret.top.y}:${element.text}`}
            className={`office-ppt-text-caret${composing.current ? ' is-composing' : ''}`}
          >
            <line
              className="office-ppt-text-caret-glow"
              x1={caret.top.x}
              y1={caret.top.y}
              x2={caret.bottom.x}
              y2={caret.bottom.y}
            />
            <line x1={caret.top.x} y1={caret.top.y} x2={caret.bottom.x} y2={caret.bottom.y} />
          </g>
        )}
      </svg>
    </div>
  );
}
