import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App, ComponentsProvider } from '@keeco/components/basic';
import { afterEach, expect, it, vi } from 'vitest';
import type { LoginHost } from '@keeco/shared/api';
import { LoginHostOAuthDrawer } from './LoginHostOAuthDrawer';

const { settings, save } = vi.hoisted(() => ({
  settings: {
    provider: 'feishu',
    enabled: false,
    messagingEnabled: false,
    messagingReady: false,
    hasClientSecret: false,
    hasEventVerificationToken: false,
    hasEventEncryptKey: false
  },
  save: vi.fn()
}));
vi.mock('@keeco/shared/hooks', () => ({
  useLoginHostOAuth: () => ({ data: settings, isLoading: false, error: null, refetch: vi.fn() }),
  useUpdateLoginHostOAuth: () => ({ mutateAsync: save, isPending: false })
}));
afterEach(cleanup);

const host: LoginHost = {
  id: 'host-fixture',
  hostname: 'example.test',
  displayName: '测试 Host',
  isDefault: false,
  passwordEnabled: true,
  emailOtpEnabled: false,
  feishuEnabled: false,
  dingtalkEnabled: false,
  wecomEnabled: false,
  smtpHost: '',
  smtpPort: 587,
  smtpUsername: '',
  smtpFromAddress: '',
  smtpFromName: '',
  smtpUseTls: true,
  hasSmtpPassword: false,
  feishuOAuthReady: false,
  dingtalkOAuthReady: false,
  wecomOAuthReady: false
};

it('enables save on the first change and protects it when closing', async () => {
  const close = vi.fn();
  render(
    <ComponentsProvider theme={{ token: { motion: false } }}>
      <App>
        <LoginHostOAuthDrawer host={host} onClose={close} />
      </App>
    </ComponentsProvider>
  );
  expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByRole('textbox', { name: 'App ID' }), {
    target: { value: 'draft-app' }
  });
  await waitFor(() =>
    expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(false)
  );
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  const discard = await screen.findByRole('button', { name: '直接关闭' });
  expect(discard.className).toContain('ant-btn-color-dangerous');
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: '直接关闭' })).toBeNull());
  expect((screen.getByRole('textbox', { name: 'App ID' }) as HTMLInputElement).value).toBe(
    'draft-app'
  );
  expect(save).not.toHaveBeenCalled();
});
