import type { OfficeSlide } from '@keeco/shared/api/types/office';

export interface DeckSearch {
  matchCount: number;
  unsafe: boolean;
}

const scalars = (text: string) => [...text];

/**
 * True when `offset` falls inside a grapheme cluster. The kernel runs the same
 * check (assertGraphemeBoundary in kernel/src/model.ts) and marks such a match
 * non-replaceable, which fails the whole replace-all transaction.
 */
function splitsGrapheme(text: string, offset: number): boolean {
  if (offset <= 0 || offset >= scalars(text).length) return false;
  let consumed = 0;
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(
    text
  )) {
    consumed += scalars(segment).length;
    if (consumed === offset) return false;
    if (consumed > offset) return true;
  }
  return false;
}

/**
 * Search counts must match the kernel's searchDeckText exactly: non-overlapping
 * indexOf occurrences over each paragraph's text, restricted to shapes the
 * kernel reports as editableVerified, with both range endpoints on grapheme
 * boundaries. A mismatch makes the kernel reject the whole transact, so the UI
 * counts the same way before offering "replace all".
 */
export function countMatches(slides: readonly OfficeSlide[], find: string): DeckSearch {
  if (!find || /[\r\n]/u.test(find)) return { matchCount: 0, unsafe: false };
  const findScalars = scalars(find).length;
  let matchCount = 0;
  let unsafe = false;
  for (const slide of slides) {
    for (const element of slide.elements) {
      const editable = element.kind === 'shape' && element.capability === 'editableVerified';
      for (const paragraph of element.paragraphs) {
        let cursor = 0;
        while (cursor <= paragraph.text.length - find.length) {
          const index = paragraph.text.indexOf(find, cursor);
          if (index < 0) break;
          matchCount += 1;
          if (editable) {
            // A match that starts or ends inside a grapheme cluster cannot be replaced.
            const startScalar = scalars(paragraph.text.slice(0, index)).length;
            if (
              splitsGrapheme(paragraph.text, startScalar) ||
              splitsGrapheme(paragraph.text, startScalar + findScalars)
            )
              unsafe = true;
          } else unsafe = true;
          cursor = index + find.length;
        }
      }
    }
  }
  return { matchCount, unsafe };
}
