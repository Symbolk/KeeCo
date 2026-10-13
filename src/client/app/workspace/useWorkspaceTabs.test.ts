import { act, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { useWorkspaceTabs, type SessionTab } from './useWorkspaceTabs';
const file = (key: string): SessionTab => ({
  key,
  kind: 'project-file',
  title: key,
  projectId: 'project',
  path: key
});
it('reorders existing resources without changing selection, then restores closed resources at their positions', () => {
  const { result } = renderHook(() => useWorkspaceTabs('one'));
  act(() => ['a', 'b', 'c'].forEach((key) => result.current.open(file(key))));
  act(() => result.current.reorder('c', 'a', false));
  expect(result.current.tabs.map((tab) => tab.key)).toEqual(['c', 'a', 'b']);
  expect(result.current.active).toBe('c');
  act(() => result.current.closeMany(['c', 'b']));
  expect(result.current.tabs.map((tab) => tab.key)).toEqual(['a']);
  act(() => result.current.restoreClosed(result.current.lastClosed!));
  expect(result.current.tabs.map((tab) => tab.key)).toEqual(['a', 'b']);
  act(() => result.current.restoreClosed(result.current.lastClosed!));
  expect(result.current.tabs.map((tab) => tab.key)).toEqual(['c', 'a', 'b']);
  expect(result.current.lastClosed).toBeUndefined();
});
it('bounds history, deduplicates manual reopen, and never carries history to another session', () => {
  const { result, rerender } = renderHook(({ scope }) => useWorkspaceTabs(scope), {
    initialProps: { scope: 'one' }
  });
  act(() => {
    for (let i = 0; i < 35; i++) {
      result.current.open(file(String(i)));
      result.current.close(String(i));
    }
  });
  expect(result.current.closed).toHaveLength(30);
  const old = result.current.lastClosed!;
  act(() => result.current.open(old.tab));
  expect(result.current.closed.some((item) => item.tab.key === old.tab.key)).toBe(false);
  const restoreOld = result.current.restoreClosed;
  rerender({ scope: 'two' });
  act(() => restoreOld(old));
  // A stale callback from the old scope cannot restore into the new scope.
  expect(result.current.closed).toHaveLength(0);
  expect(result.current.tabs).toHaveLength(0);
});

it('restores the original order after closing every tab, in repeated reopen order', () => {
  const { result } = renderHook(() => useWorkspaceTabs('one'));
  act(() => ['a', 'b', 'c', 'd'].forEach((key) => result.current.open(file(key))));
  act(() => result.current.closeMany(['a', 'b', 'c', 'd']));
  for (let i = 0; i < 4; i++) act(() => result.current.restoreClosed(result.current.lastClosed!));
  expect(result.current.tabs.map((tab) => tab.key)).toEqual(['a', 'b', 'c', 'd']);
});

it('restores position when the existing Office open effect races ahead of history restoration', () => {
  const { result } = renderHook(() => useWorkspaceTabs('one'));
  act(() => ['a', 'b', 'c'].forEach((key) => result.current.open(file(key))));
  act(() => result.current.close('b'));
  const entry = result.current.lastClosed!;
  act(() => result.current.open(entry.tab));
  act(() => result.current.restoreClosed(entry));
  expect(result.current.tabs.map((tab) => tab.key)).toEqual(['a', 'b', 'c']);
});
