import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function worker() {
  const handlers: Record<string, (event: unknown) => void> = {};
  const openWindow = vi.fn(async () => {});
  const self = {
    addEventListener: (kind: string, handler: (event: unknown) => void) => {
      handlers[kind] = handler;
    },
    location: { origin: 'https://keeco.example' },
    clients: { matchAll: async () => [], openWindow }
  };
  runInNewContext(readFileSync('public/keeco-notifications-sw.js', 'utf8'), { self, URL });
  return { handlers, openWindow };
}

it('keeps only the click handler for notifications delivered by earlier versions', () => {
  expect(Object.keys(worker().handlers)).toEqual(['notificationclick']);
});

it.each([
  [
    '/session/01973989-1df8-707d-858c-4e4d34e67ac4?panel=goals',
    '/session/01973989-1df8-707d-858c-4e4d34e67ac4?panel=goals'
  ],
  ['//example.net', '/']
])('opens the safe session link for %s', async (route, expected) => {
  const { handlers, openWindow } = worker();
  let task: Promise<unknown> | undefined;
  const close = vi.fn();
  handlers.notificationclick!({
    notification: { close, data: { route } },
    waitUntil: (promise: Promise<unknown>) => {
      task = promise;
    }
  });
  await task;
  expect(close).toHaveBeenCalledOnce();
  expect(openWindow).toHaveBeenCalledWith(`https://keeco.example${expected}`);
});
