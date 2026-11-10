import { expect, it } from 'vitest';
import { readContinuationSummary } from './sessionContinuation';

it('only decodes a bounded continuation draft and rejects malformed input', () => {
  expect(readContinuationSummary('#continue=' + encodeURIComponent('整理 A&B + C'))).toBe(
    '整理 A&B + C'
  );
  expect(readContinuationSummary('#continue=%FF')).toBeUndefined();
  expect(readContinuationSummary('#continue=' + 'x'.repeat(2001))).toBeUndefined();
  expect(readContinuationSummary('#continue=')).toBeUndefined();
  expect(readContinuationSummary('#other=hello')).toBeUndefined();
});
