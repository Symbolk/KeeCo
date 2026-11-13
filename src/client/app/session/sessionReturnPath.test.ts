import { expect, it } from 'vitest';
import { sessionReturnPath } from './sessionReturnPath';

it.each(['/', '/?homeDevice=phone', '/automations/task-id', '/automations?tab=runs'])(
  'retains the originating task or session list %s',
  (path) => expect(sessionReturnPath(path)).toBe(path)
);
it.each([
  undefined,
  '//example.com',
  'https://example.com',
  '/settings',
  '/automations/../settings',
  '/automations\\evil'
])('rejects an unrelated or unsafe return destination %s', (path) =>
  expect(sessionReturnPath(path)).toBeUndefined()
);
