import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { useProjectFileClipboard } from './projectFileClipboard';
import { markSessionAbsent } from '@keeco/shared/api/session';
afterEach(() => {
  act(() => markSessionAbsent());
  cleanup();
});
it('retains references across navigation but clears on account scope change and logout', () => {
  const clipboard = {
    projectId: 'project',
    entry: { key: 'a.txt', name: 'a.txt', folder: false },
    action: 'copy' as const,
    revision: 'observed'
  };
  const first = renderHook(({ scope }) => useProjectFileClipboard(scope), {
    initialProps: { scope: 'account-one' }
  });
  act(() => first.result.current[1](clipboard));
  first.unmount();
  const next = renderHook(({ scope }) => useProjectFileClipboard(scope), {
    initialProps: { scope: 'account-one' }
  });
  expect(next.result.current[0]).toBe(clipboard);
  next.rerender({ scope: 'account-two' });
  expect(next.result.current[0]).toBeUndefined();
  act(() => next.result.current[1](clipboard));
  act(() => markSessionAbsent());
  expect(next.result.current[0]).toBeUndefined();
});
