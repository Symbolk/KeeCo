import { expect, it } from 'vitest';
import { connectedCodingContent } from '../scripts/acceptance/connected-coding-content.js';
it('retains text and attachment text block order for real provider forwarding', () => {
  expect(connectedCodingContent.parse('hello')).toBe('hello');
  expect(
    connectedCodingContent.parse([
      { type: 'text', text: 'file: amounts.csv' },
      { type: 'text', text: 'amount\n0.10' }
    ])
  ).toBe('file: amounts.csv\namount\n0.10');
  expect(connectedCodingContent.parse(null)).toBeNull();
});
it('rejects non-text payloads instead of silently discarding their content', () => {
  expect(
    connectedCodingContent.safeParse([
      { type: 'image_url', image_url: { url: 'https://example.com/image.png' } }
    ]).success
  ).toBe(false);
});
