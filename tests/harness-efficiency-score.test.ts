import { expect, it } from 'vitest';
// @ts-expect-error The standalone acceptance scorer is plain Node ESM.
import { scoreHarnessTask } from '../scripts/acceptance/harness-efficiency-score.mjs';

it('rejects a correct answer reached through redundant discovery, unrelated work or failure', () => {
  const turns = [
    { status: 'succeeded', final: 'a,b', intermediateReplies: 0, intermediatePreviews: 0 }
  ];
  const search = { ok: true, name: 'agent.capabilities' };
  const catalog = {
    ok: true,
    name: 'office.listthemes',
    themeIds: ['a', 'b'],
    modelResultCharacters: 500
  };
  const score = (tools: unknown[]) => scoreHarnessTask({ id: 'office', turns, tools });
  expect(score([search, catalog])).toBe(true);
  expect(score([search, search, catalog])).toBe(false);
  expect(score([search, { ok: true, name: 'session.search' }, catalog])).toBe(false);
  expect(score([...Array(12).fill({ ok: false, name: 'other' }), search, catalog])).toBe(false);
  expect(score([catalog, search])).toBe(false);
  expect(score([search, { ...catalog, modelResultCharacters: 36000 }])).toBe(false);
  expect(
    scoreHarnessTask({
      id: 'office',
      turns: [{ ...turns[0], intermediateReplies: 1 }],
      tools: [search, catalog]
    })
  ).toBe(false);
});

it('grades a supplied text attachment by its contents, zero calls and one public answer', () => {
  const grade = (intermediateReplies: number, tools: unknown[] = []) =>
    scoreHarnessTask({
      id: 'attachment',
      turns: [{ status: 'succeeded', final: 'MICA-742，37', intermediateReplies }],
      tools
    });
  expect(grade(0)).toBe(true);
  expect(grade(1)).toBe(false);
  expect(grade(0, [{ name: 'session.attachment.read', ok: true }])).toBe(false);
});
