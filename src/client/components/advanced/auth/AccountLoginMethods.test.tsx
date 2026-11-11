import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccountLoginMethods } from '@keeco/components/advanced/auth/AccountLoginMethods';
import { apiCommand, apiGet, ApiError } from '@keeco/shared/api/index';

const host = vi.hoisted(() => ({ unavailableFeatures: [] as string[] }));

vi.mock('@keeco/shared/auth/useCurrentUser', () => ({
  useAuth: () => ({
    user: {
      id: 'member-fixture',
      accountId: '019f5aa0-1234-7000-8000-123456789abc',
      email: 'person@example.test',
      unavailableFeatures: host.unavailableFeatures
    }
  })
}));
vi.mock('@keeco/shared/api/index', async () => ({
  ...(await vi.importActual('@keeco/shared/api/index')),
  apiGet: vi.fn(),
  apiCommand: vi.fn()
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  host.unavailableFeatures = [];
});
const show = (passwordEnabled = false, localDefault = false) => {
  vi.mocked(apiGet).mockResolvedValue({
    accountId: '019f5aa0-1234-7000-8000-123456789abc',
    passwordEnabled,
    localDefault,
    external: [
      { id: '019f5aa0-1234-7000-8000-123456789abd', provider: 'feishu', clientId: 'isolated-app' }
    ]
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AccountLoginMethods />
    </QueryClientProvider>
  );
};
describe('account login methods', () => {
  it('does not request unmounted login methods or offer a futile retry on local hosts', () => {
    host.unavailableFeatures = ['accountLoginMethods'];
    show();
    expect(apiGet).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '重试' })).toBeNull();
    expect(screen.queryByRole('button', { name: '设置登录密码' })).toBeNull();
  });
  it('prevents removing the last login method and reports an expired enrollment proof', async () => {
    show();
    expect(
      ((await screen.findByRole('button', { name: '解绑' })) as HTMLButtonElement).disabled
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '设置登录密码' }));
    vi.mocked(apiCommand).mockRejectedValue(
      new ApiError(401, 'fresh_authentication_required', { code: 'fresh_authentication_required' })
    );
    fireEvent.change(screen.getByLabelText('新密码'), {
      target: { value: 'Synthetic-password-123' }
    });
    fireEvent.change(screen.getByLabelText('确认密码'), {
      target: { value: 'Synthetic-password-123' }
    });
    fireEvent.click(screen.getByRole('button', { name: '保存密码' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('重新使用飞书登录')
    );
    expect(apiCommand).toHaveBeenCalledWith(
      '/api/v1/account/password/setup',
      { newPassword: 'Synthetic-password-123' },
      { tolerate401: true }
    );
  });
  it('does not offer password enrollment for the local default account', async () => {
    show(false, true);
    await waitFor(() => expect(apiGet).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: '设置登录密码' })).toBeNull();
    expect(apiCommand).not.toHaveBeenCalled();
  });
});
