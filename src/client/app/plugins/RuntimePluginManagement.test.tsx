import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { RuntimePluginManagement } from './RuntimePluginManagement';
const api = vi.hoisted(() => ({ list: vi.fn(), change: vi.fn() }));
vi.mock('@keeco/shared/api/runtimePlugins', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@keeco/shared/api/runtimePlugins')>()),
  runtimePluginsApi: api
}));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ user: { accountId: 'trusted-account' } })
}));
vi.mock('@keeco/components/advanced/auth/ManagementCredentialBoundary', () => ({
  ManagementCredentialBoundary: ({ children }: { children: React.ReactNode }) => children
}));
vi.mock('@keeco/shared/interfaceCopy', () => ({
  interfaceCopy: (s: string) => s,
  useInterfaceLanguage: () => 'zh-CN'
}));
vi.mock('@keeco/components/basic', () => ({
  Modal: ({
    children,
    onCancel,
    closable
  }: {
    children: React.ReactNode;
    onCancel: () => void;
    closable: boolean;
  }) => (
    <div role="dialog">
      {children}
      <button disabled={!closable} onClick={onCancel}>
        关闭
      </button>
    </div>
  ),
  Button: ({ children, type: _type, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  )
}));
const row = {
  key: 'keeco.memory',
  name: '记忆',
  version: '0.1.0',
  consequence: '已有数据保留',
  href: '/memory/personal',
  revision: 3,
  enabled: true,
  active: true,
  available: true,
  status: 'enabled'
};
let data: { scope: string; canManage: boolean; entries: (typeof row)[] };
function Location() {
  return <output data-testid="location">{useLocation().search}</output>;
}
function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter
        initialEntries={['/market/plugins?manage=runtime&plugin=keeco.memory&keyword=keep']}
      >
        <RuntimePluginManagement />
        <Location />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return client;
}
beforeEach(() => {
  vi.resetAllMocks();
  data = { scope: '当前本机', canManage: true, entries: [{ ...row }] };
  api.list.mockImplementation(async () => structuredClone(data));
});
afterEach(cleanup);
it('confirms disposal, refreshes actual state, and preserves the market query when closing', async () => {
  api.change.mockImplementation(async () => {
    data.entries[0] = { ...row, revision: 4, enabled: false, active: false, status: 'disabled' };
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '停用' }));
  expect(api.change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '确认停用' }));
  await screen.findByText('已停用');
  expect(api.change).toHaveBeenCalledWith(
    expect.objectContaining({ key: 'keeco.memory', enabled: false, expectedRevision: 3 })
  );
  fireEvent.click(screen.getByRole('button', { name: '关闭' }));
  expect(screen.getByTestId('location').textContent).toBe('?keyword=keep');
});
it('shows unconfirmed failures and refreshes the revision before retry', async () => {
  api.change.mockRejectedValueOnce(new Error('conflict'));
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '停用' }));
  fireEvent.click(screen.getByRole('button', { name: '确认停用' }));
  await screen.findByText('操作未确认，请刷新状态后重试。');
  data.entries[0] = { ...row, revision: 4, enabled: false, active: false, status: 'failed' };
  fireEvent.click(screen.getByRole('button', { name: '刷新状态' }));
  await screen.findByText('操作未完成');
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  api.change.mockResolvedValue({});
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await waitFor(() =>
    expect(api.change).toHaveBeenLastCalledWith(
      expect.objectContaining({ expectedRevision: 4, enabled: false })
    )
  );
});
it('keeps unauthorized controls disabled and supports a failed initial read retry', async () => {
  data.canManage = false;
  api.list.mockRejectedValueOnce(new Error('network'));
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '重试' }));
  const stop = await screen.findByRole('button', { name: '停用' });
  expect((stop as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(stop);
  expect(api.change).not.toHaveBeenCalled();
});
