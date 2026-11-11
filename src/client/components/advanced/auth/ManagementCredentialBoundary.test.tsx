import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useContext } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '@keeco/shared/auth/AuthContext';
import { ManagementCredentialBoundary } from '@keeco/components/advanced/auth/ManagementCredentialBoundary';
import { ManagementSurfaceBoundary } from '@keeco/components/advanced/auth/ManagementSurfaceBoundary';
import { apiRequest } from '@keeco/shared/api/client';
import {
  credentialAudienceFor,
  MANAGEMENT_SESSION_EXPIRED,
  setManagementCredentialActive
} from '@keeco/shared/api/credentialAudience';

vi.mock('@keeco/shared/api/client', () => ({ apiRequest: vi.fn() }));
const scope = {
  tenantId: 'enterprise',
  userId: 'member',
  name: '示例企业',
  roles: ['tenant_admin']
};
const auth = {
  status: 'authenticated',
  user: {
    accountId: 'account',
    id: 'owner',
    tenantId: 'personal',
    name: 'Person',
    roles: [],
    productSurface: 'web'
  }
} as unknown as AuthContextValue;
function Content() {
  const user = useContext(AuthContext)?.user;
  return (
    <div data-testid="managed">
      {user?.accountId}:{user?.id}:{user?.tenantId}
    </div>
  );
}
function mount(
  value = auth,
  managementScope: 'tenant' | 'platform' = 'tenant',
  requestedTenant?: string
) {
  return render(
    <MemoryRouter>
      <AuthContext.Provider value={value}>
        <ManagementSurfaceBoundary>
          <ManagementCredentialBoundary scope={managementScope} requestedTenant={requestedTenant}>
            <Content />
          </ManagementCredentialBoundary>
        </ManagementSurfaceBoundary>
        <Content />
      </AuthContext.Provider>
    </MemoryRouter>
  );
}
afterEach(() => {
  cleanup();
  setManagementCredentialActive(false);
  vi.resetAllMocks();
});

describe('independent Web management credential boundary', () => {
  it('does not mount or issue a credential for an enterprise outside the verified scopes', async () => {
    vi.mocked(apiRequest).mockResolvedValue({ scopes: [scope], active: scope });
    mount(auth, 'tenant', 'another-enterprise');
    await screen.findByRole('heading', { name: '暂无企业管理权限' });
    expect(screen.getAllByTestId('managed')).toHaveLength(1);
    expect(apiRequest).toHaveBeenCalledTimes(1);
  });
  it('does not substitute platform tenant.manage for the requested enterprise', async () => {
    const platform = { ...scope, tenantId: '', userId: 'platform-member', roles: ['system_admin'] };
    vi.mocked(apiRequest).mockResolvedValue({ scopes: [platform, scope], active: platform });
    mount(auth, 'tenant', 'missing');
    await screen.findByRole('heading', { name: '暂无企业管理权限' });
    expect(screen.getByRole('link', { name: '选择其他企业' }).getAttribute('href')).toBe(
      '/console'
    );
    expect(screen.getByRole('link', { name: '返回平台管理' }).getAttribute('href')).toBe(
      '/platform'
    );
    expect(apiRequest).toHaveBeenCalledTimes(1);
  });
  it('keeps the active editor when the URL adds or removes the already verified tenant', async () => {
    vi.mocked(apiRequest).mockResolvedValue({ scopes: [scope], active: scope });
    const viewFor = (tenant?: string) => (
      <MemoryRouter>
        <AuthContext.Provider value={auth}>
          <ManagementCredentialBoundary scope="tenant" requestedTenant={tenant}>
            <input aria-label="草稿" defaultValue="" />
          </ManagementCredentialBoundary>
        </AuthContext.Provider>
      </MemoryRouter>
    );
    const view = render(viewFor());
    const field = (await screen.findByLabelText('草稿')) as HTMLInputElement;
    fireEvent.change(field, { target: { value: '尚未保存' } });
    view.rerender(viewFor(scope.tenantId));
    expect(screen.getByLabelText('草稿')).toBe(field);
    view.rerender(viewFor());
    expect(screen.getByLabelText('草稿')).toBe(field);
    expect(field.value).toBe('尚未保存');
    expect(apiRequest).toHaveBeenCalledTimes(1);
  });
  it('discards the previous enterprise cache before mounting a new deep link', async () => {
    const second = { ...scope, tenantId: 'second', userId: 'second-member' };
    const observed = new Map<string, QueryClient>();
    function Probe() {
      const tenant = useContext(AuthContext)!.user!.tenantId;
      const client = useQueryClient();
      if (!tenant) throw new Error('Expected an enterprise management scope');
      observed.set(tenant, client);
      return (
        <div>
          {tenant}:{String(client.getQueryData(['summary']) ?? 'empty')}
        </div>
      );
    }
    const tree = (tenant: string) => (
      <MemoryRouter>
        <AuthContext.Provider value={auth}>
          <ManagementCredentialBoundary scope="tenant" requestedTenant={tenant}>
            <Probe />
          </ManagementCredentialBoundary>
        </AuthContext.Provider>
      </MemoryRouter>
    );
    vi.mocked(apiRequest)
      .mockResolvedValueOnce({ scopes: [scope, second], active: scope })
      .mockResolvedValueOnce({ scopes: [scope, second], active: second });
    const view = render(tree(scope.tenantId));
    await screen.findByText('enterprise:empty');
    observed.get('enterprise')!.setQueryData(['summary'], 'enterprise facts');
    view.rerender(tree(second.tenantId));
    await screen.findByText('second:empty');
    expect(observed.get('enterprise')).not.toBe(observed.get('second'));
    expect(observed.get('enterprise')!.getQueryData(['summary'])).toBeUndefined();
  });
  it('shows the requested enterprise chooser even with a valid current grant', async () => {
    vi.mocked(apiRequest).mockResolvedValue({ scopes: [scope], active: scope });
    render(
      <MemoryRouter
        initialEntries={[{ pathname: '/console', state: { chooseManagementScope: true } }]}
      >
        <AuthContext.Provider value={auth}>
          <ManagementCredentialBoundary scope="tenant">
            <Content />
          </ManagementCredentialBoundary>
        </AuthContext.Provider>
      </MemoryRouter>
    );
    await screen.findByRole('button', { name: '进入管理' });
    expect(screen.queryByTestId('managed')).toBeNull();
    expect(apiRequest).toHaveBeenCalledTimes(1);
  });
  it('refuses an issued principal different from the selected grant', async () => {
    vi.mocked(apiRequest)
      .mockResolvedValueOnce({ scopes: [scope], active: null })
      .mockResolvedValueOnce({ active: { ...scope, userId: 'other-member' } });
    mount(auth, 'tenant', scope.tenantId);
    await screen.findByRole('alert');
    expect(credentialAudienceFor('/api/v1/users')).toBe('use');
  });
  it('explains platform denial without an enterprise selector and provides recovery', async () => {
    vi.mocked(apiRequest).mockResolvedValue({ scopes: [scope], active: null });
    mount(auth, 'platform');
    await screen.findByRole('heading', { name: '暂无平台管理权限' });
    expect(screen.getByRole('link', { name: '返回首页' }).getAttribute('href')).toBe('/');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByText('进入管理')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重新读取授权' }));
    await waitFor(() => expect(apiRequest).toHaveBeenCalledTimes(2));
  });
  it('shows a recoverable error without a perpetual loading message', async () => {
    vi.mocked(apiRequest).mockRejectedValueOnce(new Error('offline'));
    mount();
    await screen.findByRole('alert');
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('link', { name: '返回首页' })).toBeTruthy();
  });
  it('never requests or mounts management in the application, even for an administrator', () => {
    mount({
      ...auth,
      user: { ...auth.user!, productSurface: 'application', roles: ['system_admin'] }
    });
    expect(apiRequest).not.toHaveBeenCalled();
    expect(screen.getAllByTestId('managed')).toHaveLength(1);
    expect(credentialAudienceFor('/api/v1/users')).toBe('use');
  });
  it('automatically issues a separate management credential from the existing login without a second password', async () => {
    vi.mocked(apiRequest)
      .mockResolvedValueOnce({ scopes: [scope], active: null })
      .mockResolvedValueOnce({ active: scope });
    mount();
    await screen.findByText('account:member:enterprise');
    expect(screen.getByText('account:owner:personal')).toBeTruthy();
    expect(apiRequest).toHaveBeenLastCalledWith('/api/v1/auth/management-session', {
      method: 'POST',
      body: { tenantId: 'enterprise' }
    });
    expect(credentialAudienceFor('/api/v1/users')).toBe('management');
    expect(credentialAudienceFor('/api/v1/runs')).toBe('use');
  });
  it('keeps management unmounted when the server refuses existing authority', async () => {
    vi.mocked(apiRequest)
      .mockResolvedValueOnce({ scopes: [scope], active: null })
      .mockRejectedValueOnce(new Error('denied'));
    mount();
    await screen.findByRole('alert');
    expect(screen.queryByLabelText('账号密码')).toBeNull();
    expect(screen.getAllByTestId('managed')).toHaveLength(1);
    expect(credentialAudienceFor('/api/v1/users')).toBe('use');
  });
  it('unmounts revoked management on a rejected request and does not retry that command', async () => {
    vi.mocked(apiRequest)
      .mockResolvedValueOnce({ scopes: [scope], active: scope })
      .mockResolvedValueOnce({ scopes: [], active: null });
    mount();
    await screen.findByText('account:member:enterprise');
    act(() => {
      window.dispatchEvent(new Event(MANAGEMENT_SESSION_EXPIRED));
    });
    await screen.findByRole('heading', { name: '暂无企业管理权限' });
    expect(screen.getAllByTestId('managed')).toHaveLength(1);
    expect(apiRequest).toHaveBeenCalledTimes(2);
    expect(credentialAudienceFor('/api/v1/users')).toBe('use');
  });
  it('releases the management selection when closed', async () => {
    vi.mocked(apiRequest).mockResolvedValueOnce({ scopes: [scope], active: scope });
    const view = mount();
    await waitFor(() => expect(credentialAudienceFor('/api/v1/users')).toBe('management'));
    view.unmount();
    expect(credentialAudienceFor('/api/v1/users')).toBe('use');
  });
});
