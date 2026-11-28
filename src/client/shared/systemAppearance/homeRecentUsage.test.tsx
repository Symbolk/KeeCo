import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { homeRecentScope, recordHomeUsage, useHomeRecentUsage } from './homeRecentUsage';

const scope = homeRecentScope({
  id: 'user',
  accountId: 'account',
  name: '',
  email: '',
  roles: []
});

afterEach(() => localStorage.clear());

it('restores the memory shortcut and drops demo and retired entries', () => {
  localStorage.setItem(
    scope!,
    JSON.stringify([
      { kind: 'plugin', packageKey: '@keeco/plugins/appweave', entry: 'catalog' },
      { kind: 'plugin', packageKey: '@keeco/plugins/klein', entry: 'catalog' },
      { kind: 'application', id: 'automation' },
      { kind: 'application', id: 'knowledge' },
      { kind: 'template', id: 'report', name: '报告模板' },
      { kind: 'application', id: 'memory' },
      { kind: 'plugin', packageKey: '@keeco/plugins/klein', name: '灵玑拓镜' },
      { kind: 'plugin', packageKey: 'linkeemem', entry: 'workspace' }
    ])
  );
  const { result } = renderHook(() => useHomeRecentUsage(scope));
  const expected = [
    { kind: 'plugin', packageKey: 'linkeemem', entry: 'workspace' },
    { kind: 'plugin', packageKey: '@keeco/plugins/klein' }
  ];
  expect(result.current).toEqual(expected);
  act(() => recordHomeUsage(scope, [{ kind: 'agent', id: 'agent', name: '助手' }]));
  expect(JSON.parse(localStorage.getItem(scope!)!)).toEqual([
    { kind: 'agent', id: 'agent', name: '助手' },
    ...expected
  ]);
});
