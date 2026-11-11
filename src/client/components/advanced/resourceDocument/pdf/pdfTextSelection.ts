/** Same coordinate basis as native PDF inspect: nonempty PDF.js items, joined with ASCII space.
 * Offsets count Unicode scalars, never DOM UTF-16 code units or visual rectangles. */
export type PdfTextIndex = {
  root: HTMLElement;
  text: string;
  items: { element: HTMLElement; text: string; start: number; end: number }[];
};
export type PdfTextRange = { startCharacter: number; endCharacter: number };

export function indexPdfText(
  root: HTMLElement,
  elements: HTMLElement[],
  strings: string[]
): PdfTextIndex | undefined {
  if (elements.length !== strings.length) return;
  const items: PdfTextIndex['items'] = [];
  let position = 0;
  for (let i = 0; i < strings.length; i++) {
    const text = strings[i];
    if (!text) continue;
    const element = elements[i];
    // Fail closed if the rendered text differs from the native extraction basis.
    if (!root.contains(element) || element.textContent !== text) return;
    if (items.length) position++;
    const start = position;
    position += [...text].length;
    items.push({ element, text, start, end: position });
  }
  return { root, items, text: items.map((item) => item.text).join(' ') };
}

export function readPdfTextRange(index: PdfTextIndex, selection: Range): PdfTextRange | undefined {
  if (
    selection.collapsed ||
    !index.root.contains(selection.startContainer) ||
    !index.root.contains(selection.endContainer)
  )
    return;
  const start = selection.cloneRange();
  start.collapse(true);
  const end = selection.cloneRange();
  end.collapse(false);
  let first: number | undefined;
  let last: number | undefined;
  for (const item of index.items) {
    const span = index.root.ownerDocument.createRange();
    span.selectNodeContents(item.element);
    const before = span.cloneRange();
    before.collapse(true);
    const after = span.cloneRange();
    after.collapse(false);
    if (
      end.compareBoundaryPoints(Range.START_TO_START, before) <= 0 ||
      start.compareBoundaryPoints(Range.START_TO_START, after) >= 0
    )
      continue;
    const offset = (point: Range) => {
      if (point.compareBoundaryPoints(Range.START_TO_START, before) <= 0) return item.start;
      if (point.compareBoundaryPoints(Range.START_TO_START, after) >= 0) return item.end;
      const prefix = span.cloneRange();
      prefix.setEnd(point.startContainer, point.startOffset);
      const text = prefix.toString();
      // A half-surrogate DOM boundary cannot represent a Unicode scalar selection.
      if (/[\uD800-\uDBFF]$/.test(text) && /^[\uDC00-\uDFFF]/.test(item.text.slice(text.length)))
        return;
      return item.start + [...text].length;
    };
    const from = offset(start);
    const to = offset(end);
    if (from === undefined || to === undefined) return;
    if (first === undefined) first = from;
    last = to;
  }
  if (first === undefined || last === undefined || last <= first) return;
  return { startCharacter: first, endCharacter: last };
}

export function restorePdfTextRange(index: PdfTextIndex, target: PdfTextRange): Range | undefined {
  const { startCharacter: start, endCharacter: end } = target;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end <= start ||
    end > [...index.text].length
  )
    return;
  const first = index.items.find((item) => item.end > start);
  const last = [...index.items].reverse().find((item) => item.start < end);
  if (!first?.element.firstChild || !last?.element.firstChild) return;
  const range = index.root.ownerDocument.createRange();
  range.setStart(
    first.element.firstChild,
    [...first.text].slice(0, Math.max(0, start - first.start)).join('').length
  );
  range.setEnd(
    last.element.firstChild,
    [...last.text].slice(0, Math.min([...last.text].length, end - last.start)).join('').length
  );
  return range.collapsed ? undefined : range;
}
