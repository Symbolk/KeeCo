import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSessionCompaction } from './useSessionCompaction';
const compact = vi.hoisted(() => vi.fn());
vi.mock('./sessionApi', () => ({ compactSessionContext: compact }));
afterEach(() => vi.resetAllMocks());

describe('session model compaction UI', () => {
  it('starts immediately with the selected model, prevents duplicates and refreshes the result', async () => {
    let finish!: (value: unknown) => void;
    compact.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const refresh = vi.fn(async () => {});
    const { result } = renderHook(() =>
      useSessionCompaction({ sessionId: 'session', modelId: 'selected', disabled: false, refresh })
    );
    let operation!: Promise<void>;
    act(() => {
      operation = result.current.start();
      void result.current.start();
    });
    expect(compact).toHaveBeenCalledOnce();
    expect(compact).toHaveBeenCalledWith(
      'session',
      { modelId: 'selected' },
      expect.any(AbortSignal)
    );
    expect(result.current.pending).toBe(true);
    expect(result.current.status).toContain('正在');
    await act(async () => {
      finish({ status: 'compacted', throughSeq: 9 });
      await operation;
    });
    expect(result.current.status).toContain('已压缩');
    expect(refresh).toHaveBeenCalledOnce();
    expect(result.current.pending).toBe(false);
  });

  it('cancels on navigation and never applies an old result to another session', async () => {
    let finish!: (value: unknown) => void;
    compact.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const refresh = vi.fn(async () => {});
    const { result, rerender } = renderHook(
      ({ sessionId }) =>
        useSessionCompaction({ sessionId, modelId: 'model', disabled: false, refresh }),
      { initialProps: { sessionId: 'first' } }
    );
    let operation!: Promise<void>;
    act(() => {
      operation = result.current.start();
    });
    const signal = compact.mock.calls[0]![2] as AbortSignal;
    rerender({ sessionId: 'second' });
    expect(signal.aborted).toBe(true);
    await act(async () => {
      finish({ status: 'compacted', throughSeq: 9 });
      await operation;
    });
    expect(result.current.status).toBe('');
    expect(refresh).not.toHaveBeenCalled();
  });

  it('reports failure without a manual summary fallback and allows retry', async () => {
    compact
      .mockRejectedValueOnce(new Error('模型暂不可用'))
      .mockResolvedValueOnce({ status: 'unchanged' });
    const { result } = renderHook(() =>
      useSessionCompaction({
        sessionId: 'session',
        modelId: 'model',
        disabled: false,
        refresh: async () => {}
      })
    );
    await act(async () => {
      await result.current.start();
    });
    expect(result.current.error).toBe(true);
    expect(result.current.status).toBe('模型暂不可用');
    await act(async () => {
      await result.current.start();
    });
    await waitFor(() => expect(result.current.status).toContain('暂无'));
    expect(result.current.error).toBe(false);
  });
});
