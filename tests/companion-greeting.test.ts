import { expect, it } from 'vitest';
import { composeCompanionGreeting } from '../packages/session/src/companion-greeting.js';
const compose = (last: string | null, recent = 1, empty = false) =>
  composeCompanionGreeting({
    now: new Date('2026-10-11T01:00:00Z'),
    timeZone: 'Asia/Shanghai',
    lastInteraction: last ? new Date(last) : null,
    interactionsLast7Days: recent,
    empty
  });
it('distinguishes first contact, yesterday, days and months from actual interaction time', () => {
  expect(compose(null)).toContain('第一次');
  expect(compose('2026-10-10T14:00:00Z')).toContain('昨天');
  expect(compose('2026-10-08T14:00:00Z')).toContain('3 天');
  expect(compose('2026-07-01T14:00:00Z')).toContain('3 个月');
});
it('uses the user calendar and frequency without pretending there is companion content', () => {
  expect(compose('2026-10-10T20:00:00Z')).not.toContain('昨天');
  expect(compose('2026-10-10T20:00:00Z', 8)).toContain('常碰面');
  expect(compose('2026-10-10T20:00:00Z', 8, true)).toContain('还没在这里聊过');
});
