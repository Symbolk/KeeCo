import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import McpInputRequests from './McpInputRequests';

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@keeco/shared/auth', () => ({ useAuth: () => ({ user: { accountId: 'account' } }) }));
vi.mock('@keeco/shared/api', () => ({ apiRequest: mocks.get, apiCommand: vi.fn() }));

let client: QueryClient;
afterEach(() => {
  cleanup();
  client?.clear();
  vi.useRealTimers();
  vi.resetAllMocks();
});

const flush = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
};

it.each([403, 500])(
  'stops failed polling (%s), retains retry feedback, and resumes only after success',
  async (status) => {
    vi.useFakeTimers();
    mocks.get.mockRejectedValue(Object.assign(new Error('unavailable'), { status }));
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <McpInputRequests runId="current" />
      </QueryClientProvider>
    );
    await flush();
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('无法读取插件');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(mocks.get).toHaveBeenCalledTimes(1);

    let finish!: (value: { data: [] }) => void;
    mocks.get.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    await flush();
    expect(screen.getByRole('alert')).toBe(alert);
    expect((screen.getByRole('button', { name: '重试' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(mocks.get).toHaveBeenCalledTimes(2);
    mocks.get.mockResolvedValue({ data: [] });
    await act(async () => {
      finish({ data: [] });
    });
    await flush();
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(mocks.get).toHaveBeenCalledTimes(3);
  }
);

it('aborts a pending read when the ended run removes the panel', async () => {
  vi.useFakeTimers();
  let signal: AbortSignal | undefined;
  mocks.get.mockImplementation((_path, options) => {
    signal = options.signal;
    return new Promise(() => {});
  });
  client = new QueryClient();
  const { unmount } = render(
    <QueryClientProvider client={client}>
      <McpInputRequests runId="current" />
    </QueryClientProvider>
  );
  await flush();
  expect(signal?.aborted).toBe(false);
  unmount();
  expect(signal?.aborted).toBe(true);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000);
  });
  expect(mocks.get).toHaveBeenCalledTimes(1);
});
