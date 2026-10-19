import { expect, it, vi } from 'vitest';
import { approvedTabCloses, tabCloseTargets, tabCloseMenu } from './workspaceTabActions';
const tabs = ['a', 'b', 'c', 'd'].map((key) => ({ key }));
it('derives close targets from the clicked tab, including an inactive tab', () => {
  expect(tabCloseTargets(tabs, 'b', 'close')).toEqual(['b']);
  expect(tabCloseTargets(tabs, 'b', 'close-right')).toEqual(['c', 'd']);
  expect(tabCloseTargets(tabs, 'b', 'close-others')).toEqual(['a', 'c', 'd']);
  expect(tabCloseTargets(tabs, 'b', 'close-all')).toEqual(['a', 'b', 'c', 'd']);
  expect(tabCloseTargets(tabs, 'gone', 'close-all')).toEqual([]);
  expect(tabCloseMenu(tabs, 'd')).toContainEqual({
    key: 'close-right',
    label: '关闭右侧标签页',
    disabled: true
  });
});
it('keeps close commands in a stable order and disables commands without targets', () => {
  const menu = tabCloseMenu([{ key: 'only' }], 'only');
  expect(menu).toEqual([
    { key: 'close', label: '关闭标签页', disabled: false },
    { key: 'close-right', label: '关闭右侧标签页', disabled: true },
    { key: 'close-others', label: '关闭其他标签页', disabled: true },
    { key: 'close-all', label: '关闭所有标签页', disabled: false }
  ]);
});
it('stops at a rejected guard and does not discard later drafts or prompt twice', async () => {
  const guard = vi.fn(async (key) => key !== 'b');
  expect(await approvedTabCloses(['a', 'a', 'b', 'c'], guard)).toEqual(['a']);
  expect(guard.mock.calls.map((call) => call[0])).toEqual(['a', 'b']);
});
