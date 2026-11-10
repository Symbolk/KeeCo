import { afterEach, expect, it, vi } from 'vitest';
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});
it('sibling login invalidates identity without allowing bootstrap loops, and logout propagates', async () => {
  let receive: ((event: { data: unknown }) => void) | undefined;
  const send = vi.fn();
  vi.stubGlobal(
    'BroadcastChannel',
    class {
      postMessage = send;
      addEventListener(_event: string, listener: typeof receive) {
        receive = listener;
      }
    }
  );
  vi.resetModules();
  const session = await import('./session');
  const listener = vi.fn();
  session.onSessionChange(listener);
  session.markSessionPresent();
  expect(send).not.toHaveBeenCalled();
  session.announceSessionActivation();
  expect(send).toHaveBeenCalledWith(true);
  listener.mockClear();
  send.mockClear();
  receive?.({ data: true });
  expect(listener).toHaveBeenCalledWith(true);
  expect(send).not.toHaveBeenCalled();
  session.markSessionAbsent();
  expect(send).toHaveBeenCalledWith(false);
  receive?.({ data: 'invalid' });
  expect(session.getSessionFlag()).toBe(false);
});
