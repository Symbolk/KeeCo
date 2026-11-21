import { expect, it } from 'vitest';
import { companionGreetingPrompt } from '../packages/plugins/src/modules/sessions/service/src/companion-greeting.js';
const compose = (last: string | null, recent = 1, empty = false) =>
  JSON.parse(
    companionGreetingPrompt({
      now: new Date('2026-10-11T01:00:00Z'),
      timeZone: 'Asia/Shanghai',
      lastInteraction: last ? new Date(last) : null,
      interactionsLast7Days: recent,
      empty
    })
      .split('\n')
      .at(-1)!
  );
it('passes real timing facts to the agent without fabricating a greeting', () => {
  expect(compose(null).daysSinceLastUserInteraction).toBeNull();
  expect(compose('2026-10-10T14:00:00Z').daysSinceLastUserInteraction).toBe(1);
  expect(compose('2026-10-08T14:00:00Z').daysSinceLastUserInteraction).toBe(3);
  expect(compose('2026-07-01T14:00:00Z').daysSinceLastUserInteraction).toBe(102);
});
it('uses the user calendar and separates account interaction from companion history', () => {
  expect(compose('2026-10-10T20:00:00Z').daysSinceLastUserInteraction).toBe(0);
  expect(compose('2026-10-10T20:00:00Z', 8, true)).toMatchObject({
    userInteractionsLast7Days: 8,
    companionHasUserMessages: false
  });
});
