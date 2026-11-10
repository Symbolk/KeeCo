import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
function worker() {
  const handlers: Record<string, (event: unknown) => void> = {};
  const showNotification = vi.fn(async () => {}),
    openWindow = vi.fn(async () => {});
  const self = {
    addEventListener: (kind: string, handler: (event: unknown) => void) => {
      handlers[kind] = handler;
    },
    location: { origin: 'https://keeco.example' },
    registration: { showNotification },
    clients: { matchAll: async () => [], openWindow }
  };
  runInNewContext(readFileSync('public/keeco-notifications-sw.js', 'utf8'), { self, URL });
  return { handlers, showNotification, openWindow };
}
it('shows generic notifications and never opens an external or injected route', async () => {
  const w = worker();
  let task: Promise<unknown> | undefined;
  w.handlers.push!({
    data: {
      json: () => ({
        id: 'bad',
        route: 'https://evil.test',
        title: 'private task',
        body: 'private task'
      })
    },
    waitUntil: (p: Promise<unknown>) => {
      task = p;
    }
  });
  await task;
  expect(JSON.stringify(w.showNotification.mock.calls)).not.toContain('private task');
  expect(w.showNotification.mock.calls[0]).toEqual([
    expect.stringMatching(/\S/u),
    {
      body: '有新的结果或待处理事项',
      tag: 'companion:pending',
      renotify: false,
      data: { route: '/' }
    }
  ]);
  w.handlers.notificationclick!({
    notification: { close: () => {}, data: { route: '//evil.test' } },
    waitUntil: (p: Promise<unknown>) => {
      task = p;
    }
  });
  await task;
  expect(w.openWindow).toHaveBeenCalledWith('https://keeco.example/');
});
