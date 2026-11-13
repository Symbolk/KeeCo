import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import {
  readDocumentOperationMode,
  setDocumentOperationMode,
  useDocumentOperationMode
} from './documentOperationMode';
afterEach(() => {
  cleanup();
  localStorage.clear();
});
it('persists independently per subject and observes changes from another window', () => {
  const view = renderHook(({ subject }) => useDocumentOperationMode(subject), {
    initialProps: { subject: 'a' }
  });
  act(() => {
    view.result.current[1]('edit');
  });
  expect(readDocumentOperationMode('a')).toBe('edit');
  view.rerender({ subject: 'b' });
  expect(view.result.current[0]).toBe('suggest');
  act(() => {
    localStorage.setItem('keeco.document-operation-mode.v1:b', 'analyze');
    window.dispatchEvent(
      new StorageEvent('storage', { key: 'keeco.document-operation-mode.v1:b' })
    );
  });
  expect(view.result.current[0]).toBe('analyze');
  view.unmount();
  expect(readDocumentOperationMode('a')).toBe('edit');
  expect(setDocumentOperationMode('invalid' as never, 'a')).toBe(false);
  expect(readDocumentOperationMode('a')).toBe('edit');
});
