import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { interactionsApi } from '@keeco/shared/api/interactions';
import { InteractionOperationHistory, mergeBusinessSteps } from './InteractionOperationHistory';

vi.mock('@keeco/shared/api/interactions', () => ({ interactionsApi: { events: vi.fn() } }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const event = (status: string, callId = 'call') => ({
  eventId: '2',
  type: 'resync.required',
  at: '2026-10-26T10:00:00Z',
  payload: { rawType: 'business.step', runId: 'run', callId, title: '填写客户', status }
});

describe('business operation history', () => {
  it('updates an actual call rather than creating imaginary extra steps', () => {
    const before = mergeBusinessSteps([], [event('running')]);
    const after = mergeBusinessSteps(before, [event('verified')]);
    expect(after).toHaveLength(1);
    expect(after[0]?.status).toBe('verified');
    expect(mergeBusinessSteps(after, [event('unknown', 'another')])).toHaveLength(2);
  });

  it('preserves records when the request fails and lets the user retry', async () => {
    vi.mocked(interactionsApi.events)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ events: [event('verified')], nextCursor: null });
    render(<InteractionOperationHistory resourceId="resource" active />);
    expect((await screen.findByRole('alert')).textContent).toContain('操作记录读取失败');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText('结果已核验')).toBeTruthy();
    expect(screen.getByText('填写客户')).toBeTruthy();
  });

  it('ignores a late response from the previous resource', async () => {
    let resolve!: (page: Awaited<ReturnType<typeof interactionsApi.events>>) => void;
    vi.mocked(interactionsApi.events)
      .mockImplementationOnce(
        () =>
          new Promise((done) => {
            resolve = done;
          })
      )
      .mockResolvedValue({ events: [], nextCursor: null });
    const view = render(<InteractionOperationHistory resourceId="old" active />);
    view.rerender(<InteractionOperationHistory resourceId="new" active />);
    await waitFor(() =>
      expect(interactionsApi.events).toHaveBeenCalledWith('new', expect.any(Object))
    );
    resolve({ events: [event('verified')], nextCursor: null });
    expect(await screen.findByText('尚无业务步骤记录')).toBeTruthy();
    expect(screen.queryByText('填写客户')).toBeNull();
  });
});
