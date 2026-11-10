import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import {
  PluginWorkspaceSurface,
  readPluginWorkspaceTab,
  type PluginWorkspaceTab
} from './workspace';

afterEach(cleanup);
const tab: PluginWorkspaceTab = {
  key: 'notes',
  kind: 'plugin',
  pluginKey: 'keeco.notes',
  view: 'record',
  version: 1,
  title: '记录'
};

it('only renders an exact owner and view, and removes an unavailable contribution', () => {
  const contributions = [
    { pluginKey: 'keeco.other', view: 'record', render: () => <p>别的插件</p> },
    { pluginKey: 'keeco.notes', view: 'other', render: () => <p>别的视图</p> },
    { pluginKey: 'keeco.notes', view: 'record', render: () => <p>当前内容</p> }
  ];
  const result = render(<PluginWorkspaceSurface tab={tab} contributions={contributions} />);
  expect(screen.getByText('当前内容')).toBeTruthy();
  expect(screen.queryByText('别的插件')).toBeNull();
  expect(screen.queryByText('别的视图')).toBeNull();
  result.rerender(<PluginWorkspaceSurface tab={tab} contributions={contributions.slice(0, 2)} />);
  expect(screen.queryByText('当前内容')).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('视图暂不可用');
  result.rerender(<PluginWorkspaceSurface tab={tab} contributions={contributions} />);
  expect(screen.getByText('当前内容')).toBeTruthy();
});

it('does not execute an ambiguous contribution', () => {
  const entry = {
    pluginKey: tab.pluginKey,
    view: tab.view,
    render: () => {
      throw new Error('must not execute');
    }
  };
  render(<PluginWorkspaceSurface tab={tab} contributions={[entry, entry]} />);
  expect(screen.getByRole('status')).toBeTruthy();
});

it('retains only bounded UI descriptor fields, never executable or authorization metadata', () => {
  expect(
    readPluginWorkspaceTab({
      ...tab,
      moduleUrl: 'https://invalid.example/module.js',
      token: 'secret'
    })
  ).toEqual(tab);
  for (const invalid of [
    null,
    [],
    { ...tab, version: 2 },
    { ...tab, view: ' ' },
    { ...tab, pluginKey: 'a'.repeat(257) }
  ])
    expect(readPluginWorkspaceTab(invalid)).toBeUndefined();
});
