import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PluginServiceAccounts } from './PluginServiceAccounts';
const request = vi.hoisted(() => vi.fn());
const owner = '019a15af-3605-7401-91ec-ffc8191cc668';
vi.mock('@keeco/shared/auth', () => ({ useAuth: () => ({ user: { accountId: owner } }) }));
vi.mock('@keeco/shared/api/client', () => ({
  apiRequest: request,
  apiGet: request,
  apiCommand: request
}));
const connection = {
  kind: 'service',
  connectorId: 'gitee',
  connectionId: '019a15af-3605-7400-91ec-ffc8191cc668',
  ownerAccountId: owner,
  visibility: 'personal',
  status: 'expired',
  accountLabel: 'Gitee · owner',
  grantedOperations: ['repositories'],
  connectedAt: '2026-10-21T00:00:00Z',
  expiresAt: null
};
let rows: object[];
beforeEach(() => {
  rows = [connection];
  request.mockImplementation(async (path: string) => {
    if (path === '/api/v1/connections') return { connections: rows };
    if (path === '/api/v1/connectors')
      return {
        connectors: [
          {
            connectorId: 'gitee',
            kind: 'service',
            title: 'Gitee',
            operations: [{ id: 'repositories', title: '读取仓库' }]
          }
        ]
      };
    if (path.endsWith('/authorization')) return { available: true, phase: 'idle' };
    throw Error('unavailable');
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
function setup() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <PluginServiceAccounts provider="gitee" />
    </QueryClientProvider>
  );
}
it('keeps expired accounts recoverable through the fixed provider without claiming legacy OAuth', async () => {
  setup();
  await screen.findByText('Gitee · owner');
  expect(screen.getByText('未记录')).toBeTruthy();
  expect(screen.getByText('读取仓库')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重新授权' }));
  const dialog = await screen.findByRole('dialog');
  expect(await within(dialog).findByRole('button', { name: '重新授权 Gitee' })).toBeTruthy();
  expect(within(dialog).queryByRole('combobox')).toBeNull();
  expect(within(dialog).queryByLabelText('访问令牌')).toBeNull();
});
it('isolates providers and leaves shared accounts read-only', async () => {
  rows = [
    {
      ...connection,
      visibility: 'organization',
      ownerAccountId: '019a15af-3605-7402-91ec-ffc8191cc668',
      authorizationMethod: 'oauth'
    },
    { ...connection, connectorId: 'github', accountLabel: 'Other provider' }
  ];
  setup();
  await screen.findByText('Gitee · owner');
  expect(screen.getByText('企业共享')).toBeTruthy();
  expect(screen.queryByText('Other provider')).toBeNull();
  expect(screen.queryByRole('button', { name: '重新授权' })).toBeNull();
  expect(screen.queryByRole('button', { name: '断开连接' })).toBeNull();
});
it('shows a recoverable read error rather than an empty account list', async () => {
  request.mockRejectedValue(Error('offline'));
  setup();
  await screen.findByText('账号授权暂时无法读取');
  expect(screen.queryByText('尚未连接账号')).toBeNull();
  expect(screen.getByRole('button', { name: '连接账号' }).hasAttribute('disabled')).toBe(true);
});

it('opens Tencent account management without offering or triggering meeting sync', async () => {
  request.mockImplementation(async (path: string) => {
    if (path === '/api/v1/connections') return { connections: [] };
    if (path === '/api/v1/connectors')
      return {
        connectors: [{ connectorId: 'tencent-meeting-cli', kind: 'service', operations: [] }]
      };
    if (path === '/api/v1/connectors/tencent-meeting')
      return {
        available: true,
        phase: 'connected',
        connections: [{ id: 'existing', label: 'Tencent account', status: 'active' }]
      };
    throw Error('unavailable');
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <PluginServiceAccounts provider="tencent-meeting" />
    </QueryClientProvider>
  );
  await screen.findByText('尚未连接账号');
  fireEvent.click(screen.getByRole('button', { name: '连接账号' }));
  await screen.findByText('Tencent account · 已授权');
  expect(screen.queryByRole('button', { name: '同步会议' })).toBeNull();
  expect(request.mock.calls.every(([path]) => !String(path).includes('/sync'))).toBe(true);
});
