export type TextPoint = { x: number; y: number };
export type TextCaret = { offset: number; line: number; top: TextPoint; bottom: TextPoint };
export type TextGlyph = { start: number; end: number; points: TextPoint[] };
export type TextGeometry = { carets: TextCaret[]; glyphs: TextGlyph[] };

/** Geometry comes from the painted SVG, never from a parallel HTML layout. */
export function svgTextGeometry(root: HTMLElement, elementId: string, text: string): TextGeometry {
  const board = root.closest('.office-ppt-board');
  const scene = board?.querySelector('.office-ppt-scene');
  const group = [...(scene?.querySelectorAll<SVGGElement>('[data-element]') ?? [])].find(
    (node) => node.getAttribute('data-element') === elementId
  );
  const result: TextGeometry = { carets: [], glyphs: [] };
  if (!group) return result;
  const input = group
    .querySelector('[data-office-text-layout]')
    ?.getAttribute('data-office-text-layout');
  const paragraphs: string[] = input
    ? (JSON.parse(input) as { paragraphs: { runs: { text: string }[] }[] }).paragraphs.map(
        (paragraph) => paragraph.runs.map((run) => run.text).join('')
      )
    : text.split('\n');
  const offsets: number[] = [];
  let offset = 0;
  for (const paragraph of paragraphs) {
    offsets.push(offset);
    offset += [...paragraph].length + 1;
  }
  const rect = root.getBoundingClientRect();
  const point = (matrix: DOMMatrix, x: number, y: number) => ({
    x: matrix.a * x + matrix.c * y + matrix.e - rect.left,
    y: matrix.b * x + matrix.d * y + matrix.f - rect.top
  });
  [...group.querySelectorAll<SVGTextElement>('text[data-paragraph-index]')].forEach(
    (line, lineIndex) => {
      const paragraph = Number(line.getAttribute('data-paragraph-index'));
      const base = offsets[paragraph];
      if (base === undefined) return;
      const spans = [...line.querySelectorAll<SVGTSpanElement>('tspan[data-text-start]')];
      for (const span of spans) {
        if (typeof span.getStartPositionOfChar !== 'function') continue;
        const matrix = span.getScreenCTM();
        if (!matrix) continue;
        const start = base + Number(span.getAttribute('data-text-start'));
        const value = span.textContent ?? '';
        const scalars = [...value];
        const count = span.getNumberOfChars();
        let utf16 = 0;
        for (let index = 0; index < scalars.length; index++) {
          const char = scalars[index]!;
          const at = count === value.length ? utf16 : index;
          const last = Math.min(count - 1, at + (count === value.length ? char.length : 1) - 1);
          utf16 += char.length;
          if (at >= count) continue;
          const from = span.getStartPositionOfChar(at);
          const to = span.getEndPositionOfChar(last);
          const extent = span.getExtentOfChar(at);
          const endExtent = span.getExtentOfChar(last);
          const y = Math.min(extent.y, endExtent.y);
          const bottom = Math.max(extent.y + extent.height, endExtent.y + endExtent.height);
          const topLeft = point(matrix, from.x, y);
          const bottomLeft = point(matrix, from.x, bottom);
          const topRight = point(matrix, to.x, y);
          const bottomRight = point(matrix, to.x, bottom);
          result.carets.push({
            offset: start + index,
            line: lineIndex,
            top: topLeft,
            bottom: bottomLeft
          });
          result.carets.push({
            offset: start + index + 1,
            line: lineIndex,
            top: topRight,
            bottom: bottomRight
          });
          result.glyphs.push({
            start: start + index,
            end: start + index + 1,
            points: [topLeft, topRight, bottomRight, bottomLeft]
          });
        }
      }
      // Empty paragraphs still have a real baseline and a reachable insertion point.
      if (!spans.some((span) => span.textContent)) {
        const matrix = line.getScreenCTM?.();
        if (!matrix) return;
        const count = line.getNumberOfChars?.() ?? 0;
        const x = count ? line.getEndPositionOfChar(count - 1).x : Number(line.getAttribute('x'));
        const y = Number(line.getAttribute('y'));
        const height = Number(line.getAttribute('data-font-size')) || 24;
        result.carets.push({
          offset: base + Number(line.getAttribute('data-line-start') ?? 0),
          line: lineIndex,
          top: point(matrix, x, y - height * 0.85),
          bottom: point(matrix, x, y + height * 0.15)
        });
      }
    }
  );
  // Native editing positions are grapheme boundaries, while persisted ranges use scalars.
  const boundaries = new Set<number>([0, [...text].length]);
  let scalar = 0;
  for (const segment of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)) {
    boundaries.add(scalar);
    scalar += [...segment.segment].length;
  }
  result.carets = result.carets.filter((caret) => boundaries.has(caret.offset));
  return result;
}

export function nearestTextCaret(
  geometry: TextGeometry,
  x: number,
  y: number
): TextCaret | undefined {
  return geometry.carets.reduce<TextCaret | undefined>((nearest, caret) => {
    const distance = (candidate: TextCaret) => {
      const minY = Math.min(candidate.top.y, candidate.bottom.y);
      const maxY = Math.max(candidate.top.y, candidate.bottom.y);
      const dy = y < minY ? minY - y : y > maxY ? y - maxY : 0;
      return (candidate.top.x - x) ** 2 + dy ** 2 * 16;
    };
    return !nearest || distance(caret) < distance(nearest) ? caret : nearest;
  }, undefined);
}
