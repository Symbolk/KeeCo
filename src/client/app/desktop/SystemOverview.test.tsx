import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SystemOverview } from './SystemOverview';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@tlaic/shared/api', () => ({ apiGet: api.get }));
const clients: QueryClient[] = [];
function setup(signedIn = true, cached?: { ready: boolean }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  if (cached) client.setQueryData(['system-readiness'], cached);
  render(
    <QueryClientProvider client={client}>
      <SystemOverview signedIn={signedIn} />
    </QueryClientProvider>
  );
}
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  vi.resetAllMocks();
});

it('checks the current readiness endpoint without opening the retired runtime socket', async () => {
  const socket = vi.spyOn(globalThis, 'WebSocket');
  try {
    api.get.mockResolvedValue({ ready: true });
    setup();
    expect(await screen.findByRole('status', { name: '服务状态：服务可用' })).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith('/health/ready', { signal: expect.any(AbortSignal) });
    expect(socket).not.toHaveBeenCalled();
  } finally {
    socket.mockRestore();
  }
});

it('stops reporting availability when the next readiness check fails', async () => {
  api.get.mockRejectedValue(new Error('unavailable'));
  setup(true, { ready: true });
  expect(await screen.findByRole('status', { name: '服务状态：服务暂不可用' })).toBeTruthy();
  expect(screen.queryByRole('status', { name: '服务状态：服务可用' })).toBeNull();
});

it('does not check readiness or display cached availability while signed out', async () => {
  setup(false, { ready: true });
  await waitFor(() =>
    expect(screen.getByRole('status', { name: '服务状态：未登录' })).toBeTruthy()
  );
  expect(api.get).not.toHaveBeenCalled();
});
