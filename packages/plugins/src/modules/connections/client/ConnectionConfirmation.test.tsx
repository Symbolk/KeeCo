import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { ConnectionConfirmation } from './ConnectionConfirmation';
const request = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/api/client', () => ({ apiRequest: request }));

it('shows the host verification digits on the scanning device while awaiting approval', async () => {
  request.mockImplementation(async (path: string) =>
    path.endsWith('/status')
      ? {
          available: true,
          device: { deviceId: 'local' },
          pairs: [
            {
              id: 'pair',
              peerDeviceId: 'remote',
              state: 'pending',
              verificationCode: '12345 23456 34567 45678 56789'
            }
          ]
        }
      : {}
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ConnectionConfirmation
        open
        onClose={() => {}}
        onRescan={() => {}}
        connection={{
          kind: 'device',
          code: 'invitation',
          deviceId: 'remote',
          label: '电脑',
          expiresAt: '2030-01-01T00:00:00Z'
        }}
      />
    </QueryClientProvider>
  );
  expect(await screen.findByText('12345 23456 34567 45678 56789')).toBeTruthy();
  expect(request.mock.calls.some(([path]) => path.endsWith('/decide'))).toBe(false);
  expect(request.mock.calls.some(([path]) => path.endsWith('/join'))).toBe(false);
});

it.each(['local', 'remote'])(
  'resolves a compact code before detecting self or an existing pair (%s)',
  async (deviceId) => {
    request.mockReset();
    request.mockImplementation(async (path: string) =>
      path.endsWith('/status')
        ? {
            available: true,
            device: { deviceId: 'local' },
            pairs: [{ id: 'pair', peerDeviceId: 'remote', state: 'paired' }]
          }
        : path.endsWith('/preview')
          ? { deviceId, label: '电脑', expiresAt: '2030-01-01T00:00:00Z' }
          : {}
    );
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ConnectionConfirmation
          open
          onClose={() => {}}
          onRescan={() => {}}
          connection={{ kind: 'device', code: 'compact-invitation' }}
        />
      </QueryClientProvider>
    );
    expect(
      await screen.findByText(deviceId === 'local' ? '这是本机名片' : '设备已配对')
    ).toBeTruthy();
    expect(request.mock.calls.some(([path]) => path.endsWith('/preview'))).toBe(true);
    expect(request.mock.calls.some(([path]) => path.endsWith('/join'))).toBe(false);
  }
);
