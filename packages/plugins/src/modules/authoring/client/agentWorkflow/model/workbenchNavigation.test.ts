import { expect, it } from 'vitest';
import { isDebugExecutionLocationUpdate } from './workbenchNavigation';
it('keeps execution-reference updates inside the same editor without bypassing resource changes', () => {
  const current = { pathname: '/market/workflow', search: '?id=one&tab=graph' };
  expect(
    isDebugExecutionLocationUpdate(current, {
      ...current,
      search: '?id=one&tab=graph&execution=run'
    })
  ).toBe(true);
  expect(
    isDebugExecutionLocationUpdate(
      { ...current, search: '?id=one&execution=run&tab=graph' },
      current
    )
  ).toBe(true);
  expect(
    isDebugExecutionLocationUpdate(current, {
      ...current,
      search: '?id=two&tab=graph&execution=run'
    })
  ).toBe(false);
  expect(isDebugExecutionLocationUpdate(current, { ...current, search: '?id=one&tab=other' })).toBe(
    false
  );
  expect(
    isDebugExecutionLocationUpdate(current, { ...current, pathname: '/market/workflows' })
  ).toBe(false);
  expect(
    isDebugExecutionLocationUpdate(current, {
      ...current,
      search: '?id=one&tab=graph&view=debug&node=start'
    })
  ).toBe(true);
});
