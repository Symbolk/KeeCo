import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it } from 'vitest';
import {
  renderText,
  layoutText,
  restoreFontMetrics,
  type DisplayParagraph
} from '@keeco/office-kernel/text';
import { draftParagraphs, replaceSvgDraftText } from './officePptTextLayout';
import { OfficePptScene } from './OfficePptScene';
import { selectedSvgTextStyles } from './OfficePptTextEditor';
import type { OfficeElement } from '@keeco/shared/api/types/office';

afterEach(cleanup);
const paragraphs: DisplayParagraph[] = [
  {
    align: 'left',
    level: 0,
    lineSpacing: 1.2,
    runs: [
      { text: 'AB', fontSizePt: 18, bold: true },
      { text: 'CD', fontSizePt: 24, color: '#123456', baseline: 30000 }
    ]
  }
];
const element = {
  elementId: 'shape',
  text: 'ABCD',
  paragraphs: [{ paragraphId: 'p', text: 'ABCD' }]
} as OfficeElement;

it('keeps underline ranges and toolbar styles independent of shifted glyphs and decoration copies', () => {
  const source: DisplayParagraph[] = [
    {
      align: 'left',
      level: 0,
      runs: [
        { text: 'A', fontSizePt: 24, underline: true },
        { text: '😀', fontSizePt: 18, underline: true, baseline: 30000, strike: true },
        { text: 'B', fontSizePt: 24 },
        { text: 'C', fontSizePt: 18, underline: true, baseline: -25000, color: '#ff0000' }
      ]
    }
  ];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg"><g data-element="shape">${renderText(source, 0, 0, 300, 200, 't', 1)}</g></svg>`;
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const ranges = [...parsed.querySelectorAll('[data-text-start]')];
  expect(ranges.map((span) => span.textContent).join('')).toBe('A😀BC');
  expect(ranges.map((span) => span.getAttribute('data-text-start'))).toEqual(['0', '1', '2', '3']);
  const layer = parsed.querySelector('[data-office-decoration="underline"]')!;
  expect(layer.getAttribute('aria-hidden')).toBe('true');
  expect(layer.getAttribute('pointer-events')).toBe('none');
  expect(layer.querySelector('[baseline-shift],[data-text-start]')).toBeNull();
  expect(layer.querySelectorAll('[text-decoration^="underline"]')).toHaveLength(2);
  const styles = selectedSvgTextStyles(svg, 'shape', [{ paragraphId: 'p', text: 'A😀BC' }], 0, 4);
  expect(styles.map((style) => style.underline)).toEqual([true, true, false, true]);
  expect(styles.map((style) => style.strike)).toEqual([false, true, false, false]);
});

it('reads the exact selected highlight including a cleared run without counting background copies', () => {
  const source: DisplayParagraph[] = [
    {
      align: 'left',
      level: 0,
      runs: [
        { text: 'A', fontSizePt: 24, highlightColor: '#ffff00' },
        { text: '😀', fontSizePt: 18, baseline: 30000, highlightColor: 'transparent' },
        { text: 'B', fontSizePt: 24, highlightColor: '#00ff00' }
      ]
    }
  ];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg"><g data-element="shape">${renderText(source, 0, 0, 300, 200, 't', 1)}</g></svg>`;
  const paragraphs = [{ paragraphId: 'p', text: 'A😀B' }];
  expect(selectedSvgTextStyles(svg, 'shape', paragraphs, 1, 2)).toEqual([
    expect.objectContaining({ highlightColor: 'transparent' })
  ]);
  expect(
    selectedSvgTextStyles(svg, 'shape', paragraphs, 0, 3).map((run) => run.highlightColor)
  ).toEqual(['#ffff00', 'transparent', '#00ff00']);
});

it.each(['AXCD', 'AB!CD', 'AB😀CD', 'AD', '', '第一段\n\n最后一段\n'])(
  'renders the same draft and acknowledged layout for %s',
  (text) => {
    const initial = renderText(paragraphs, 20, 30, 100, 200, 'ctr', 0.8);
    const parsed = new DOMParser().parseFromString(
      `<svg xmlns="http://www.w3.org/2000/svg"><g data-element="shape">${initial}</g></svg>`,
      'image/svg+xml'
    );
    const group = parsed.querySelector('[data-element]')!;
    replaceSvgDraftText(parsed, group, element, text);
    const expected = renderText(draftParagraphs(paragraphs, text), 20, 30, 100, 200, 'ctr', 0.8);
    const acknowledged = new DOMParser().parseFromString(
      `<svg xmlns="http://www.w3.org/2000/svg">${expected}</svg>`,
      'image/svg+xml'
    );
    const attributes = (root: ParentNode) =>
      [...root.querySelectorAll('text')]
        .flatMap((line) => [line, ...line.querySelectorAll('tspan')])
        .map((node) => ({
          name: node.tagName,
          text: node.textContent,
          attrs: [...node.attributes].map((a) => [a.name, a.value])
        }));
    expect(attributes(group)).toEqual(attributes(acknowledged));
  }
);
it('keeps a soft break compact in a single-paragraph live text draft', () => {
  const source: DisplayParagraph[] = [
    {
      align: 'left',
      level: 0,
      softBreakOffsets: [2],
      runs: [{ text: 'AB\nCD', fontSizePt: 18 }]
    }
  ];
  const draft = draftParagraphs(source, 'AB\nCD!');
  expect(draft).toHaveLength(1);
  expect(draft[0]!.softBreakOffsets).toEqual([2]);
  expect(draft[0]!.runs.map((run) => run.text).join('')).toBe('AB\nCD!');
  const sourceLines = layoutText(source, 0, 0, 400, 200, 't', 1).lines;
  const draftLines = layoutText(draft, 0, 0, 400, 200, 't', 1).lines;
  const sourceGap = sourceLines[1]!.baselineY - sourceLines[0]!.baselineY;
  const draftGap = draftLines[1]!.baselineY - draftLines[0]!.baselineY;
  expect(draftGap).toBe(sourceGap);
  expect(draftGap).toBeLessThan(sourceLines[0]!.lineHeight);
});
it('keeps an inserted paragraph at normal spacing after a native soft break', () => {
  const source: DisplayParagraph[] = [
    {
      align: 'left',
      level: 0,
      softBreakOffsets: [2],
      runs: [{ text: 'AB\nCD', fontSizePt: 18 }]
    }
  ];
  const draft = draftParagraphs(source, 'AB\nCD\nEF');
  expect(draft).toHaveLength(2);
  expect(draft[0]!.softBreakOffsets).toEqual([2]);
  expect(draft[1]!.softBreakOffsets).toBeUndefined();
  const lines = layoutText(draft, 0, 0, 400, 200, 't', 1).lines;
  const softGap = lines[1]!.baselineY - lines[0]!.baselineY;
  const paragraphGap = lines[2]!.baselineY - lines[1]!.baselineY;
  expect(softGap / lines[0]!.lineHeight).toBeCloseTo(0.75);
  expect(paragraphGap / lines[1]!.lineHeight).toBeCloseTo(1);
});
it('uses the live input soft-break offsets before the native edit is acknowledged', () => {
  const source: DisplayParagraph[] = [
    { align: 'left', level: 0, runs: [{ text: 'ABCD', fontSizePt: 18 }] }
  ];
  const draft = draftParagraphs(source, 'AB\nCD', [2]);
  expect(draft).toHaveLength(1);
  expect(draft[0]!.softBreakOffsets).toEqual([2]);
  const lines = layoutText(draft, 0, 0, 400, 200, 't', 1).lines;
  expect((lines[1]!.baselineY - lines[0]!.baselineY) / lines[0]!.lineHeight).toBeCloseTo(0.75);
});
it('keeps the same compact baseline through optimistic SVG draft replacement', () => {
  const source: DisplayParagraph[] = [
    {
      align: 'left',
      level: 0,
      softBreakOffsets: [2],
      runs: [{ text: 'AB\nCD', fontSizePt: 18 }]
    }
  ];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg"><g data-element="shape">${renderText(source, 0, 0, 300, 200, 't', 1)}</g></svg>`;
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const group = parsed.querySelector('[data-element]')!;
  replaceSvgDraftText(
    parsed,
    group,
    {
      ...element,
      text: 'AB\nCD',
      paragraphs: [{ paragraphId: 'p', text: 'AB\nCD' }]
    },
    'AB\nCD!'
  );
  const lines = [...group.querySelectorAll('text[data-line-index]')];
  expect(lines).toHaveLength(2);
  expect(lines.map((line) => line.getAttribute('data-paragraph-index'))).toEqual(['0', '0']);
  const gap = Number(lines[1]!.getAttribute('y')) - Number(lines[0]!.getAttribute('y'));
  const lineHeight =
    Number(lines[0]!.getAttribute('data-line-height')) *
    Number(lines[0]!.getAttribute('data-font-size'));
  expect(gap / lineHeight).toBeCloseTo(0.75);
});
it('renders a just-inserted soft break compact before the native save is acknowledged', () => {
  const source: DisplayParagraph[] = [
    { align: 'left', level: 0, runs: [{ text: 'ABCD', fontSizePt: 18 }] }
  ];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg"><g data-element="shape">${renderText(source, 0, 0, 300, 200, 't', 1)}</g></svg>`;
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const group = parsed.querySelector('[data-element]')!;
  replaceSvgDraftText(
    parsed,
    group,
    { ...element, text: 'ABCD', paragraphs: [{ paragraphId: 'p', text: 'ABCD' }] },
    'AB\nCD',
    [2]
  );
  const lines = [...group.querySelectorAll('text[data-line-index]')];
  expect(lines).toHaveLength(2);
  expect(lines.map((line) => line.getAttribute('data-paragraph-index'))).toEqual(['0', '0']);
  const gap = Number(lines[1]!.getAttribute('y')) - Number(lines[0]!.getAttribute('y'));
  const lineHeight =
    Number(lines[0]!.getAttribute('data-line-height')) *
    Number(lines[0]!.getAttribute('data-font-size'));
  expect(gap / lineHeight).toBeCloseTo(0.75);
});
it('inherits the next run on replacement but the preceding run on boundary insertion', () => {
  const replace = draftParagraphs(paragraphs, 'ABXD')[0]!;
  expect(replace.runs.find((run) => run.text === 'XD')).toMatchObject({
    fontSizePt: 24,
    color: '#123456',
    baseline: 30000
  });
  const insert = draftParagraphs(paragraphs, 'AB!CD')[0]!;
  expect(insert.runs.find((run) => run.text === 'AB!')).toMatchObject({
    fontSizePt: 18,
    bold: true
  });
});
it('keeps embedded font measurements explicit and independent between documents', () => {
  const p: DisplayParagraph[] = [
    { align: 'left', level: 0, runs: [{ text: 'AAAA', fontSizePt: 18 }] }
  ];
  const large = restoreFontMetrics([{ '65': 2 }]);
  const small = restoreFontMetrics([{ '65': 0.1 }]);
  const layout = (fonts: typeof large) => layoutText(p, 0, 0, 60, 200, 't', 1, fonts);
  expect(layout(large).lines).toHaveLength(4);
  expect(layout(small).lines).toHaveLength(1);
  expect(layout(large)).toEqual(layout(large));
  expect(layout([]).lines.length).toBeGreaterThan(1);
});
it('isolates SVG references between scenes and strips executable and remote content', () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="paint"><stop offset="0" stop-color="red"/></linearGradient></defs><g data-element="shape" transform="translate(10 20)"><rect fill="url(#paint)"/><text font-family="Arial" font-size="24">ABC</text></g><script>alert(1)</script><image href="https://example.invalid/private" onload="alert(1)"/><foreignObject><div>HTML</div></foreignObject></svg>';
  const { container } = render(
    createElement(
      'div',
      {},
      createElement(OfficePptScene, { svg, label: 'one', onClick: () => {} }),
      createElement(OfficePptScene, { svg, label: 'two', onClick: () => {} })
    )
  );
  const scenes = [...container.querySelectorAll('.office-ppt-scene')];
  const ids = scenes.map((scene) => scene.querySelector('linearGradient')!.id);
  expect(ids[0]).not.toBe(ids[1]);
  scenes.forEach((scene, index) => {
    expect(scene.querySelector('rect')?.getAttribute('fill')).toBe(`url(#${ids[index]})`);
    expect(scene.querySelector('[data-element]')?.getAttribute('transform')).toBe(
      'translate(10 20)'
    );
    expect(scene.querySelector('text')?.getAttribute('font-family')).toBe('Arial');
    expect(scene.querySelector('script,foreignObject,[onload],[href]')).toBeNull();
  });
});

it.each([
  ['X\nAB\nCD', [4]],
  ['AB\nC\nD', [2]],
  ['ABCD', []]
])('preserves soft-break structure through a structural draft edit: %s', (text, offsets) => {
  const source: DisplayParagraph[] = [
    { align: 'left', level: 0, softBreakOffsets: [2], runs: [{ text: 'AB\nCD', fontSizePt: 18 }] }
  ];
  const draft = draftParagraphs(source, text);
  let start = 0;
  const actual: number[] = [];
  for (const paragraph of draft) {
    actual.push(...(paragraph.softBreakOffsets ?? []).map((offset) => start + offset));
    start += [...paragraph.runs.map((run) => run.text).join('')].length + 1;
  }
  expect(draft.map((paragraph) => paragraph.runs.map((run) => run.text).join('')).join('\n')).toBe(
    text
  );
  expect(actual).toEqual(offsets);
});
