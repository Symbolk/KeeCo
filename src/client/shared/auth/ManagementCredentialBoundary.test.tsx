import { useContext } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from './AuthContext';
import { ManagementCredentialBoundary } from './ManagementCredentialBoundary';
import { ManagementSurfaceBoundary } from './productSurface';
import { apiRequest } from '../api/client';
import {
  credentialAudienceFor,
  MANAGEMENT_SESSION_EXPIRED,
  setManagementCredentialActive
} from '../api/credentialAudience';

vi.mock('../api/client', () => ({ apiRequest: vi.fn() }));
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
