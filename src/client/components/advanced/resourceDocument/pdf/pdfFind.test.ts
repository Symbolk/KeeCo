import { expect, it } from 'vitest';
import { pdfFindMatches } from './pdfFind';

it('finds case-insensitive, non-overlapping matches on a Unicode-scalar basis', () => {
  expect(pdfFindMatches('Alpha alpha ALPHA', 'alpha')).toEqual([
    { startCharacter: 0, endCharacter: 5 },
    { startCharacter: 6, endCharacter: 11 },
    { startCharacter: 12, endCharacter: 17 }
  ]);
  // Offsets count scalars, so an astral character is a single position.
  expect(pdfFindMatches('前😀后', '😀后')).toEqual([{ startCharacter: 1, endCharacter: 3 }]);
});

it('returns no matches for an empty or absent term', () => {
  expect(pdfFindMatches('anything', '')).toEqual([]);
  expect(pdfFindMatches('anything', 'missing')).toEqual([]);
});

it('never overlaps matches and tolerates terms longer than the text', () => {
  expect(pdfFindMatches('aaaa', 'aa')).toEqual([
    { startCharacter: 0, endCharacter: 2 },
    { startCharacter: 2, endCharacter: 4 }
  ]);
  expect(pdfFindMatches('hi', 'hello')).toEqual([]);
});
