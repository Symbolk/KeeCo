import { render, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceTabVisibility } from './WorkspaceTabVisibility';
import {
  resourceTab,
  readResourceTab,
  registerWorkspaceResource
} from './workspaceResourceRegistry';
import { workspaceTabLabel } from './workspaceTabLabel';
afterEach(cleanup);
it('only restores validated built-in resource descriptions and canonical UI keys', () => {
  const unregister = registerWorkspaceResource({
    id: 'test-resource',
    validateId: (id) => id === 'trusted',
    close: vi.fn()
  });
  try {
    expect(
      readResourceTab({
        ...resourceTab('test-resource', 'trusted', 'Test'),
        key: 'other',
        secret: 'never saved'
      })
    ).toEqual(resourceTab('test-resource', 'trusted', 'Test'));
    expect(readResourceTab(resourceTab('test-resource', 'untrusted', 'Test'))).toBeUndefined();
    expect(
      readResourceTab({ ...resourceTab('test-resource', 'trusted', 'Test'), version: 2 })
    ).toBeUndefined();
  } finally {
    unregister();
  }
  expect(readResourceTab(resourceTab('test-resource', 'trusted', 'Test'))).toBeUndefined();
});
it('disambiguates identical filenames without changing file identity', () => {
  const a = {
    key: 'a',
    kind: 'project-file' as const,
    projectId: 'project',
    path: 'server/index.ts',
    title: 'index.ts'
  };
  const b = { ...a, key: 'b', path: 'client/index.ts' };
  expect(workspaceTabLabel(a, [a, b]).label).toBe('server/index.ts');
  expect(workspaceTabLabel(b, [a, b]).label).toBe('client/index.ts');
  expect(workspaceTabLabel(a, [a]).label).toBe('index.ts');
});
it('does not initialize an unvisited resource, and hiding retains its component', () => {
  const mount = vi.fn();
  function View() {
    mount();
    return <span>screen</span>;
  }
  const view = render(
    <WorkspaceTabVisibility visible={false} lazy>
      <View />
    </WorkspaceTabVisibility>
  );
  expect(mount).not.toHaveBeenCalled();
  view.rerender(
    <WorkspaceTabVisibility visible lazy>
      <View />
    </WorkspaceTabVisibility>
  );
  expect(view.getByText('screen')).toBeTruthy();
  view.rerender(
    <WorkspaceTabVisibility visible={false} lazy>
      <View />
    </WorkspaceTabVisibility>
  );
  expect(view.getByText('screen')).toBeTruthy();
});
