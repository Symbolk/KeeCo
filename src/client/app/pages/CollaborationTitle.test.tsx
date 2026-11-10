import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CollaborationTitle } from './CollaborationTitle';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('hydrates history immediately, then types replacements without splitting emoji', () => {
  vi.useFakeTimers();
  const view = render(<CollaborationTitle title="原始请求" />);
  expect(view.container.textContent).toBe('原始请求');
  view.rerender(<CollaborationTitle title="周报👩‍💻" />);
  expect(view.container.textContent).not.toContain('原始请求');
  act(() => {
    vi.advanceTimersByTime(35);
  });
  expect(view.container.textContent).toBe('周');
  act(() => {
    vi.advanceTimersByTime(35);
  });
  expect(view.container.textContent).toBe('周报');
  act(() => {
    vi.advanceTimersByTime(35);
  });
  expect(view.container.textContent).toBe('周报👩‍💻');
  expect(vi.getTimerCount()).toBe(0);
});

it('cancels stale animations on replacement, identity changes and unmount', () => {
  vi.useFakeTimers();
  const view = render(<CollaborationTitle key="one" title="原始请求" />);
  view.rerender(<CollaborationTitle key="one" title="旧的生成标题" />);
  act(() => {
    vi.advanceTimersByTime(35);
  });
  view.rerender(<CollaborationTitle key="one" title="手动名称" />);
  act(() => {
    vi.advanceTimersByTime(500);
  });
  expect(view.container.textContent).toBe('手动名称');
  view.rerender(<CollaborationTitle key="two" title="另一个协作" />);
  expect(view.container.textContent).toBe('另一个协作');
  view.rerender(<CollaborationTitle key="two" title="正在生成" />);
  view.unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it('shows the completed title immediately when reduced motion is preferred', () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: true }))
  );
  const view = render(<CollaborationTitle title="原始请求" />);
  view.rerender(<CollaborationTitle title="新的标题" />);
  expect(view.container.textContent).toBe('新的标题');
  expect(vi.getTimerCount()).toBe(0);
});
