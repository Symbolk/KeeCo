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

it('shows a tab beside the primary pane without activating it and clears the pane with its tab', () => {
  const { result } = renderHook(() => useWorkspaceTabs('compare'));
  act(() => ['a', 'b'].forEach((key) => result.current.open(file(key))));
  act(() => result.current.openCompare('a'));
  // Comparing never steals selection: the last opened tab stays active.
  expect(result.current.compare).toBe('a');
  expect(result.current.active).toBe('b');
  // Unknown keys cannot open a pane.
  act(() => result.current.openCompare('missing'));
  expect(result.current.compare).toBe('a');
  act(() => result.current.closeCompare());
  expect(result.current.compare).toBeNull();
  act(() => result.current.openCompare('a'));
  act(() => result.current.closeMany(['a']));
  expect(result.current.compare).toBeNull();
});
it('opens a snapshot tab in the background so comparison never interrupts the active editor', () => {
  const { result } = renderHook(() => useWorkspaceTabs('background'));
  act(() => result.current.open(file('draft')));
  const snapshot: SessionTab = {
    key: 'snapshot:draft:v1',
    kind: 'snapshot',
    title: 'draft v1',
    documentId: 'draft',
    version: 1,
    digest: 'ab'.repeat(32),
    name: 'draft',
    format: 'docx'
  };
  act(() => result.current.openBackground(snapshot));
  // The tab exists for the compare pane, but selection stays with the editor.
  expect(result.current.tabs.map((tab) => tab.key)).toEqual(['draft', 'snapshot:draft:v1']);
  expect(result.current.active).toBe('draft');
  // Reopening refreshes the tab in place without stealing selection either.
  act(() => result.current.openBackground({ ...snapshot, title: 'draft v1 固定' }));
  expect(result.current.tabs.at(-1)?.title).toBe('draft v1 固定');
  expect(result.current.active).toBe('draft');
  // The user can still select the snapshot explicitly when they want it.
  act(() => result.current.select(snapshot.key));
  expect(result.current.active).toBe(snapshot.key);
});
