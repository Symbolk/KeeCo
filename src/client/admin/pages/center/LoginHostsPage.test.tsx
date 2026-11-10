import { App, ComponentsProvider } from '@keeco/components/basic';
import { ApiError, type LoginHost } from '@keeco/shared/api';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LoginHostBasicDrawer } from './LoginHostBasicDrawer';
import LoginHostsPage from './LoginHostsPage';

const { create, update, refetch } = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  refetch: vi.fn()
}));
const host: LoginHost = {
  id: 'existing-host',
  hostname: 'site.example.org',
  displayName: '主站',
  isDefault: true,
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
vi.mock('@keeco/shared/hooks', () => ({
  useLoginHosts: () => ({ data: { items: [host] }, isLoading: false, refetch }),
  useCreateLoginHost: () => ({ mutateAsync: create, isPending: false }),
  useUpdateLoginHost: () => ({ mutateAsync: update, isPending: false })
}));
vi.mock('./LoginHostOAuthDrawer', () => ({ LoginHostOAuthDrawer: () => null }));
beforeEach(() => {
  vi.resetAllMocks();
});
afterEach(cleanup);

function show(child: React.ReactNode) {
  render(
    <ComponentsProvider theme={{ token: { motion: false } }}>
      <App>{child}</App>
    </ComponentsProvider>
  );
}

it('rejects malformed or duplicate hosts and retains the draft after a concurrent conflict', async () => {
  create.mockRejectedValueOnce(new ApiError(409, 'conflict')).mockResolvedValueOnce({
    ...host,
    hostname: 'xn--fsqu00a.example.org',
    displayName: '合作入口',
    isDefault: false
  });
  show(<LoginHostsPage />);
  fireEvent.click(screen.getByRole('button', { name: '新建域名' }));
  const dialog = within(await screen.findByRole('dialog', { name: '新建域名' }));
  const hostname = dialog.getByRole('textbox', { name: '域名' });
  const displayName = dialog.getByRole('textbox', { name: '显示名称' });
  const submit = dialog.getByRole('button', { name: '创建并配置' });
  fireEvent.change(displayName, { target: { value: '合作入口' } });
  for (const name of ['https://a.test', 'a.test:443', 'a.test/help', '127.1', 'bad-.org']) {
    fireEvent.change(hostname, { target: { value: name } });
    fireEvent.click(submit);
    await dialog.findByText('请输入有效的主机名。');
  }
  fireEvent.change(hostname, { target: { value: 'SITE.EXAMPLE.ORG' } });
  fireEvent.click(submit);
  await dialog.findByText('该域名已存在，请使用其他域名。');
  expect(create).not.toHaveBeenCalled();
  fireEvent.change(hostname, { target: { value: '已存在.example.org' } });
  fireEvent.click(submit);
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  await dialog.findByText('该域名已存在，请使用其他域名。');
  expect((displayName as HTMLInputElement).value).toBe('合作入口');
  fireEvent.change(hostname, { target: { value: '例子.example.org' } });
  fireEvent.click(submit);
  await screen.findByRole('dialog', { name: '基本信息' });
  expect(create.mock.lastCall?.[0]).toMatchObject({
    hostname: 'xn--fsqu00a.example.org',
    displayName: '合作入口',
    passwordEnabled: true,
    isDefault: false
  });
});

it('keeps the hostname read-only and validates hidden mail fields before retrying a failed save', async () => {
  const close = vi.fn();
  update.mockRejectedValueOnce(new ApiError(503, 'Service offline')).mockResolvedValueOnce({
    ...host,
    emailOtpEnabled: true,
    smtpHost: 'smtp.example.org',
    smtpFromAddress: 'sender@example.org',
    hasSmtpPassword: true
  });
  show(<LoginHostBasicDrawer host={host} onClose={close} />);
  expect((screen.getByRole('textbox', { name: '域名' }) as HTMLInputElement).readOnly).toBe(true);
  expect(screen.getAllByRole('switch')).toHaveLength(6);
  fireEvent.click(screen.getByRole('switch', { name: '邮箱验证码' }));
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(screen.getByRole('tab', { name: '邮件服务' }).getAttribute('aria-selected')).toBe('true')
  );
  await screen.findByText('请输入 SMTP 服务器');
  expect(update).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole('textbox', { name: 'SMTP 服务器' }), {
    target: { value: 'smtp.example.org' }
  });
  fireEvent.change(screen.getByLabelText('SMTP 密码'), { target: { value: ' spaced secret ' } });
  fireEvent.change(screen.getByRole('textbox', { name: '发件人地址' }), {
    target: { value: 'sender@example.org' }
  });
  fireEvent.click(screen.getByRole('tab', { name: '基本配置' }));
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await screen.findByText('Service offline');
  fireEvent.click(screen.getByRole('tab', { name: '邮件服务' }));
  expect((screen.getByLabelText('SMTP 密码') as HTMLInputElement).value).toBe(' spaced secret ');
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await screen.findByText('已保存密码，留空表示不更换。');
  expect(update).toHaveBeenCalledTimes(2);
  expect(update.mock.lastCall?.[0].body).toMatchObject({
    hostname: host.hostname,
    smtpPassword: ' spaced secret ',
    emailOtpEnabled: true
  });
  expect((screen.getByLabelText('SMTP 密码') as HTMLInputElement).value).toBe('');
  expect(close).not.toHaveBeenCalled();
});
