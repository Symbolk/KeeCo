import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useCollaborationTypewriter } from './useCollaborationTypewriter';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
it('animates appended text independently and flushes completion immediately', () => {
  vi.useFakeTimers();
  const a = renderHook(({ text, active }) => useCollaborationTypewriter(text, active), {
    initialProps: { text: 'A', active: true }
  });
  const b = renderHook(({ text }) => useCollaborationTypewriter(text, true), {
    initialProps: { text: 'B' }
  });
  a.rerender({ text: 'A123456789', active: true });
  b.rerender({ text: 'B987654321' });
  expect(a.result.current).toBe('A');
  act(() => vi.advanceTimersByTime(24));
  expect(a.result.current.length).toBeGreaterThan(1);
  expect(a.result.current.length).toBeLessThan(10);
  expect(b.result.current.startsWith('B')).toBe(true);
  a.rerender({ text: '修订后的完整结果', active: false });
  expect(a.result.current).toBe('修订后的完整结果');
  act(() => vi.advanceTimersByTime(1000));
  expect(b.result.current).toBe('B987654321');
});
it('renders history and non-prefix corrections immediately', () => {
  const { result, rerender } = renderHook(
    ({ text, active }) => useCollaborationTypewriter(text, active),
    { initialProps: { text: '历史全文', active: false } }
  );
  expect(result.current).toBe('历史全文');
  rerender({ text: '新的回答', active: true });
  expect(result.current).toBe('新的回答');
});
