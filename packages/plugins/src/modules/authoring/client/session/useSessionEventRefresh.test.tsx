import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useSessionEventRefresh } from './useSessionEventRefresh';
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
it('coalesces event bursts, refreshes during a continuous stream and cancels on session change', async () => {
  vi.useFakeTimers();
  const refresh = vi.fn();
  const hook = renderHook(({ head, scope }) => useSessionEventRefresh(true, scope, head, refresh), {
    initialProps: { head: 0, scope: 'a' }
  });
  for (let head = 1; head <= 10; head++) {
    hook.rerender({ head, scope: 'a' });
    await act(() => vi.advanceTimersByTimeAsync(50));
  }
  expect(refresh).toHaveBeenCalledTimes(1);
  hook.rerender({ head: 11, scope: 'a' });
  hook.rerender({ head: 0, scope: 'b' });
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('defers background event refresh until visible and cancels after unmount', async () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  const refresh = vi.fn();
  const hook = renderHook(({ head }) => useSessionEventRefresh(true, 'session', head, refresh), {
    initialProps: { head: 0 }
  });
  hook.rerender({ head: 1 });
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(refresh).not.toHaveBeenCalled();
  visibility.mockReturnValue('visible');
  act(() => document.dispatchEvent(new Event('visibilitychange')));
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(refresh).toHaveBeenCalledTimes(1);
  hook.rerender({ head: 2 });
  hook.unmount();
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(refresh).toHaveBeenCalledTimes(1);
});
