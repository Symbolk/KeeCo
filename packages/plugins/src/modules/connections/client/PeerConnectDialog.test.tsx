import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PeerConnectDialog } from './PeerConnectDialog';
const request = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/api/client', () => ({ apiRequest: request }));
const changed = vi.fn(),
  closed = vi.fn();
const mount = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <PeerConnectDialog remoteAvailable name="我的电脑" onClose={closed} onChanged={changed} />
    </QueryClientProvider>
  );
beforeEach(() => {
  request.mockReset();
  changed.mockReset();
  closed.mockReset();
});
it('previews without starting networking and keeps the entered code after connection failure', async () => {
  request.mockImplementation(async (url: string) => {
    if (url.endsWith('/preview')) return { label: '家里的电脑', expiresAt: '2030-01-01T00:00:00Z' };
    if (url.endsWith('/join')) throw new Error('设备暂时无法连接');
    return {};
  });
  mount();
  fireEvent.click(screen.getByRole('tab', { name: '输入连接码' }));
  fireEvent.change(screen.getByLabelText('连接码'), { target: { value: 'private-invitation' } });
  fireEvent.click(screen.getByRole('button', { name: '继续' }));
  await screen.findByText('家里的电脑');
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0]![0]).toMatch(/\/preview$/);
  fireEvent.click(screen.getByRole('button', { name: '连接这台设备' }));
  await screen.findByText('设备暂时无法连接');
  expect((screen.getByLabelText('连接码') as HTMLTextAreaElement).value).toBe('private-invitation');
  expect(closed).not.toHaveBeenCalled();
  expect(request.mock.calls.slice(1).map((call) => call[0].split('/').at(-1))).toEqual([
    'prepare',
    'join'
  ]);
});
it('creates a local invitation with automatic network selection and lets the user invalidate it', async () => {
  request.mockImplementation(async (url: string) =>
    url.endsWith('/invite')
      ? { code: 'secret', expiresAt: '2030-01-01T00:00:00Z' }
      : url.endsWith('/status')
        ? { pairs: [] }
        : {}
  );
  mount();
  fireEvent.click(screen.getByRole('button', { name: '生成连接码' }));
  await screen.findByRole('button', { name: '复制连接码' });
  expect(request.mock.calls[0]).toEqual([
    '/api/v1/connectors/devices/lan/prepare',
    { method: 'POST', body: { label: '我的电脑' } }
  ]);
  expect(screen.queryByText('网卡')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '作废连接码' }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('/api/v1/connectors/devices/lan/cancel-invite', {
      method: 'POST',
      body: {}
    })
  );
  await screen.findByRole('button', { name: '生成连接码' });
});

it('keeps the outgoing request visible until the peer acknowledges pairing without granting resources', async () => {
  request.mockImplementation(async (url: string) => {
    if (url.endsWith('/preview')) return { label: '家里的电脑', expiresAt: '2030-01-01T00:00:00Z' };
    if (url.endsWith('/join')) return { pairingId: 'pair' };
    if (url.endsWith('/status'))
      return {
        pairs: [
          {
            id: 'pair',
            label: '家里的电脑',
            direction: 'outgoing',
            state: 'pending',
            acknowledged: false,
            verificationCode: '12345 67890',
            grants: []
          }
        ]
      };
    return {};
  });
  mount();
  fireEvent.click(screen.getByRole('tab', { name: '输入连接码' }));
  fireEvent.change(screen.getByLabelText('连接码'), { target: { value: 'private-invitation' } });
  fireEvent.click(screen.getByRole('button', { name: '继续' }));
  await screen.findByText('家里的电脑');
  fireEvent.click(screen.getByRole('button', { name: '连接这台设备' }));
  await screen.findByText('请在另一台设备上核对并允许连接');
  expect(screen.getByText('12345 67890')).toBeTruthy();
  expect(screen.queryByText('配对完成')).toBeNull();
  expect(closed).not.toHaveBeenCalled();
  expect(request.mock.calls.some(([url]) => url.endsWith('/grant'))).toBe(false);
});

it('shows an incoming request over the invitation and requires explicit matching-code approval', async () => {
  let state = 'pending';
  request.mockImplementation(async (url: string) => {
    if (url.endsWith('/invite')) return { code: 'secret', expiresAt: '2030-01-01T00:00:00Z' };
    if (url.endsWith('/status'))
      return {
        pairs: [
          {
            id: 'incoming',
            label: '手机',
            direction: 'incoming',
            state,
            acknowledged: false,
            verificationCode: '12345 67890',
            grants: []
          }
        ]
      };
    if (url.endsWith('/decide')) state = 'paired';
    return {};
  });
  mount();
  fireEvent.click(screen.getByRole('button', { name: '生成连接码' }));
  await screen.findByText('请核对两台设备上的数字');
  expect(request.mock.calls.some(([url]) => url.endsWith('/decide'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '一致，允许连接' }));
  await screen.findByText('等待另一台设备确认完成…');
  expect(request).toHaveBeenCalledWith('/api/v1/connectors/devices/lan/decide', {
    method: 'POST',
    body: { pairingId: 'incoming', approve: true }
  });
  expect(screen.queryByText('配对完成')).toBeNull();
});

afterEach(() => vi.unstubAllGlobals());

it('starts on scan or input on camera-capable devices and keeps typed text when scanning is cancelled', async () => {
  const scan = vi.fn(async () => ({ status: 'cancelled' }));
  vi.stubGlobal('__keecoCodeScanner', { scan, cancel: vi.fn() });
  mount();
  expect(screen.getByRole('tab', { name: '扫描或输入' }).getAttribute('aria-selected')).toBe(
    'true'
  );
  fireEvent.change(screen.getByLabelText('连接码'), { target: { value: 'saved-code' } });
  fireEvent.click(screen.getByRole('button', { name: '扫一扫' }));
  await waitFor(() => expect(scan).toHaveBeenCalledOnce());
  expect((screen.getByLabelText('连接码') as HTMLTextAreaElement).value).toBe('saved-code');
  expect(request).not.toHaveBeenCalled();
  expect(closed).not.toHaveBeenCalled();
});

it('discards a slow scanned-code preview after the user replaces the code', async () => {
  let finish!: (value: unknown) => void;
  request.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <PeerConnectDialog
        remoteAvailable
        name="我的电脑"
        initialCode="old-code"
        onClose={closed}
        onChanged={changed}
      />
    </QueryClientProvider>
  );
  fireEvent.change(screen.getByLabelText('连接码'), { target: { value: 'new-code' } });
  await import('@testing-library/react').then(({ act }) =>
    act(async () => finish({ label: '旧设备', expiresAt: '2030-01-01T00:00:00Z' }))
  );
  expect(screen.queryByText('旧设备')).toBeNull();
  expect((screen.getByLabelText('连接码') as HTMLTextAreaElement).value).toBe('new-code');
  expect(screen.getByRole('button', { name: '继续' })).toBeTruthy();
});

it('keeps the short remote code and offers service authorization before metadata can be resolved', async () => {
  const { peerConnectionReference } = await import('@keeco/contracts');
  const code = peerConnectionReference({
    endpoint: 'https://service.example',
    fingerprint: 'ab'.repeat(32),
    secret: 'a'.repeat(43),
    relay: {
      invitationId: '019a1234-0000-7000-8000-000000000101',
      deviceId: '019a1234-0000-7000-8000-000000000102',
      ticket: 'b'.repeat(43)
    }
  });
  request.mockImplementation(async (url: string) => {
    if (url.endsWith('/preview')) throw new Error('请先连接服务');
    if (url.endsWith('/remote-services')) return { services: [] };
    return {};
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <PeerConnectDialog
        remoteAvailable
        name="我的电脑"
        initialCode={code}
        onClose={closed}
        onChanged={changed}
      />
    </QueryClientProvider>
  );
  await screen.findByRole('button', { name: '连接服务' });
  expect((screen.getByLabelText('连接码') as HTMLTextAreaElement).value).toBe(code);
  expect((screen.getByRole('button', { name: '继续' }) as HTMLButtonElement).disabled).toBe(true);
  expect(request.mock.calls.some(([url]) => url.endsWith('/remote-join'))).toBe(false);
});

it('lists nearby discovery candidates without identity claims and identifies paired devices only via verification', async () => {
  request.mockImplementation(async (url: string) => {
    if (url.endsWith('/discovery/interfaces'))
      return {
        addresses: [
          {
            interfaceName: 'en0',
            address: '192.0.2.10',
            family: 'IPv4',
            cidr: '192.0.2.0/24',
            internal: false,
            discoveryAvailable: true
          }
        ]
      };
    if (url.endsWith('/discovery/scan'))
      return {
        candidates: [
          {
            serviceName: 'KeeCo-a1b2c3',
            interfaceName: 'en0',
            localAddress: '192.0.2.10',
            address: '192.0.2.20',
            port: 4311,
            discoveryVersion: '1',
            supportedDiscoveryVersion: true,
            verified: false,
            expiresAt: '2030-01-01T00:00:00Z'
          },
          {
            serviceName: 'KeeCo-unknown',
            interfaceName: 'en0',
            localAddress: '192.0.2.10',
            address: '192.0.2.30',
            port: 4311,
            discoveryVersion: '9',
            supportedDiscoveryVersion: false,
            verified: false,
            expiresAt: '2030-01-01T00:00:00Z'
          }
        ],
        completedAt: '2030-01-01T00:00:00Z'
      };
    if (url.endsWith('/nearby-verify'))
      return {
        identified: [
          {
            pairingId: '019a1234-0000-7000-8000-000000000201',
            deviceId: '019a1234-0000-7000-8000-000000000202',
            label: '家里的电脑',
            endpoint: 'https://192.0.2.20:4311',
            candidate: { address: '192.0.2.20', port: 4311 }
          }
        ]
      };
    return {};
  });
  mount();
  fireEvent.click(screen.getByRole('tab', { name: '附近的设备' }));
  fireEvent.click(await screen.findByRole('button', { name: '扫描附近设备' }));
  await screen.findByText('KeeCo-a1b2c3 · 192.0.2.20:4311');
  await screen.findByText(/家里的电脑/);
  // The unsupported-version row stays present but is never sent to verification.
  expect(request.mock.calls.some(([url]) => url.endsWith('/nearby-verify'))).toBe(true);
  expect(request).toHaveBeenCalledWith('/api/v1/connectors/devices/lan/nearby-verify', {
    method: 'POST',
    body: { candidates: [{ address: '192.0.2.20', port: 4311 }] }
  });
  expect(screen.getByText('版本不兼容')).toBeTruthy();
  // Assist actions keep the invitation handshake as the only pairing path.
  fireEvent.click(screen.getByRole('button', { name: '让对方扫描此码' }));
  await screen.findByRole('button', { name: '生成连接码' });
  fireEvent.click(screen.getByRole('tab', { name: '附近的设备' }));
  fireEvent.click(screen.getByRole('button', { name: '我有对方的连接码' }));
  await screen.findByLabelText('连接码');
});
