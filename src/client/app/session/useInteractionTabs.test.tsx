import { act, renderHook, waitFor, cleanup } from '@testing-library/react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { useInteractionTabs } from './useInteractionTabs';
import { interactionsApi, type InteractionResourceSummary } from '@keeco/shared/api/interactions';
const row = (id: string): InteractionResourceSummary => ({
  resourceId: id,
  kind: 'browser',
  status: 'active',
  fence: 1,
  createdAt: '2026-10-17',
  updatedAt: '2026-10-17'
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
describe('agent resource tabs', () => {
  it('opens already-created resources on session transition and reuses canonical resource keys', async () => {
    vi.spyOn(interactionsApi, 'listResources').mockResolvedValue({ resources: [row('one')] });
    const open = vi.fn(),
      attach = vi.fn(),
      isCurrent = () => true;
    renderHook(() =>
      useInteractionTabs({ sessionId: 'session', enabled: true, isCurrent, open, attach })
    );
    await waitFor(() =>
      expect(attach).toHaveBeenCalledWith(
        expect.objectContaining({ key: 'interaction:one', kind: 'interaction-resource' }),
        { background: true }
      )
    );
    expect(open).not.toHaveBeenCalled();
    expect(interactionsApi.listResources).toHaveBeenCalledWith(undefined, 'session');
  });
  it('opens new resources once, without reopening user-closed tabs on the next poll', async () => {
    vi.useFakeTimers();
    let rows = [row('one')];
    vi.spyOn(interactionsApi, 'listResources').mockImplementation(async () => ({
      resources: rows
    }));
    const open = vi.fn(),
      attach = vi.fn(),
      isCurrent = () => true;
    renderHook(() =>
      useInteractionTabs({ sessionId: 'session', enabled: true, isCurrent, open, attach })
    );
    await act(async () => {});
    expect(attach).toHaveBeenCalledTimes(1);
    rows = [row('two'), row('one')];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(attach).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(attach).toHaveBeenCalledTimes(2);
  });
  it('discards in-flight discovery after account/session scope is revoked', async () => {
    let resolve!: (value: { resources: InteractionResourceSummary[] }) => void;
    vi.spyOn(interactionsApi, 'listResources').mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r;
        })
    );
    const open = vi.fn(),
      attach = vi.fn(),
      isCurrent = () => true;
    const hook = renderHook(() =>
      useInteractionTabs({ sessionId: 'session', enabled: true, isCurrent, open, attach })
    );
    hook.unmount();
    await act(async () => resolve({ resources: [row('old')] }));
    expect(attach).not.toHaveBeenCalled();
  });
});
