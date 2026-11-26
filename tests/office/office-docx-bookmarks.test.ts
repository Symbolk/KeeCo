import { expect, it } from 'vitest';
import { DocxFormatEngine } from '../../packages/plugins/src/modules/office/service/src/docx-format.js';
import { OoxmlPackage } from '../../packages/plugins/src/modules/office/service/src/ooxml-package.js';
import { validWordBookmarkName } from '../../packages/plugins/src/modules/office/service/src/docx-bookmarks.js';

const engine = new DocxFormatEngine();
const documentXml = (content: Uint8Array) =>
  new TextDecoder().decode(new OoxmlPackage(content).part('word/document.xml'));
const source = () =>
  engine.apply(engine.create('书签', 'blank').document, [
    { type: 'insertParagraph', text: '前😀链接后' }
  ]).document;
type Block = {
  blockId: string;
  text: string;
  editable: boolean;
  bookmarks?: { name: string; start: number; end: number }[];
};
const block = (content: Uint8Array) =>
  (engine.inspect(content).metadata.blocks as Block[]).find((b) => b.blockId === 'p2')!;

it('wraps an exact Unicode range in bookmarkStart/bookmarkEnd and reads it back', () => {
  const result = engine.apply(source(), [
    {
      type: 'setBookmark',
      blockId: 'p2',
      start: 1,
      count: 3,
      expectedText: '😀链接',
      name: 'Target'
    }
  ]).document;
  expect(block(result).bookmarks).toEqual([{ name: 'Target', start: 1, end: 4 }]);
  const xml = documentXml(result);
  expect(xml).toContain('<w:bookmarkStart w:id="0" w:name="Target"/>');
  expect(xml).toContain('<w:bookmarkEnd w:id="0"/>');
  // The paragraph stays editable and its text is unchanged.
  expect(block(result)).toMatchObject({ text: '前😀链接后', editable: true });
});

it('inserts a caret (point) bookmark when count is 0', () => {
  const result = engine.apply(source(), [
    { type: 'setBookmark', blockId: 'p2', start: 2, count: 0, expectedText: '', name: 'Caret' }
  ]).document;
  expect(block(result).bookmarks).toEqual([{ name: 'Caret', start: 2, end: 2 }]);
  expect(documentXml(result)).toContain(
    '<w:bookmarkStart w:id="0" w:name="Caret"/><w:bookmarkEnd w:id="0"/>'
  );
});

it('splits a run at a grapheme boundary and keeps formatting on both halves', () => {
  const styled = engine.apply(source(), [
    { type: 'setRunStyle', blockId: 'p2', start: 0, count: 5, bold: true }
  ]).document;
  const result = engine.apply(styled, [
    { type: 'setBookmark', blockId: 'p2', start: 2, count: 2, expectedText: '链接', name: 'Mid' }
  ]).document;
  expect(block(result).bookmarks).toEqual([{ name: 'Mid', start: 2, end: 4 }]);
  const runs = block(result) as unknown as { runs: { text: string; format: { bold?: boolean } }[] };
  expect(runs.runs.map((r) => r.text).join('')).toBe('前😀链接后');
  // Every split half still carries the bold property the whole run had.
  expect(runs.runs.every((r) => r.format.bold === true)).toBe(true);
});

it('keeps a split inside a hyperlink inside the same link wrapper', () => {
  const linked = engine.apply(source(), [
    {
      type: 'setHyperlink',
      blockId: 'p2',
      start: 1,
      count: 3,
      expectedText: '😀链接',
      url: '#Target'
    },
    {
      type: 'setBookmark',
      blockId: 'p2',
      start: 1,
      count: 3,
      expectedText: '😀链接',
      name: 'Target'
    }
  ]).document;
  expect(block(linked).bookmarks).toEqual([{ name: 'Target', start: 1, end: 4 }]);
  const runs = block(linked) as unknown as { runs: { text: string; link?: string }[] };
  expect(
    runs.runs
      .filter((r) => r.link === '#Target')
      .map((r) => r.text)
      .join('')
  ).toBe('😀链接');
});

it('rejects a mismatched range, a duplicate name, an invalid name and a name collision case-insensitively', () => {
  const withBookmark = engine.apply(source(), [
    { type: 'setBookmark', blockId: 'p2', start: 0, count: 1, expectedText: '前', name: 'A' }
  ]).document;
  expect(() =>
    engine.apply(source(), [
      { type: 'setBookmark', blockId: 'p2', start: 0, count: 1, expectedText: '错', name: 'A' }
    ])
  ).toThrow(/no longer matches/);
  expect(() =>
    engine.apply(withBookmark, [
      { type: 'setBookmark', blockId: 'p2', start: 1, count: 1, expectedText: '😀', name: 'a' }
    ])
  ).toThrow(/already exists/);
  expect(() =>
    engine.apply(source(), [
      { type: 'setBookmark', blockId: 'p2', start: 0, count: 1, expectedText: '前', name: '1bad' }
    ])
  ).toThrow(/bookmark/i);
});

it('keeps unrelated package parts byte-identical', () => {
  const original = source();
  const result = engine.apply(original, [
    { type: 'setBookmark', blockId: 'p2', start: 0, count: 2, expectedText: '前😀', name: 'Keep' }
  ]).document;
  const before = new OoxmlPackage(original),
    after = new OoxmlPackage(result);
  for (const name of before.names().filter((n) => n !== 'word/document.xml'))
    expect(after.part(name)).toEqual(before.part(name));
});

it('validates bookmark names', () => {
  expect(validWordBookmarkName('Target')).toBe(true);
  expect(validWordBookmarkName('_x1')).toBe(true);
  expect(validWordBookmarkName('书签')).toBe(true);
  expect(validWordBookmarkName('')).toBe(false);
  expect(validWordBookmarkName('1abc')).toBe(false);
  expect(validWordBookmarkName('has space')).toBe(false);
  expect(validWordBookmarkName('a'.repeat(41))).toBe(false);
});
