import type { DocxBlock, OfficeCommand } from '../api/office';

/** Scalar (grapheme) length — setRunStyle ranges count grapheme clusters the
 * way the engine does (Intl.Segmenter granularity 'grapheme'), so surrogate
 * pairs, flag emoji and ZWJ sequences never split or drift a range. Code-point
 * spread is only a last-resort fallback for runtimes without Segmenter. */
const segmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new (
        Intl as unknown as {
          Segmenter: new (
            locale: string,
            options: { granularity: 'grapheme' }
          ) => { segment(input: string): Iterable<unknown> };
        }
      ).Segmenter('und', { granularity: 'grapheme' })
    : undefined;
const graphemes = (text: string): number =>
  segmenter ? [...segmenter.segment(text)].length : [...text].length;

export interface FontSubstitutionChoice {
  /** Missing family reported by the export receipt (substitutedFonts). */
  from: string;
  /** Host-verified replacement family the user chose (availableFonts). */
  to: string;
}

/**
 * Build setRunStyle commands that move every editable run carrying a
 * substituted family onto the chosen replacement (batch 32: acting on the
 * export receipt's degradation report instead of accepting silent fallback).
 *
 * Run-level formats win; a paragraph that carries the family only at block
 * level is re-set as a whole block. Families without a chosen replacement,
 * non-paragraph blocks, read-only (editable=false) and truncated paragraphs
 * produce no commands — a windowed or protected paragraph cannot be safely
 * mapped to scalar ranges and must stay honest rather than half-rewritten.
 */
export function fontSubstitutionCommands(
  blocks: DocxBlock[] | undefined,
  choices: FontSubstitutionChoice[]
): OfficeCommand[] {
  const targets = new Map<string, string>();
  for (const choice of choices) if (choice.from && choice.to) targets.set(choice.from, choice.to);
  if (targets.size === 0 || !blocks) return [];
  const commands: OfficeCommand[] = [];
  for (const block of blocks) {
    if (block.type !== 'paragraph' || block.editable === false || block.truncated) continue;
    const runs = block.runs ?? [];
    let offset = 0;
    let runHit = false;
    for (const run of runs) {
      const length = graphemes(run.text);
      const family = run.format?.fontEa;
      const replacement = family !== undefined ? targets.get(family) : undefined;
      if (replacement !== undefined) {
        runHit = true;
        commands.push({
          type: 'setRunStyle',
          blockId: block.blockId,
          start: offset,
          count: length,
          fontEa: replacement
        });
      }
      offset += length;
    }
    if (!runHit) {
      const family = block.format?.fontEa;
      const replacement = family !== undefined ? targets.get(family) : undefined;
      if (replacement !== undefined)
        commands.push({ type: 'setRunStyle', blockId: block.blockId, fontEa: replacement });
    }
  }
  return commands;
}
