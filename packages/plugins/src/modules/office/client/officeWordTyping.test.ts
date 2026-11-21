import { expect, it } from 'vitest';
import { wordInputDifference, wordTypingChange, type WordTypingIntent } from './officeWordTyping';
import { stageWordCommands, wordDraftBlock } from './officeWordEditing';
import type { OfficeCommand } from '@keeco/shared/api/types/office';

it('anchors insertion and deletion in repeated text to the actual caret', () => {
  expect(wordInputDifference('aaaa', 'aaaaa', { start: 2, count: 0 })).toEqual({
    start: 1,
    removed: 0,
    inserted: 1
  });
  expect(wordInputDifference('aaaa', 'aaa', { start: 1, count: 0 })).toEqual({
    start: 1,
    removed: 1,
    inserted: 0
  });
  expect(wordInputDifference('A😀ni', 'A😀你', { start: 3, count: 0 })).toEqual({
    start: 2,
    removed: 2,
    inserted: 1
  });
});

it('coalesces continuous typing, IME replacements and backspace into one styled text operation', () => {
  let intent: WordTypingIntent = {
    documentId: 'doc',
    blockId: 'p1',
    text: '前后',
    caret: 1,
    change: { bold: true, fontSizePt: 16 }
  };
  let staged: Record<string, OfficeCommand[]> = {};
  let sequence = 0;
  for (const [text, caret] of [
    ['前n后', 2],
    ['前ni后', 3],
    ['前你后', 2],
    ['前你好后', 3],
    ['前你后', 2]
  ] as const) {
    const next = wordTypingChange(
      intent,
      text,
      { start: caret, count: 0 },
      'block:p1',
      '1:false',
      Object.keys(staged).at(-1),
      () => `word-typing:p1:${++sequence}`
    );
    staged = stageWordCommands(staged, next.key!, [
      { type: 'setTextBody', blockId: 'p1', text },
      ...next.styles
    ]);
    intent = next.intent;
  }
  expect(sequence).toBe(1);
  expect(Object.values(staged).flat()).toEqual([
    { type: 'setTextBody', blockId: 'p1', text: '前你后' },
    { type: 'setRunStyle', blockId: 'p1', start: 1, count: 1, bold: true, fontSizePt: 16 }
  ]);
  const preview = wordDraftBlock({ blockId: 'p1', type: 'paragraph', text: '前后' }, staged);
  expect(
    preview.runs
      ?.filter((run) => run.format?.bold)
      .map((run) => run.text)
      .join('')
  ).toBe('你');
});

it('starts a new typing group across saving, other edits and segment boundaries', () => {
  const intent: WordTypingIntent = {
    documentId: 'doc',
    blockId: 'p1',
    text: '前你好后',
    caret: 3,
    change: { italic: true },
    group: { key: 'old', start: 1, count: 2, valueKey: 'block:p1', revision: '1:false' }
  };
  for (const [key, revision, last] of [
    ['block:p1', '1:true', 'old'],
    ['block:p1', '2:false', 'old'],
    ['block:p1', '1:false', 'format:p1'],
    ['word-segment:p1:1', '1:false', 'old']
  ]) {
    const next = wordTypingChange(
      intent,
      '前你好呀后',
      { start: 4, count: 0 },
      key!,
      revision!,
      last,
      () => 'new'
    );
    expect(next.key).toBe('new');
    expect(next.styles[0]).toMatchObject({ start: 3, count: 1, italic: true });
  }
});

it('clears formatting only on new text and applies subsequent explicit overrides separately', () => {
  const intent: WordTypingIntent = {
    documentId: 'doc',
    blockId: 'p1',
    text: '前后',
    caret: 1,
    change: { clearFormatting: true, bold: true }
  };
  const next = wordTypingChange(
    intent,
    '前新后',
    { start: 2, count: 0 },
    'block:p1',
    '1:false',
    undefined,
    () => 'new'
  );
  expect(next.styles).toEqual([
    { type: 'setRunStyle', blockId: 'p1', start: 1, count: 1, clearFormatting: true },
    { type: 'setRunStyle', blockId: 'p1', start: 1, count: 1, bold: true }
  ]);
});
