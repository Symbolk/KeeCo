import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { apiGet, apiCommand, ApiError } from '@keeco/shared/api/index';
import { prepareWorkContextChange } from '@keeco/shared/auth/workContextNavigation';
import { AccountCredentialSetup } from '@keeco/components/advanced/auth/AccountCredentialSetup';

vi.mock('@keeco/shared/api/index', async (original) => ({
  ...(await original<typeof import('@keeco/shared/api/index')>()),
  apiGet: vi.fn(),
  apiCommand: vi.fn()
}));
vi.mock('@keeco/shared/auth/useCurrentUser', () => ({
  useAuth: () => ({ user: { id: 'member' } })
}));
vi.mock('@keeco/shared/auth/workContextNavigation', () => ({ prepareWorkContextChange: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const mount = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AccountCredentialSetup />
    </QueryClientProvider>
  );

it('keeps an authenticated account out of legacy enrollment', async () => {
  vi.mocked(apiGet).mockResolvedValue({ accountId: 'account' });
  mount();
  await waitFor(() => expect(apiGet).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: '设置账号密码' })).toBeNull();
});

it('offers password setup without a workspace and protects unsaved work before changing credentials', async () => {
  vi.mocked(apiGet).mockRejectedValue(
    new ApiError(401, 'Account authentication required', {
      code: 'account_authentication_required'
    })
  );
  vi.mocked(prepareWorkContextChange).mockReturnValue(false);
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '设置账号密码' }));
  fireEvent.change(screen.getByLabelText('当前登录密码'), {
    target: { value: 'Old-password-123' }
  });
  fireEvent.change(screen.getByLabelText('账号密码', { exact: true, selector: 'input' }), {
    target: { value: 'New-password-456' }
  });
  fireEvent.change(screen.getByLabelText('确认账号密码'), {
    target: { value: 'New-password-456' }
  });
  fireEvent.click(screen.getByRole('button', { name: '保存密码' }));
  await screen.findByText('请先等待附件上传完成并保存当前草稿。');
  expect(apiCommand).not.toHaveBeenCalled();
  expect(screen.queryByText(/个人空间/)).toBeNull();
});
