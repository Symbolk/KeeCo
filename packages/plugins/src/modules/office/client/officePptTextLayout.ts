import {
  renderText,
  planTextBodyEdit,
  restoreFontMetrics,
  type DisplayParagraph,
  type DisplayRun,
  type TextLayoutInput
} from '@keeco/office-kernel/text';
import type { OfficeElement } from '@keeco/shared/api/types/office';
import { officeTextPatch } from './officeTextEdit';

/** Apply the same minimal, scalar-indexed style inheritance as replaceTextRange. */
export function draftParagraphs(
  paragraphs: DisplayParagraph[],
  text: string,
  explicitSoftBreakOffsets?: number[]
): DisplayParagraph[] {
  const sourceText = paragraphs
    .map((paragraph) => paragraph.runs.map((run) => run.text).join(''))
    .join('\n');
  const bodyPatch = officeTextPatch(sourceText, text);
  let paragraphOffset = 0;
  const sameParagraph = paragraphs.find((paragraph) => {
    const end = paragraphOffset + [...paragraph.runs.map((run) => run.text).join('')].length;
    if (
      bodyPatch.range.startScalar >= paragraphOffset &&
      bodyPatch.range.endScalar <= end &&
      !bodyPatch.expectedText.includes('\n') &&
      !bodyPatch.text.includes('\n')
    )
      return true;
    paragraphOffset = end + 1;
    return false;
  });
  if (sameParagraph) {
    const source = sameParagraph;
    const from = bodyPatch.range.startScalar - paragraphOffset;
    const to = bodyPatch.range.endScalar - paragraphOffset;
    let offset = 0;
    let inserted = false;
    const runs = source.runs.map((run) => {
      const scalars = [...run.text];
      const start = offset;
      const end = start + scalars.length;
      offset = end;
      const insertion = from === to;
      const affected = insertion
        ? !inserted && from >= start && from <= end
        : end > from && start < to;
      if (!affected) return run;
      const prefix = scalars.slice(0, Math.max(0, from - start)).join('');
      const suffix = scalars.slice(Math.max(0, to - start)).join('');
      const replacement = inserted ? '' : bodyPatch.text;
      inserted = true;
      return { ...run, text: prefix + replacement + suffix };
    });
    if (!inserted && bodyPatch.text)
      runs.push({ ...(source.runs[0] ?? { fontSizePt: 18 }), text: bodyPatch.text });
    const delta = [...bodyPatch.text].length - (to - from);
    const softBreakOffsets = explicitSoftBreakOffsets
      ? explicitSoftBreakOffsets
          .filter(
            (softOffset) =>
              softOffset >= paragraphOffset &&
              softOffset <
                paragraphOffset + [...source.runs.map((run) => run.text).join('')].length + delta
          )
          .map((softOffset) => softOffset - paragraphOffset)
      : source.softBreakOffsets?.flatMap((softOffset) => {
          if (softOffset < from) return [softOffset];
          if (softOffset >= to) return [softOffset + delta];
          return [];
        });
    const edited: DisplayParagraph = {
      ...source,
      runs: runs.length ? runs : [{ ...(source.runs[0] ?? { fontSizePt: 18 }), text: '' }],
      ...(softBreakOffsets ? { softBreakOffsets } : {})
    };
    return paragraphs.map((paragraph) => (paragraph === source ? edited : paragraph));
  }
  const lines = text.split('\n');
  if (bodyPatch.expectedText.includes('\n') || bodyPatch.text.includes('\n'))
    return structuralDraftParagraphs(
      paragraphs,
      sourceText,
      text,
      bodyPatch,
      explicitSoftBreakOffsets
    );
  return lines.map((line, index) => {
    const source = paragraphs[Math.min(index, paragraphs.length - 1)];
    const fallback: DisplayRun = source?.runs[0] ?? { text: '', fontSizePt: 18 };
    if (!source || lines.length !== paragraphs.length)
      return {
        ...source,
        align: source?.align ?? 'left',
        level: source?.level ?? 0,
        runs: [{ ...fallback, text: line }]
      };
    const before = source.runs.map((run) => run.text).join('');
    if (before === line) return source;
    const patch = officeTextPatch(before, line);
    const from = patch.range.startScalar;
    const to = patch.range.endScalar;
    let offset = 0;
    let inserted = false;
    const runs = source.runs.map((run) => {
      const scalars = [...run.text];
      const start = offset;
      const end = start + scalars.length;
      offset = end;
      const insertion = from === to;
      const affected = insertion
        ? !inserted && from >= start && from <= end
        : end > from && start < to;
      if (!affected) return run;
      const prefix = scalars.slice(0, Math.max(0, from - start)).join('');
      const suffix = scalars.slice(Math.max(0, to - start)).join('');
      const replacement = inserted ? '' : patch.text;
      inserted = true;
      // Keep empty native runs: their font size still contributes to line height.
      return { ...run, text: prefix + replacement + suffix };
    });
    if (!inserted && patch.text) runs.push({ ...fallback, text: patch.text });
    return { ...source, runs: runs.length ? runs : [{ ...fallback, text: '' }] };
  });
}

function structuralDraftParagraphs(
  paragraphs: DisplayParagraph[],
  sourceText: string,
  text: string,
  patch: ReturnType<typeof officeTextPatch>,
  explicitSoftBreakOffsets?: number[]
): DisplayParagraph[] {
  const before = [...sourceText];
  const after = [...text];
  const changedStart = patch.range.startScalar;
  const changedEnd = patch.range.endScalar;
  const delta = after.length - before.length;
  const preservedSoftBreaks: number[] = [];
  let paragraphOffset = 0;
  for (const paragraph of paragraphs) {
    for (const offset of paragraph.softBreakOffsets ?? []) {
      const globalOffset = paragraphOffset + offset;
      const targetOffset =
        globalOffset < changedStart
          ? globalOffset
          : globalOffset >= changedEnd
            ? globalOffset + delta
            : undefined;
      if (targetOffset !== undefined && after[targetOffset] === '\n')
        preservedSoftBreaks.push(targetOffset);
    }
    paragraphOffset += [...paragraph.runs.map((run) => run.text).join('')].length + 1;
  }
  if (explicitSoftBreakOffsets) {
    preservedSoftBreaks.length = 0;
    for (const offset of explicitSoftBreakOffsets)
      if (after[offset] === '\n') preservedSoftBreaks.push(offset);
  }

  let marker = '\uE000';
  while (sourceText.includes(marker) || text.includes(marker))
    marker = String.fromCodePoint(marker.codePointAt(0)! + 1);
  const markerOffsets = new Set(preservedSoftBreaks);
  const mark = (value: string, start: number) =>
    [...value]
      .map((character, index) => (markerOffsets.has(start + index) ? marker : character))
      .join('');
  const markedParagraphs: DisplayParagraph[] = [];
  paragraphOffset = 0;
  for (const paragraph of paragraphs) {
    let runOffset = 0;
    markedParagraphs.push({
      ...paragraph,
      runs: paragraph.runs.map((run) => {
        const sourceSoftBreaks = new Set(paragraph.softBreakOffsets ?? []);
        const value = [...run.text]
          .map((character, index) => (sourceSoftBreaks.has(runOffset + index) ? marker : character))
          .join('');
        runOffset += [...run.text].length;
        return { ...run, text: value };
      })
    });
    paragraphOffset += [...paragraph.runs.map((run) => run.text).join('')].length + 1;
  }
  const markedText = mark(text, 0);
  return planTextBodyEdit(markedParagraphs, markedText).map((planned) => {
    const sourceParagraph = paragraphs[planned.paragraphIndex]!;
    const softBreakOffsets: number[] = [];
    let outputOffset = 0;
    const runs = planned.runs.map((run) => {
      const style = paragraphs[run.paragraphIndex]?.runs[run.runIndex] ?? { fontSizePt: 18 };
      let value = '';
      for (const character of run.text) {
        if (character === marker) softBreakOffsets.push(outputOffset);
        value += character === marker ? '\n' : character;
        outputOffset++;
      }
      return { ...style, text: value };
    });
    const result: DisplayParagraph = { ...sourceParagraph, runs };
    if (softBreakOffsets.length) result.softBreakOffsets = softBreakOffsets;
    else delete result.softBreakOffsets;
    return result;
  });
}

/** Older previews without a layout contract can still edit through the shared renderer. */
function fallbackLayout(element: OfficeElement, group: Element): TextLayoutInput {
  const first = group.querySelector('tspan[data-text-start]');
  const renderedSize = Number.parseFloat(first?.getAttribute('font-size') ?? '');
  const fontSizePt = Number.isFinite(renderedSize)
    ? renderedSize / 1.333
    : (element.fontSizePt ?? 18);
  const inset = element.textInsetsEmu;
  const x = ((element.xEmu ?? 0) + (inset?.left ?? 91440)) / 9525;
  const y = ((element.yEmu ?? 0) + (inset?.top ?? 45720)) / 9525;
  let offset = 0;
  const paragraphs: DisplayParagraph[] = element.paragraphs.map((paragraph) => {
    const start = offset;
    offset += [...paragraph.text].length + 1;
    const runs = paragraph.runs?.length
      ? paragraph.runs
      : [{ startScalar: start, endScalar: offset - 1 }];
    return {
      align: paragraph.align ?? element.align ?? 'left',
      level: 0,
      ...(paragraph.lineSpacing ? { lineSpacing: paragraph.lineSpacing } : {}),
      ...(paragraph.spaceBeforePt ? { spaceBeforePx: paragraph.spaceBeforePt * 1.333 } : {}),
      ...(paragraph.spaceAfterPt ? { spaceAfterPx: paragraph.spaceAfterPt * 1.333 } : {}),
      runs: runs.map((run) => ({
        text: [...paragraph.text].slice(run.startScalar - start, run.endScalar - start).join(''),
        fontSizePt: run.fontSizePt ?? fontSizePt,
        bold: run.bold ?? element.bold ?? false,
        italic: run.italic ?? element.italic ?? false,
        underline: run.underline ?? element.underline ?? false,
        strike: run.strike ?? element.strike ?? false,
        characterSpacingPt: run.characterSpacingPt ?? element.characterSpacingPt ?? 0,
        highlightColor: run.highlightColor ?? element.highlightColor ?? 'transparent',
        ...(run.baseline !== undefined ? { baseline: run.baseline } : {}),
        color: run.color ?? element.textColor ?? first?.getAttribute('fill') ?? '#19344B', // token-exempt: document ink fallback must match the stored slide, independent of the application theme.
        latin: run.latin ?? element.fontLatin ?? 'Arial',
        ea: run.ea ?? element.fontEa ?? '微软雅黑'
      }))
    };
  });
  return {
    paragraphs,
    x,
    y,
    width: Math.max(
      4,
      ((element.cxEmu ?? 0) - (inset?.left ?? 91440) - (inset?.right ?? 91440)) / 9525
    ),
    height: Math.max(
      4,
      ((element.cyEmu ?? 0) - (inset?.top ?? 45720) - (inset?.bottom ?? 45720)) / 9525
    ),
    anchor: element.textAnchor === 'center' ? 'ctr' : element.textAnchor === 'bottom' ? 'b' : 't',
    autofitScale: 1
  };
}

export function replaceSvgDraftText(
  parsed: Document,
  group: Element,
  element: OfficeElement,
  text: string,
  softBreakOffsets?: number[]
) {
  const previous = group.querySelector('[data-office-text-layout]');
  const input: TextLayoutInput = previous
    ? JSON.parse(previous.getAttribute('data-office-text-layout')!)
    : fallbackLayout(element, group);
  const fonts = restoreFontMetrics(
    JSON.parse(parsed.documentElement.getAttribute('data-office-fonts') ?? '[]')
  );
  const output = renderText(
    draftParagraphs(input.paragraphs, text, softBreakOffsets),
    input.x,
    input.y,
    input.width,
    input.height,
    input.anchor,
    input.autofitScale,
    fonts
  );
  const replacement = new DOMParser().parseFromString(
    `<svg xmlns="http://www.w3.org/2000/svg">${output}</svg>`,
    'image/svg+xml'
  ).documentElement.firstElementChild!;
  if (previous) previous.replaceWith(parsed.importNode(replacement, true));
  else {
    group.querySelectorAll('text').forEach((node) => node.remove());
    group.appendChild(parsed.importNode(replacement, true));
  }
}
