import { expect, it, vi } from 'vitest';
import { approvedTabCloses, tabCloseTargets, tabCloseMenu } from './workspaceTabActions';
const tabs = ['a', 'b', 'c', 'd'].map((key) => ({ key }));
it('derives close targets from the clicked tab, including an inactive tab', () => {
  expect(tabCloseTargets(tabs, 'b', 'close')).toEqual(['b']);
  expect(tabCloseTargets(tabs, 'b', 'close-right')).toEqual(['c', 'd']);
  expect(tabCloseTargets(tabs, 'b', 'close-others')).toEqual(['a', 'c', 'd']);
  expect(tabCloseTargets(tabs, 'b', 'close-all')).toEqual(['a', 'b', 'c', 'd']);
  expect(tabCloseTargets(tabs, 'gone', 'close-all')).toEqual([]);
  expect(tabCloseMenu(tabs, 'd').map((item) => item?.key)).not.toContain('close-right');
});
it('stops at a rejected guard and does not discard later drafts or prompt twice', async () => {
  const guard = vi.fn(async (key) => key !== 'b');
  expect(await approvedTabCloses(['a', 'a', 'b', 'c'], guard)).toEqual(['a']);
  expect(guard.mock.calls.map((call) => call[0])).toEqual(['a', 'b']);
});
