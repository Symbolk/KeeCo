import type { OfficeCommand } from '@keeco/shared/api/office';
import type { WordFormatChange } from '@keeco/components/advanced/OfficeWordStyle';
import type { WordTextRange } from '@keeco/components/advanced/OfficeWordStyle';

export type WordTypingIntent = {
  documentId: string;
  blockId: string;
  text: string;
  caret: number;
  change: WordFormatChange;
  group?:
    { key: string; start: number; count: number; valueKey: string; revision: string } | undefined;
};

/** Anchor to the native caret so repeated characters do not move an insertion
 * to the end of an otherwise identical sequence. All offsets are Unicode scalars. */
export function wordInputDifference(before: string, after: string, caret?: WordTextRange) {
  const oldChars = [...before],
    newChars = [...after];
  let end = oldChars.length,
    nextEnd = newChars.length;
  if (caret?.count === 0 && caret.start <= newChars.length) {
    const tail = newChars.slice(caret.start).join('');
    const previousEnd = oldChars.length - (newChars.length - caret.start);
    if (previousEnd >= 0 && oldChars.slice(previousEnd).join('') === tail) {
      end = previousEnd;
      nextEnd = caret.start;
    }
  }
  while (end > 0 && nextEnd > 0 && oldChars[end - 1] === newChars[nextEnd - 1]) {
    // A collapsed caret marks the end of inserted text, including repeated letters.
    if (caret?.count === 0 && nextEnd === caret.start) break;
    end--;
    nextEnd--;
  }
  let start = 0;
  while (start < end && start < nextEnd && oldChars[start] === newChars[start]) start++;
  return { start, removed: end - start, inserted: nextEnd - start };
}

export function wordTypingChange(
  intent: WordTypingIntent,
  text: string,
  caret: WordTextRange | undefined,
  valueKey: string,
  revision: string,
  lastStagedKey: string | undefined,
  nextKey: () => string
): { intent: WordTypingIntent; key?: string | undefined; styles: OfficeCommand[] } {
  const difference = wordInputDifference(intent.text, text, caret);
  const previous = intent.group;
  const continues =
    previous &&
    previous.key === lastStagedKey &&
    previous.valueKey === valueKey &&
    previous.revision === revision &&
    difference.start >= previous.start &&
    difference.start + difference.removed <= previous.start + previous.count;
  const group = continues
    ? { ...previous, count: previous.count + difference.inserted - difference.removed }
    : difference.inserted > 0
      ? { key: nextKey(), start: difference.start, count: difference.inserted, valueKey, revision }
      : undefined;
  const styles: OfficeCommand[] = [];
  if (group?.count) {
    const scope = {
      type: 'setRunStyle',
      blockId: intent.blockId,
      start: group.start,
      count: group.count
    };
    const { clearFormatting, ...change } = intent.change;
    if (clearFormatting) styles.push({ ...scope, clearFormatting: true });
    if (Object.keys(change).length) styles.push({ ...scope, ...change });
  }
  return {
    intent: {
      ...intent,
      text,
      caret: caret?.start ?? difference.start + difference.inserted,
      group
    },
    key: group?.key,
    styles
  };
}
