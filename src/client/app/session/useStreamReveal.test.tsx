import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useStreamReveal } from './useStreamReveal';
let frames: Map<number, FrameRequestCallback>;
let serial: number;
beforeEach(() => {
  frames = new Map();
  serial = 0;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.set(++serial, callback);
    return serial;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    frames.delete(id);
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function tick(time: number) {
  act(() => {
    const queued = [...frames.values()];
    frames.clear();
    queued.forEach((callback) => callback(time));
  });
}
it('shows new deltas even when multiple updates arrive before the next frame', () => {
  const { result, rerender } = renderHook(
    ({ text }) => useStreamReveal({ m: { epoch: 'e', text } }),
    { initialProps: { text: '甲' } }
  );
  for (const text of ['甲乙', '甲乙丙', '甲乙丙丁']) rerender({ text });
  expect(window.cancelAnimationFrame).not.toHaveBeenCalled();
  expect(frames.size).toBe(1);
  tick(16);
  expect(result.current.m?.text.length).toBeGreaterThan(0);
  tick(32);
  expect(result.current.m?.text).toBe('甲乙丙丁');
});
it('clears superseded attempts immediately and cancels outstanding work on unmount', () => {
  const { result, rerender, unmount } = renderHook(
    ({ epoch, text }) => useStreamReveal({ m: { epoch, text } }),
    { initialProps: { epoch: 'old', text: '旧内容' } }
  );
  tick(16);
  rerender({ epoch: 'new', text: '新的长回复内容'.repeat(20) });
  expect(result.current.m).toBeUndefined();
  tick(32);
  expect(result.current.m?.text.startsWith('新的')).toBe(true);
  unmount();
  expect(frames.size).toBe(0);
});
it('removes committed previews and does not reveal a dangling surrogate', () => {
  const { result, rerender } = renderHook(
    ({ text }) => useStreamReveal(text ? { m: { epoch: 'e', text } } : {}),
    { initialProps: { text: 'ab😀末尾' } }
  );
  tick(16);
  expect(result.current.m?.text).toBe('ab😀');
  rerender({ text: '' });
  expect(result.current.m).toBeUndefined();
});
