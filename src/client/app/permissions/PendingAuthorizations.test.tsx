import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ConfigProvider } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ApiError } from '@keeco/shared/api';
import { PendingAuthorizations } from './PendingAuthorizations';
const api = vi.hoisted(() => ({
  pending: vi.fn(),
  decide: vi.fn(),
  get: vi.fn(),
  account: 'owner'
}));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ status: 'authenticated', user: { id: api.account, accountId: api.account } })
}));
vi.mock('../desktop/homeDashboardData', async (original) => ({
  ...(await original<typeof import('../desktop/homeDashboardData')>()),
  loadHomeTodos: api.pending
}));
vi.mock('../session/sessionApi', () => ({ decideRunApproval: api.decide }));
vi.mock('@keeco/shared/api', async (original) => ({
  ...(await original<typeof import('@keeco/shared/api')>()),
  apiGet: api.get
}));
const todo = {
  sessionId: 'session',
  sessionTitle: '资料整理',
  itemId: 'item',
  title: '读取文件',
  kind: 'approval',
  approval: {
    itemId: 'item',
    runId: 'run',
    callId: 'call',
    requestDigest: 'sha256:actual',
    action: '读取文件',
    category: 'read',
    reason: '仅本次调用',
    changes: [],
    more: 0
  }
};
const page = (todos: unknown[] = [], extra: object = {}) => ({
  todos,
  failed: 0,
  truncated: false,
  ...extra
});
let client: QueryClient;
function setup(active = true) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = () => (
    <ConfigProvider theme={{ token: { motion: false } }}>
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <PendingAuthorizations active={active} />
        </MemoryRouter>
      </QueryClientProvider>
    </ConfigProvider>
  );
  const mounted = render(view());
  return () => mounted.rerender(view());
}
beforeEach(() => {
  api.account = 'owner';
  api.get.mockResolvedValue({ offer: null, offerDigest: '' });
  api.pending.mockResolvedValue(page());
});
afterEach(() => {
  cleanup();
  client?.clear();
  vi.resetAllMocks();
});
it('reads later pages, shares actual decision UI and retries the exact failed request', async () => {
  api.pending
    .mockResolvedValueOnce(page([], { nextCursor: 'older' }))
    .mockResolvedValue(page([todo]));
  api.decide.mockRejectedValueOnce(new Error('授权未送达')).mockImplementation(async () => {
    api.pending.mockResolvedValue(page());
    return { outcome: 'accepted' };
  });
  setup();
  fireEvent.click(await screen.findByRole('button', { name: '仅本次允许' }));
  expect(await screen.findByText('授权未送达')).toBeTruthy();
  expect(screen.queryByText('没有待审批事项')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '仅本次允许' }));
  await screen.findByText('没有待审批事项');
  expect(api.decide).toHaveBeenCalledTimes(2);
  expect(api.decide).toHaveBeenLastCalledWith('run', 'call', {
    requestDigest: 'sha256:actual',
    decision: 'approved'
  });
});
it('does not mistake a failed or incomplete read for an empty approval list', async () => {
  api.pending
    .mockRejectedValueOnce(new ApiError(503, '暂不可用'))
    .mockResolvedValue(page([], { failed: 1 }));
  setup();
  fireEvent.click(await screen.findByRole('button', { name: '重试' }));
  await screen.findByText('部分会话的授权请求未能读取，请重试。');
  expect(screen.queryByText('没有待审批事项')).toBeNull();
  api.pending.mockResolvedValue(page());
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await screen.findByText('没有待审批事项');
});
it('removes cached decision controls after access is revoked', async () => {
  api.pending
    .mockResolvedValueOnce(page([todo]))
    .mockRejectedValue(new ApiError(403, '授权已撤销'));
  setup();
  await screen.findByRole('button', { name: '仅本次允许' });
  fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  await screen.findByText('授权已撤销');
  expect(screen.queryByRole('button', { name: '仅本次允许' })).toBeNull();
});
it('never retains another account’s approvals while its replacement read is pending', async () => {
  api.pending.mockResolvedValue(page([todo]));
  const rerender = setup();
  await screen.findByRole('button', { name: '仅本次允许' });
  api.pending.mockImplementation(() => new Promise(() => {}));
  api.account = 'different';
  rerender();
  await waitFor(() => expect(screen.queryByRole('button', { name: '仅本次允许' })).toBeNull());
});
it('does not read approvals while the other view is active', async () => {
  setup(false);
  await act(async () => {});
  expect(api.pending).not.toHaveBeenCalled();
});

it('directs native owners to the requesting conversation without fetching unsupported global approvals', async () => {
  vi.stubGlobal('__keecoNativeBridge', { request: vi.fn() });
  try {
    setup();
    expect((await screen.findByRole('link', { name: '最近会话' })).getAttribute('href')).toBe('/');
    expect(api.pending).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
