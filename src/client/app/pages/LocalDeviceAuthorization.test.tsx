import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { LocalDeviceAuthorization } from './LocalDeviceAuthorization';
const request = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/api/client', () => ({ apiRequest: request }));

const origin = 'https://enterprise.example.test';
const challenge = {
  userCode: 'ABCD-1234-EFGH-5678',
  expiresAt: '2030-10-18T23:00:00Z',
  verificationUrl: `${origin}/device/authorize`
};
const connected = vi.fn();
const closed = vi.fn();
function mount() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <LocalDeviceAuthorization
        open
        initialOrigin={origin}
        onConnected={connected}
        onClose={closed}
      />
    </QueryClientProvider>
  );
}
beforeEach(() => {
  request.mockReset();
  connected.mockReset();
  closed.mockReset();
});

it('keeps the enterprise address after a start failure and retries only on request', async () => {
  request
    .mockRejectedValueOnce(Error('企业地址暂时不可达'))
    .mockResolvedValueOnce(challenge)
    .mockResolvedValue({ state: 'pending' });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: /生成设备授权码/ }));
  await screen.findByText('企业地址暂时不可达');
  expect((screen.getByLabelText('KeeCo Web 地址') as HTMLInputElement).value).toBe(origin);
  expect(screen.getByText(/请核对企业提供的地址/)).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(1);
  expect(connected).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: /生成设备授权码/ }));
  await screen.findByLabelText('设备授权码');
  expect(request.mock.calls.filter(([path]) => path.endsWith('/start'))).toHaveLength(2);
});

it('recovers a failed status check without creating another device challenge', async () => {
  let checks = 0;
  request.mockImplementation(async (path: string) => {
    if (path.endsWith('/start')) return challenge;
    if (++checks === 1) throw Error('企业网络暂时不可用');
    return { state: 'connected' };
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: /生成设备授权码/ }));
  await screen.findByText('暂时无法确认连接状态');
  expect(screen.getByText(/无需重复生成授权码/)).toBeTruthy();
  expect(connected).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '重新核验' }));
  await waitFor(() => expect(connected).toHaveBeenCalledTimes(1));
  expect(request.mock.calls.filter(([path]) => path.endsWith('/start'))).toHaveLength(1);
});

it('hides an expired code and replaces it with one click using the original start action', async () => {
  let starts = 0;
  request.mockImplementation(async (path: string) => {
    if (path.endsWith('/start'))
      return {
        ...challenge,
        userCode: ++starts === 1 ? challenge.userCode : 'WXYZ-1234-EFGH-5678'
      };
    return { state: starts === 1 ? 'expired' : 'pending' };
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: /生成设备授权码/ }));
  await screen.findByText('设备授权码已过期');
  expect(screen.queryByLabelText('设备授权码')).toBeNull();
  expect(screen.queryByRole('link', { name: '打开 KeeCo Web 授权' })).toBeNull();
  expect(screen.queryByRole('button', { name: '复制授权码' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新生成授权码' }));
  await screen.findByText('WXYZ');
  expect(request).toHaveBeenCalledWith('/api/v1/account/connection/authorization/start', {
    method: 'POST',
    body: { origin }
  });
  expect(starts).toBe(2);
  expect(connected).not.toHaveBeenCalled();
});

it('keeps cancellation failures visible and allows retry without claiming completion', async () => {
  let cancellations = 0;
  request.mockImplementation(async (path: string) => {
    if (path.endsWith('/start')) return challenge;
    if (path.endsWith('/cancel')) {
      if (++cancellations === 1) throw Error('取消尚未确认，请重试。');
      return { state: 'canceled' };
    }
    return { state: 'pending' };
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: /生成设备授权码/ }));
  fireEvent.click(await screen.findByRole('button', { name: /取消本次授权/ }));
  await screen.findByText('取消尚未确认，请重试。');
  expect(screen.getByLabelText('设备授权码')).toBeTruthy();
  expect(closed).not.toHaveBeenCalled();
  expect(connected).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: /取消本次授权/ }));
  await screen.findByRole('button', { name: /生成设备授权码/ });
  expect(cancellations).toBe(2);
});
