import { describe, expect, it } from 'vitest';
import { requestHistoryTurns } from './requestHistory';

describe('requestHistoryTurns', () => {
  it('removes the user side of failed turns so retry history never reaches the model', () => {
    expect(
      requestHistoryTurns([
        { role: 'user', content: 'successful question' },
        { role: 'agent', content: 'successful answer' },
        { role: 'user', content: 'failed attempt' },
        { role: 'agent', content: 'gateway failed', failed: true },
        { role: 'user', content: 'next question' }
      ])
    ).toEqual([
      { role: 'user', content: 'successful question' },
      { role: 'agent', content: 'successful answer' },
      { role: 'user', content: 'next question' }
    ]);
  });
});
