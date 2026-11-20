import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectFileUpdates } from './ProjectFileUpdates';
import { observeProjectFiles } from '@keeco/plugins/builtin/projects/client/projectApi';
vi.mock('@keeco/plugins/builtin/projects/client/projectApi', () => ({
  observeProjectFiles: vi.fn()
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
const flush = () =>
  act(async () => {
    await Promise.resolve();
  });
it('coalesces invalidation and reconciles after reconnect without treating failures as changes', async () => {
  vi.useFakeTimers();
  const listener = vi.fn();
  window.addEventListener('keeco-project-files-changed', listener);
  let revision = 'epoch:0';
  vi.mocked(observeProjectFiles).mockImplementation(async () => ({ state: 'watching', revision }));
  try {
    render(<ProjectFileUpdates projectId="p" />);
    await flush();
    expect(listener).not.toHaveBeenCalled();
    revision = 'epoch:2';
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(listener).toHaveBeenCalledTimes(1);
    expect((listener.mock.calls[0]![0] as CustomEvent).detail).toBe('p');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(listener).toHaveBeenCalledTimes(1);
    vi.mocked(observeProjectFiles).mockRejectedValueOnce(new Error('offline'));
    fireEvent(window, new Event('online'));
    await flush();
    expect(listener).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });
    expect(listener).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });
    expect(listener).toHaveBeenCalledTimes(3);
  } finally {
    window.removeEventListener('keeco-project-files-changed', listener);
  }
});
it('aborts an old project request and prevents its late result from refreshing the new project', async () => {
  vi.useFakeTimers();
  let finish!: (value: Awaited<ReturnType<typeof observeProjectFiles>>) => void;
  let oldSignal: AbortSignal | undefined;
  vi.mocked(observeProjectFiles).mockImplementation((id, signal) => {
    if (id === 'old') {
      oldSignal = signal;
      return new Promise((resolve) => {
        finish = resolve;
      });
    }
    return Promise.resolve({ state: 'watching', revision: 'new:0' });
  });
  const listener = vi.fn();
  window.addEventListener('keeco-project-files-changed', listener);
  try {
    const view = render(<ProjectFileUpdates projectId="old" />);
    fireEvent.focus(window);
    view.rerender(<ProjectFileUpdates projectId="new" />);
    await flush();
    expect(oldSignal?.aborted).toBe(true);
    await act(async () => finish({ state: 'watching', revision: 'old:1' }));
    expect(listener).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener('keeco-project-files-changed', listener);
  }
});
