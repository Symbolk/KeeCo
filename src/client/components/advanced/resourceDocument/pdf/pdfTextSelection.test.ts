import { afterEach, expect, it } from 'vitest';
import { indexPdfText, readPdfTextRange, restorePdfTextRange } from './pdfTextSelection';
afterEach(() => document.body.replaceChildren());
function fixture() {
  const root = document.createElement('div');
  const strings = ['前😀后', '', 'second'];
  const elements = strings.map((text) => {
    const span = document.createElement('span');
    span.textContent = text;
    root.append(span);
    return span;
  });
  document.body.append(root);
  return { root, elements, index: indexPdfText(root, elements, strings)! };
}
it('maps DOM UTF-16 across text items to the native scalar and synthetic-space basis', () => {
  const { index, elements } = fixture();
  const range = document.createRange();
  range.setStart(elements[0].firstChild!, 1);
  range.setEnd(elements[2].firstChild!, 3);
  const target = readPdfTextRange(index, range)!;
  expect(index.text).toBe('前😀后 second');
  expect(target).toEqual({ startCharacter: 1, endCharacter: 7 });
  expect([...index.text].slice(target.startCharacter, target.endCharacter).join('')).toBe(
    '😀后 sec'
  );
  const restored = restorePdfTextRange(index, target)!;
  expect(restored.startOffset).toBe(1);
  expect(restored.endOffset).toBe(3);
  expect(readPdfTextRange(index, restored)).toEqual(target);
});
it('supports select-all container boundaries and rejects half-surrogates, foreign ranges and malformed offsets', () => {
  const { index, elements, root } = fixture();
  const range = document.createRange();
  range.selectNodeContents(root);
  expect(readPdfTextRange(index, range)).toEqual({ startCharacter: 0, endCharacter: 10 });
  range.setStart(elements[0].firstChild!, 2);
  expect(readPdfTextRange(index, range)).toBeUndefined();
  range.selectNodeContents(document.body);
  expect(readPdfTextRange(index, range)).toBeUndefined();
  for (const target of [
    { startCharacter: -1, endCharacter: 1 },
    { startCharacter: 1, endCharacter: 99 },
    { startCharacter: 1.5, endCharacter: 2 },
    { startCharacter: 2, endCharacter: 2 }
  ])
    expect(restorePdfTextRange(index, target)).toBeUndefined();
});
it('refuses mismatched rendered text instead of producing an incorrect citation', () => {
  const { root, elements } = fixture();
  expect(indexPdfText(root, elements, ['changed', '', 'second'])).toBeUndefined();
  expect(indexPdfText(root, elements, ['short'])).toBeUndefined();
});
